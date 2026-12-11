'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

type ChecklistItem = {
  id: string;
  assignment_id: string;
  label: string;
  is_done: boolean;
  created_at: string;
};

type AssignmentNote = {
  id: string;
  assignment_id: string;
  user_id: string | null;
  author_name: string | null;
  note_text: string | null;
  image_url: string | null;
  created_at: string;
};

type Props = {
  assignmentId: string;
  roleTitle: string;
  productionName: string;
  category: 'cast' | 'crew';
  memberName: string;
  userId: string;
  authorName: string;
  /** Listeyi işaretleyebilir, madde/not/fotoğraf ekleyebilir (oyuncunun kendisi, yönetmen, reji). */
  canEdit: boolean;
  /** Başkalarının madde ve notlarını silebilir (yönetmen, reji). */
  canModerate: boolean;
  /** Atamanın kendisini silebilir (yönetmen). */
  canDeleteAssignment: boolean;
  onDeleteAssignment: () => void;
  /** Yönetmen ve reji atamalarında kostüm listesi ve not/fotoğraf bölümü kapalıdır. */
  showDetails?: boolean;
};

function friendlyError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('does not exist') || m.includes('schema cache') || m.includes('could not find the table')) {
    return 'Bu özellik için Supabase tabloları henüz oluşturulmamış. Yöneticinin supabase/assignment_checklist.sql dosyasını çalıştırması gerekiyor.';
  }
  return message;
}

