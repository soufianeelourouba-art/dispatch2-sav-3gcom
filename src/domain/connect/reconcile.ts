// Reconciliation Connect ↔ dispatch, ticket by ticket (same number on both sides).
// Connect is the official source (and the basis of payment); the dispatch is fed by the sector heads'
// Excel files (MSAN). Every gap is listed so that the orienteur of the true sector can act. Pure module.
import type { Sector, Ticket } from '../../types/index.js';
import type { ConnectTicket } from './connectTickets.js';

export type GapKind =
  | 'ABSENT_DISPATCH'    // open in Connect (en cours or litige), not in the dispatch: nobody handles it
  | 'NF_NOT_CLOSED'      // NF in the dispatch, still open in Connect: payment at risk
  | 'CLOSED_IN_CONNECT'  // closed / cancelled in Connect, still open in the dispatch
  | 'LITIGE_MISMATCH'    // litige on one side only
  | 'SECTOR_MISMATCH'    // handled by another sector than the Connect true sector
  | 'ABSENT_CONNECT';    // in the dispatch, unknown to Connect (over the export's period)

export const GAP_LABELS: Record<GapKind, string> = {
  ABSENT_DISPATCH: 'Absent du dispatch',
  NF_NOT_CLOSED: 'NF chez nous, ouvert dans Connect',
  CLOSED_IN_CONNECT: 'Clos dans Connect, ouvert chez nous',
  LITIGE_MISMATCH: 'Litige d’un seul côté',
  SECTOR_MISMATCH: 'Secteur différent',
  ABSENT_CONNECT: 'Absent de Connect',
};

export interface Gap {
  ref: string;
  kinds: GapKind[];
  connect: ConnectTicket | null;
  dispatch: Ticket | null;
  /** Connect true sector (after corrections) */
  connectSector: string | null;
  /** Connect name of the dispatch ticket's sector */
  dispatchSector: string | null;
}

const OPEN_DISPATCH = new Set(['TO_ASSIGN', 'PROPOSED', 'ZONE_TO_MAP', 'ASSIGNED', 'REOPENED', 'LITIGE', 'SUSPENDED']);
const LITIGE_DISPATCH = new Set(['LITIGE', 'SUSPENDED']);

/**
 * connectTickets: SAV tickets of the latest export, corrections applied (hors zone ones are left out).
 * period: reception dates covered by the export, "YYYY-MM-DDTHH:MM" (dispatch tickets outside it are not
 * reported as absent from Connect).
 */
export function reconcile(
  connectTickets: ConnectTicket[],
  dispatchTickets: Ticket[],
  sectors: Sector[],
  period: { from: string; to: string } | null,
): Gap[] {
  const connectNameOf = (sectorId?: string | null) => sectors.find(s => s.id === sectorId)?.connectName ?? null;
  const byRef = new Map(dispatchTickets.map(t => [t.ticketNumber.trim(), t]));
  const seen = new Set<string>();
  const gaps: Gap[] = [];

  for (const c of connectTickets) {
    if (c.horsZone || c.activite !== 'SAV') continue;
    const ref = c.ref.trim();
    seen.add(ref);
    const d = byRef.get(ref) ?? null;
    const kinds: GapKind[] = [];
    if (!d) {
      if (c.etat !== 'clos') kinds.push('ABSENT_DISPATCH');
    } else {
      const dOpen = OPEN_DISPATCH.has(d.currentStatus);
      if (d.currentStatus === 'COMPLETED' && c.etat !== 'clos') kinds.push('NF_NOT_CLOSED');
      if (c.etat === 'clos' && dOpen) kinds.push('CLOSED_IN_CONNECT');
      if (c.etat !== 'clos' && dOpen && (c.etat === 'litige') !== LITIGE_DISPATCH.has(d.currentStatus)) kinds.push('LITIGE_MISMATCH');
      const ds = connectNameOf(d.sectorId);
      if (c.secteur && ds && ds !== c.secteur) kinds.push('SECTOR_MISMATCH');
    }
    if (kinds.length) {
      gaps.push({ ref, kinds, connect: c, dispatch: d, connectSector: c.secteur, dispatchSector: d ? connectNameOf(d.sectorId) : null });
    }
  }

  // Dispatch tickets unknown to Connect, over the period of the export (manual "hors ticket" ones excluded)
  if (period) {
    for (const d of dispatchTickets) {
      const ref = d.ticketNumber.trim();
      if (seen.has(ref) || d.origin === 'MANUAL') continue;
      const received = (d.registeredAt || '').slice(0, 16);
      if (!received || received < period.from || received > period.to) continue;
      gaps.push({ ref, kinds: ['ABSENT_CONNECT'], connect: null, dispatch: d, connectSector: null, dispatchSector: connectNameOf(d.sectorId) });
    }
  }
  return gaps;
}

/** Gaps visible to an orienteur: Connect true sector or dispatch sector among his sectors. */
export function gapsForSectors(gaps: Gap[], connectNames: string[]): Gap[] {
  const mine = new Set(connectNames);
  return gaps.filter(g => (g.connectSector && mine.has(g.connectSector)) || (g.dispatchSector && mine.has(g.dispatchSector)));
}

export function countByKind(gaps: Gap[]): Record<GapKind, number> {
  const out = Object.fromEntries(Object.keys(GAP_LABELS).map(k => [k, 0])) as Record<GapKind, number>;
  for (const g of gaps) for (const k of g.kinds) out[k]++;
  return out;
}
