// Ekip tespiti: hem uygulama hem bildirim sunucusu aynı kuralı kullanır.

export type Team = '1' | '2';

export type TeamAssignment = {
  user_id?: string | null;
  team?: string | null;
  title?: string | null;
  production_name?: string | null;
};

/**
 * Metinden (rol kodu, prova başlığı, yer...) ekibi bulur.
 * İki ekip birden geçiyorsa ("1. ve 2. Ekip") veya hiç geçmiyorsa null döner.
 */
export function getTeamBucket(value?: string | null): Team | null {
  if (!value) return null;
  // Türkçe İ/ı harfleri: "2. EKİP" de tanınsın.
  const v = String(value).replace(/[İIı]/g, 'i').toLowerCase().trim();
  if (v === '1' || v === 'team_1' || v === 'director_1' || v === 'reji') return '1';
  if (v === '2' || v === 'team_2' || v === 'director_2') return '2';
  if (/(?<!\d)[12]\s*\.?\s*(?:ve|ile|&|\/|,|-|\+)\s*[12]\s*\.?\s*eki[pb]/.test(v)) return null;

  // Saatler ekip numarası sanılmasın: "2. Ekip 18:00" 2. Ekip'tir.
  const found = new Set<Team>();
  for (const m of v.matchAll(/(?<!\d)([12])\s*\.?\s*eki[pb]|(?:ekip|team)[\s_]*([12])(?!\d)/g)) {
    found.add((m[1] || m[2]) as Team);
  }
  return found.size === 1 ? [...found][0] : null;
}

/** Birden çok metinden (başlık, yer) ekibi belli olan ilkini kullanır. */
export function getTeamFromTexts(...texts: Array<string | null | undefined>): Team | null {
  for (const t of texts) {
    const team = getTeamBucket(t);
    if (team) return team;
  }
  return null;
}

/** Üyenin ekibi: önce profil rolü, rolü ekip belirtmiyorsa Roller ve Ekipler'deki ataması. */
export function getMemberTeam(
  userId: string | null | undefined,
  role: string | null | undefined,
  assignments: TeamAssignment[]
): Team | null {
  const byRole = getTeamBucket(role);
  if (byRole) return byRole;
  if (!userId || role === 'director' || role === 'admin' || role === 'board') return null;
  for (const a of assignments) {
    if (a.user_id !== userId) continue;
    const team = getTeamFromTexts(a.team, a.title, a.production_name);
    if (team) return team;
  }
  return null;
}
