import * as webpush from 'web-push';
import { createClient } from '@supabase/supabase-js';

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
  /** userIds: sadece bu kullanıcılara; excludeUserIds: bu kullanıcılar hariç herkese. */
  options: { userIds?: string[]; excludeUserIds?: string[] } = {}
) {
  if (options.userIds && options.userIds.length === 0) {
    return { sent: 0, removed: 0 };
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
  const excluded = new Set(options.excludeUserIds || []);
  const subs = (allSubs || []).filter((s: { user_id: string | null }) => !s.user_id || !excluded.has(s.user_id));

  if (error || !subs || subs.length === 0) {
    return { sent: 0, removed: 0 };
  }

  let sent = 0;
  let removed = 0;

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
        }
      }
    })
  );

  return { sent, removed };
}

// ---- 2. Ekip prova katılım onayı ----

const TEAM2_ROLES = ['team_2', 'director_2'];

/** Başlıkta veya yerde "2. Ekip" geçen takvim kaydı 2. Ekip provasıdır. */
export function isTeam2Text(...texts: Array<string | null | undefined>): boolean {
  return texts.some((t) => !!t && /(^|\D)2\s*\.\s*ekip|ekip\s*2(\D|$)|team\s*_?2/i.test(t));
}

export async function getTeam2UserIds(): Promise<string[]> {
  const { data } = await getAdminSupabase().from('profiles').select('id').in('role', TEAM2_ROLES);
  return (data || []).map((p: { id: string }) => p.id);
}

/** Başlıkta veya yerde "1. Ekip" geçen kayıt 1. Ekip içindir. */
export function isTeam1Text(...texts: Array<string | null | undefined>): boolean {
  return texts.some((t) => !!t && /(^|\D)1\s*\.\s*ekip|ekip\s*1(\D|$)|team\s*_?1(\D|$)/i.test(t));
}

/** 1. Ekip bildirimi: 2. Ekip üyeleri (team_2, director_2) hariç herkese gönderilir. */
export async function sendTeam1Push(payload: { title: string; body: string; url?: string }) {
  const team2 = await getTeam2UserIds();
  return broadcastPushNotification(payload, { excludeUserIds: team2 });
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
  return broadcastPushNotification(
    {
      title: '2. Ekip Provası — Katılımını Onayla',
      body: `${cleanTitle} · ${when}. Geleceksen bu bildirime dokun.`,
      url: `/?rsvp=${encodeURIComponent(schedule.id)}`,
    },
    { userIds }
  );
}
