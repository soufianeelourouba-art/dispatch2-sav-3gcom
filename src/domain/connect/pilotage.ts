// Pilotage: for every open Connect ticket (official source, basis of payment), where it is in the
// dispatch — matched on the ticket number, the same on both sides. Pure module (server and screen).
import type { ConnectRow } from './payload.js';
import { connectDate } from './referentiel.js';

/** Stage of a Connect ticket in the dispatch. */
export type Stage =
  | 'absent'      // not in the dispatch: the sector head's Excel file did not bring it
  | 'a_affecter'  // in the dispatch, no technician yet (to assign, proposed, zone to map)
  | 'terrain'     // sent to a technician (assigned, reopened)
  | 'litige'      // litige declared in the field (litige, suspended)
  | 'nf';         // NF on our side but still open in Connect: to close in Connect (payment)

export const STAGES: Stage[] = ['absent', 'a_affecter', 'terrain', 'litige', 'nf'];
export const STAGE_LABELS: Record<Stage, string> = {
  absent: 'Absent du dispatch',
  a_affecter: 'À affecter',
  terrain: 'Chez le technicien',
  litige: 'Litige terrain',
  nf: 'NF à clôturer Connect',
};
/** Dispatched = a technician has it (or had it). */
export const DISPATCHED: ReadonlySet<Stage> = new Set<Stage>(['terrain', 'litige', 'nf']);

const FIELD = new Set(['ASSIGNED', 'REOPENED']);
const LITIGE = new Set(['LITIGE', 'SUSPENDED']);

export function stageOf(dispatchStatus: string | null | undefined): Stage {
  if (!dispatchStatus) return 'absent';
  if (dispatchStatus === 'COMPLETED') return 'nf';
  if (LITIGE.has(dispatchStatus)) return 'litige';
  if (FIELD.has(dispatchStatus)) return 'terrain';
  return 'a_affecter'; // TO_ASSIGN, PROPOSED, ZONE_TO_MAP
}

/** SLA counted from the Connect reception date (24 h rule of the dispatch). */
export type AgeBucket = 'lt24' | '24to48' | '48to7j' | 'ge7j' | 'inconnu';
export const AGE_BUCKETS: AgeBucket[] = ['lt24', '24to48', '48to7j', 'ge7j', 'inconnu'];
export const AGE_LABELS: Record<AgeBucket, string> = { lt24: '< 24 h', '24to48': '24–48 h', '48to7j': '48 h – 7 j', ge7j: '≥ 7 jours', inconnu: 'Date inconnue' };
export const SLA_HOURS = 24;

/** Hours since the Connect reception ('dd/mm/yyyy hh:mm', Morocco time, UTC+1); null when unknown. */
export function ageHours(t: Pick<ConnectRow, 'dateReception' | 'attenteJours'>, now: Date): number | null {
  const iso = connectDate(t.dateReception || '');
  if (iso) {
    const ms = now.getTime() - new Date(`${iso}:00+01:00`).getTime();
    if (Number.isFinite(ms)) return Math.max(0, ms / 3_600_000);
  }
  return t.attenteJours == null ? null : t.attenteJours * 24;
}

export function ageBucket(hours: number | null): AgeBucket {
  if (hours == null) return 'inconnu';
  if (hours < 24) return 'lt24';
  if (hours < 48) return '24to48';
  if (hours < 24 * 7) return '48to7j';
  return 'ge7j';
}

export interface PilotRow { ticket: ConnectRow; stage: Stage; hours: number | null; age: AgeBucket; late: boolean }

export function pilotRows(tickets: ConnectRow[], now: Date): PilotRow[] {
  return tickets.map(ticket => {
    const hours = ageHours(ticket, now);
    return { ticket, stage: stageOf(ticket.dispatch?.status), hours, age: ageBucket(hours), late: hours != null && hours >= SLA_HOURS };
  });
}

export interface PilotStats {
  total: number;
  byStage: Record<Stage, number>;
  dispatched: number;
  /** dispatched / total, in % (null when no ticket) */
  dispatchRate: number | null;
  /** NF / dispatched, in % (null when nothing dispatched) */
  nfRate: number | null;
  /** past the 24 h SLA */
  late: number;
  /** past the SLA and still not dispatched: the first thing to chase */
  lateNotDispatched: number;
  ge7j: number;
}

export function pilotStats(rows: PilotRow[]): PilotStats {
  const byStage = Object.fromEntries(STAGES.map(s => [s, 0])) as Record<Stage, number>;
  let late = 0, lateNotDispatched = 0, ge7j = 0;
  for (const r of rows) {
    byStage[r.stage]++;
    if (r.late) { late++; if (!DISPATCHED.has(r.stage)) lateNotDispatched++; }
    if (r.age === 'ge7j') ge7j++;
  }
  const dispatched = byStage.terrain + byStage.litige + byStage.nf;
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
  return { total: rows.length, byStage, dispatched, dispatchRate: pct(dispatched, rows.length), nfRate: pct(byStage.nf, dispatched), late, lateNotDispatched, ge7j };
}
