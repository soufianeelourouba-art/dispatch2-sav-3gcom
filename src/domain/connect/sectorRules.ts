// "Suivi Connect": true sector of a Connect ticket, from its DC (100 % reliable) and its IAM address.
// Port of the validated prototype (integration-kit/SPEC.md §2): the rules and their order must stay
// exactly the same, the control figures of §5 depend on it. Pure module, shared by the browser,
// the server (api/) and the scripts.

export type Confiance = 'validé' | 'sûr' | 'probable' | 'à vérifier' | 'non classé' | 'hors périmètre';

/** Reference data: validated quartiers, SAV history votes and quartier centres (from the IAM KMZ). */
export interface Referentiel {
  generatedAt: string;
  historyTickets: number;
  sources: string[];
  /** "DC|ARRONDISSEMENT|QUARTIER" → sector validated by the operations team */
  rules: Record<string, { secteur: string; par: string; date: string }>;
  /** Quartiers shared between sectors: always "à vérifier" */
  shared: Record<string, boolean>;
  quartierVotes: Record<string, Record<string, number>>;
  communeVotes: Record<string, Record<string, number>>;
  /** "ARRONDISSEMENT|QUARTIER" → [lat, lng] */
  centroids: Record<string, [number, number]>;
  communeCentroids: Record<string, [number, number]>;
}

export interface Assignment {
  secteur: string | null;
  confiance: Confiance;
  methode: string;
}

export interface Location {
  lat: number;
  lng: number;
  niveau: 'quartier' | 'arrondissement';
  commune: string;
  quartier: string;
}

/** Sectors of each DC. The Connect "Direction Commerciale" column is reliable: the sector is one of these. */
export const DC_SECTORS: Record<string, string[]> = {
  'AIN CHOK EL FIDA': ['FIDA', 'Haddaouia'],
  'ANFA': ['Maarif', 'ANFA', 'Nations Unies/Bandoeng'],
  'AIN SEBAA': ['Bernoussi', 'Ain Sebaa', 'Hay Mohammadi', 'Mohammedia', 'Anassi'],
};

export const DC_LABELS: Record<string, string> = { 'AIN CHOK EL FIDA': 'Aïn Chok El Fida', ANFA: 'Anfa', 'AIN SEBAA': 'Aïn Sebaâ' };

/** Arrondissements entirely in the Mohammedia sector (DC Aïn Sebaâ). */
export const MOHAMMEDIA_COMMUNES = ['MOHAMMEDIA', 'BNI YAKHLEF', 'EL MANSOURIA', 'SIDI MOUSSA EL MAJDOUB', 'CASABLANCA AIN HARROUDA', 'CASABLANCA ECH CHALLALATE'];

/** Upper case, no accents, punctuation replaced by spaces. */
export const fold = (s: unknown): string =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

/** Activity from the "Type" column (never from the sector label, which mixes production and SAV). */
export const activity = (type: unknown): 'SAV' | 'Production' => (/SAV/i.test(String(type)) ? 'SAV' : 'Production');

/** Sector named by a Connect "MAINTENANCE …" label. "PRODUCTION …" labels name the DC → null. */
export function labelSector(label: unknown): string | null {
  const L = fold(label);
  if (/AIN HARROUDA/.test(L)) return 'Mohammedia';
  if (!/MAINT/.test(L)) return null;
  const table: [RegExp, string][] = [[/HADAOUIA|HADDAOUIA/, 'Haddaouia'], [/FIDA/, 'FIDA'], [/MAARIF/, 'Maarif'], [/N UNIES|BANDOENG/, 'Nations Unies/Bandoeng'],
    [/BERNOUSSI/, 'Bernoussi'], [/HAY MOHAMMADI|GARE/, 'Hay Mohammadi'], [/ANASSI/, 'Anassi'], [/AIN SEBAA/, 'Ain Sebaa'], [/ANFA/, 'ANFA']];
  return table.find(([re]) => re.test(L))?.[1] ?? null;
}

