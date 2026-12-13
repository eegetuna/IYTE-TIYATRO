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

    if (user_id && status !== 'invalid_code') {
      const { data: existingRow, error: checkError } = await getSupabaseAdmin()
        .from('attendance_logs')
        .select('id')
        .eq('session_id', session_id)
        .eq('user_id', user_id)
        .neq('status', 'invalid_code')
        .limit(1)
        .maybeSingle();

      if (checkError) {
        return NextResponse.json(
          { ok: false, error: checkError.message },
          { status: 500 }
        );
      }

      if (existingRow) {
        return NextResponse.json(
          {
            ok: false,
            code: 'already_checked_in',
            error: 'Bu oturum için zaten yoklama aldın.',
          },
          { status: 409 }
        );
      }
    }

    const admin = getSupabaseAdmin();
    const cleanStudentNo = String(student_no).trim();
    const insertRow = () =>
      admin
        .from('attendance_logs')
        .insert({
          session_id,
          user_id: user_id ?? null,
          student_no: cleanStudentNo,
          full_name: full_name ?? null,
          status,
          excuse,
          marked_at: marked_at || new Date().toISOString(),
          ip_address: ipAddress,
          user_agent: userAgent,
        })
        .select('*')
        .single();

    let { data, error } = await insertRow();

    // Veritabanındaki benzersizlik kuralı hatalı kod denemelerini de sayıyorsa, önceki
    // hatalı deneme başarılı yoklamayı engeller. Oturum yalnızca BAŞARILI yoklamadan sonra
    // kilitlenmeli: çakışan kayıtların hepsi hatalı denemeyse onları silip tekrar dene.
    if (error?.code === '23505' && status !== 'invalid_code') {
      const conflicts = [];
      if (user_id) {
        const { data: byUser } = await admin
          .from('attendance_logs')
          .select('id, status')
          .eq('session_id', session_id)
          .eq('user_id', user_id);
        conflicts.push(...(byUser || []));
      }
      const { data: byNo } = await admin
        .from('attendance_logs')
        .select('id, status')
        .eq('session_id', session_id)
        .eq('student_no', cleanStudentNo);
      conflicts.push(...(byNo || []));

      const hasValidRow = conflicts.some((c) => c.status !== 'invalid_code');
      const invalidIds = conflicts.filter((c) => c.status === 'invalid_code').map((c) => c.id);
      if (!hasValidRow && invalidIds.length > 0) {
        await admin.from('attendance_logs').delete().in('id', invalidIds);
        ({ data, error } = await insertRow());
      }
    }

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
