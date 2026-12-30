'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { getMemberTeam, getTeamBucket, getTeamFromTexts, type Team } from '@/lib/teams';
import AssignmentDetail from '@/components/AssignmentDetail';
import {
  buildAttendanceReport,
  buildAttendanceReportHtml,
  type ReportLog,
} from '@/lib/attendanceReport';

type RoleCode =
  | 'director'
  | 'admin'
  | 'board'
  | 'director_1'
  | 'director_2'
  | 'reji'
  | 'team_1'
  | 'team_2'
  | 'member';

type NormalizedRole = 'director' | 'board' | 'director_1' | 'director_2' | 'reji' | 'team_1' | 'team_2';

type Profile = {
  id: string;
  full_name: string;
  role: RoleCode;
};

type SessionRow = {
  id: string;
  title: string;
  session_date: string;
  status: 'open' | 'closed';
  join_code: string | number | null;
  expires_at: string | null;
  created_at?: string | null;
};

type AttendanceRow = {
  id: string;
  session_id: string;
  user_id: string;
  student_no: string | null;
  full_name: string | null;
  status: 'present' | 'absent' | 'invalid_code';
  excuse: string | null;
  marked_at?: string;
  ip_address?: string | null;
};

type AssignmentRow = {
  id: string;
  production_name: string;
  category: 'cast' | 'crew';
  title: string;
  user_id: string;
  team?: string | null;
  profiles?: { full_name: string } | null;
};

type ScheduleRow = {
  id: string;
  title: string;
  location: string | null;
  starts_at: string;
  reminder_sent: boolean;
};

type EntryFormState = {
  code: string;
  studentNo: string;
  fullName: string;
  note: string;
};

type FeedbackState = {
  type: 'success' | 'error';
  text: string;
} | null;

/** Cihazın bildirim aboneliğini giriş yapmış üyeye bağlar. */
async function savePushSubscription(subscription: PushSubscription) {
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  const res = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
    body: JSON.stringify(subscription.toJSON()),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload?.ok) throw new Error(payload?.error || 'Abonelik kaydedilemedi.');
}

function normalizeRole(role: string | null | undefined): NormalizedRole {
  if (role === 'director' || role === 'admin') return 'director';
  if (role === 'board') return 'board';
  if (role === 'director_1' || role === 'director_2' || role === 'reji') return role;
  if (role === 'team_2') return 'team_2';
  return 'team_1';
}

function getRoleLabel(role: string | null | undefined): string {
  const normalized = normalizeRole(role);
  if (normalized === 'director') return 'Yönetici';
  if (normalized === 'board') return 'Yönetim Kurulu';
  if (normalized === 'director_1') return '1. Ekip Yönetmeni';
  if (normalized === 'director_2') return '2. Ekip Yönetmeni';
  if (normalized === 'reji') return 'Reji';
  if (normalized === 'team_2') return '2. Ekip';
  return '1. Ekip';
}

function notesSeenKey(uid: string): string {
  return `notesLastSeen:${uid}`;
}

// Kullanıcının notları en son gördüğü an. İlk kez açılıyorsa "şimdi" kabul edilir,
// böylece eski notların hepsi birden "yeni" görünmez.
function readNotesLastSeen(uid: string): number {
  if (typeof window === 'undefined') return Date.now();
  const stored = Number(window.localStorage.getItem(notesSeenKey(uid)) || 0);
  if (stored > 0) return stored;
  const now = Date.now();
  window.localStorage.setItem(notesSeenKey(uid), String(now));
  return now;
}

function translateAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('rate limit') || m.includes('too many'))
    return 'Şu anda çok fazla kayıt/e-posta isteği var. Lütfen biraz sonra tekrar dene veya yöneticiye haber ver.';
  if (m.includes('email not confirmed'))
    return 'E-posta adresin henüz onaylanmamış. Gelen kutundaki (veya spam klasöründeki) onay bağlantısına tıkla.';
  if (m.includes('invalid login credentials')) return 'E-posta veya şifre hatalı.';
  if (m.includes('already registered') || m.includes('already been registered'))
    return 'Bu e-posta adresiyle zaten bir hesap var. Giriş yapmayı dene.';
  if (m.includes('password should be at least'))
    return 'Şifre en az 6 karakter olmalı.';
  if (m.includes('invalid') && m.includes('email')) return 'Geçerli bir e-posta adresi gir.';
  return message;
}

function generateSixDigitCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function normalizeCode(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\D/g, '').trim();
}

function normalizeStudentNo(val: string): string {
  return val.replace(/\D/g, '').slice(0, 9);
}

