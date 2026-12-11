// Toplu prova devam raporu: tüm yoklama oturumlarını kişi bazında birleştirir.
//
// Kural: Bir kişinin devamsızlığı, o kişinin İLK geçerli yoklamasından itibaren sayılır.
// İlk yoklamasından önceki oturumlar "başlamadı" olarak gösterilir ve hesaba katılmaz,
// böylece sonradan katılan üyeler önceki provalar için devamsız sayılmaz.

export type ReportSession = {
  id: string;
  title: string;
  session_date: string;
  created_at?: string | null;
};

export type ReportLog = {
  session_id: string;
  user_id: string;
  status: string;
  student_no: string | null;
  full_name: string | null;
};

export type ReportProfile = {
  id: string;
  full_name: string;
};

export type ReportCell = 'present' | 'absent' | 'not_started';

export type ReportRow = {
  userId: string;
  name: string;
  studentNo: string;
  firstSessionIndex: number;
  cells: ReportCell[];
  attended: number;
  absences: number;
};

export type ReportPerson = {
  userId: string;
  name: string;
  studentNo: string;
};

export type AttendanceReport = {
  sessions: ReportSession[];
  rows: ReportRow[];
  neverAttended: ReportPerson[];
};

function sessionTime(s: ReportSession): number {
  const t = new Date(s.created_at || s.session_date).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/**
 * @param expectedUserIds Yoklama vermesi beklenen kişiler (ör. 1. Ekip üyeleri). Hiç yoklama
 *   vermemiş olanlar raporun altında ayrıca listelenir.
 */
export function buildAttendanceReport(
  sessions: ReportSession[],
  logs: ReportLog[],
  profiles: ReportProfile[],
  expectedUserIds: string[]
): AttendanceReport {
  const ordered = [...sessions].sort((a, b) => sessionTime(a) - sessionTime(b));
  const indexById = new Map(ordered.map((s, i) => [s.id, i]));
  const profileName = new Map(profiles.map((p) => [p.id, p.full_name?.trim() || '']));

  const presentByUser = new Map<string, Set<number>>();
  const info = new Map<string, ReportPerson>();

  for (const l of logs) {
    const idx = indexById.get(l.session_id);
    if (idx === undefined || !l.user_id) continue;
    const prev = info.get(l.user_id);
    info.set(l.user_id, {
      userId: l.user_id,
      name: profileName.get(l.user_id) || l.full_name?.trim() || prev?.name || 'Üye',
      studentNo: l.student_no?.trim() || prev?.studentNo || '',
    });
    if (l.status === 'present') {
      if (!presentByUser.has(l.user_id)) presentByUser.set(l.user_id, new Set());
      presentByUser.get(l.user_id)!.add(idx);
    }
  }

  const rows: ReportRow[] = [];
  for (const [userId, present] of presentByUser) {
    const firstSessionIndex = Math.min(...present);
    const cells: ReportCell[] = ordered.map((_, i) =>
      i < firstSessionIndex ? 'not_started' : present.has(i) ? 'present' : 'absent'
    );
    const attended = present.size;
    const counted = ordered.length - firstSessionIndex;
    const person = info.get(userId)!;
    rows.push({ ...person, firstSessionIndex, cells, attended, absences: counted - attended });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name, 'tr'));

  const neverIds = new Set<string>(expectedUserIds);
  for (const id of info.keys()) neverIds.add(id);
  const neverAttended: ReportPerson[] = [...neverIds]
    .filter((id) => !presentByUser.has(id))
    .map(
      (id) =>
        info.get(id) || { userId: id, name: profileName.get(id) || 'Üye', studentNo: '' }
    )
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));

  return { sessions: ordered, rows, neverAttended };
}

