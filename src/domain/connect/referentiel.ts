// Referentiel of "Suivi Connect" as stored in Firestore, and its rebuilding into the structure used by
// assignSector (identical to the prototype's referentiel.json). Pure module.
import { communeKey, DC_SECTORS, fold, labelSector, parseAddress, zoneKey, type Referentiel } from './sectorRules.js';

/** zoneRules/{key}: quartier validated by the operations team, or shared between sectors (secteur = PARTAGE). */
export interface ZoneRule {
  key: string; // DC|ARRONDISSEMENT|QUARTIER
  dc: string;
  arrondissement: string;
  quartier: string;
  secteur: string; // sector name, or PARTAGE
  par: string;
  date: string;
  ancien?: string;
}

export const SHARED = 'PARTAGE';

/** connectReferentiel/votes */
export interface VotesDoc {
  quartierVotes: Referentiel['quartierVotes'];
  communeVotes: Referentiel['communeVotes'];
  historyTickets: number;
  sources: string[];
  generatedAt: string;
  /** Tickets received up to this date (ISO) are already counted in the votes */
  countedUpTo: string;
}

/** connectReferentiel/centroids */
export interface CentroidsDoc {
  centroids: Referentiel['centroids'];
  communeCentroids: Referentiel['communeCentroids'];
}

/** Rule from an entry of the validated corrections file (integration-kit data/corrections.json). */
export function ruleFromCorrection(c: { dc: string; arrondissement?: string; quartier?: string; secteur: string; par?: string; date?: string; ancien?: string }): ZoneRule {
  return {
    key: zoneKey(fold(c.dc), c.arrondissement ?? '', c.quartier ?? ''),
    dc: c.dc,
    arrondissement: c.arrondissement ?? '',
    quartier: c.quartier ?? '',
    secteur: c.secteur,
    par: c.par ?? '',
    date: c.date ?? '',
    ...(c.ancien ? { ancien: c.ancien } : {}),
  };
}

export function buildReferentiel(rules: ZoneRule[], votes: VotesDoc, centroids: CentroidsDoc): Referentiel {
  const out: Referentiel = {
    generatedAt: votes.generatedAt,
    historyTickets: votes.historyTickets,
    sources: votes.sources,
    rules: {},
    shared: {},
    quartierVotes: votes.quartierVotes,
    communeVotes: votes.communeVotes,
    centroids: centroids.centroids,
    communeCentroids: centroids.communeCentroids,
  };
  for (const r of rules) {
    if (r.secteur === SHARED) out.shared[r.key] = true;
    else out.rules[r.key] = { secteur: r.secteur, par: r.par, date: r.date };
  }
  return out;
}

/** "23/11/2026 16:55" (Connect, Morocco time) → comparable "2026-11-23T16:55" (or null). */
export function connectDate(value: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/.exec(String(value ?? '').trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}T${m[4] ?? '00'}:${m[5] ?? '00'}` : null;
}

/**
 * SAV history kept up to date with each new export: every "MAINTENANCE <sector>" label adds a vote to its
 * quartier and arrondissement (same rule as the prototype's build-referentiel script). A ticket counts
 * once: references received up to `countedUpTo`, or already in `alreadyCounted`, are skipped.
 * Returns the new votes and the references counted now.
 */
export function addVotes(
  votes: Pick<VotesDoc, 'quartierVotes' | 'communeVotes' | 'countedUpTo'>,
  rows: Record<string, string>[],
  alreadyCounted: Set<string>,
): { quartierVotes: VotesDoc['quartierVotes']; communeVotes: VotesDoc['communeVotes']; counted: string[] } {
  const quartierVotes = structuredClone(votes.quartierVotes);
  const communeVotes = structuredClone(votes.communeVotes);
  const inc = (o: Record<string, Record<string, number>>, k: string, s: string) => { (o[k] ??= {})[s] = (o[k][s] ?? 0) + 1; };
  const counted: string[] = [];
  const countedNow = new Set<string>();
  for (const r of rows) {
    const ref = String(r['Réf commande'] ?? '').trim();
    const received = connectDate(r['Date réception commande']);
    if (!ref || alreadyCounted.has(ref) || countedNow.has(ref) || !received || received <= votes.countedUpTo) continue;
    const dc = fold(r['Direction Commerciale']);
    const a = parseAddress(r['Adresse']);
    const s = labelSector(r['Secteur']);
    if (!a || !s || !DC_SECTORS[dc]?.includes(s)) continue;
    inc(quartierVotes, zoneKey(dc, a.commune, a.quartier), s);
    inc(communeVotes, communeKey(dc, a.commune), s);
    counted.push(ref);
    countedNow.add(ref);
  }
  return { quartierVotes, communeVotes, counted };
}
