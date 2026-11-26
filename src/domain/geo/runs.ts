// History of the eligibility checks of an address file: results kept on the server for RUN_KEEP_DAYS days,
// so that they can be downloaded again after leaving the page.

export const RUN_KEEP_DAYS = 7;
export const RUN_CHUNK_ROWS = 100;
export const RUN_MAX_ROWS = 5000;
/** A run not updated for this long while "en cours" was interrupted (page closed, network…). */
export const RUN_STALE_MINUTES = 10;

export interface RunCounts { oui: number; non: number; introuvable: number; erreur: number }

export interface EligibilityRun {
  id: string;
  filename: string;
  column: string;
  total: number;
  done: number;
  counts: RunCounts;
  status: 'en_cours' | 'termine' | 'interrompu';
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  createdById: string;
  /** Date after which the run is deleted */
  expiresAt: string;
}

export const emptyCounts = (): RunCounts => ({ oui: 0, non: 0, introuvable: 0, erreur: 0 });

/** Status shown: a run left "en cours" without update for RUN_STALE_MINUTES is interrupted. */
export function runStatus(r: Pick<EligibilityRun, 'status' | 'updatedAt'>, now: Date): EligibilityRun['status'] {
  if (r.status !== 'en_cours') return r.status;
  return now.getTime() - new Date(r.updatedAt).getTime() > RUN_STALE_MINUTES * 60_000 ? 'interrompu' : 'en_cours';
}

export const isExpired = (r: Pick<EligibilityRun, 'expiresAt'>, now: Date) => new Date(r.expiresAt).getTime() <= now.getTime();
