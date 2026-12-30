import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase, sendTeam2RsvpPush } from '@/lib/pushServer';
import { getTeamFromTexts } from '@/lib/teams';

// 2. Ekip provası için "katılımını onayla" bildirimi gönderir.
// Sadece Yönetici ve 2. Ekip Yönetmeni gönderebilir (giriş jetonu ile doğrulanır).
const ALLOWED_ROLES = ['director', 'admin', 'director_2'];

export async function POST(req: NextRequest) {
  try {
    const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) {
      return NextResponse.json({ ok: false, error: 'Giriş yapılmamış.' }, { status: 401 });
    }

    const admin = getAdminSupabase();
    const { data: userData, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !userData.user) {
      return NextResponse.json({ ok: false, error: 'Oturum doğrulanamadı.' }, { status: 401 });
    }

    const { data: prof } = await admin
      .from('profiles')
      .select('role')
      .eq('id', userData.user.id)
      .maybeSingle();
    if (!prof || !ALLOWED_ROLES.includes(prof.role)) {
      return NextResponse.json({ ok: false, error: 'Bu bildirimi gönderme yetkin yok.' }, { status: 403 });
    }

    const { scheduleId } = await req.json();
    if (!scheduleId) {
      return NextResponse.json({ ok: false, error: 'Prova seçilmedi.' }, { status: 400 });
    }

    const { data: schedule, error: schedErr } = await admin
      .from('rehearsal_schedules')
      .select('id, title, location, starts_at')
      .eq('id', scheduleId)
      .maybeSingle();
    if (schedErr || !schedule) {
      return NextResponse.json({ ok: false, error: 'Prova bulunamadı.' }, { status: 404 });
    }
    if (getTeamFromTexts(schedule.title, schedule.location) !== '2') {
      return NextResponse.json({ ok: false, error: 'Bu prova 2. Ekip provası değil.' }, { status: 400 });
    }

    const result = await sendTeam2RsvpPush(schedule);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Bildirim gönderilemedi' },
      { status: 500 }
    );
  }
}
