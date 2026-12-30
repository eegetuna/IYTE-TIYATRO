import { NextResponse } from 'next/server';
import {
  broadcastPushNotification,
  getAdminSupabase,
  sendTeam1Push,
  sendTeam2Push,
  sendTeam2RsvpPush,
} from '@/lib/pushServer';
import { getTeamBucket, getTeamFromTexts } from '@/lib/teams';

type RecurringRule = {
  key: string;
  teamLabel: string;
  weekday: number; // 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
  rehearsalHour: number;
  rehearsalMinute: number;
  notifyHour: number;
  notifyMinute: number;
};

const RECURRING_RULES: RecurringRule[] = [
  {
    key: 'team1_mon_1730',
    teamLabel: '1. Ekip Oyuncuları',
    weekday: 1,
    rehearsalHour: 17,
    rehearsalMinute: 30,
    notifyHour: 16,
    notifyMinute: 30,
  },
  {
    key: 'team1_thu_1730',
    teamLabel: '1. Ekip Oyuncuları',
    weekday: 4,
    rehearsalHour: 17,
    rehearsalMinute: 30,
    notifyHour: 16,
    notifyMinute: 30,
  },
  {
    key: 'team2_tue_1800',
    teamLabel: '2. Ekip Oyuncuları',
    weekday: 2,
    rehearsalHour: 18,
    rehearsalMinute: 0,
    notifyHour: 17,
    notifyMinute: 0,
  },
  {
    key: 'team2_fri_1800',
    teamLabel: '2. Ekip Oyuncuları',
    weekday: 5,
    rehearsalHour: 18,
    rehearsalMinute: 0,
    notifyHour: 17,
    notifyMinute: 0,
  },
];

function getIstanbulParts(date: Date) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  });
  const parts = fmt.formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    dateKey: `${map.year}-${map.month}-${map.day}`,
    weekday: weekdayMap[map.weekday] ?? -1,
    hour: Number(map.hour),
    minute: Number(map.minute),
  };
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  const { searchParams } = new URL(request.url);
  const querySecret = searchParams.get('secret');

  if (secret && authHeader !== `Bearer ${secret}` && querySecret !== secret) {
    return NextResponse.json({ ok: false, error: 'Yetkisiz istek' }, { status: 401 });
  }

  try {
    const supabaseAdmin = getAdminSupabase();
    const now = new Date();
    const oneHourLater = new Date(now.getTime() + 65 * 60 * 1000);

    const { data: upcoming, error } = await supabaseAdmin
      .from('rehearsal_schedules')
      .select('id, title, location, starts_at')
      .eq('reminder_sent', false)
      .gte('starts_at', now.toISOString())
      .lte('starts_at', oneHourLater.toISOString());

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    let triggered = 0;

    for (const item of upcoming ?? []) {
      const timeText = new Date(item.starts_at).toLocaleTimeString('tr-TR', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Istanbul',
      });
      const locPart = item.location ? ` · Yer: ${item.location}` : '';

      const team = getTeamFromTexts(item.title, item.location);
      if (team === '2') {
        // 2. Ekip provası: sadece 2. Ekip'e, katılım onayı isteyen bildirim.
        await sendTeam2RsvpPush(item);
      } else {
        const payload = {
          title: 'Prova Saati Yaklaşıyor (1 Saat Kaldı)',
          body: `${item.title} saat ${timeText} itibarıyla başlıyor${locPart}`,
          url: '/',
        };
        // 1. Ekip provası 2. Ekip'e gitmez; ekibi belirtilmemiş prova herkese gider.
        if (team === '1') await sendTeam1Push(payload);
        else await broadcastPushNotification(payload);
      }

      await supabaseAdmin
        .from('rehearsal_schedules')
        .update({ reminder_sent: true })
        .eq('id', item.id);

      triggered += 1;
    }

    // Haftalık ekip bazlı 1 saat kala otomatik bildirim kontrolü
    const ist = getIstanbulParts(now);
    const currentMinutes = ist.hour * 60 + ist.minute;

    for (const rule of RECURRING_RULES) {
      if (ist.weekday !== rule.weekday) continue;
      const targetMinutes = rule.notifyHour * 60 + rule.notifyMinute;
      // Cron'un 15-30 dakikalık aralıklarla çalışabilmesi için hedef dakikadan sonraki 30 dakikalık pencerede tetikle
      if (currentMinutes < targetMinutes || currentMinutes > targetMinutes + 30) continue;

      const dedupTitle = `[AUTO:${rule.key}:${ist.dateKey}] ${rule.teamLabel}`;
      const { data: alreadySent } = await supabaseAdmin
        .from('rehearsal_schedules')
        .select('id')
        .eq('title', dedupTitle)
        .limit(1)
        .maybeSingle();

      if (alreadySent) continue;

      const startTimeText = `${String(rule.rehearsalHour).padStart(2, '0')}:${String(
        rule.rehearsalMinute
      ).padStart(2, '0')}`;

      // Kayıt provanın gerçek başlangıç saatiyle tutulur (İstanbul UTC+3); 2. Ekip bu kayda
      // katılım onayı verir.
      const startsAt = new Date(`${ist.dateKey}T${startTimeText}:00+03:00`).toISOString();
      const { data: inserted, error: insertError } = await supabaseAdmin
        .from('rehearsal_schedules')
        .insert({
          title: dedupTitle,
          location: rule.teamLabel,
          starts_at: startsAt,
          reminder_sent: true,
        })
        .select('id, title, starts_at')
        .single();

      if (insertError) console.error('Otomatik prova kaydı eklenemedi', insertError.message);

      const ruleTeam = getTeamBucket(rule.teamLabel);
      if (inserted && ruleTeam === '2') {
        await sendTeam2RsvpPush(inserted);
      } else {
        const payload = {
          title: 'Prova Saati Yaklaşıyor (1 Saat Kaldı)',
          body: `${rule.teamLabel} provası saat ${startTimeText} itibarıyla başlıyor.`,
          url: '/',
        };
        if (ruleTeam === '1') await sendTeam1Push(payload);
        else if (ruleTeam === '2') await sendTeam2Push(payload);
        else await broadcastPushNotification(payload);
      }

      triggered += 1;
    }

    return NextResponse.json({ ok: true, triggered });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Cron hatası' },
      { status: 500 }
    );
  }
}
