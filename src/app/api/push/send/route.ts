import { NextResponse } from 'next/server';
import { broadcastPushNotification, sendTeam1Push } from '@/lib/pushServer';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const title = String(body.title || 'İYTE OYUNCULARI MOBİL');
    const message = String(body.body || 'Yeni bildirim');
    const url = String(body.url || '/');

    // team: '1' → 1. Ekip bildirimi, 2. Ekip'e gitmez.
    const payload = { title, body: message, url };
    const result =
      body.team === '1' ? await sendTeam1Push(payload) : await broadcastPushNotification(payload);

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Bildirim gönderilemedi' },
      { status: 500 }
    );
  }
}
