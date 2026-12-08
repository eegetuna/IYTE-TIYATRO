import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Missing Supabase URL or SUPABASE_SERVICE_ROLE_KEY");
  }
  return createClient(url, key);
}

function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const firstIp = forwarded.split(',')[0]?.trim();
    if (firstIp) return firstIp;
  }
  return req.headers.get('x-real-ip')?.trim() || 'unknown';
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      session_id,
      user_id,
      student_no,
      full_name,
      status = 'present',
      excuse = null,
      marked_at,
    } = body;

    if (!session_id || !student_no) {
      return NextResponse.json(
        { ok: false, error: 'Oturum veya öğrenci numarası eksik.' },
        { status: 400 }
      );
    }

    const ipAddress = getClientIp(req);
    const userAgent = req.headers.get('user-agent') || null;

    const { data, error } = await getSupabaseAdmin()
      .from('attendance_logs')
      .insert({
        session_id,
        user_id: user_id ?? null,
        student_no: String(student_no).trim(),
        full_name: full_name ?? null,
        status,
        excuse,
        marked_at: marked_at || new Date().toISOString(),
        ip_address: ipAddress,
        user_agent: userAgent,
      })
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json(
          {
            ok: false,
            error: 'Bu oturum için bu öğrenci numarasıyla zaten yoklama alınmış.',
          },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, row: data, ip_address: ipAddress });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Bilinmeyen hata';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
