// IAM address → position, ported from the validated prototype (integration-kit/reference/geocodage-
// eligibilite/services/batch.ts: resolve / resolveWith / findPlace). Never invents a position: an address
// whose street or number cannot be verified stays "introuvable" (with the DC of its quartier).
// Every provider answer (including "nothing found") is kept in Firestore (geocodeCache) to save quotas.
import { createHash } from 'node:crypto';
import { adminDb } from './admin.js';
import { CASABLANCA_BBOX } from '../../src/domain/geo/geoConfig.js';
import { isPlaceName, labelNamesCity, outskirtsOf, parseStructuredAddress, placeMatches, streetMatches, type ParsedAddress } from '../../src/domain/geo/addressParser.js';
import { areaKey, type AreaRef } from '../../src/domain/geo/layers.js';
import type { BBox } from '../../src/domain/geo/types.js';
import { GeocodeError, geocoderChain, type GeocoderHandle, type Resolved } from './geocoder.js';

interface Area {
  box: BBox | null;
  level: 'quartier' | 'arrondissement' | 'ville';
}

export interface AreaRefs {
  communes: Map<string, AreaRef>;
  quartiers: Map<string, AreaRef>;
}

export interface ResolveResult {
  query: string;
  r: Resolved | null;
  /** Why the position is less precise than the number (street level, named place…) */
  why: string | null;
  refDc: string | null;
  refDcs: string[];
}

/** Named street (not a number, like "Rue 21") */
const named = (s: string | null) => Boolean(s && !/\d/.test(s));
/** Widens an extent by about `m` metres (at Casablanca's latitude). */
const pad = ([w, s, e, n]: BBox, m: number): BBox => [w - m / 92_700, s - m / 110_600, e + m / 92_700, n + m / 110_600];
const inBox = ({ lat, lng }: { lat: number; lng: number }, [w, s, e, n]: BBox) => lng >= w && lng <= e && lat >= s && lat <= n;
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/**
 * Is the result at the right place? Inside the quartier / arrondissement extent (KMZ) when known, otherwise
 * its label must contain the expected city ("Douar Bradaa, Mohammedia" → Tanakoub, 221 km away).
 */
const inArea = (r: Resolved, box: BBox | null, city: string) =>
  box ? inBox(r.position, box) : labelNamesCity(r.label, city);
const digits = (s: string | null | undefined) => (s ?? '').replace(/\D+/g, '').replace(/^0+/, '');

// ---- Memory of the geocoders' answers (Firestore + warm instance)
const memory = new Map<string, Resolved | null>();
const cacheDoc = (key: string) => adminDb().collection('geocodeCache').doc(createHash('sha1').update(key).digest('hex'));

async function cached(key: string, fn: () => Promise<Resolved | null>): Promise<Resolved | null> {
  if (memory.has(key)) return memory.get(key)!;
  const snap = await cacheDoc(key).get();
  if (snap.exists) {
    const r = (snap.get('result') as Resolved | null) ?? null;
    memory.set(key, r);
    return r;
  }
  const r = await fn();
  memory.set(key, r);
  await cacheDoc(key).set({ key, result: r, at: new Date().toISOString() });
  return r;
}

/** Named place (lotissement, résidence, immeuble…): its label must contain the name, inside the expected extent. */
async function findPlace(g: GeocoderHandle, p: ParsedAddress, areas: Area[], cityName: string): Promise<{ r: Resolved; why: string | null; exact: boolean } | null> {
  const names = [...new Set([p.street, p.streetAlt, p.district].filter((n): n is string => isPlaceName(n)))];
  const area = areas.find(a => a.level !== 'ville') ?? areas[0];
  for (const name of names) {
    const q = `${name}, ${cityName}`;
    const r = await cached(`${g.label}|p|${norm(q)}|${area.box?.join(',') ?? ''}`, () => g.searchPlace(q, area.box));
    if (!r || r.resultType === 'administrativeArea' || r.resultType === 'locality') continue;
    if (!placeMatches(name, r.label) || !inArea(r, area.box, cityName)) continue;
    return { r: { ...r, resultType: 'place' }, why: `Position du lieu « ${name} » (lotissement / résidence), pas du bâtiment exact`, exact: false };
  }
  return null;
}

