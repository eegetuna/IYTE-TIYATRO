import { NextResponse } from 'next/server';
import { broadcastPushNotification, getAdminSupabase } from '@/lib/pushServer';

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

    if (!upcoming || upcoming.length === 0) {
      return NextResponse.json({ ok: true, triggered: 0 });
    }

    let triggered = 0;

    for (const item of upcoming) {
      const timeText = new Date(item.starts_at).toLocaleTimeString('tr-TR', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Istanbul',
      });
      const locPart = item.location ? ` · Yer: ${item.location}` : '';

      await broadcastPushNotification({
        title: 'Prova Saati Yaklaşıyor (1 Saat Kaldı)',
        body: `${item.title} saat ${timeText} itibarıyla başlıyor.${locPart}`,
        url: '/',
      });

      await supabaseAdmin
        .from('rehearsal_schedules')
        .update({ reminder_sent: true })
        .eq('id', item.id);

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