/** IAM address "province ,arrondissement ,quartier ,voie ,numéro". */
export function parseAddress(a: unknown): { commune: string; quartier: string } | null {
  const p = String(a ?? '').split(',').map(x => x.trim());
  if (p.length < 3) return null;
  return { commune: p[1], quartier: p[2].replace(/\s+\d{3,}\s*-.*$/, '').trim() };
}

/** Quartier key: the DC is always part of it (the same quartier can belong to two sectors depending on the DC). */
export const zoneKey = (dc: string, commune: string, quartier: string) => `${fold(dc)}|${fold(commune)}|${fold(quartier)}`;
export const communeKey = (dc: string, commune: string) => `${fold(dc)}|${fold(commune)}`;

const top = (votes: Record<string, number> | undefined) => {
  const e = Object.entries(votes ?? {}).sort((a, b) => b[1] - a[1]);
  if (!e.length) return null;
  const total = e.reduce((s, [, n]) => s + n, 0);
  return { secteur: e[0][0], share: e[0][1] / total, total };
};

/**
 * True sector of a ticket (before the operations team's corrections, applied afterwards). Order:
 * 1. DC → possible sectors; 2. validated rule of the quartier; 3. Mohammedia arrondissements;
 * 4. SAV history of the quartier (≥ 80 % = sûr); 5. history of the arrondissement (≥ 90 % = probable);
 * otherwise "à vérifier" (majority sector proposed) or "non classé".
 */
export function assignSector(ref: Referentiel, dcRaw: string, address: string): Assignment {
  const dc = fold(dcRaw);
  const secs = DC_SECTORS[dc];
  if (!secs) return { secteur: null, confiance: 'hors périmètre', methode: `DC inconnue : ${dcRaw || '(vide)'}` };
  const a = parseAddress(address);
  if (!a) return { secteur: null, confiance: 'non classé', methode: 'Adresse illisible' };
  const zk = zoneKey(dc, a.commune, a.quartier);
  const rule = ref.rules[zk];
  if (rule) return { secteur: rule.secteur, confiance: 'validé', methode: `Validé${rule.par ? ` par ${rule.par}` : ''}` };
  if (dc === 'AIN SEBAA' && MOHAMMEDIA_COMMUNES.includes(fold(a.commune))) return { secteur: 'Mohammedia', confiance: 'validé', methode: 'Arrondissement du secteur Mohammedia' };
  const q = top(ref.quartierVotes[zk]);
  if (ref.shared[zk]) return { secteur: q?.secteur ?? null, confiance: 'à vérifier', methode: 'Quartier partagé entre secteurs' };
  if (q && q.share >= 0.8) return { secteur: q.secteur, confiance: 'sûr', methode: `Historique SAV du quartier (${Math.round(q.share * 100)} %)` };
  if (q) return { secteur: q.secteur, confiance: 'à vérifier', methode: `Historique du quartier partagé (${Math.round(q.share * 100)} %)` };
  const c = top(ref.communeVotes[communeKey(dc, a.commune)]);
  if (c && c.share >= 0.9) return { secteur: c.secteur, confiance: 'probable', methode: `Secteur de l'arrondissement (${Math.round(c.share * 100)} %)` };
  if (c) return { secteur: c.secteur, confiance: 'à vérifier', methode: `Arrondissement partagé (${Math.round(c.share * 100)} %)` };
  return { secteur: null, confiance: 'non classé', methode: 'Quartier sans historique ni règle' };
}

/** Position on the map: centre of the quartier (KMZ), otherwise of the arrondissement. Never the client's address. */
export function locate(ref: Referentiel, address: string): Location | null {
  const a = parseAddress(address);
  if (!a) return null;
  const q = ref.centroids[`${fold(a.commune)}|${fold(a.quartier)}`];
  if (q) return { lat: q[0], lng: q[1], niveau: 'quartier', commune: a.commune, quartier: a.quartier };
  const c = ref.communeCentroids[fold(a.commune)];
  if (c) return { lat: c[0], lng: c[1], niveau: 'arrondissement', commune: a.commune, quartier: a.quartier };
  return null;
}