/** Structured address with one provider: verified number (exact) or, failing that, the street. */
async function resolveWith(g: GeocoderHandle, p: ParsedAddress, areas: Area[], cityName: string): Promise<{ r: Resolved; why: string | null; exact: boolean } | null> {
  let streetLevel: { r: Resolved; level: string } | null = null;
  for (const area of areas) {
    const boxKey = area.box ? area.box.map(v => v.toFixed(4)).join(',') : 'ville';
    for (const street of [p.street, p.streetAlt]) {
      if (!street || (area.level === 'ville' && areas.length > 1 && !named(street))) continue;
      const r = await cached(`${g.label}|s|${norm(street)}|${p.houseNumber ?? ''}|${boxKey}`,
        () => g.geocodeStructured({ houseNumber: p.houseNumber, street, district: p.district, city: cityName, bbox: area.box }));
      if (!r || !streetMatches(street, r.street ?? r.label) || !inArea(r, area.box, cityName)) continue;
      if (r.resultType === 'houseNumber' && p.houseNumber) {
        if (digits(r.houseNumber) === digits(p.houseNumber)) {
          // Number, street and area verified by the application
          return {
            r: { ...r, queryScore: area.level === 'quartier' ? 1 : area.level === 'arrondissement' ? 0.85 : r.queryScore },
            why: area.level === 'ville' ? 'Adresse trouvée hors de l’emprise du quartier indiqué' : null,
            exact: true,
          };
        }
        continue;
      }
      if (!streetLevel && (r.resultType === 'street' || r.resultType === 'houseNumber')) streetLevel = { r: { ...r, resultType: 'street' }, level: area.level };
    }
    if (streetLevel) break;
  }
  if (!streetLevel && p.street) {
    const box = areas[0].box;
    const q = [p.street, p.district, cityName].filter(Boolean).join(', ');
    const r = await cached(`${g.label}|t|${norm(q)}|${box?.join(',') ?? ''}`, () => g.geocode(q, box));
    if (r && (r.resultType === 'street' || r.resultType === 'houseNumber') && streetMatches(p.street, r.street ?? r.label) && inArea(r, box, cityName)) {
      streetLevel = { r: { ...r, resultType: 'street' }, level: areas[0].level };
    }
  }
  if (!streetLevel) return findPlace(g, p, areas, cityName);
  return { r: streetLevel.r, why: p.houseNumber ? 'Numéro non trouvé : position au niveau de la rue' : 'Pas de numéro exploitable : position au niveau de la rue', exact: false };
}

const withCity = (q: string, city: string) => (city && !norm(q).includes(norm(city)) ? `${q}, ${city}` : q);

/**
 * Registry address (province, arrondissement, quartier, street, number):
 * - the search is limited to the quartier, then the arrondissement (KMZ extents), then the city for named
 *   streets only ("Rue 21" exists in dozens of quartiers);
 * - a result is kept only if the returned street matches, the number is identical and it is in the area;
 * - other formats: plain text search, kept only inside Greater Casablanca or mentioning the city.
 */
export async function resolveAddress(raw: string, refs: AreaRefs, city = 'Casablanca'): Promise<ResolveResult> {
  const chain = geocoderChain();
  const p = parseStructuredAddress(raw);
  if (!p) {
    // An outskirts town named in the text (Mohammedia, Bni Yakhlef…): the result must be in that town,
    // never just « somewhere in Greater Casablanca »
    const town = outskirtsOf(raw)?.city ?? null;
    const q = withCity(raw, town ?? city);
    for (const g of chain) {
      const r = await cached(`${g.label}|t|${norm(q)}`, () => g.geocode(q));
      const ok = town ? !!r && labelNamesCity(r.label, town) : !!r && (inBox(r.position, CASABLANCA_BBOX) || (!!city && inArea(r, null, city)));
      if (r && ok) return { query: q, r, why: null, refDc: null, refDcs: [] };
    }
    return { query: q, r: null, why: null, refDc: null, refDcs: [] };
  }
  const cityName = p.city || city || 'Casablanca';
  const isCasa = cityName === 'Casablanca';
  const display = [[p.houseNumber, p.street].filter(Boolean).join(' '), p.extra, p.district, cityName].filter(Boolean).join(', ');
  const qRef = p.district ? refs.quartiers.get(areaKey(p.commune, p.district)) : undefined;
  const cRef = refs.communes.get(areaKey(p.commune));
  const refDc = qRef?.dc ?? cRef?.dc ?? null;
  const refDcs = qRef?.dcs ?? cRef?.dcs ?? [];

  // Search areas, from the most precise to the widest
  const areas: Area[] = [];
  if (qRef) areas.push({ box: pad(qRef.bbox, 300), level: 'quartier' });
  if (cRef) areas.push({ box: pad(cRef.bbox, 300), level: 'arrondissement' });
  if (!areas.length || named(p.street) || named(p.streetAlt)) areas.push({ box: isCasa ? CASABLANCA_BBOX : null, level: 'ville' });

  // Combined mode: next provider while the number is not found
  let fallback: { r: Resolved; why: string } | null = null;
  for (const [i, g] of chain.entries()) {
    let found: Awaited<ReturnType<typeof resolveWith>>;
    try {
      found = await resolveWith(g, p, areas, cityName);
    } catch (e) {
      // Network failure at one provider: try the next one rather than giving up
      if (e instanceof GeocodeError && e.httpStatus === 504 && i < chain.length - 1) continue;
      throw e;
    }
    if (found?.exact) return { query: display, r: found.r, why: found.why, refDc, refDcs };
    if (found && !fallback) fallback = { r: found.r, why: found.why ?? '' };
  }
  if (fallback) return { query: display, r: fallback.r, why: fallback.why || null, refDc, refDcs };
  // Neither number nor street: no invented position (the quartier centre is not the client's address)
  return { query: display, r: null, why: null, refDc, refDcs };
}
