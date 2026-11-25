// What each NA team and each orienteur did: the manager's view to follow them and decide. Pure module.
import { cableTotal, type NaFollowUp, type NaStage } from './naFollowUp.js';
import type { NaCompetence } from '../../types/index.js';

/** Day in Casablanca time (UTC+1), "yyyy-mm-dd". */
export const casaDay = (d: Date | string) => new Date(new Date(d).getTime() + 3_600_000).toISOString().slice(0, 10);
const daysBefore = (day: string, n: number) => casaDay(new Date(new Date(`${day}T12:00:00Z`).getTime() - n * 86_400_000));

export interface TeamActivity {
  id: string;
  name: string;
  secteur: string | null;
  competences: NaCompetence[];
  /** Open Connect tickets the team holds, by step (NF excluded) */
  enCours: Partial<Record<NaStage, number>>;
  enCoursTotal: number;
  nfToday: number;
  nf7d: number;
  nf30d: number;
  /** Billable cable laid over 30 days (m) */
  cable30d: number;
  lastAt: string | null;
}

export interface OrienteurActivity {
  name: string;
  secteurs: string[];
  /** Entries typed (teams, progress, NF, litige actions) */
  saisiesToday: number;
  saisies7d: number;
  nf7d: number;
  litigeActions7d: number;
  /** In his sectors, now */
  nonAffectes: number;
  litigesSansAction: number;
  lastAt: string | null;
}

interface OpenTicket { ref: string; secteur: string | null; etat: string; stage: NaStage; litigeState: string | null }

export function teamActivity(
  teams: { id: string; name: string; connectName: string | null; competences: NaCompetence[] }[],
  followUps: NaFollowUp[],
  open: OpenTicket[],
  now: Date,
): TeamActivity[] {
  const today = casaDay(now), d7 = daysBefore(today, 6), d30 = daysBefore(today, 29);
  const openRefs = new Map(open.map(o => [o.ref, o]));
  return teams.map(t => {
    const mine = followUps.filter(f => f.cablage?.id === t.id || f.realisable?.id === t.id);
    const enCours: Partial<Record<NaStage, number>> = {};
    let enCoursTotal = 0;
    for (const f of mine) {
      const o = openRefs.get(f.ref);
      if (!o || o.etat !== 'en cours' || f.stage === 'nf') continue;
      enCours[f.stage] = (enCours[f.stage] ?? 0) + 1;
      enCoursTotal++;
    }
    const nf = mine.filter(f => f.nf);
    const inRange = (from: string) => nf.filter(f => f.nf!.date >= from && f.nf!.date <= today);
    return {
      id: t.id, name: t.name, secteur: t.connectName, competences: t.competences,
      enCours, enCoursTotal,
      nfToday: inRange(today).length,
      nf7d: inRange(d7).length,
      nf30d: inRange(d30).length,
      // Cable is credited to the cabling team only
      cable30d: inRange(d30).filter(f => f.cablage?.id === t.id).reduce((n, f) => n + cableTotal(f.nf!), 0),
      lastAt: mine.map(f => f.updatedAt).filter(Boolean).sort().pop() ?? null,
    };
  }).sort((a, b) => b.nf7d - a.nf7d || b.enCoursTotal - a.enCoursTotal);
}

export function orienteurActivity(
  orienteurs: { name: string; secteurs: string[] }[],
  followUps: NaFollowUp[],
  open: OpenTicket[],
  now: Date,
): OrienteurActivity[] {
  const today = casaDay(now), d7 = daysBefore(today, 6);
  const entries = followUps.flatMap(f => f.history ?? []);
  return orienteurs.map(o => {
    const mine = entries.filter(h => h.by === o.name);
    const recent = mine.filter(h => casaDay(h.at) >= d7);
    const inSectors = open.filter(t => t.secteur && o.secteurs.includes(t.secteur));
    return {
      name: o.name,
      secteurs: o.secteurs,
      saisiesToday: mine.filter(h => casaDay(h.at) === today).length,
      saisies7d: recent.length,
      nf7d: recent.filter(h => h.kind === 'nf').length,
      litigeActions7d: recent.filter(h => h.kind === 'litige').length,
      nonAffectes: inSectors.filter(t => t.etat === 'en cours' && t.stage === 'non_affecte').length,
      litigesSansAction: inSectors.filter(t => t.litigeState === 'sans_action').length,
      lastAt: mine.map(h => h.at).sort().pop() ?? null,
    };
  }).sort((a, b) => b.litigesSansAction + b.nonAffectes - (a.litigesSansAction + a.nonAffectes));
}
