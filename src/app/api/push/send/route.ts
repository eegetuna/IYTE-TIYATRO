import { NextResponse } from 'next/server';
import { broadcastPushNotification } from '@/lib/pushServer';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const title = String(body.title || 'İYTE OYUNCULARI MOBİL');
    const message = String(body.body || 'Yeni bildirim');
    const url = String(body.url || '/');

    const result = await broadcastPushNotification({
      title,
      body: message,
      url,
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Bildirim gönderilemedi' },
      { status: 500 }
    );
  }
}
