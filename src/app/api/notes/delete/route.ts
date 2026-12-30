import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAdminSupabase } from '@/lib/pushServer';

const BUCKET = 'note-images';
// Kendi notu dışındaki notları da silebilen roller (uygulamadaki canManage ile aynı).
const MANAGER_ROLES = ['director', 'admin', 'director_1', 'director_2'];

/** Fotoğraf adresini depodaki dosya yoluna çevirir; bu depoya ait değilse null döner. */
function toStoragePath(url: string): string | null {
  const prefix = `${process.env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/+$/, '')}/storage/v1/object/public/${BUCKET}/`;
  if (!url.startsWith(prefix)) return null;
  try {
    return decodeURIComponent(url.slice(prefix.length).split('?')[0]);
  } catch {
    return null;
  }
}

// Prova notunu ve depodaki fotoğraflarını siler.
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
    const userId = userData.user.id;

    const { noteId } = await req.json();
    if (typeof noteId !== 'string' || !noteId) {
      return NextResponse.json({ ok: false, error: 'Not seçilmedi.' }, { status: 400 });
    }

    const { data: note, error: noteErr } = await admin
      .from('rehearsal_notes')
      .select('*')
      .eq('id', noteId)
      .maybeSingle();
    if (noteErr) throw new Error(noteErr.message);
    if (!note) {
      return NextResponse.json({ ok: false, error: 'Not bulunamadı.' }, { status: 404 });
    }

    if (note.user_id !== userId) {
      const { data: prof } = await admin.from('profiles').select('role').eq('id', userId).maybeSingle();
      if (!prof || !MANAGER_ROLES.includes(prof.role)) {
        return NextResponse.json({ ok: false, error: 'Bu notu silme yetkin yok.' }, { status: 403 });
      }
    }

    // Not, üyenin kendi yetkisiyle silinir; veritabanındaki kurallar geçerli kalır.
    const asUser = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } }
    );
    const { data: deleted, error: delErr } = await asUser
      .from('rehearsal_notes')
      .delete()
      .eq('id', noteId)
      .select('id');
    if (delErr) throw new Error(delErr.message);
    if (!deleted?.length) {
      return NextResponse.json({ ok: false, error: 'Bu notu silme yetkin yok.' }, { status: 403 });
    }

    // Sadece notu yazanın kendi klasöründeki dosyalar silinir; nota elle yazılmış bir adresle
    // başkasının fotoğrafı silinemez.
    const urls: string[] = [note.image_url, ...(note.image_urls || [])].filter(Boolean);
    const paths = [...new Set(urls.map(toStoragePath))].filter(
      (p): p is string => !!p && p.startsWith(`${note.user_id}/`) && !p.split('/').includes('..')
    );
    let photosDeleted = true;
    if (paths.length > 0) {
      const { error: storageErr } = await admin.storage.from(BUCKET).remove(paths);
      if (storageErr) {
        photosDeleted = false;
        console.error('Not fotoğrafları depodan silinemedi', paths, storageErr.message);
      }
    }
    return NextResponse.json({ ok: true, photosDeleted });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Not silinemedi' },
      { status: 500 }
    );
  }
}