function esc(val: string | number | null | undefined): string {
  const str = val === null || val === undefined ? '' : String(val);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatSessionLabel(s: ReportSession): string {
  const d = new Date(s.created_at || s.session_date);
  if (Number.isNaN(d.getTime())) return s.session_date || '';
  return d.toLocaleString('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const TEXT = "mso-number-format:'\\@';";
const TH = 'background:#f3f4f6;font-weight:bold;text-align:center;';
const CELL_STYLE: Record<ReportCell, string> = {
  present: 'background:#dcfce7;color:#166534;text-align:center;',
  absent: 'background:#fee2e2;color:#991b1b;text-align:center;',
  not_started: 'background:#f3f4f6;color:#9ca3af;text-align:center;',
};
const CELL_TEXT: Record<ReportCell, string> = {
  present: 'Geldi',
  absent: 'Gelmedi',
  not_started: '—',
};

/** Excel'in açabildiği HTML tablo (.xls) üretir. */
export function buildAttendanceReportHtml(report: AttendanceReport, generatedAt: Date): string {
  const { sessions, rows, neverAttended } = report;
  const totalCols = 3 + sessions.length + 3;

  const sessionHeaders = sessions
    .map(
      (s) =>
        `<th style="${TH}">${esc(formatSessionLabel(s))}<br/><span style="font-weight:normal;">${esc(s.title)}</span></th>`
    )
    .join('');

  const bodyRows = rows
    .map((r) => {
      const counted = r.attended + r.absences;
      const rate = counted > 0 ? Math.round((r.attended / counted) * 100) : 0;
      const cells = r.cells
        .map((c) => `<td style="${CELL_STYLE[c]}">${CELL_TEXT[c]}</td>`)
        .join('');
      return `<tr>
        <td style="${TEXT}">${esc(r.studentNo)}</td>
        <td style="${TEXT}">${esc(r.name)}</td>
        <td style="${TEXT}">${esc(formatSessionLabel(sessions[r.firstSessionIndex]))}</td>
        ${cells}
        <td style="text-align:center;font-weight:bold;">${r.attended}</td>
        <td style="text-align:center;font-weight:bold;color:#991b1b;">${r.absences}</td>
        <td style="text-align:center;">%${rate}</td>
      </tr>`;
    })
    .join('');

  const neverRows = neverAttended.length
    ? `<tr><td colspan="${totalCols}"></td></tr>
       <tr><td colspan="${totalCols}" style="background:#fef3c7;font-weight:bold;">Henüz hiç geçerli yoklama vermemiş kişiler (${neverAttended.length})</td></tr>
       ${neverAttended
         .map(
           (p) =>
             `<tr><td style="${TEXT}">${esc(p.studentNo)}</td><td style="${TEXT}">${esc(p.name)}</td><td colspan="${totalCols - 2}" style="color:#6b7280;">Hiç yoklama kaydı yok</td></tr>`
         )
         .join('')}`
    : '';

  const generated = generatedAt.toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' });

  return `
    <html xmlns:o="urn:schemas-microsoft-com:office:office"
          xmlns:x="urn:schemas-microsoft-com:office:excel"
          xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta http-equiv="content-type" content="application/vnd.ms-excel; charset=utf-8" />
        <meta charset="utf-8" />
      </head>
      <body>
        <table border="1">
          <tr><td colspan="${totalCols}" style="font-size:14pt;font-weight:bold;">Prova Devam Raporu</td></tr>
          <tr><td colspan="${totalCols}">Oluşturulma: ${esc(generated)} · Toplam yoklama: ${sessions.length}</td></tr>
          <tr><td colspan="${totalCols}" style="color:#6b7280;">Devamsızlık, kişinin ilk yoklamasından itibaren sayılır. "—" ile gösterilen oturumlar kişinin ilk yoklamasından öncedir ve hesaba katılmaz.</td></tr>
          <tr>
            <th style="${TH}">Öğrenci No</th>
            <th style="${TH}">Adı Soyadı</th>
            <th style="${TH}">İlk Yoklama</th>
            ${sessionHeaders}
            <th style="${TH}">Katıldığı Prova</th>
            <th style="${TH}">Devamsızlık</th>
            <th style="${TH}">Devam Oranı</th>
          </tr>
          ${bodyRows}
          ${neverRows}
        </table>
      </body>
    </html>
  `;
}
