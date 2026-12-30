import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/pushServer';

// Cihazın bildirim aboneliğini, o an giriş yapmış üyeye bağlar. Aynı telefonda başka bir
// üye daha önce giriş yaptıysa abonelik eski üyede kalmaz.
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

    const { endpoint, keys } = await req.json();
    if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || !keys?.p256dh || !keys?.auth) {
      return NextResponse.json({ ok: false, error: 'Cihaz abonelik anahtarları eksik.' }, { status: 400 });
    }

    const { error } = await admin.from('push_subscriptions').upsert(
      { user_id: userData.user.id, endpoint, p256dh: String(keys.p256dh), auth: String(keys.auth) },
      { onConflict: 'endpoint' }
    );
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Abonelik kaydedilemedi' },
      { status: 500 }
    );
  }
}