function formatRemaining(expiresAt: string | null, nowMs: number): string | null {
  if (!expiresAt) return null;
  const diffSec = Math.max(0, Math.floor((new Date(expiresAt).getTime() - nowMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function escapeHtml(val: string | number | null | undefined): string {
  const str = val === null || val === undefined ? '' : String(val);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const arrayBuffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(arrayBuffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}


type NoteRow = {
  id: string;
  session_id: string | null;
  user_id: string;
  author_name: string;
  scene_ref: string | null;
  note_text: string;
  created_at: string;
  team?: string | null;
  /** Eski notların tek fotoğrafı; yeni notlarda ilk fotoğraf. */
  image_url?: string | null;
  image_urls?: string[] | null;
};

/** Not formunda seçilmiş, henüz yüklenmemiş fotoğraf. */
type NotePhoto = { id: string; file: File; preview: string };

type RsvpRow = {
  id: string;
  schedule_id: string;
  user_id: string;
  full_name: string | null;
  status: 'coming' | 'not_coming';
  updated_at: string;
};

// Otomatik bildirim kayıtlarının başındaki "[AUTO:...]" etiketini gizler.
function cleanScheduleTitle(title: string): string {
  return title.replace(/^\[AUTO:[^\]]*\]\s*/, '');
}

// Yönetmenin "her iki ekip" için yazdığı notlarda team sütununa yazılan değer.
const ALL_TEAMS_LABEL = 'Tüm Ekipler';
export default function HomePage() {
  const [userId, setUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [isRegister, setIsRegister] = useState(false);
  const [authMessage, setAuthMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [activeTab, setActiveTab] = useState<'attendance' | 'roles' | 'notes'>('attendance');
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [logs, setLogs] = useState<AttendanceRow[]>([]);
  const [myLogs, setMyLogs] = useState<ReportLog[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [allProfiles, setAllProfiles] = useState<Profile[]>([]);

  const [newTitle, setNewTitle] = useState('');
  const [durationMinutes, setDurationMinutes] = useState<number>(15);
  const [creatingSession, setCreatingSession] = useState(false);
  const [busySessionId, setBusySessionId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<FeedbackState>(null);
  const [nowMs, setNowMs] = useState<number>(0);

  const [schedTitle, setSchedTitle] = useState('');
  const [schedLocation, setSchedLocation] = useState('');
  const [schedStartsAt, setSchedStartsAt] = useState('');
  const [savingSchedule, setSavingSchedule] = useState(false);

  const [pushEnabled, setPushEnabled] = useState(false);
  const [enablingPush, setEnablingPush] = useState(false);

  const [entryMap, setEntryMap] = useState<Record<string, EntryFormState>>({});
  const [savingSessionId, setSavingSessionId] = useState<string | null>(null);

  const [prodName, setProdName] = useState('Genel');
  const [category, setCategory] = useState<'cast' | 'crew'>('cast');
  const [roleTitle, setRoleTitle] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [notes, setNotes] = useState<NoteRow[]>([]);
  const [noteSessionId, setNoteSessionId] = useState<string>('');
  const [noteSceneRef, setNoteSceneRef] = useState<string>('');
  const [noteText, setNoteText] = useState<string>('');
  const [savingNote, setSavingNote] = useState<boolean>(false);
  const [noteFilterSessionId, setNoteFilterSessionId] = useState<string>('all');
  const [noteFilterAuthor, setNoteFilterAuthor] = useState<string>('all');
  const [noteSearch, setNoteSearch] = useState<string>('');
  const [directorNoteTeam, setDirectorNoteTeam] = useState<'1' | '2' | 'all'>('1');
  const [exportingReport, setExportingReport] = useState(false);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<string | null>(null);
  const [assignTeam, setAssignTeam] = useState<'1' | '2'>('1');
  const [rsvps, setRsvps] = useState<RsvpRow[]>([]);
  const [sendingRsvpPushId, setSendingRsvpPushId] = useState<string | null>(null);
  const rsvpParamHandled = useRef(false);
  // "Yeni not" takibi: kullanıcının notları en son gördüğü an (cihazda saklanır)
  // ve bu ziyarette parlatılacak notlar için başlangıç anı.
  const [notesLastSeen, setNotesLastSeen] = useState<number | null>(null);
  const [notesHighlightSince, setNotesHighlightSince] = useState<number | null>(null);

  const currentRole = normalizeRole(profile?.role);
  // Yönetici ve Yönetim Kurulu: tam yetki, her iki ekibi görür ve yönetir.
  const seesAllTeams = currentRole === 'director' || currentRole === 'board';
  // Yönetim Kurulu her şeyi görür ama yoklama alamaz, not ekleyemez, rol atayamaz.
  const isBoard = currentRole === 'board';
  const isDirector = currentRole === 'director';
  // Ekip yönetmenleri: tüm yönetim yetkileri var, ama sadece kendi ekiplerini görürler.
  const isTeamDirector = currentRole === 'director_1' || currentRole === 'director_2';
  const canManage = isDirector || isTeamDirector;
  // Yoklama oluşturma, açma ve kapatma.
  const canManageAttendance = isDirector || currentRole === 'director_1' || currentRole === 'reji';
  // Yoklama silme, Excel'e aktarma, kayıt silme.
  const canAdminAttendance = isDirector || currentRole === 'director_1';
  // Toplu devam raporunu indirme: Reji de indirebilir.
  const canExportReport = canAdminAttendance || currentRole === 'reji';
  // Yoklama kodunu, sayısını ve kayıtlarını görme.
  const canViewAttendanceDetails = canManageAttendance || isBoard;
  // Takvim yönetimi: Yönetim Kurulu takvime prova ekleyemez/silemez.
  const canManageSchedule = canManage;
  const canAddNotes = !isBoard;

  const [notePhotos, setNotePhotos] = useState<NotePhoto[]>([]);
  const [deletingNoteId, setDeletingNoteId] = useState<string | null>(null);
  const [uploadedPhotoCount, setUploadedPhotoCount] = useState(0);
  function getNoteTeamBucket(n: any): '1' | '2' | null {
    const direct = getTeamBucket(n?.team);
    if (direct) return direct;
    const authorProf = allProfiles.find((pr) => pr.id === n?.user_id);
    const fromProf = getTeamBucket(authorProf?.role);
    if (fromProf) return fromProf;
    const sess = sessions.find((s) => s.id === n?.session_id);
    return getTeamBucket(sess?.title);
  }
  const myTeamBucket = getMemberTeam(userId, profile?.role, assignments);

  // Yönetmen her şeyi görür; diğer üyeler yalnızca kendi ekiplerinin notlarını görür.
  // Ekibi belirlenemeyen üye veya ekibi belirlenemeyen not gösterilmez.
  function canSeeNote(n: NoteRow): boolean {
    if (seesAllTeams) return true;
    if (!myTeamBucket) return false;
    if (n.team === ALL_TEAMS_LABEL) return true;
    return getNoteTeamBucket(n) === myTeamBucket;
  }

  function noteTime(n: NoteRow): number {
    return new Date(n.created_at).getTime() || 0;
  }
  // Başkası tarafından, kullanıcının notları en son görmesinden sonra eklenen not.
  function isNewNote(n: NoteRow): boolean {
    return notesHighlightSince !== null && n.user_id !== userId && noteTime(n) > notesHighlightSince;
  }
  const unseenNoteCount =
    notesLastSeen === null
      ? 0
      : notes.filter((n) => canSeeNote(n) && n.user_id !== userId && noteTime(n) > notesLastSeen).length;

  function markNotesSeen() {
    if (!userId) return;
    const now = Date.now();
    window.localStorage.setItem(notesSeenKey(userId), String(now));
    setNotesLastSeen(now);
  }

  function switchTab(tab: 'attendance' | 'roles' | 'notes') {
    if (tab === 'notes' && activeTab !== 'notes') {
      // Bu ziyarette, en son görülmeden sonra gelen notlar parlatılır.
      setNotesHighlightSince(notesLastSeen ?? Date.now());
      markNotesSeen();
    } else if (tab !== 'notes' && activeTab === 'notes') {
      // Sekmedeyken canlı gelen notlar da görülmüş sayılır.
      markNotesSeen();
    }
    setActiveTab(tab);
  }

  const canSeeAttendanceTab =
    seesAllTeams ||
    currentRole === 'director_1' ||
    currentRole === 'reji' ||
    currentRole === 'team_1';
  const canTakeAttendance = canSeeAttendanceTab && !isBoard;

  // Takvim kaydı, oturum gibi başlığından ekibi anlaşılan içerikler: ekipsizse herkese,
  // ekipliyse sadece o ekibe (Yönetici ve Yönetim Kurulu hepsini görür).
  function isVisibleToMyTeam(...texts: Array<string | null | undefined>): boolean {
    if (seesAllTeams) return true;
    const bucket = getTeamFromTexts(...texts);
    return !bucket || bucket === myTeamBucket;
  }
  const visibleSchedules = schedules.filter((s) => isVisibleToMyTeam(s.title, s.location));
  const visibleSessions = sessions.filter((s) => isVisibleToMyTeam(s.title));

  // 2. Ekip prova katılım onayı
  function isTeam2Schedule(s: ScheduleRow): boolean {
    return getTeamFromTexts(s.title, s.location) === '2';
  }
  const showTeam2Rsvp = isVisibleToMyTeam('2. Ekip');
  const canRsvp = myTeamBucket === '2';
  const canSendRsvpPush = isDirector || currentRole === 'director_2';
  const team2Members = allProfiles.filter((p) => getMemberTeam(p.id, p.role, assignments) === '2');
  // Başlamasının üzerinden 3 saatten az geçmiş en yakın iki 2. Ekip provası
  const team2Upcoming =
    nowMs === 0
      ? []
      : schedules
          .filter((s) => isTeam2Schedule(s) && new Date(s.starts_at).getTime() >= nowMs - 3 * 60 * 60 * 1000)
          .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())
          .slice(0, 2);
  // 1. Ekip üyesinin kendi devam durumu (toplu raporla aynı kural: ilk yoklamasından itibaren).
  const showMyAttendance = currentRole === 'team_1';
  const myAttendance =
    showMyAttendance && userId
      ? buildAttendanceReport(visibleSessions, myLogs, [], [userId]).rows[0] ?? null
      : null;
  // Yeni atamanın ekibi: Yönetici formdan seçer, ekip yönetmeni kendi ekibine ekler.
  const effectiveAssignTeam: '1' | '2' | null = isDirector ? assignTeam : myTeamBucket;
  // Ekip yönetmenleri sadece kendi ekiplerindeki üyelere rol atayabilir. Yönetici, seçtiği
  // ekibin üyelerini ve ekibi belli olmayan kişileri görür.
  const assignableProfiles = isDirector
    ? allProfiles.filter((p) => {
        const b = getTeamBucket(p.role);
        return !b || b === assignTeam;
      })
    : allProfiles.filter((p) => getTeamBucket(p.role) === myTeamBucket);

  // Atanan kişi yönetmen mi, reji mi, oyuncu mu? Kişinin rolü (1./2. Ekip Yönetmeni, Reji)
  // veya atamanın başlığı ("Yönetmen", "Reji") belirler.
  function getStaffKind(a: AssignmentRow): 'director' | 'reji' | null {
    const role = allProfiles.find((pr) => pr.id === a.user_id)?.role;
    const t = (a.title || '').toLocaleLowerCase('tr');
    if (role === 'director_1' || role === 'director_2' || t.includes('yönetmen') || t.includes('yonetmen'))
      return 'director';
    if (role === 'reji' || t.includes('reji')) return 'reji';
    return null;
  }

  // Atamanın ekibi: kayıtlı ekip; yoksa başlık, oyun adı veya atanan kişinin rolünden tahmin.
  function getAssignmentTeam(a: AssignmentRow): '1' | '2' | null {
    const memberProf = allProfiles.find((pr) => pr.id === a.user_id);
    return (
      getTeamBucket(a.team) ||
      getTeamBucket(a.title) ||
      getTeamBucket(a.production_name) ||
      getTeamBucket(memberProf?.role)
    );
  }
  const assignMemberId = assignableProfiles.some((p) => p.id === selectedMemberId)
    ? selectedMemberId
    : assignableProfiles[0]?.id || '';

  useEffect(() => {
    if (!canSeeAttendanceTab && activeTab === 'attendance') {
      setActiveTab('roles');
    }
  }, [canSeeAttendanceTab, activeTab]);

  useEffect(() => {
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker
      .register('/sw.js')
      .then(async (reg) => {
        const sub = await reg.pushManager.getSubscription();
        if (sub) setPushEnabled(true);
      })
      .catch(() => {});
  }, []);

  // Bu telefonda bildirim zaten açıksa aboneliği giriş yapan üyeye bağla; başka bir üyeden
  // kalan abonelik yüzünden bildirim yanlış ekibe gitmesin.
  useEffect(() => {
    if (!userId || typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.ready
      .then(async (reg) => {
        const sub = await reg.pushManager?.getSubscription();
        if (sub) await savePushSubscription(sub);
      })
      .catch((err) => console.error('Bildirim aboneliği güncellenemedi', err));
  }, [userId]);

  const loadAppData = useCallback(async (uid: string) => {
    setNotesLastSeen((prev) => prev ?? readNotesLastSeen(uid));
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

    const { data: att } = await supabase
      .from('attendance_logs')
      .select('*')
      .order('marked_at', { ascending: false });
    if (att) setLogs(att as AttendanceRow[]);

    const { data: mine } = await supabase
      .from('attendance_logs')
      .select('session_id, user_id, status, student_no, full_name')
      .eq('user_id', uid);
    if (mine) setMyLogs(mine as ReportLog[]);

    // 2. Ekip katılım onayları (tablo henüz yoksa sessizce boş kalır).
    const { data: rsvpRows } = await supabase.from('rehearsal_rsvps').select('*');
    if (rsvpRows) setRsvps(rsvpRows as RsvpRow[]);

    const { data: assigns } = await supabase
      .from('assignments')
      .select('*, profiles(full_name)')
      .order('created_at', { ascending: false });
    if (assigns) setAssignments(assigns as unknown as AssignmentRow[]);

    const { data: scheds } = await supabase
      .from('rehearsal_schedules')
      .select('*')
      .order('starts_at', { ascending: true });
    if (scheds) setSchedules(scheds as ScheduleRow[]);

      const { data: noteRows } = await supabase
        .from('rehearsal_notes')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(250);
      if (noteRows) setNotes(noteRows as NoteRow[]);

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

  async function handleCreateSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (!canManageSchedule || !schedTitle.trim() || !schedStartsAt || !userId || savingSchedule) return;

    setSavingSchedule(true);
    setFeedback(null);

    const isoStart = new Date(schedStartsAt).toISOString();
    const { data, error } = await supabase
      .from('rehearsal_schedules')
      .insert({
        title: schedTitle.trim(),
        location: schedLocation.trim() || null,
        starts_at: isoStart,
        reminder_sent: false,
        created_by: userId,
      })
      .select('*')
      .single();

    setSavingSchedule(false);

    if (error) {
      setFeedback({ type: 'error', text: 'Hatalı — Prova takvime eklenemedi: ' + error.message });
      return;
    }

    if (data) {
      setSchedules((prev) => [...prev, data as ScheduleRow]);
    }
    setSchedTitle('');
    setSchedLocation('');
    setSchedStartsAt('');
    setFeedback({
      type: 'success',
      text: 'Başarılı — Prova takvime eklendi. Saatine 1 saat kala otomatik bildirim gidecek.',
    });
    // 2. Ekip provasıysa ekibe hemen katılım onayı bildirimi gönder.
    if (data && canSendRsvpPush && isTeam2Schedule(data as ScheduleRow)) {
      await sendRsvpPush((data as ScheduleRow).id, true);
    }
    await loadAppData(userId);
  }

  async function setMyRsvp(scheduleId: string, status: 'coming' | 'not_coming', fromNotification = false) {
    if (!userId) return;
    const { data, error } = await supabase
      .from('rehearsal_rsvps')
      .upsert(
        {
          schedule_id: scheduleId,
          user_id: userId,
          full_name: profile?.full_name?.trim() || 'Üye',
          status,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'schedule_id,user_id' }
      )
      .select('*')
      .single();
    if (error) {
      setFeedback({ type: 'error', text: 'Hatalı — Katılım kaydedilemedi: ' + error.message });
      return;
    }
    setRsvps((prev) => [
      ...prev.filter((r) => !(r.schedule_id === scheduleId && r.user_id === userId)),
      data as RsvpRow,
    ]);
    setFeedback({
      type: 'success',
      text: fromNotification
        ? 'Başarılı — Provaya geleceğin kaydedildi. Fikrin değişirse aşağıdan "Gelemeyeceğim"e basabilirsin.'
        : status === 'coming'
          ? 'Başarılı — Provaya geleceğin kaydedildi.'
          : 'Başarılı — Provaya gelemeyeceğin kaydedildi.',
    });
  }

  async function sendRsvpPush(scheduleId: string, silent = false) {
    if (!canSendRsvpPush || sendingRsvpPushId) return;
    setSendingRsvpPushId(scheduleId);
    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token;
      const res = await fetch('/api/push/team2-rsvp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
        body: JSON.stringify({ scheduleId }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload?.ok) throw new Error(payload?.error || 'Bildirim gönderilemedi.');
      if (!payload.sent) {
        const reason = !payload.members
          ? "2. Ekip'te kayıtlı üye bulunamadı. Üyelerin rolünü veya ekip atamasını kontrol et."
          : payload.failed
            ? `${payload.failed} cihaza gönderim başarısız oldu.`
            : `2. Ekip'teki ${payload.members} üyeden hiçbirinin bildirimi açık değil. Uygulamada "Bildirimleri Aç"a basmaları gerekiyor.`;
        throw new Error((silent ? 'Prova takvime eklendi, ama: ' : '') + reason);
      }
      setFeedback({
        type: 'success',
        text: silent
          ? `Başarılı — Prova takvime eklendi ve 2. Ekip'e katılım bildirimi gönderildi (${payload.sent ?? 0} cihaz).`
          : `Başarılı — 2. Ekip'e katılım bildirimi gönderildi (${payload.sent ?? 0} cihaz).`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: 'Hatalı — Katılım bildirimi gönderilemedi: ' + (err instanceof Error ? err.message : String(err)),
      });
    } finally {
      setSendingRsvpPushId(null);
    }
  }

  async function handleDeleteSchedule(id: string) {
    if (!canManageSchedule || !userId) return;
    await supabase.from('rehearsal_schedules').delete().eq('id', id);
    setSchedules((prev) => prev.filter((item) => item.id !== id));
  }

  function addNotePhotos(files: FileList | null) {
    const added = Array.from(files || []).map((file) => ({
      id: Math.random().toString(36).slice(2),
      file,
      preview: URL.createObjectURL(file),
    }));
    setNotePhotos((prev) => [...prev, ...added]);
  }

  function removeNotePhoto(photo: NotePhoto) {
    URL.revokeObjectURL(photo.preview);
    setNotePhotos((prev) => prev.filter((p) => p.id !== photo.id));
  }

  function clearNotePhotos() {
    notePhotos.forEach((p) => URL.revokeObjectURL(p.preview));
    setNotePhotos([]);
  }

  /** Fotoğrafları seçilme sırasıyla yükler. Biri yüklenemezse yüklenenleri siler ve hata verir. */
  async function uploadNotePhotos(photos: NotePhoto[]): Promise<string[]> {
    setUploadedPhotoCount(0);
    if (photos.length > 1) {
      const { error } = await supabase.from('rehearsal_notes').select('image_urls').limit(1);
      if (error) {
        throw new Error(
          /image_urls/.test(error.message)
            ? "Birden fazla fotoğraf için Supabase'de supabase/rehearsal_notes_images.sql dosyasını çalıştır."
            : error.message
        );
      }
    }
    const bucket = supabase.storage.from('note-images');
    const paths: string[] = [];
    for (const { file } of photos) {
      const ext = file.name.split('.').pop() || 'jpg';
      const filePath = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error } = await bucket.upload(filePath, file, { upsert: false });
      if (error) {
        if (paths.length > 0) await bucket.remove(paths);
        throw new Error(`"${file.name}" yüklenemedi: ${error.message}`);
      }
      paths.push(filePath);
      setUploadedPhotoCount(paths.length);
    }
    return paths.map((path) => bucket.getPublicUrl(path).data.publicUrl);
  }

  async function handleCreateNote(e: React.FormEvent) {
    e.preventDefault();
    if (!canAddNotes || !userId || !noteText.trim() || savingNote) return;
    setSavingNote(true);
    setFeedback(null);
    const targetSessionId = noteSessionId || visibleSessions[0]?.id || null;
    const authorDisplay =
      profile?.full_name?.trim() ||
      allProfiles.find((p) => p.id === userId)?.full_name?.trim() ||
      'Üye';
    let imageUrls: string[] = [];
    try {
      imageUrls = await uploadNotePhotos(notePhotos);
    } catch (err) {
      setSavingNote(false);
      setFeedback({
        type: 'error',
        text: 'Hatalı – Not kaydedilmedi: ' + (err instanceof Error ? err.message : String(err)),
      });
      return;
    }
    const noteTeam = isDirector ? directorNoteTeam : myTeamBucket;
    const assignedTeamLabel =
      noteTeam === '1'
        ? '1. Ekip'
        : noteTeam === '2'
          ? '2. Ekip'
          : noteTeam === 'all'
            ? ALL_TEAMS_LABEL
            : (profile?.role || null);
    const { data, error } = await supabase
      .from('rehearsal_notes')
      .insert({
        ...(assignedTeamLabel ? { team: assignedTeamLabel } : {}),
        ...(imageUrls.length > 0 ? { image_url: imageUrls[0] } : {}),
        ...(imageUrls.length > 1 ? { image_urls: imageUrls } : {}),
        session_id: targetSessionId,
        user_id: userId,
        author_name: authorDisplay,
        scene_ref: noteSceneRef.trim() || null,
        note_text: noteText.trim(),
      })
      .select('*')
      .single();
    setSavingNote(false);
    if (error) {
      setFeedback({ type: 'error', text: 'Hatalı – Not kaydedilemedi: ' + error.message });
      return;
    }
    if (data) {
      setNotes((prev) => [data as NoteRow, ...prev]);
    }
    setNoteText('');
    clearNotePhotos();
    setNoteSceneRef('');
    setFeedback({ type: 'success', text: 'Başarılı – Prova notu kaydedildi.' });
  }

  async function handleDeleteNote(note: NoteRow) {
    if (!userId || deletingNoteId) return;
    const hasPhotos = !!note.image_url || !!note.image_urls?.length;
    if (hasPhotos && !window.confirm('Bu not ve fotoğrafları kalıcı olarak silinsin mi?')) return;
    setDeletingNoteId(note.id);
    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token;
      const res = await fetch('/api/notes/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || ''}` },
        body: JSON.stringify({ noteId: note.id }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload?.ok) throw new Error(payload?.error || 'Sunucuya ulaşılamadı.');
      setNotes((prev) => prev.filter((n) => n.id !== note.id));
      if (!payload.photosDeleted) {
        setFeedback({ type: 'error', text: 'Not silindi, ama fotoğrafları depodan silinemedi.' });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: 'Hatalı – Not silinemedi: ' + (err instanceof Error ? err.message : String(err)),
      });
    } finally {
      setDeletingNoteId(null);
    }
  }

  async function handleCreateSession(e: React.FormEvent) {
    e.preventDefault();
    if (!canManageAttendance || !newTitle.trim() || !userId || creatingSession) return;

    setCreatingSession(true);
    setFeedback(null);

    const sessionTitle = newTitle.trim();
    const today = new Date().toISOString().slice(0, 10);
    const joinCode = generateSixDigitCode();
    const expiresAt =
      durationMinutes > 0
        ? new Date(Date.now() + durationMinutes * 60 * 1000).toISOString()
        : null;

    const { data, error } = await supabase
      .from('rehearsal_sessions')
      .insert({
        title: sessionTitle,
        session_date: today,
        status: 'open',
        created_by: userId,
        join_code: joinCode,
        expires_at: expiresAt,
      })
      .select('*')
      .single();

    setCreatingSession(false);

    if (error) {
      setFeedback({ type: 'error', text: 'Hatalı İşlem — Yoklama açılamadı: ' + error.message });
      return;
    }

    if (data) {
      setSessions((prev) => [data as SessionRow, ...prev]);
    }
    setNewTitle('');

    await triggerInstantPush(
      'Yeni Prova Yoklaması Açıldı!',
      `${sessionTitle} yoklaması başladı. Uygulamaya girip yoklamanı verebilirsin.`,
      getTeamBucket(sessionTitle) || '1'
    );

    setFeedback({
      type: 'success',
      text: `Başarılı — Yoklama açıldı ve üyelere bildirim gönderildi. 6 Haneli Kod: ${joinCode}`,
    });
    await loadAppData(userId);
  }

  function getEntryForm(sessionId: string): EntryFormState {
    return (
      entryMap[sessionId] ?? {
        code: '',
        studentNo: '',
        fullName: '',
        note: '',
      }
    );
  }

  function updateEntryForm(sessionId: string, patch: Partial<EntryFormState>) {
    setEntryMap((prev) => {
      const current = prev[sessionId] ?? {
        code: '',
        studentNo: '',
        fullName: '',
        note: '',
      };
      return {
        ...prev,
        [sessionId]: { ...current, ...patch },
      };
    });
  }

  async function handleSaveStudentEntry(e: React.FormEvent, session: SessionRow) {
    e.preventDefault();
    if (!canTakeAttendance || !userId || savingSessionId) return;

    const isExpired =
      session.expires_at && new Date(session.expires_at).getTime() <= Date.now();
    if (session.status !== 'open' || isExpired) {
      setFeedback({
        type: 'error',
        text: 'Hatalı — Bu yoklamanın süresi dolmuş veya oturum kapatılmış.',
      });
      return;
    }

    const form = getEntryForm(session.id);
    const cleanCode = normalizeCode(form.code);
    const expectedCode = normalizeCode(session.join_code);
    const cleanNo = normalizeStudentNo(form.studentNo);
    const cleanName = form.fullName.trim();
    const cleanNote = form.note.trim();

    if (cleanNo.length !== 9) {
      setFeedback({
        type: 'error',
        text: `Hatalı — Öğrenci numarası 9 haneli sayı olmalıdır (Girilen: ${cleanNo.length} hane).`,
      });
      return;
    }

    if (!cleanName) {
      setFeedback({
        type: 'error',
        text: 'Hatalı — İsim soyisim zorunludur.',
      });
      return;
    }

    const isCodeValid = cleanCode.length === 6 && !!expectedCode && cleanCode === expectedCode;

    setSavingSessionId(session.id);
    setFeedback(null);

    if (!isCodeValid) {
      const { data: badRow } = await supabase
        .from('attendance_logs')
        .insert({
          session_id: session.id,
          user_id: userId,
          student_no: cleanNo,
          full_name: cleanName,
          status: 'invalid_code',
          excuse: cleanNote
            ? `${cleanNote} (Hatalı Kod: ${cleanCode || '-'})`
            : `Hatalı Kod: ${cleanCode || '-'}`,
          marked_at: new Date().toISOString(),
        })
        .select('*')
        .single();

      setSavingSessionId(null);

      if (badRow) {
        setLogs((prev) => [badRow as AttendanceRow, ...prev]);
      }

      setFeedback({
        type: 'error',
        text: `Hatalı — Girilen 6 haneli kod (${cleanCode || '-'}) geçersiz. Kodu kontrol edip tekrar deneyebilirsin.`,
      });
      await loadAppData(userId);
      return;
    }

      const alreadyExists = logs.some(
        (item) =>
          item.session_id === session.id &&
          item.status !== 'invalid_code' &&
          Boolean(userId) &&
          item.user_id === userId
      );
      if (alreadyExists) {
        setSavingSessionId(null);
        setFeedback({
          type: 'error',
          text: 'Hatalı – Bu oturum için zaten yoklama aldın.',
        });
        return;
      }

      const res = await fetch('/api/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: session.id,
          user_id: userId,
          student_no: cleanNo,
          full_name: cleanName,
          status: 'present',
          excuse: cleanNote || null,
          marked_at: new Date().toISOString(),
        }),
      });
      const payload = await res.json().catch(() => ({}));
      setSavingSessionId(null);

      if (!res.ok || !payload?.ok) {
        setFeedback({
          type: 'error',
          text: payload?.error || 'Kayıt eklenemedi.',
        });
        return;
      }

      const data = payload.row as AttendanceRow;
    if (data) {
      setLogs((prev) => [data as AttendanceRow, ...prev]);
    }

    setEntryMap((prev) => ({
      ...prev,
      [session.id]: {
        code: '',
        studentNo: '',
        fullName: '',
        note: '',
      },
    }));
    setFeedback({
      type: 'success',
      text: `Başarılı — ${cleanNo} - ${cleanName} yoklamaya kaydedildi.`,
    });
    await loadAppData(userId);
  }

  async function toggleSessionStatus(session: SessionRow) {
    if (!canManageAttendance || !userId || busySessionId) return;
    setBusySessionId(session.id);
    setFeedback(null);

    const nextStatus = session.status === 'open' ? 'closed' : 'open';
    const nextCode = normalizeCode(session.join_code) || generateSixDigitCode();
    const patch: Partial<SessionRow> = {
      status: nextStatus,
      join_code: nextCode,
    };

    if (nextStatus === 'open' && durationMinutes > 0) {
      patch.expires_at = new Date(Date.now() + durationMinutes * 60 * 1000).toISOString();
    }

    const { error } = await supabase
      .from('rehearsal_sessions')
      .update(patch)
      .eq('id', session.id);

    setBusySessionId(null);

    if (error) {
      setFeedback({ type: 'error', text: 'Hatalı İşlem — Durum güncellenemedi: ' + error.message });
      return;
    }

    if (nextStatus === 'open') {
      await triggerInstantPush(
        'Prova Yoklaması Tekrar Açıldı!',
        `${session.title} yoklaması tekrar aktif.`,
        getTeamBucket(session.title) || '1'
      );
    }

    setSessions((prev) =>
      prev.map((s) => (s.id === session.id ? { ...s, ...patch } : s))
    );
    setFeedback({
      type: 'success',
      text: `Başarılı — Yoklama ${nextStatus === 'open' ? 'açıldı' : 'kapatıldı'}.`,
    });
    await loadAppData(userId);
  }

  async function handleDeleteSession(sessionId: string) {
    if (!canAdminAttendance || !userId || busySessionId) return;
    setBusySessionId(sessionId);
    setFeedback(null);

    await supabase.from('attendance_logs').delete().eq('session_id', sessionId);
    const { error } = await supabase.from('rehearsal_sessions').delete().eq('id', sessionId);

    setBusySessionId(null);

    if (error) {
      setFeedback({ type: 'error', text: 'Hatalı İşlem — Yoklama silinemedi: ' + error.message });
      return;
    }

    setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    setLogs((prev) => prev.filter((l) => l.session_id !== sessionId));
    setFeedback({ type: 'success', text: 'Başarılı — Yoklama oturumu silindi.' });
    await loadAppData(userId);
  }

  function handleExportToExcel(session: SessionRow, sessionLogs: AttendanceRow[]) {
    if (!canAdminAttendance) return;

    const validLogs = sessionLogs.filter((l) => l.status !== 'invalid_code');
    if (validLogs.length === 0) {
      setFeedback({
        type: 'error',
        text: 'Hatalı — Dışa aktarılacak başarılı yoklama kaydı bulunmuyor.',
      });
      return;
    }

    const uniqueStudentCount = new Set(
      validLogs.map((l) => (l.student_no ? l.student_no.trim() : l.id))
    ).size;
    const notedCount = validLogs.filter((l) => l.excuse && l.excuse.trim() !== '').length;

    const rowsHtml = validLogs
      .map((l) => {
        const displayName =
          l.full_name || allProfiles.find((p) => p.id === l.user_id)?.full_name || 'Üye';
        const formattedTime = l.marked_at
          ? new Date(l.marked_at).toLocaleString('tr-TR')
          : '';

        return `
          <tr>
            <td style="mso-number-format:'\\@';">${escapeHtml(l.student_no ?? '')}</td>
            <td style="mso-number-format:'\\@';">${escapeHtml(displayName)}</td>
            <td style="mso-number-format:'\\@';">${escapeHtml(l.excuse ?? '')}</td>
            <td style="mso-number-format:'\\@';">${escapeHtml(formattedTime)}</td>
          </tr>
        `;
      })
      .join('');

    const summaryRowsHtml = `
      <tr>
        <td colspan="2" style="background:#f9fafb;font-weight:bold;">Toplam Başarılı Kayıt</td>
        <td colspan="2" style="background:#f9fafb;font-weight:bold;">${validLogs.length} kişi (Benzersiz Kişi: ${uniqueStudentCount})</td>
      </tr>
      <tr>
        <td colspan="2" style="background:#f9fafb;font-weight:bold;">Not / Mazeret Girilen</td>
        <td colspan="2" style="background:#f9fafb;font-weight:bold;">${notedCount} kişi</td>
      </tr>
    `;

    const htmlContent = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office"
            xmlns:x="urn:schemas-microsoft-com:office:excel"
            xmlns="http://www.w3.org/TR/REC-html40">
        <head>
          <meta http-equiv="content-type" content="application/vnd.ms-excel; charset=utf-8" />
          <meta charset="utf-8" />
        </head>
        <body>
          <table border="1">
            <thead>
              <tr>
                <th style="background:#f3f4f6;font-weight:bold;">Öğrenci No</th>
                <th style="background:#f3f4f6;font-weight:bold;">Adı Soyadı</th>
                <th style="background:#f3f4f6;font-weight:bold;">Not / Mazeret</th>
                <th style="background:#f3f4f6;font-weight:bold;">Kayıt Zamanı</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
            <tfoot>
              ${summaryRowsHtml}
            </tfoot>
          </table>
        </body>
      </html>
    `;

    const blob = new Blob(['\uFEFF' + htmlContent], {
      type: 'application/vnd.ms-excel;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);

    const safeTitle =
      session.title
        .toLowerCase()
        .replace(/[^a-z0-9ğüşıöç]+/gi, '_')
        .replace(/^_+|_+$/g, '') || 'yoklama';
    const fileName = `${safeTitle}_${session.session_date || 'liste'}.xls`;

    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', fileName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setFeedback({
      type: 'success',
      text: `Başarılı — "${fileName}" Excel dosyası indirildi (${validLogs.length} kayıt).`,
    });
  }

  async function handleExportAttendanceReport() {
    if (!canExportReport || exportingReport) return;
    setExportingReport(true);
    setFeedback(null);
    try {
      // Supabase tek sorguda en fazla 1000 satır döndürür; tüm kayıtları sayfa sayfa çek.
      const allLogs: AttendanceRow[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from('attendance_logs')
          .select('*')
          .order('marked_at', { ascending: true })
          .range(from, from + 999);
        if (error) throw new Error(error.message);
        allLogs.push(...((data || []) as AttendanceRow[]));
        if (!data || data.length < 1000) break;
      }

      if (visibleSessions.length === 0) {
        setFeedback({ type: 'error', text: 'Hatalı — Rapora eklenecek yoklama oturumu bulunmuyor.' });
        return;
      }

      // Yoklama vermesi beklenen kişiler: 1. Ekip üyeleri (yoklama 1. Ekip için alınıyor).
      const expectedUserIds = allProfiles
        .filter((p) => normalizeRole(p.role) === 'team_1')
        .map((p) => p.id);
      const report = buildAttendanceReport(visibleSessions, allLogs, allProfiles, expectedUserIds);
      const html = buildAttendanceReportHtml(report, new Date());

      const blob = new Blob(['﻿' + html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const fileName = `prova_devam_raporu_${new Date().toISOString().slice(0, 10)}.xls`;
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', fileName);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      setFeedback({
        type: 'success',
        text: `Başarılı — "${fileName}" indirildi (${report.sessions.length} yoklama, ${report.rows.length} kişi).`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: 'Hatalı — Devam raporu hazırlanamadı: ' + (err instanceof Error ? err.message : String(err)),
      });
    } finally {
      setExportingReport(false);
    }
  }

  // Bildirime dokunarak gelen (/?rsvp=<prova>) 2. Ekip üyesinin katılımını otomatik onayla.
  useEffect(() => {
    if (!userId || !profile || rsvpParamHandled.current) return;
    const scheduleId = new URLSearchParams(window.location.search).get('rsvp');
    if (!scheduleId) return;
    rsvpParamHandled.current = true;
    window.history.replaceState(null, '', window.location.pathname);
    if (myTeamBucket !== '2') return;
    void setMyRsvp(scheduleId, 'coming', true);
    window.setTimeout(() => {
      document.getElementById('team2-rsvp-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 300);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, profile, myTeamBucket]);

  // Telefonda (özellikle ana ekrana eklenmiş uygulamada) arka plana alınan sayfanın canlı
  // bağlantısı kesilir ve geri dönüldüğünde sayfa yenilenmez; o arada gelen notlar kaçar.
  // Uygulama ön plana her geldiğinde ve açıkken dakikada bir verileri yeniden çek.
  useEffect(() => {
    if (!userId) return;
    let lastRefresh = Date.now();
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastRefresh < 5000) return;
      lastRefresh = Date.now();
      loadAppData(userId);
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    window.addEventListener('online', refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener('online', refresh);
      window.clearInterval(timer);
    };
  }, [userId, loadAppData]);

  useEffect(() => {
      if (!userId) return;
  
      const channel = supabase
        .channel('tiyatro-realtime-sync')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'rehearsal_sessions' },
          () => loadAppData(userId)
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'attendance_logs' },
          () => loadAppData(userId)
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'assignments' },
          () => loadAppData(userId)
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'rehearsal_schedules' },
          () => loadAppData(userId)
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'profiles' },
          () => loadAppData(userId)
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'rehearsal_notes' },
          () => loadAppData(userId)
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'rehearsal_rsvps' },
          () => loadAppData(userId)
        )
        .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, loadAppData]);
  useEffect(() => {
    if (!userId || nowMs === 0) return;
    const expiredOpenSessions = sessions.filter(
      (s) => s.status === 'open' && s.expires_at && new Date(s.expires_at).getTime() <= nowMs
    );
    if (expiredOpenSessions.length === 0) return;

    expiredOpenSessions.forEach(async (s) => {
      setSessions((prev) =>
        prev.map((item) => (item.id === s.id ? { ...item, status: 'closed' } : item))
      );
      await supabase
        .from('rehearsal_sessions')
        .update({ status: 'closed' })
        .eq('id', s.id);
    });
  }, [sessions, nowMs, userId]);

  async function handleEnableNotifications() {
    if (!userId || enablingPush) return;

    if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator)) {
      setFeedback({
        type: 'error',
        text: 'Hatalı — Bu tarayıcı bildirimleri desteklemiyor. iOS için önce Ana Ekrana Ekle yapmalısın.',
      });
      return;
    }

    const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    if (!vapidPublicKey) {
      setFeedback({
        type: 'error',
        text: 'Hatalı — VAPID anahtarı ayarlanmamış.',
      });
      return;
    }

    setEnablingPush(true);
    setFeedback(null);

    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setFeedback({
          type: 'error',
          text: 'Bildirim izni verilmedi. Tarayıcı veya telefon ayarlarından izin verebilirsin.',
        });
        setEnablingPush(false);
        return;
      }

      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();

      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        });
      }

      await savePushSubscription(subscription);

      setPushEnabled(true);
      setFeedback({
        type: 'success',
        text: 'Başarılı — Uygulama bildirimleri bu cihaz için aktif edildi!',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          'Hatalı — Bildirimler açılamadı: ' +
          (err instanceof Error ? err.message : 'Bilinmeyen hata'),
      });
    } finally {
      setEnablingPush(false);
    }
  }

  async function triggerInstantPush(title: string, body: string, team: Team) {
    try {
      await fetch('/api/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Başlığında "2. Ekip" geçen yoklama 2. Ekip'e, diğerleri 1. Ekip'e bildirilir.
        body: JSON.stringify({ title, body, url: '/', team }),
      });
    } catch {
      // Sessiz geç
    }
  }

  async function handleAuth(e: React.FormEvent) {
    e.preventDefault();
    setAuthMessage('');
    setSubmitting(true);

    try {
      if (isRegister) {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: fullName.trim() },
            // Onay bağlantısı localhost yerine sitenin kendi adresine dönsün.
            emailRedirectTo: window.location.origin,
          },
        });
        if (error) {
          setAuthMessage(translateAuthError(error.message));
        } else if (data.session) {
          // Supabase'de e-posta onayı kapalıysa kullanıcı doğrudan giriş yapmış olur.
          setAuthMessage('');
        } else {
          setAuthMessage(
            'Kayıt oluşturuldu! E-posta adresine gelen onay bağlantısına tıkladıktan sonra giriş yapabilirsin. (Gelen kutunu ve spam klasörünü kontrol et.)'
          );
          setIsRegister(false);
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) {
          setAuthMessage(translateAuthError(error.message));
        }
      }
    } catch (err) {
      console.error(err);
      setAuthMessage('İşlem sırasında hata oluştu.');
    } finally {
      setSubmitting(false);
    }
  }
  async function handleDeleteLog(logId: string) {
    if (!canAdminAttendance || !userId) return;
    const { error } = await supabase.from('attendance_logs').delete().eq('id', logId);
    if (error) {
      setFeedback({ type: 'error', text: 'Hatalı — Kayıt silinemedi: ' + error.message });
      return;
    }
    setLogs((prev) => prev.filter((l) => l.id !== logId));
    await loadAppData(userId);
  }

  async function handleAddAssignment(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage || !roleTitle.trim() || !assignMemberId || !userId) return;

    const baseRow = {
      production_name: prodName.trim() || 'Genel',
      category,
      title: roleTitle.trim(),
      user_id: assignMemberId,
    };
    const teamLabel = effectiveAssignTeam ? `${effectiveAssignTeam}. Ekip` : null;
    let { data, error } = await supabase
      .from('assignments')
      .insert({ ...baseRow, team: teamLabel })
      .select('*, profiles(full_name)')
      .single();

    // team sütunu Supabase'de henüz yoksa ekipsiz kaydet (supabase/assignments_team.sql).
    let teamColumnMissing = false;
    if (error && /team/i.test(error.message) && /column|schema cache/i.test(error.message)) {
      teamColumnMissing = true;
      ({ data, error } = await supabase
        .from('assignments')
        .insert(baseRow)
        .select('*, profiles(full_name)')
        .single());
    }

    if (error) {
      setFeedback({ type: 'error', text: 'Hatalı — Atama eklenemedi: ' + error.message });
      return;
        }

    if (data) {
      setAssignments((prev) => [data as unknown as AssignmentRow, ...prev]);
    }
    setRoleTitle('');
    if (teamColumnMissing) {
      setFeedback({
        type: 'error',
        text: "Atama eklendi ama ekip bilgisi kaydedilemedi: Supabase'de assignments tablosunda team sütunu yok (supabase/assignments_team.sql dosyasını çalıştır).",
      });
    }
    await loadAppData(userId);

  }

  async function handleDeleteAssignment(assignmentId: string) {
    if (!canManage || !userId) return;
    if (!window.confirm('Bu atama, kostüm listesi ve notlarıyla birlikte silinsin mi?')) return;
    const { error } = await supabase.from('assignments').delete().eq('id', assignmentId);
    if (error) {
      setFeedback({ type: 'error', text: 'Hatalı — Atama silinemedi: ' + error.message });
      return;
    }
    setAssignments((prev) => prev.filter((a) => a.id !== assignmentId));
    setSelectedAssignmentId(null);
    setFeedback({ type: 'success', text: 'Başarılı — Atama silindi.' });
  }

  // Oyunu siler: kullanıcının gördüğü (kendi ekibine ait) tüm atamaları kaldırır.
  async function handleDeleteProduction(prod: string, assignmentIds: string[]) {
    if (!canManage || !userId || assignmentIds.length === 0) return;
    if (
      !window.confirm(
        `"${prod}" oyunu ve altındaki ${assignmentIds.length} atama (kostüm listeleri ve notlarıyla) kalıcı olarak silinsin mi?`
      )
    )
      return;
    const { error } = await supabase.from('assignments').delete().in('id', assignmentIds);
    if (error) {
      setFeedback({ type: 'error', text: 'Hatalı — Oyun silinemedi: ' + error.message });
      return;
    }
    setAssignments((prev) => prev.filter((a) => !assignmentIds.includes(a.id)));
    setSelectedAssignmentId(null);
    setFeedback({ type: 'success', text: `Başarılı — "${prod}" silindi.` });
  }

  // Oyunun altına oyuncu eklemek için üstteki formu o oyunla doldurur.
  function startAddToProduction(prod: string, team: '1' | '2' | null) {
    setProdName(prod);
    if (team) setAssignTeam(team);
    setCategory('cast');
    const input = document.getElementById('assignment-role-input') as HTMLInputElement | null;
    input?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    input?.focus();
  }
  if (!userId) {
    return (
      <main className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-zinc-900 border border-red-900/50 rounded-2xl p-6 space-y-5 shadow-xl shadow-red-950/20">
          <div className="flex items-center gap-3.5">
            <img
              src="/logo.png"
              alt="İYTE OYUNCULARI MOBİL Logo"
              className="w-12 h-12 rounded-full object-cover bg-white border border-red-800/70 shrink-0"
            />
            <div>
              <p className="text-xs uppercase tracking-wider text-rose-400 font-semibold">
                İYTE OYUNCULARI MOBİL
              </p>
              <h1 className="text-xl font-bold mt-0.5">
                {isRegister ? 'Üye Kaydı' : 'Giriş Yap'}
              </h1>
            </div>
          </div>

          <form onSubmit={handleAuth} className="space-y-3">
            {isRegister && (
              <input
                type="text"
                placeholder="Ad Soyad"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                className="w-full rounded-xl bg-zinc-800 border border-zinc-700 px-4 py-2.5 text-sm outline-none focus:border-red-500"
              />
            )}
            <input
              type="email"
              placeholder="E-posta adresi"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full rounded-xl bg-zinc-800 border border-zinc-700 px-4 py-2.5 text-sm outline-none focus:border-red-500"
            />
            <input
              type="password"
              placeholder="Şifre (en az 6 karakter)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full rounded-xl bg-zinc-800 border border-zinc-700 px-4 py-2.5 text-sm outline-none focus:border-red-500"
            />
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-semibold py-2.5 text-sm transition"
            >
              {submitting ? 'İşleniyor...' : isRegister ? 'Kayıt Ol' : 'Giriş Yap'}
            </button>
          </form>

          {authMessage && (
            <p className="text-xs text-rose-200 bg-red-950/60 border border-red-800/60 rounded-xl p-3">
              {authMessage}
            </p>
          )}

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

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 pb-12">
      <header className="border-b border-red-950/70 bg-zinc-900/80 sticky top-0 z-10 backdrop-blur">
        <div className="max-w-4xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/logo.png"
              alt="İYTE OYUNCULARI MOBİL Logo"
              className="w-10 h-10 rounded-full object-cover bg-white border border-red-800/70 shrink-0"
            />
            <div>
              <h1 className="font-bold text-base sm:text-lg leading-tight">
                İYTE OYUNCULARI MOBİL
              </h1>
              <p className="text-xs text-zinc-400">
                {profile?.full_name || 'Üye'} ·{' '}
                <span
                  className={
                    canManage || isBoard || currentRole === 'reji'
                      ? 'text-rose-400 font-medium'
                      : currentRole === 'team_1'
                      ? 'text-emerald-400 font-medium'
                      : 'text-zinc-300 font-medium'
                  }
                >
                  {getRoleLabel(profile?.role)}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleEnableNotifications}
              disabled={enablingPush}
              className={`text-xs px-3 py-1.5 rounded-lg font-medium border transition ${
                pushEnabled
                  ? 'bg-emerald-950/60 border-emerald-600/50 text-emerald-300'
                  : 'bg-red-600/20 border-red-500/50 text-rose-300 hover:bg-red-600/30'
              }`}
            >
              {enablingPush
                ? 'Açılıyor...'
                : pushEnabled
                ? 'Bildirimler Açık'
                : 'Bildirimleri Aç'}
            </button>
            <button
              onClick={() => supabase.auth.signOut()}
              className="text-xs px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
            >
              Çıkış
            </button>
          </div>
        </div>

        <div className="max-w-4xl mx-auto px-4 flex gap-2 pb-3">
          {canSeeAttendanceTab && (
            <button
              onClick={() => switchTab('attendance')}
              className={`px-4 py-2 rounded-xl text-sm font-medium transition ${
                activeTab === 'attendance'
                  ? 'bg-red-600 text-white'
                  : 'bg-zinc-800/80 text-zinc-300 hover:bg-zinc-800'
              }`}
            >
              Yoklama
            </button>
          )}
          <button
            onClick={() => switchTab('roles')}
            className={`px-4 py-2 rounded-xl text-sm font-medium transition ${
              activeTab === 'roles'
                ? 'bg-red-600 text-white'
                : 'bg-zinc-800/80 text-zinc-300 hover:bg-zinc-800'
            }`}
          >
            Roller ve Ekipler
          </button>
            <button
              type="button"
              onClick={() => switchTab('notes')}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition ${
                activeTab === 'notes'
                  ? 'bg-red-600 text-white'
                  : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
              }`}
            >
              Prova Notları
              {activeTab !== 'notes' && unseenNoteCount > 0 && (
                <span className="ml-1.5 inline-flex min-w-5 h-5 items-center justify-center rounded-full bg-amber-400 px-1.5 text-[10px] font-bold text-zinc-950">
                  {unseenNoteCount}
                </span>
              )}
            </button>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-4 pt-6 space-y-6">
        {feedback && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs flex items-center justify-between border ${
              feedback.type === 'success'
                ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-300'
                : 'bg-rose-950/60 border-rose-500/50 text-rose-300'
            }`}
          >
            <span className="font-medium">{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-zinc-300 hover:text-white ml-3"
            >
              Kapat
            </button>
          </div>
        )}

        {showMyAttendance && (
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 space-y-3">
            <h2 className="font-bold text-sm text-zinc-200">Prova Devam Durumun</h2>
            {myAttendance ? (
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl bg-emerald-950/40 border border-emerald-600/40 px-3 py-2.5 text-center">
                  <p className="text-2xl font-bold text-emerald-300">{myAttendance.attended}</p>
                  <p className="text-[11px] text-emerald-200/80">Geldiğin prova</p>
                </div>
                <div className="rounded-xl bg-rose-950/40 border border-rose-600/40 px-3 py-2.5 text-center">
                  <p className="text-2xl font-bold text-rose-300">{myAttendance.absences}</p>
                  <p className="text-[11px] text-rose-200/80">Gelmediğin prova</p>
                </div>
                <div className="rounded-xl bg-zinc-950/70 border border-zinc-800 px-3 py-2.5 text-center">
                  <p className="text-2xl font-bold text-zinc-100">
                    %{Math.round((myAttendance.attended / Math.max(1, myAttendance.attended + myAttendance.absences)) * 100)}
                  </p>
                  <p className="text-[11px] text-zinc-400">Devam oranı</p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-zinc-400">Henüz geçerli bir yoklama kaydın yok.</p>
            )}
            <p className="text-[11px] text-zinc-500">İlk yoklamandan itibaren alınan tüm yoklamalar sayılır.</p>
          </div>
        )}

        {showTeam2Rsvp && (team2Upcoming.length > 0 || canSendRsvpPush) && (
          <div id="team2-rsvp-card" className="bg-zinc-900 border border-sky-500/30 rounded-2xl p-4 space-y-3">
            <h2 className="font-bold text-sm text-sky-200">2. Ekip Prova Katılımı</h2>
            {team2Upcoming.length === 0 ? (
              <p className="text-xs text-zinc-400">
                Yaklaşan 2. Ekip provası yok. Takvime adında &quot;2. Ekip&quot; geçen bir prova ekleyince ekibe katılım bildirimi otomatik gider.
              </p>
            ) : (
              team2Upcoming.map((sch) => {
                const list = rsvps.filter((r) => r.schedule_id === sch.id);
                const coming = list.filter((r) => r.status === 'coming');
                const notComing = list.filter((r) => r.status === 'not_coming');
                const responded = new Set(list.map((r) => r.user_id));
                const pending = team2Members.filter((p) => !responded.has(p.id));
                const mine = list.find((r) => r.user_id === userId)?.status;
                const nameOf = (r: RsvpRow) =>
                  allProfiles.find((p) => p.id === r.user_id)?.full_name || r.full_name || 'Üye';
                return (
                  <div key={sch.id} className="rounded-xl bg-zinc-950/70 border border-zinc-800 p-3 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-sm text-zinc-100">{cleanScheduleTitle(sch.title)}</p>
                        <p className="text-xs text-zinc-400">
                          {new Date(sch.starts_at).toLocaleString('tr-TR', {
                            weekday: 'long',
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </p>
                      </div>
                      {canSendRsvpPush && (
                        <button
                          type="button"
                          onClick={() => sendRsvpPush(sch.id)}
                          disabled={sendingRsvpPushId !== null}
                          className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                        >
                          {sendingRsvpPushId === sch.id ? 'Gönderiliyor...' : 'Katılım Bildirimi Gönder'}
                        </button>
                      )}
                    </div>
                    {canRsvp && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setMyRsvp(sch.id, 'coming')}
                          aria-pressed={mine === 'coming'}
                          className={`flex-1 rounded-xl border px-3 py-2 text-sm font-semibold transition ${
                            mine === 'coming'
                              ? 'border-emerald-400 bg-emerald-500 text-zinc-950'
                              : 'border-emerald-600/50 bg-emerald-950/30 text-emerald-300 hover:bg-emerald-900/40'
                          }`}
                        >
                          ✓ Geleceğim
                        </button>
                        <button
                          type="button"
                          onClick={() => setMyRsvp(sch.id, 'not_coming')}
                          aria-pressed={mine === 'not_coming'}
                          className={`flex-1 rounded-xl border px-3 py-2 text-sm font-semibold transition ${
                            mine === 'not_coming'
                              ? 'border-rose-400 bg-rose-500 text-zinc-950'
                              : 'border-rose-600/50 bg-rose-950/30 text-rose-300 hover:bg-rose-900/40'
                          }`}
                        >
                          ✕ Gelemeyeceğim
                        </button>
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                      <div className="rounded-lg border border-emerald-600/40 bg-emerald-950/30 p-2.5 space-y-1">
                        <p className="font-bold text-emerald-300">Gelecek ({coming.length})</p>
                        {coming.length === 0 ? (
                          <p className="text-zinc-500">—</p>
                        ) : (
                          coming.map((r) => (
                            <p key={r.id} className="text-zinc-100">{nameOf(r)}{r.user_id === userId ? ' (Sen)' : ''}</p>
                          ))
                        )}
                      </div>
                      <div className="rounded-lg border border-rose-600/40 bg-rose-950/30 p-2.5 space-y-1">
                        <p className="font-bold text-rose-300">Gelemeyecek ({notComing.length})</p>
                        {notComing.length === 0 ? (
                          <p className="text-zinc-500">—</p>
                        ) : (
                          notComing.map((r) => (
                            <p key={r.id} className="text-zinc-100">{nameOf(r)}{r.user_id === userId ? ' (Sen)' : ''}</p>
                          ))
                        )}
                      </div>
                      <div className="rounded-lg border border-zinc-700 bg-zinc-900/70 p-2.5 space-y-1">
                        <p className="font-bold text-zinc-300">Yanıt vermedi ({pending.length})</p>
                        {pending.length === 0 ? (
                          <p className="text-zinc-500">—</p>
                        ) : (
                          pending.map((p) => (
                            <p key={p.id} className="text-zinc-400">{p.full_name}{p.id === userId ? ' (Sen)' : ''}</p>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-sm text-zinc-200">
              Yaklaşan Prova Takvimi (1 Saat Kala Otomatik Bildirim)
            </h2>
          </div>

            <div className="rounded-xl bg-zinc-950/70 border border-zinc-800 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-200">Haftalık Otomatik Bildirim Takvimi (1 Saat Kala)</span>
                <span className="text-[11px] text-zinc-400">Europe/Istanbul</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {isVisibleToMyTeam('1. Ekip') && (
                <div className="rounded-lg bg-zinc-900/90 border border-zinc-800 px-3 py-2">
                  <p className="font-semibold text-amber-300">1. Ekip Oyuncuları</p>
                  <p className="text-zinc-300">Her Pazartesi & Perşembe · Prova <span className="font-mono">17:30</span></p>
                  <p className="text-[11px] text-emerald-400">Otomatik bildirim: <span className="font-mono">16:30</span> (1 saat kala)</p>
                </div>
                )}
                {isVisibleToMyTeam('2. Ekip') && (
                <div className="rounded-lg bg-zinc-900/90 border border-zinc-800 px-3 py-2">
                  <p className="font-semibold text-sky-300">2. Ekip Oyuncuları</p>
                  <p className="text-zinc-300">Her Salı & Cuma · Prova <span className="font-mono">18:00</span></p>
                  <p className="text-[11px] text-emerald-400">Otomatik bildirim: <span className="font-mono">17:00</span> (1 saat kala)</p>
                </div>
                )}
              </div>
              {canManageSchedule && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {isVisibleToMyTeam('1. Ekip') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSchedTitle('1. Ekip Oyuncuları Provası');
                      setSchedLocation('1. Ekip Oyuncuları · Pzt/Per 17:30');
                    }}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25"
                  >
                    + 1. Ekip (17:30) Formu Doldur
                  </button>
                  )}
                  {isVisibleToMyTeam('2. Ekip') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSchedTitle('2. Ekip Oyuncuları Provası');
                      setSchedLocation('2. Ekip Oyuncuları · Sal/Cum 18:00');
                    }}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/30 hover:bg-sky-500/25"
                  >
                    + 2. Ekip (18:00) Formu Doldur
                  </button>
                  )}
                </div>
              )}
            </div>

          {canManageSchedule && (
            <form
              onSubmit={handleCreateSchedule}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-1"
            >
              <input
                type="text"
                placeholder="Prova adı (örn. Genel Akış)"
                value={schedTitle}
                onChange={(e) => setSchedTitle(e.target.value)}
                required
                className="rounded-xl bg-zinc-800 border border-zinc-700 px-3.5 py-2 text-xs outline-none focus:border-red-500"
              />
              <input
                type="text"
                placeholder="Yer / Sahne (opsiyonel)"
                value={schedLocation}
                onChange={(e) => setSchedLocation(e.target.value)}
                className="rounded-xl bg-zinc-800 border border-zinc-700 px-3.5 py-2 text-xs outline-none focus:border-red-500"
              />
              <input
                type="datetime-local"
                value={schedStartsAt}
                onChange={(e) => setSchedStartsAt(e.target.value)}
                required
                className="rounded-xl bg-zinc-800 border border-zinc-700 px-3.5 py-2 text-xs outline-none focus:border-red-500"
              />
              <button
                type="submit"
                disabled={savingSchedule}
                className="rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-semibold px-4 py-2 text-xs transition"
              >
                {savingSchedule ? 'Ekleniyor...' : 'Takvime Ekle'}
              </button>
            </form>
          )}

          {visibleSchedules.length === 0 ? (
            <p className="text-xs text-zinc-400">Planlanmış yaklaşan prova bulunmuyor.</p>
          ) : (
            <ul className="space-y-1.5">
              {visibleSchedules.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-zinc-800/60 border border-zinc-800 px-3.5 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-zinc-100">{cleanScheduleTitle(item.title)}</span>
                    {item.location && <span className="text-zinc-400">· {item.location}</span>}
                    <span className="font-mono text-rose-300 bg-red-950/60 border border-red-800/60 px-2 py-0.5 rounded-md">
                      {new Date(item.starts_at).toLocaleString('tr-TR', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    {item.reminder_sent && (
                      <span className="text-emerald-400 text-[11px]">✓ Bildirim Gönderildi</span>
                    )}
                  </div>
                  {canManageSchedule && (
                    <button
                      type="button"
                      onClick={() => handleDeleteSchedule(item.id)}
                      className="text-rose-400 hover:text-rose-300 text-xs"
                    >
                      Sil
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {activeTab === 'attendance' && canSeeAttendanceTab && (
          <>
            {canManageAttendance && (
              <form
                onSubmit={handleCreateSession}
                className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 flex flex-col sm:flex-row gap-3"
              >
                <input
                  type="text"
                  placeholder="Yeni yoklama başlığı (örn. 1. Perde Okuma Provası)"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="flex-1 rounded-xl bg-zinc-800 border border-zinc-700 px-4 py-2.5 text-sm outline-none focus:border-red-500"
                />
                <div className="flex items-center gap-2 bg-zinc-800 border border-zinc-700 rounded-xl px-3 py-2 text-xs">
                  <span className="text-zinc-400 whitespace-nowrap">Süre (dk):</span>
                  <input
                    type="number"
                    min={0}
                    max={240}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Math.max(0, Number(e.target.value)))}
                    className="w-14 bg-transparent text-zinc-100 font-semibold outline-none text-right"
                  />
                </div>
                <button
                  type="submit"
                  disabled={creatingSession}
                  className="rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-semibold px-5 py-2.5 text-sm whitespace-nowrap"
                >
                  {creatingSession ? 'Açılıyor...' : 'Yoklamayı Aç'}
                </button>
              </form>
            )}

            {canExportReport && (
              <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <h2 className="font-bold text-sm text-zinc-200">Toplu Devam Raporu</h2>
                  <p className="text-xs text-zinc-400">
                    Tüm yoklamalar tek dosyada: kim hangi provaya geldi, toplam katılım ve devamsızlık sayısı.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportAttendanceReport}
                  disabled={exportingReport}
                  className="rounded-xl bg-sky-500/20 text-sky-300 hover:bg-sky-500/30 border border-sky-500/40 disabled:opacity-50 font-semibold px-4 py-2 text-xs whitespace-nowrap"
                >
                  {exportingReport ? 'Hazırlanıyor...' : 'Devam Raporunu İndir'}
                </button>
              </div>
            )}

            {visibleSessions.length === 0 ? (
              <div className="bg-zinc-900/60 border border-zinc-800 rounded-2xl p-8 text-center text-sm text-zinc-400">
                Henüz açılmış bir yoklama oturumu bulunmuyor.
              </div>
            ) : (
              <div className="space-y-4">
                {visibleSessions.map((s) => {
                  const sessionLogs = logs.filter((l) => l.session_id === s.id);
                  const validSessionCount = sessionLogs.filter(
                    (l) => l.status !== 'invalid_code'
                  ).length;
                  const isOpen = s.status === 'open';
                  const remaining = formatRemaining(s.expires_at, nowMs);
                  const entryForm = getEntryForm(s.id);
                  const isBusy = busySessionId === s.id;
                  const sessionCodeDisplay = normalizeCode(s.join_code);

                  return (
                    <div
                      key={s.id}
                      className={`rounded-2xl border p-5 space-y-4 ${
                        isOpen
                          ? 'bg-zinc-900 border-red-500/50'
                          : 'bg-zinc-900/60 border-zinc-800'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-xs px-2.5 py-0.5 rounded-full font-medium ${
                                isOpen
                                  ? 'bg-red-600/20 text-rose-300 border border-red-500/40'
                                  : 'bg-zinc-800 text-zinc-400'
                              }`}
                            >
                              {isOpen ? 'Yoklama Açık' : 'Kapalı'}
                            </span>
                            <span className="text-xs text-zinc-400">{s.session_date}</span>
                            {isOpen && remaining && (
                              <span className="text-xs font-mono text-rose-300 bg-red-950/60 border border-red-800/60 px-2 py-0.5 rounded-md">
                                Kalan Süre: {remaining}
                              </span>
                            )}
                            {canViewAttendanceDetails && (
                              <span className="text-xs font-mono text-sky-300 bg-sky-500/10 border border-sky-500/30 px-2.5 py-0.5 rounded-md">
                                Kod: {sessionCodeDisplay || 'Yok'}
                              </span>
                            )}
                          </div>
                          <h2 className="text-lg font-bold mt-1">{s.title}</h2>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {canViewAttendanceDetails && (
                            <div className="text-right text-xs mr-1">
                              <p className="text-emerald-400 font-semibold">
                                Başarılı Kayıt: {validSessionCount}
                              </p>
                            </div>
                          )}

                          {canManageAttendance && (
                            <>
                              {canAdminAttendance && !isOpen && (
                                <button
                                  type="button"
                                  onClick={() => handleExportToExcel(s, sessionLogs)}
                                  className="px-3 py-2 rounded-xl text-xs font-semibold bg-sky-500/20 text-sky-300 hover:bg-sky-500/30 border border-sky-500/40"
                                >
                                  Excel&apos;e Aktar
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => toggleSessionStatus(s)}
                                className={`px-3 py-2 rounded-xl text-xs font-semibold ${
                                  isOpen
                                    ? 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700 border border-zinc-700'
                                    : 'bg-red-600/20 text-rose-300 hover:bg-red-600/30 border border-red-500/40'
                                }`}
                              >
                                {isOpen ? 'Kapat' : 'Tekrar Aç'}
                              </button>
                              {canAdminAttendance && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDeleteSession(s.id)}
                                className="px-3 py-2 rounded-xl text-xs font-semibold bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 border border-rose-500/40"
                              >
                                Sil
                              </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      {isOpen && canTakeAttendance && (
                        <form
                          onSubmit={(e) => handleSaveStudentEntry(e, s)}
                          className="pt-3 border-t border-zinc-800 grid grid-cols-1 sm:grid-cols-5 gap-2.5"
                        >
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            placeholder="6 Haneli Kod"
                            value={entryForm.code}
                            onChange={(e) =>
                              updateEntryForm(s.id, {
                                code: normalizeCode(e.target.value).slice(0, 6),
                              })
                            }
                            required
                            className="rounded-xl bg-zinc-800 border border-zinc-700 px-3.5 py-2 text-sm font-mono tracking-widest outline-none focus:border-red-500"
                          />
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={9}
                            placeholder="Öğrenci No (9 hane)"
                            value={entryForm.studentNo}
                            onChange={(e) =>
                              updateEntryForm(s.id, {
                                studentNo: normalizeStudentNo(e.target.value),
                              })
                            }
                            required
                            className="rounded-xl bg-zinc-800 border border-zinc-700 px-3.5 py-2 text-sm font-mono outline-none focus:border-red-500"
                          />
                          <input
                            type="text"
                            placeholder="İsim Soyisim"
                            value={entryForm.fullName}
                            onChange={(e) =>
                              updateEntryForm(s.id, { fullName: e.target.value })
                            }
                            required
                            className="rounded-xl bg-zinc-800 border border-zinc-700 px-3.5 py-2 text-sm outline-none focus:border-red-500"
                          />
                          <input
                            type="text"
                            placeholder="Not / Mazeret (opsiyonel)"
                            value={entryForm.note}
                            onChange={(e) =>
                              updateEntryForm(s.id, { note: e.target.value })
                            }
                            className="rounded-xl bg-zinc-800 border border-zinc-700 px-3.5 py-2 text-sm outline-none focus:border-red-500"
                          />
                          <button
                            type="submit"
                            disabled={savingSessionId === s.id}
                            className="rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-semibold px-4 py-2 text-sm transition"
                          >
                            {savingSessionId === s.id ? 'Kaydediliyor...' : 'Kaydet'}
                          </button>
                        </form>
                      )}

                      {canViewAttendanceDetails && sessionLogs.length > 0 && (
                        <div className="pt-3 border-t border-zinc-800/80 space-y-2">
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-medium text-zinc-400">
                              Yoklama Kayıtları ({sessionLogs.length}):
                            </p>
                            {canAdminAttendance && isOpen && validSessionCount > 0 && (
                              <button
                                type="button"
                                onClick={() => handleExportToExcel(s, sessionLogs)}
                                className="text-xs text-sky-400 hover:text-sky-300 underline"
                              >
                                Şimdi Excel&apos;e Aktar
                              </button>
                            )}
                          </div>
                          <ul className="space-y-1.5">
                            {sessionLogs.map((l) => {
                              const displayName =
                                l.full_name ||
                                allProfiles.find((p) => p.id === l.user_id)?.full_name ||
                                'Üye';
                              const isInvalidCode = l.status === 'invalid_code';

                              return (
                                <li
                                  key={l.id}
                                  className={`flex items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-xs border ${
                                    isInvalidCode
                                      ? 'bg-rose-950/30 border-rose-500/40'
                                      : 'bg-zinc-800/70 border-zinc-800'
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span
                                      className={`px-2 py-0.5 rounded-md font-semibold ${
                                        isInvalidCode
                                          ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                                          : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                      }`}
                                    >
                                      {isInvalidCode ? 'Hatalı' : 'Başarılı'}
                                    </span>
                                    <span className="font-mono text-rose-300 bg-red-950/60 border border-red-800/60 px-2 py-0.5 rounded-md">
                                      {l.student_no || 'No Yok'}
                                    </span>
              <span className="font-mono text-[11px] text-zinc-400 bg-zinc-900/80 border border-zinc-700/70 px-2 py-0.5 rounded-md">
                IP: {l.ip_address || 'Yok'}
              </span>
                                    <span className="font-semibold text-zinc-100">
                                      {displayName}
                                    </span>
                                    {l.excuse && (
                                      <span className="text-zinc-400">· {l.excuse}</span>
                                    )}
                                  </div>

                                  {canAdminAttendance && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteLog(l.id)}
                                    className="text-rose-400 hover:text-rose-300 text-xs px-2 py-0.5"
                                  >
                                    Sil
                                  </button>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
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
            {canManage && (
              <form
                onSubmit={handleAddAssignment}
                className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 flex flex-wrap gap-3 [&>*]:min-w-[9rem] [&>*]:flex-1"
              >
                {isDirector ? (
                  <select
                    value={assignTeam}
                    onChange={(e) => setAssignTeam(e.target.value as '1' | '2')}
                    aria-label="Oyunun ekibi"
                    className="rounded-xl bg-zinc-800 border border-zinc-700 px-3.5 py-2 text-sm font-semibold outline-none focus:border-red-500"
                  >
                    <option value="1">1. Ekip</option>
                    <option value="2">2. Ekip</option>
                  </select>
                ) : (
                  myTeamBucket && (
                    <span className="flex items-center justify-center rounded-xl border border-zinc-700 bg-zinc-800/60 px-3.5 py-2 text-sm font-semibold text-zinc-200">
                      {myTeamBucket}. Ekip
                    </span>
                  )
                )}
                <input
                  type="text"
                  placeholder="Oyun / Proje (örn. Hamlet)"
                  value={prodName}
                  onChange={(e) => setProdName(e.target.value)}
                  className="rounded-xl bg-zinc-800 border border-zinc-700 px-3.5 py-2 text-sm outline-none focus:border-red-500"
                />
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as 'cast' | 'crew')}
                  className="rounded-xl bg-zinc-800 border border-zinc-700 px-3.5 py-2 text-sm outline-none focus:border-red-500"
                >
                  <option value="cast">Oyuncu / Rol</option>
                  <option value="crew">Teknik / Ekip</option>
                </select>
                <input
                  type="text"
                  id="assignment-role-input"
                  placeholder="Karakter veya Ekip adı"
                  value={roleTitle}
                  onChange={(e) => setRoleTitle(e.target.value)}
                  required
                  className="rounded-xl bg-zinc-800 border border-zinc-700 px-3.5 py-2 text-sm outline-none focus:border-red-500"
                />
                <div className="flex gap-2">
                  <select
                    value={assignMemberId}
                    onChange={(e) => setSelectedMemberId(e.target.value)}
                    className="flex-1 rounded-xl bg-zinc-800 border border-zinc-700 px-3 py-2 text-sm outline-none focus:border-red-500"
                  >
                    {assignableProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.full_name} ({getRoleLabel(p.role)})
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="rounded-xl bg-red-600 hover:bg-red-500 text-white font-semibold px-4 py-2 text-sm"
                  >
                    Ekle
                  </button>
                </div>
              </form>
            )}

            {(() => {
              const visibleAssignments = assignments.filter((a) => {
                if (seesAllTeams) return true;
                if (!myTeamBucket) return false;
                return getAssignmentTeam(a) === myTeamBucket;
              });
              const productions = Array.from(
                new Set(visibleAssignments.map((a) => a.production_name?.trim() || 'Genel Oyun'))
              );
              if (productions.length === 0) {
                return (
                  <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5">
                    <p className="text-xs text-zinc-400">
                      {seesAllTeams
                        ? 'Henüz atama yapılmamış.'
                        : myTeamBucket
                          ? `${myTeamBucket}. Ekip için henüz oyun ataması yapılmamış.`
                          : 'Ekibin henüz belirlenmemiş. Oyun ve kadroyu görebilmek için yönetmenin seni bir ekibe ataması gerekiyor.'}
                    </p>
                  </div>
                );
              }
              return (
                <div className="space-y-5">
                  {productions.map((prod) => {
                    const prodItems = visibleAssignments.filter(
                      (a) => (a.production_name?.trim() || 'Genel Oyun') === prod
                    );
                    const prodTeams = Array.from(
                      new Set(prodItems.map((a) => getAssignmentTeam(a)).filter((t): t is '1' | '2' => !!t))
                    );
                    const prodTeam = prodTeams.length === 1 ? prodTeams[0] : null;
                    return (
                      <div key={prod} className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="font-bold text-base text-zinc-100">{prod}</h2>
                            {seesAllTeams && (
                              <span
                                className={`text-xs px-2.5 py-1 rounded-full border font-semibold ${
                                  prodTeam === '1'
                                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                                    : prodTeam === '2'
                                      ? 'bg-sky-500/15 text-sky-300 border-sky-500/40'
                                      : 'bg-zinc-800 text-zinc-400 border-zinc-700'
                                }`}
                              >
                                {prodTeam
                                  ? `${prodTeam}. Ekip`
                                  : prodTeams.length > 1
                                    ? '1. ve 2. Ekip'
                                    : 'Ekip belirtilmemiş'}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {!seesAllTeams && myTeamBucket && (
                              <span className="text-xs px-2.5 py-1 rounded-full bg-red-600/15 text-red-300 border border-red-500/30">
                                {myTeamBucket}. Ekip Kadrosu
                              </span>
                            )}
                            {canManage && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => startAddToProduction(prod, prodTeam)}
                                  className="text-xs px-2.5 py-1 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 hover:bg-zinc-700"
                                >
                                  + Oyuncu Ekle
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteProduction(prod, prodItems.map((a) => a.id))}
                                  className="text-xs px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 hover:bg-rose-500/25"
                                >
                                  Oyunu Sil
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {(['cast', 'crew'] as const).map((cat) => {
                            const items = prodItems.filter((a) => a.category === cat);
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
                          const isOpen = selectedAssignmentId === item.id;
                          const memberName = item.profiles?.full_name || 'Üye';
                          const staffKind = getStaffKind(item);
                          const kindStyle =
                            staffKind === 'director'
                              ? 'bg-violet-500/15 border-violet-400/60 hover:border-violet-300 shadow-[0_0_14px_rgba(167,139,250,0.25)]'
                              : staffKind === 'reji'
                                ? 'bg-cyan-500/15 border-cyan-400/60 hover:border-cyan-300 shadow-[0_0_14px_rgba(34,211,238,0.25)]'
                                : isMine
                                  ? 'bg-red-600/10 border-red-500/40 hover:border-red-400/70'
                                  : 'bg-zinc-800/60 border-zinc-800 hover:border-zinc-600';
                          const kindBadge =
                            staffKind === 'director'
                              ? { label: 'Yönetmen', cls: 'bg-violet-400 text-zinc-950' }
                              : staffKind === 'reji'
                                ? { label: 'Reji', cls: 'bg-cyan-400 text-zinc-950' }
                                : item.category === 'cast'
                                  ? { label: 'Oyuncu', cls: 'bg-zinc-700 text-zinc-100' }
                                  : { label: 'Teknik', cls: 'bg-zinc-700 text-zinc-100' };
                          return (
                            <li key={item.id}>
                              <button
                                type="button"
                                onClick={() => setSelectedAssignmentId(isOpen ? null : item.id)}
                                aria-expanded={isOpen}
                                className={`w-full flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 border text-sm text-left transition ${kindStyle} ${
                                  isOpen ? 'ring-1 ring-zinc-500' : ''
                                }`}
                              >
                                <div>
                                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                                    {item.title}
                                    <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${kindBadge.cls}`}>
                                      {kindBadge.label}
                                    </span>
                                  </p>
                                  <p className="text-xs text-zinc-400">{item.production_name}</p>
                                </div>
                                <span className="flex items-center gap-2 text-xs font-medium text-zinc-200">
                                  {memberName}
                                  {isMine ? ' (Sen)' : ''}
                                  <span className="text-zinc-500">{isOpen ? '▲' : '▼'}</span>
                                </span>
                              </button>
                              {isOpen && userId && (
                                <AssignmentDetail
                                  assignmentId={item.id}
                                  roleTitle={item.title}
                                  productionName={item.production_name?.trim() || 'Genel Oyun'}
                                  category={item.category}
                                  memberName={memberName}
                                  userId={userId}
                                  authorName={profile?.full_name?.trim() || 'Üye'}
                                  canEdit={isMine || canManage || currentRole === 'reji'}
                                  canModerate={canManage || currentRole === 'reji'}
                                  canDeleteAssignment={canManage}
                                  showDetails={!staffKind}
                                  onDeleteAssignment={() => handleDeleteAssignment(item.id)}
                                />
                              )}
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
                    );
                  })}
                </div>
              );
            })()}
          </div>
        )}

        {activeTab === 'notes' && (
          <div className="space-y-5">
            {canAddNotes && (
            <form
              onSubmit={handleCreateNote}
              className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-base text-zinc-100">Yeni Prova Notu Ekle</h2>
                {!isDirector && myTeamBucket && (
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    {myTeamBucket}. Ekip Notu Olarak Kaydedilir
                  </span>
                )}
              </div>
              {isDirector && (
                <div className="space-y-1.5">
                  <span className="block text-xs text-zinc-400">Bu not hangi ekip için?</span>
                  <div className="flex flex-wrap gap-2">
                    {([
                      { value: '1', label: '1. Ekip' },
                      { value: '2', label: '2. Ekip' },
                      { value: 'all', label: 'Her İki Ekip' },
                    ] as const).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setDirectorNoteTeam(opt.value)}
                        aria-pressed={directorNoteTeam === opt.value}
                        className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition ${
                          directorNoteTeam === opt.value
                            ? 'bg-red-600 border-red-500 text-white'
                            : 'bg-zinc-950/80 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  value={noteSessionId}
                  onChange={(e) => setNoteSessionId(e.target.value)}
                  className="rounded-xl bg-zinc-950/80 border border-zinc-800 px-3.5 py-2 text-sm text-zinc-200 outline-none focus:border-red-500"
                >
                  <option value="">Genel / Son Oturum</option>
                  {visibleSessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} ({s.session_date})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Sahne / Bölüm (opsiyonel)"
                  value={noteSceneRef}
                  onChange={(e) => setNoteSceneRef(e.target.value)}
                  className="rounded-xl bg-zinc-950/80 border border-zinc-800 px-3.5 py-2 text-sm text-zinc-200 placeholder:text-zinc-500 outline-none focus:border-red-500"
                />
                <div className="sm:col-span-2 space-y-2">
                  <label htmlFor="note-photos" className="block text-xs text-zinc-400">
                    Fotoğraf Ekle (İsteğe Bağlı, birden fazla seçebilirsin)
                  </label>
                  <input
                    id="note-photos"
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={savingNote}
                    onChange={(e) => {
                      addNotePhotos(e.target.files);
                      // Aynı alandan tekrar seçince öncekilere eklensin.
                      e.target.value = '';
                    }}
                    className="block w-full text-xs text-zinc-300 file:mr-3 file:rounded-lg file:border-0 file:bg-zinc-800 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-zinc-100 hover:file:bg-zinc-700"
                  />
                  {notePhotos.length > 0 && (
                    <>
                      <p className="text-xs text-zinc-300">{notePhotos.length} fotoğraf seçildi</p>
                      <div className="flex flex-wrap gap-3">
                        {notePhotos.map((photo, i) => (
                          <div key={photo.id}>
                            <img
                              src={photo.preview}
                              alt={`Seçilen fotoğraf ${i + 1}`}
                              className="h-24 w-24 rounded-xl border border-zinc-700 object-cover"
                            />
                            <button
                              type="button"
                              onClick={() => removeNotePhoto(photo)}
                              disabled={savingNote}
                              className="mt-1 block w-full py-1 text-xs text-rose-400 hover:text-rose-300 disabled:opacity-50"
                            >
                              Kaldır
                            </button>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
                <textarea
                  rows={3}
                  placeholder="Prova notu yaz..."
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  required
                  className="sm:col-span-2 rounded-xl bg-zinc-950/80 border border-zinc-800 px-3.5 py-2 text-sm text-zinc-200 placeholder:text-zinc-500 outline-none focus:border-red-500"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingNote}
                  className="rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-semibold px-4 py-2 text-sm transition"
                >
                  {!savingNote
                    ? 'Notu Kaydet'
                    : uploadedPhotoCount < notePhotos.length
                      ? `Fotoğraf yükleniyor (${uploadedPhotoCount + 1}/${notePhotos.length})`
                      : 'Kaydediliyor...'}
                </button>
              </div>
            </form>
            )}

            <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-base text-zinc-100">Prova Sonrası Tüm Notlar</h3>
                    {!seesAllTeams && myTeamBucket && (
                      <span className="text-xs px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        Sadece {myTeamBucket}. Ekip Notları
                      </span>
                    )}
                  </div>
                  <p className="text-xs sm:text-sm text-zinc-400">Oturum, kişi veya anahtar kelimeyle süzerek tüm ekip notlarını okuyabilirsin.</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <select
                  value={noteFilterSessionId}
                  onChange={(e) => setNoteFilterSessionId(e.target.value)}
                  className="rounded-xl bg-zinc-950/80 border border-zinc-800 px-3.5 py-2 text-sm text-zinc-200"
                >
                  <option value="all">Tüm Oturumlar</option>
                  {visibleSessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} ({s.session_date})
                    </option>
                  ))}
                </select>
                <select
                  value={noteFilterAuthor}
                  onChange={(e) => setNoteFilterAuthor(e.target.value)}
                  className="rounded-xl bg-zinc-950/80 border border-zinc-800 px-3.5 py-2 text-sm text-zinc-200"
                >
                  <option value="all">Tüm Kişiler</option>
                  {Array.from(new Set(notes.filter(canSeeNote).map((n) => n.author_name))).map((author) => (
                    <option key={author} value={author}>
                      {author}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Not veya sahne ara..."
                  value={noteSearch}
                  onChange={(e) => setNoteSearch(e.target.value)}
                  className="rounded-xl bg-zinc-950/80 border border-zinc-800 px-3.5 py-2 text-sm text-zinc-200 placeholder:text-zinc-500"
                />
              </div>

              {(() => {
                const filteredNotes = notes.filter((n) => {
                  if (!canSeeNote(n)) return false;
                  if (noteFilterSessionId !== 'all' && n.session_id !== noteFilterSessionId) return false;
                  if (noteFilterAuthor !== 'all' && n.author_name !== noteFilterAuthor) return false;
                  if (noteSearch.trim()) {
                    const q = noteSearch.trim().toLowerCase();
                    const hay = `${n.author_name} ${n.scene_ref || ''} ${n.note_text}`.toLowerCase();
                    if (!hay.includes(q)) return false;
                  }
                  return true;
                });
                if (!seesAllTeams && !myTeamBucket) {
                  return <p className="text-sm text-zinc-400">Ekibin henüz belirlenmemiş. Notları görebilmek için yönetmenin seni bir ekibe ataması gerekiyor.</p>;
                }
                if (filteredNotes.length === 0) {
                  return <p className="text-sm text-zinc-400">Bu filtreye uygun prova notu bulunmuyor.</p>;
                }
                const groupDefs: Array<{ key: '1' | '2' | 'other'; title: string }> = [
                  { key: '1', title: '1. Ekip Notları' },
                  { key: '2', title: '2. Ekip Notları' },
                  { key: 'other', title: seesAllTeams ? 'Her İki Ekip / Ekipsiz Notlar' : 'Her İki Ekibe Notlar' },
                ];
                const groups = groupDefs
                  .map((g) => ({
                    ...g,
                    notesList: filteredNotes.filter((n) => {
                      const b = n.team === ALL_TEAMS_LABEL ? null : getNoteTeamBucket(n);
                      return g.key === 'other' ? !b : b === g.key;
                    }),
                  }))
                  .filter((g) => g.notesList.length > 0);

                return (
                  <div className="space-y-6">
                    {groups.map((grp) => (
                      <div key={grp.key} className="space-y-3">
                        <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
                          <h4 className="font-bold text-sm text-zinc-200">{grp.title}</h4>
                          <span className="text-xs text-zinc-400">{grp.notesList.length} not</span>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {grp.notesList.map((n) => {
                            const sessTitle = sessions.find((s) => s.id === n.session_id)?.title || 'Genel';
                            const imgUrls = n.image_urls?.length ? n.image_urls : n.image_url ? [n.image_url] : [];
                            return (
                              <article
                                key={n.id}
                                className={`rounded-2xl bg-zinc-950/90 border p-4 flex flex-col justify-between gap-3 transition ${
                                  isNewNote(n) ? 'note-new' : 'border-zinc-800 hover:border-zinc-700'
                                }`}
                              >
                                <div className="space-y-2.5">
                                  <div className="flex items-start justify-between gap-2 border-b border-zinc-800/80 pb-2.5">
                                    <div className="space-y-1">
                                      <div className="flex items-center gap-2 font-bold text-sm sm:text-base text-zinc-100">
                                        {n.author_name}
                                        {isNewNote(n) && (
                                          <span className="rounded-md bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-zinc-950">
                                            YENİ
                                          </span>
                                        )}
                                      </div>
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-[11px] px-2 py-0.5 rounded-md bg-zinc-800 border border-zinc-700 text-zinc-200">
                                          {sessTitle}
                                        </span>
                                        {n.scene_ref && (
                                          <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300">
                                            {n.scene_ref}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                    {(n.user_id === userId || canManage) && (
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteNote(n)}
                                        disabled={deletingNoteId !== null}
                                        className="text-rose-400 hover:text-rose-300 text-xs font-semibold shrink-0 disabled:opacity-50"
                                      >
                                        {deletingNoteId === n.id ? 'Siliniyor...' : 'Sil'}
                                      </button>
                                    )}
                                  </div>
                                  <p className="text-sm text-zinc-200 whitespace-pre-wrap break-words leading-relaxed">
                                    {n.note_text}
                                  </p>
                                  {imgUrls.length > 0 && (
                                    <div className={imgUrls.length > 1 ? 'grid grid-cols-3 gap-2 pt-1' : 'pt-1'}>
                                      {imgUrls.map((url, i) => (
                                        <a
                                          key={url}
                                          href={url}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="block overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900"
                                        >
                                          <img
                                            src={url}
                                            alt={`Prova notu görseli ${i + 1}`}
                                            loading="lazy"
                                            className={`w-full object-cover hover:opacity-95 transition ${
                                              imgUrls.length > 1 ? 'aspect-square' : 'max-h-64'
                                            }`}
                                          />
                                        </a>
                                      ))}
                                    </div>
                                  )}
                                </div>
                                <div className="text-[11px] text-zinc-500 pt-1 border-t border-zinc-900">
                                  {n.created_at ? new Date(n.created_at).toLocaleString('tr-TR') : ''}
                                </div>
                              </article>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