export default function AssignmentDetail({
  assignmentId,
  roleTitle,
  productionName,
  category,
  memberName,
  userId,
  authorName,
  canEdit,
  canModerate,
  canDeleteAssignment,
  onDeleteAssignment,
  showDetails = true,
}: Props) {
  const [items, setItems] = useState<ChecklistItem[]>([]);
  const [notes, setNotes] = useState<AssignmentNote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newItem, setNewItem] = useState('');
  const [noteText, setNoteText] = useState('');
  const [noteFile, setNoteFile] = useState<File | null>(null);
  const [notePreview, setNotePreview] = useState<string | null>(null);
  const [savingNote, setSavingNote] = useState(false);
  const [fileInputKey, setFileInputKey] = useState(0);

  const load = useCallback(async () => {
    const [itemsRes, notesRes] = await Promise.all([
      supabase
        .from('assignment_items')
        .select('*')
        .eq('assignment_id', assignmentId)
        .order('created_at', { ascending: true }),
      supabase
        .from('assignment_notes')
        .select('*')
        .eq('assignment_id', assignmentId)
        .order('created_at', { ascending: false }),
    ]);
    const err = itemsRes.error || notesRes.error;
    setError(err ? friendlyError(err.message) : null);
    setItems((itemsRes.data as ChecklistItem[]) || []);
    setNotes((notesRes.data as AssignmentNote[]) || []);
    setLoading(false);
  }, [assignmentId]);

  useEffect(() => {
    // load() Supabase'den veri bekledikten sonra state günceller (senkron değil).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const channel = supabase
      .channel(`assignment-detail-${assignmentId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'assignment_items', filter: `assignment_id=eq.${assignmentId}` },
        () => load()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'assignment_notes', filter: `assignment_id=eq.${assignmentId}` },
        () => load()
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [assignmentId, load]);

  async function handleAddItem(e: React.FormEvent) {
    e.preventDefault();
    const label = newItem.trim();
    if (!canEdit || !label) return;
    const { error: err } = await supabase
      .from('assignment_items')
      .insert({ assignment_id: assignmentId, label, created_by: userId });
    if (err) {
      setError(friendlyError(err.message));
      return;
    }
    setNewItem('');
    await load();
  }

  async function handleToggleItem(item: ChecklistItem) {
    if (!canEdit) return;
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, is_done: !i.is_done } : i)));
    const { error: err } = await supabase
      .from('assignment_items')
      .update({ is_done: !item.is_done })
      .eq('id', item.id);
    if (err) {
      setError(friendlyError(err.message));
      await load();
    }
  }

  async function handleDeleteItem(item: ChecklistItem) {
    if (!canEdit) return;
    const { error: err } = await supabase.from('assignment_items').delete().eq('id', item.id);
    if (err) {
      setError(friendlyError(err.message));
      return;
    }
    setItems((prev) => prev.filter((i) => i.id !== item.id));
  }

  async function handleAddNote(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit || savingNote || (!noteText.trim() && !noteFile)) return;
    setSavingNote(true);
    setError(null);

    let imageUrl: string | null = null;
    if (noteFile) {
      const ext = noteFile.name.split('.').pop() || 'jpg';
      const filePath = `${userId}/assignments/${assignmentId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error: uploadErr } = await supabase.storage
        .from('note-images')
        .upload(filePath, noteFile, { upsert: false });
      if (uploadErr) {
        setSavingNote(false);
        setError('Fotoğraf yüklenemedi: ' + uploadErr.message);
        return;
      }
      imageUrl = supabase.storage.from('note-images').getPublicUrl(filePath).data.publicUrl || null;
    }

    const { error: err } = await supabase.from('assignment_notes').insert({
      assignment_id: assignmentId,
      user_id: userId,
      author_name: authorName,
      note_text: noteText.trim() || null,
      image_url: imageUrl,
    });
    setSavingNote(false);
    if (err) {
      setError(friendlyError(err.message));
      return;
    }
    setNoteText('');
    setNoteFile(null);
    setNotePreview(null);
    setFileInputKey((k) => k + 1);
    await load();
  }

  async function handleDeleteNote(note: AssignmentNote) {
    if (!(canModerate || note.user_id === userId)) return;
    const { error: err } = await supabase.from('assignment_notes').delete().eq('id', note.id);
    if (err) {
      setError(friendlyError(err.message));
      return;
    }
    setNotes((prev) => prev.filter((n) => n.id !== note.id));
  }

  const doneCount = items.filter((i) => i.is_done).length;

  return (
    <div className="mt-2 rounded-xl border border-zinc-700 bg-zinc-950/80 p-3.5 space-y-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <p className="font-bold text-zinc-100">{memberName}</p>
          <p className="text-xs text-zinc-400">
            {category === 'cast' ? 'Rol' : 'Görev'}: <span className="text-zinc-200">{roleTitle}</span> · {productionName}
          </p>
        </div>
        {canDeleteAssignment && (
          <button
            type="button"
            onClick={onDeleteAssignment}
            className="text-xs font-semibold text-rose-400 hover:text-rose-300"
          >
            Atamayı Sil
          </button>
        )}
      </div>

      {error && (
        <p className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">{error}</p>
      )}

      {!showDetails && (
        <p className="text-xs text-zinc-500">Yönetmen ve reji için kostüm listesi ve not tutulmuyor.</p>
      )}

      {showDetails && (
      <>
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-300">Kostüm ve İhtiyaç Listesi</h3>
          {items.length > 0 && (
            <span className={`text-xs font-semibold ${doneCount === items.length ? 'text-emerald-400' : 'text-amber-300'}`}>
              {doneCount}/{items.length} hazır
            </span>
          )}
        </div>

        {loading ? (
          <p className="text-xs text-zinc-500">Yükleniyor...</p>
        ) : items.length === 0 ? (
          <p className="text-xs text-zinc-500">Henüz madde eklenmemiş.</p>
        ) : (
          <ul className="space-y-1.5">
            {items.map((item) => (
              <li
                key={item.id}
                className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
                  item.is_done ? 'border-emerald-600/40 bg-emerald-950/30' : 'border-amber-500/30 bg-amber-950/20'
                }`}
              >
                <label className={`flex flex-1 items-center gap-2.5 ${canEdit ? 'cursor-pointer' : ''}`}>
                  <input
                    type="checkbox"
                    checked={item.is_done}
                    disabled={!canEdit}
                    onChange={() => handleToggleItem(item)}
                    className="h-4 w-4 accent-emerald-500"
                  />
                  <span className={item.is_done ? 'text-zinc-400 line-through' : 'text-zinc-100'}>{item.label}</span>
                </label>
                <span className={`text-[11px] font-semibold ${item.is_done ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {item.is_done ? 'Hazır' : 'Gerekli'}
                </span>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => handleDeleteItem(item)}
                    className="text-xs text-zinc-500 hover:text-rose-400"
                    aria-label={`${item.label} maddesini sil`}
                  >
                    ✕
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        {canEdit && (
          <form onSubmit={handleAddItem} className="flex gap-2">
            <input
              type="text"
              value={newItem}
              onChange={(e) => setNewItem(e.target.value)}
              placeholder="Madde ekle (örn. siyah pantolon, şapka)"
              className="flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-red-500"
            />
            <button
              type="submit"
              className="rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-zinc-100 hover:bg-zinc-700"
            >
              Ekle
            </button>
          </form>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-300">Notlar ve Fotoğraflar</h3>

        {canEdit && (
          <form onSubmit={handleAddNote} className="space-y-2">
            <textarea
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder="Not yaz (örn. kostüm provası cuma)"
              rows={2}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-red-500"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                key={fileInputKey}
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  setNoteFile(f);
                  setNotePreview(f ? URL.createObjectURL(f) : null);
                }}
                className="text-xs text-zinc-300 file:mr-2 file:rounded-lg file:border-0 file:bg-zinc-800 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-zinc-100 hover:file:bg-zinc-700"
              />
              <button
                type="submit"
                disabled={savingNote || (!noteText.trim() && !noteFile)}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {savingNote ? 'Kaydediliyor...' : 'Notu Kaydet'}
              </button>
            </div>
            {notePreview && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={notePreview} alt="Seçilen fotoğraf" className="h-24 rounded-lg border border-zinc-700 object-cover" />
            )}
          </form>
        )}

        {!loading && notes.length === 0 ? (
          <p className="text-xs text-zinc-500">Henüz not yok.</p>
        ) : (
          <ul className="space-y-2">
            {notes.map((note) => (
              <li key={note.id} className="space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-900/70 p-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                  <span>
                    <span className="font-semibold text-zinc-200">{note.author_name || 'Üye'}</span> ·{' '}
                    {new Date(note.created_at).toLocaleString('tr-TR')}
                  </span>
                  {(canModerate || note.user_id === userId) && (
                    <button
                      type="button"
                      onClick={() => handleDeleteNote(note)}
                      className="font-semibold text-rose-400 hover:text-rose-300"
                    >
                      Sil
                    </button>
                  )}
                </div>
                {note.note_text && <p className="whitespace-pre-wrap text-xs text-zinc-100">{note.note_text}</p>}
                {note.image_url && (
                  <a href={note.image_url} target="_blank" rel="noreferrer" className="block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={note.image_url}
                      alt="Not fotoğrafı"
                      className="max-h-56 w-full rounded-lg border border-zinc-800 object-cover"
                    />
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      </>
      )}
    </div>
  );
}
