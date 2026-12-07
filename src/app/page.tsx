'use client';

import { useEffect, useState, useCallback } from 'react';
import { supabase } from '@/lib/supabase';

type Profile = {
  id: string;
  full_name: string;
  role: 'admin' | 'member';
};

type SessionRow = {
  id: string;
  title: string;
  session_date: string;
  status: 'open' | 'closed';
};

type AttendanceRow = {
  id: string;
  session_id: string;
  user_id: string;
  status: 'present' | 'absent';
  excuse: string | null;
};

type AssignmentRow = {
  id: string;
  production_name: string;
  category: 'cast' | 'crew';
  title: string;
  user_id: string;
  profiles?: { full_name: string } | null;
};

export default function HomePage() {
  const [userId, setUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [isRegister, setIsRegister] = useState(false);
  const [authMessage, setAuthMessage] = useState('');

  const [activeTab, setActiveTab] = useState<'attendance' | 'roles'>('attendance');
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [logs, setLogs] = useState<AttendanceRow[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [allProfiles, setAllProfiles] = useState<Profile[]>([]);

  const [newTitle, setNewTitle] = useState('');
  const [excuseMap, setExcuseMap] = useState<Record<string, string>>({});

  const [prodName, setProdName] = useState('Genel');
  const [category, setCategory] = useState<'cast' | 'crew'>('cast');
  const [roleTitle, setRoleTitle] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState('');

  const loadAppData = useCallback(async (uid: string) => {
    const { data: prof } = await supabase
      .from('profiles')
      .select('id, full_name, role')
      .eq('id', uid)
      .maybeSingle();

    if (prof) {
      setProfile(prof as Profile);
    }

    const { data: sess } = await supabase
      .from('rehearsal_sessions')
      .select('*')
      .order('created_at', { ascending: false });
    if (sess) setSessions(sess as SessionRow[]);

    const { data: att } = await supabase.from('attendance_logs').select('*');
    if (att) setLogs(att as AttendanceRow[]);

    const { data: assigns } = await supabase
      .from('assignments')
      .select('id, production_name, category, title, user_id, profiles(full_name)')
      .order('created_at', { ascending: false });
    if (assigns) setAssignments(assigns as unknown as AssignmentRow[]);

    const { data: members } = await supabase
      .from('profiles')
      .select('id, full_name, role')
      .order('full_name');
    if (members) {
      setAllProfiles(members as Profile[]);
      setSelectedMemberId((prev) => prev || (members[0]?.id ?? ''));
    }
  }, []);

  useEffect(() => {
    let active = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      const uid = data.session?.user?.id ?? null;
      setUserId(uid);
      if (uid) loadAppData(uid);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      const uid = session?.user?.id ?? null;
      setUserId(uid);
      if (uid) {
        loadAppData(uid);
      } else {
        setProfile(null);
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [loadAppData]);

  useEffect(() => {
    if (!userId) return;

    const channel = supabase
      .channel('tiyatro-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rehearsal_sessions' }, () => {
        loadAppData(userId);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_logs' }, () => {
        loadAppData(userId);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'assignments' }, () => {
        loadAppData(userId);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => {
        loadAppData(userId);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, loadAppData]);

  async function handleAuth(e: React.FormEvent) {
    e.preventDefault();
    setAuthMessage('');

    if (isRegister) {
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName } },
      });
      if (error) {
        setAuthMessage(error.message);
      } else {
        setAuthMessage('Kayıt oluşturuldu! Giriş yapabilirsin.');
        setIsRegister(false);
      }
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setAuthMessage(error.message);
    }
  }

  async function handleCreateSession(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim() || !userId) return;
    await supabase.from('rehearsal_sessions').insert({
      title: newTitle.trim(),
      status: 'open',
      created_by: userId,
    });
    setNewTitle('');
  }

  async function toggleSessionStatus(session: SessionRow) {
    const nextStatus = session.status === 'open' ? 'closed' : 'open';
    await supabase
      .from('rehearsal_sessions')
      .update({ status: nextStatus })
      .eq('id', session.id);
  }

  async function handleMarkAttendance(sessionId: string, status: 'present' | 'absent') {
    if (!userId) return;
    const excuseText = status === 'absent' ? (excuseMap[sessionId] || '').trim() : null;

    await supabase.from('attendance_logs').upsert(
      {
        session_id: sessionId,
        user_id: userId,
        status,
        excuse: excuseText,
        marked_at: new Date().toISOString(),
      },
      { onConflict: 'session_id,user_id' }
    );
  }

  async function handleAddAssignment(e: React.FormEvent) {
    e.preventDefault();
    if (!roleTitle.trim() || !selectedMemberId) return;
    await supabase.from('assignments').insert({
      production_name: prodName.trim() || 'Genel',
      category,
      title: roleTitle.trim(),
      user_id: selectedMemberId,
    });
    setRoleTitle('');
  }

  if (!userId) {
    return (
      <main className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-5">
          <div>
            <p className="text-xs uppercase tracking-wider text-amber-400 font-semibold">Tiyatro Topluluğu</p>
            <h1 className="text-2xl font-bold mt-1">{isRegister ? 'Üye Kaydı' : 'Giriş Yap'}</h1>
          </div>

          <form onSubmit={handleAuth} className="space-y-3">
            {isRegister && (
              <input
                type="text"
                placeholder="Ad Soyad"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                className="w-full rounded-xl bg-zinc-800 border border-zinc-700 px-4 py-2.5 text-sm outline-none focus:border-amber-400"
              />
            )}
            <input
              type="email"
              placeholder="E-posta adresi"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full rounded-xl bg-zinc-800 border border-zinc-700 px-4 py-2.5 text-sm outline-none focus:border-amber-400"
            />
            <input
              type="password"
              placeholder="Şifre (en az 6 karakter)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full rounded-xl bg-zinc-800 border border-zinc-700 px-4 py-2.5 text-sm outline-none focus:border-amber-400"
            />
            <button
              type="submit"
              className="w-full rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold py-2.5 text-sm transition"
            >
              {isRegister ? 'Kayıt Ol' : 'Giriş Yap'}
            </button>
          </form>

          {authMessage && <p className="text-xs text-amber-300 bg-amber-950/50 border border-amber-800/60 rounded-xl p-3">{authMessage}</p>}

          <button
            type="button"
            onClick={() => {
              setIsRegister(!isRegister);
              setAuthMessage('');
            }}
            className="w-full text-center text-xs text-zinc-400 hover:text-zinc-200"
          >
            {isRegister ? 'Zaten hesabın var mı? Giriş yap' : 'Yeni üye misin? Hesap oluştur'}
          </button>
        </div>
      </main>
    );
  }

  const isAdmin = profile?.role === 'admin';

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 pb-12">
      <header className="border-b border-zinc-800 bg-zinc-900/70 sticky top-0 z-10 backdrop-blur">
        <div className="max-w-4xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
          <div>
            <h1 className="font-bold text-lg">Tiyatro Prova & Ekip Paneli</h1>
            <p className="text-xs text-zinc-400">
              {profile?.full_name || 'Üye'} ·{' '}
              <span className={isAdmin ? 'text-amber-400 font-medium' : 'text-zinc-300'}>
                {isAdmin ? 'Yönetici' : 'Üye'}
              </span>
            </p>
          </div>
          <button
            onClick={() => supabase.auth.signOut()}
            className="text-xs px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
          >
            Çıkış
          </button>
        </div>

        <div className="max-w-4xl mx-auto px-4 flex gap-2 pb-3">
          <button
            onClick={() => setActiveTab('attendance')}
            className={`px-4 py-2 rounded-xl text-sm font-medium transition ${
              activeTab === 'attendance'
                ? 'bg-amber-500 text-zinc-950'
                : 'bg-zinc-800/80 text-zinc-300 hover:bg-zinc-800'
            }`}
          >
            Yoklama
          </button>
          <button
            onClick={() => setActiveTab('roles')}
            className={`px-4 py-2 rounded-xl text-sm font-medium transition ${
              activeTab === 'roles'
                ? 'bg-amber-500 text-zinc-950'
                : 'bg-zinc-800/80 text-zinc-300 hover:bg-zinc-800'
            }`}
          >
            Roller ve Ekipler
          </button>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-4 pt-6 space-y-6">
        {activeTab === 'attendance' && (
          <>
            {isAdmin && (
              <form
                onSubmit={handleCreateSession}
                className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 flex flex-col sm:flex-row gap-3"
              >
                <input
                  type="text"
                  placeholder="Yeni yoklama başlığı (örn. 1. Perde Okuma Provası)"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="flex-1 rounded-xl bg-zinc-800 border border-zinc-700 px-4 py-2.5 text-sm outline-none focus:border-amber-400"
                />
                <button
                  type="submit"
                  className="rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold px-5 py-2.5 text-sm whitespace-nowrap"
                >
                  Yoklamayı Aç
                </button>
              </form>
            )}

            {sessions.length === 0 ? (
              <div className="bg-zinc-900/60 border border-zinc-800 rounded-2xl p-8 text-center text-sm text-zinc-400">
                Henüz açılmış bir yoklama oturumu bulunmuyor.
              </div>
            ) : (
              <div className="space-y-4">
                {sessions.map((s) => {
                  const sessionLogs = logs.filter((l) => l.session_id === s.id);
                  const presentCount = sessionLogs.filter((l) => l.status === 'present').length;
                  const absentCount = sessionLogs.filter((l) => l.status === 'absent').length;
                  const myLog = sessionLogs.find((l) => l.user_id === userId);
                  const isOpen = s.status === 'open';

                  return (
                    <div
                      key={s.id}
                      className={`rounded-2xl border p-5 space-y-4 ${
                        isOpen
                          ? 'bg-zinc-900 border-emerald-500/50'
                          : 'bg-zinc-900/60 border-zinc-800'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-xs px-2.5 py-0.5 rounded-full font-medium ${
                                isOpen
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                  : 'bg-zinc-800 text-zinc-400'
                              }`}
                            >
                              {isOpen ? 'Yoklama Açık' : 'Kapalı'}
                            </span>
                            <span className="text-xs text-zinc-400">{s.session_date}</span>
                          </div>
                          <h2 className="text-lg font-bold mt-1">{s.title}</h2>
                        </div>

                        <div className="flex items-center gap-3">
                          <div className="text-right text-xs">
                            <p className="text-emerald-400 font-semibold">Geldi: {presentCount}</p>
                            <p className="text-rose-400 font-semibold">Gelmedi: {absentCount}</p>
                          </div>

                          {isAdmin && (
                            <button
                              onClick={() => toggleSessionStatus(s)}
                              className={`px-3.5 py-2 rounded-xl text-xs font-semibold ${
                                isOpen
                                  ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 border border-rose-500/40'
                                  : 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 border border-emerald-500/40'
                              }`}
                            >
                              {isOpen ? 'Yoklamayı Kapat' : 'Tekrar Aç'}
                            </button>
                          )}
                        </div>
                      </div>

                      {isOpen && (
                        <div className="pt-2 border-t border-zinc-800 space-y-3">
                          <input
                            type="text"
                            placeholder="Gelemiyorsan kısa mazeret yazabilirsin (isteğe bağlı)"
                            value={excuseMap[s.id] ?? myLog?.excuse ?? ''}
                            onChange={(e) =>
                              setExcuseMap((prev) => ({ ...prev, [s.id]: e.target.value }))
                            }
                            className="w-full rounded-xl bg-zinc-800 border border-zinc-700 px-3.5 py-2 text-xs outline-none focus:border-amber-400"
                          />
                          <div className="grid grid-cols-2 gap-3">
                            <button
                              onClick={() => handleMarkAttendance(s.id, 'present')}
                              className={`py-2.5 rounded-xl text-sm font-semibold transition ${
                                myLog?.status === 'present'
                                  ? 'bg-emerald-500 text-zinc-950'
                                  : 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 border border-emerald-500/30'
                              }`}
                            >
                              Geldim
                            </button>
                            <button
                              onClick={() => handleMarkAttendance(s.id, 'absent')}
                              className={`py-2.5 rounded-xl text-sm font-semibold transition ${
                                myLog?.status === 'absent'
                                  ? 'bg-rose-500 text-white'
                                  : 'bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 border border-rose-500/30'
                              }`}
                            >
                              Gelmedim
                            </button>
                          </div>
                        </div>
                      )}

                      {myLog && (
                        <p className="text-xs text-zinc-300">
                          Senin durumun:{' '}
                          <span className={myLog.status === 'present' ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                            {myLog.status === 'present' ? 'Geldim' : 'Gelmedim'}
                          </span>
                          {myLog.excuse ? ` · Mazeret: "${myLog.excuse}"` : ''}
                        </p>
                      )}

                      {isAdmin && sessionLogs.length > 0 && (
                        <div className="pt-2 border-t border-zinc-800/80 space-y-1.5">
                          <p className="text-xs font-medium text-zinc-400">İşaretleme Detayları:</p>
                          <div className="flex flex-wrap gap-2">
                            {sessionLogs.map((l) => {
                              const memberName =
                                allProfiles.find((p) => p.id === l.user_id)?.full_name || 'Üye';
                              return (
                                <span
                                  key={l.id}
                                  className={`text-xs px-2.5 py-1 rounded-lg border ${
                                    l.status === 'present'
                                      ? 'bg-emerald-950/50 border-emerald-800/60 text-emerald-300'
                                      : 'bg-rose-950/50 border-rose-800/60 text-rose-300'
                                  }`}
                                >
                                  {memberName}: {l.status === 'present' ? 'Geldi' : 'Gelmedi'}
                                  {l.excuse ? ` (${l.excuse})` : ''}
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {activeTab === 'roles' && (
          <div className="space-y-5">
            {isAdmin && (
              <form
                onSubmit={handleAddAssignment}
                className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3"
              >
                <input
                  type="text"
                  placeholder="Oyun / Proje (örn. Hamlet)"
                  value={prodName}
                  onChange={(e) => setProdName(e.target.value)}
                  className="rounded-xl bg-zinc-800 border border-zinc-700 px-3.5 py-2 text-sm outline-none focus:border-amber-400"
                />
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as 'cast' | 'crew')}
                  className="rounded-xl bg-zinc-800 border border-zinc-700 px-3.5 py-2 text-sm outline-none focus:border-amber-400"
                >
                  <option value="cast">Oyuncu / Rol</option>
                  <option value="crew">Teknik / Ekip</option>
                </select>
                <input
                  type="text"
                  placeholder="Karakter veya Ekip adı"
                  value={roleTitle}
                  onChange={(e) => setRoleTitle(e.target.value)}
                  required
                  className="rounded-xl bg-zinc-800 border border-zinc-700 px-3.5 py-2 text-sm outline-none focus:border-amber-400"
                />
                <div className="flex gap-2">
                  <select
                    value={selectedMemberId}
                    onChange={(e) => setSelectedMemberId(e.target.value)}
                    className="flex-1 rounded-xl bg-zinc-800 border border-zinc-700 px-3 py-2 text-sm outline-none focus:border-amber-400"
                  >
                    {allProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.full_name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold px-4 py-2 text-sm"
                  >
                    Ekle
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(['cast', 'crew'] as const).map((cat) => {
                const items = assignments.filter((a) => a.category === cat);
                return (
                  <div
                    key={cat}
                    className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 space-y-3"
                  >
                    <h2 className="font-bold text-base">
                      {cat === 'cast' ? 'Oyuncu Kadrosu & Roller' : 'Teknik ve Sahne Arkası Ekipleri'}
                    </h2>
                    {items.length === 0 ? (
                      <p className="text-xs text-zinc-400">Henüz atama yapılmamış.</p>
                    ) : (
                      <ul className="space-y-2">
                        {items.map((item) => {
                          const isMine = item.user_id === userId;
                          return (
                            <li
                              key={item.id}
                              className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 border text-sm ${
                                isMine
                                  ? 'bg-amber-500/10 border-amber-500/40'
                                  : 'bg-zinc-800/60 border-zinc-800'
                              }`}
                            >
                              <div>
                                <p className="font-semibold">{item.title}</p>
                                <p className="text-xs text-zinc-400">{item.production_name}</p>
                              </div>
                              <span className="text-xs font-medium text-zinc-200">
                                {item.profiles?.full_name || 'Üye'}
                                {isMine ? ' (Sen)' : ''}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
