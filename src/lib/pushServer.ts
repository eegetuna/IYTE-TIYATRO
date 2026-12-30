import * as webpush from 'web-push';
import { createClient } from '@supabase/supabase-js';
import { getMemberTeam, type TeamAssignment } from '@/lib/teams';

export function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  return createClient(url, serviceKey);
}

export async function broadcastPushNotification(
  payload: {
    title: string;
    body: string;
    url?: string;
  },
  /**
   * userIds: sadece bu kullanıcılara; excludeUserIds: bu kullanıcılar hariç herkese
   * (kime ait olduğu bilinmeyen cihazlar da hariç tutulur).
   */
  options: { userIds?: string[]; excludeUserIds?: string[] } = {}
) {
  if (options.userIds && options.userIds.length === 0) {
    return { sent: 0, removed: 0, failed: 0 };
  }
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;

  if (!publicKey || !privateKey) {
    throw new Error('VAPID anahtarları tanımlı değil.');
  }

  webpush.setVapidDetails('mailto:iletisim@iyteoyunculari.org', publicKey, privateKey);

  const supabaseAdmin = getAdminSupabase();
  let query = supabaseAdmin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth, user_id');
  if (options.userIds) query = query.in('user_id', options.userIds);
  const { data: allSubs, error } = await query;
  if (error) throw new Error('Bildirim abonelikleri okunamadı: ' + error.message);
  const excluded = options.excludeUserIds ? new Set(options.excludeUserIds) : null;
  const subs = (allSubs || []).filter(
    (s: { user_id: string | null }) => !excluded || (!!s.user_id && !excluded.has(s.user_id))
  );

  if (subs.length === 0) {
    return { sent: 0, removed: 0, failed: 0 };
  }

  let sent = 0;
  let removed = 0;
  let failed = 0;

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth,
            },
          },
          JSON.stringify(payload)
        );
        sent += 1;
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          await supabaseAdmin.from('push_subscriptions').delete().eq('id', sub.id);
          removed += 1;
        } else {
          failed += 1;
          console.error('Bildirim gönderilemedi', statusCode, err);
        }
      }
    })
  );

  return { sent, removed, failed };
}

// ---- Ekip bildirimleri ----

/**
 * 2. Ekip üyeleri: rolü 2. Ekip olanlar ve rolü ekip belirtmeyip Roller ve Ekipler'de
 * 2. Ekip'e atanmış olanlar. Liste okunamazsa hata verir; yoksa bildirim yanlış ekibe giderdi.
 */
export async function getTeam2UserIds(): Promise<string[]> {
  const admin = getAdminSupabase();
  const [profiles, assignments] = await Promise.all([
    admin.from('profiles').select('id, role'),
    admin.from('assignments').select('*').order('created_at', { ascending: false }),
  ]);
  if (profiles.error) throw new Error('Üye listesi okunamadı: ' + profiles.error.message);
  if (assignments.error) throw new Error('Ekip atamaları okunamadı: ' + assignments.error.message);
  const rows = (assignments.data || []) as TeamAssignment[];
  return (profiles.data || [])
    .filter((p: { id: string; role: string | null }) => getMemberTeam(p.id, p.role, rows) === '2')
    .map((p: { id: string }) => p.id);
}

/** 1. Ekip bildirimi: 2. Ekip üyeleri hariç herkese gönderilir. */
export async function sendTeam1Push(payload: { title: string; body: string; url?: string }) {
  const team2 = await getTeam2UserIds();
  return broadcastPushNotification(payload, { excludeUserIds: team2 });
}

/** 2. Ekip bildirimi: sadece 2. Ekip üyelerine gönderilir. */
export async function sendTeam2Push(payload: { title: string; body: string; url?: string }) {
  return broadcastPushNotification(payload, { userIds: await getTeam2UserIds() });
}

/** 2. Ekip'e "katılımını onayla" bildirimi gönderir; dokununca uygulama katılımı onaylar. */
export async function sendTeam2RsvpPush(schedule: { id: string; title: string; starts_at: string }) {
  const userIds = await getTeam2UserIds();
  const when = new Date(schedule.starts_at).toLocaleString('tr-TR', {
    timeZone: 'Europe/Istanbul',
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const cleanTitle = schedule.title.replace(/^\[AUTO:[^\]]*\]\s*/, '');
  const result = await broadcastPushNotification(
    {
      title: '2. Ekip Provası — Katılımını Onayla',
      body: `${cleanTitle} · ${when}. Geleceksen bu bildirime dokun.`,
      url: `/?rsvp=${encodeURIComponent(schedule.id)}`,
    },
    { userIds }
  );
  return { ...result, members: userIds.length };
}
