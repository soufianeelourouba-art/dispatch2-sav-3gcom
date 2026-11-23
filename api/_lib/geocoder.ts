// Ported from the validated prototype (integration-kit/reference/geocodage-eligibilite/services/geocoder.ts).
import type { BBox } from '../../src/domain/geo/types.js';
import { CASABLANCA, CASABLANCA_BBOX } from '../../src/domain/geo/geoConfig.js';

// Keys and provider choice come from the server environment only (Vercel / .env.local), never the browser.
const config = {
  get geocoder() { return (process.env.GEOCODER?.trim().toLowerCase() || 'auto') as 'auto' | 'combine' | 'geoapify' | 'here'; },
  get geoapifyApiKey() { return process.env.GEOAPIFY_API_KEY?.trim() ?? ''; },
  get hereApiKey() { return process.env.HERE_API_KEY?.trim() ?? ''; },
  casablanca: CASABLANCA,
  casablancaBbox: CASABLANCA_BBOX,
};

/**
 * Géocodage côté serveur, fournisseur interchangeable (Geoapify ou HERE).
 * Les clés ne quittent jamais le serveur ; aucune position de repli n'est inventée.
 * Les types de résultat sont ramenés à un vocabulaire commun (houseNumber, street, place, locality…)
 * utilisé par le barème de précision (eligibility.ts).
 */

export class GeocodeError extends Error {
  constructor(message: string, readonly httpStatus = 502) {
    super(message);
  }
}

export interface Suggestion {
  id: string;
  title: string;
  label: string;
  resultType: string;
  position: { lat: number; lng: number } | null;
}

export interface Resolved {
  id: string | null;
  label: string;
  resultType: string;
  houseNumberType: string | null;
  queryScore: number | null;
  position: { lat: number; lng: number };
  /** Fournisseur ayant donné ce résultat (utile en mode combiné). */
  provider?: string;
  /** Nom de voie et numéro renvoyés, pour vérifier qu'ils correspondent à l'adresse demandée. */
  street: string | null;
  houseNumber: string | null;
}

export interface StructuredQuery {
  houseNumber: string | null;
  street: string | null;
  district: string | null;
  city: string;
  /** Emprise de recherche (quartier ou arrondissement) ; par défaut le Grand Casablanca. */
  bbox?: BBox | null;
}

export type ProviderName = 'geoapify' | 'here';

interface Provider {
  name: ProviderName;
  label: string;
  suggest(q: string): Promise<Suggestion[]>;
  lookup(id: string): Promise<Resolved>;
  geocode(q: string, bbox?: BBox | null): Promise<Resolved | null>;
  geocodeStructured(a: StructuredQuery): Promise<Resolved | null>;
  /** Recherche d'un lieu nommé (lotissement, résidence, immeuble…). */
  searchPlace(q: string, bbox?: BBox | null): Promise<Resolved | null>;
}

async function call(provider: string, base: string, params: Record<string, string>, key: string): Promise<any> {
  const url = new URL(base);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('apiKey', key);
  let res: Response | null = null;
  // Un nouvel essai en cas de coupure réseau ou d'erreur serveur passagère.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1000 * attempt));
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    } catch {
      res = null;
      continue;
    }
    if (res.status < 500) break;
  }
  if (!res) throw new GeocodeError(`Service ${provider} injoignable (réseau ou délai dépassé).`, 504);
  if (res.status === 401 || res.status === 403) throw new GeocodeError(`Clé ${provider} refusée (${res.status}). Vérifiez la clé dans les variables d’environnement du serveur.`, 502);
  if (res.status === 429) throw new GeocodeError(`Quota ${provider} dépassé (429). Réessayez plus tard.`, 503);
  if (!res.ok) throw new GeocodeError(`Erreur ${provider} (${res.status}).`, 502);
  return res.json();
}

// ---------------------------------------------------------------- Geoapify

interface GeoapifyResult {
  place_id?: string;
  lat?: number;
  lon?: number;
  formatted?: string;
  address_line1?: string;
  street?: string;
  housenumber?: string;
  result_type?: string;
  rank?: { confidence?: number; match_type?: string };
}

/** Ramène les niveaux Geoapify au vocabulaire commun. */
function geoapifyType(r: GeoapifyResult): string {
  const m = r.rank?.match_type;
  if (m === 'match_by_street') return 'street';
  if (m === 'match_by_postcode') return 'postalCodePoint';
  if (m === 'match_by_city_or_disrict' || m === 'match_by_city_or_district') return 'locality';
  switch (r.result_type) {
    case 'building': return 'houseNumber';
    case 'amenity': return 'place';
    case 'street': return 'street';
    case 'suburb':
    case 'district': return 'locality';
    case 'postcode': return 'postalCodePoint';
    case 'city':
    case 'county':
    case 'state':
    case 'country': return 'administrativeArea';
    default: return 'inconnu';
  }
}

function makeGeoapify(key: string): Provider {
  const bias = `proximity:${config.casablanca.lng},${config.casablanca.lat}`;
  // Les suggestions contiennent déjà la position : on les garde pour la sélection (pas d'appel supplémentaire).
  const picked = new Map<string, Resolved>();
  const toResolved = (r: GeoapifyResult): Resolved => ({
    id: r.place_id ?? null,
    label: r.formatted ?? r.address_line1 ?? '',
    resultType: geoapifyType(r),
    houseNumberType: null,
    queryScore: typeof r.rank?.confidence === 'number' ? r.rank.confidence : null,
    position: { lat: r.lat!, lng: r.lon! },
    street: r.street ?? null,
    houseNumber: r.housenumber ?? null,
  });
  // Résultats limités à l'emprise du Grand Casablanca (sinon « bd Zerktouni » peut tomber à Oujda ou Taourirt).
  const filter = `rect:${config.casablancaBbox.join(',')}`;
  // bbox absent → Grand Casablanca ; bbox null → tout le Maroc (adresses d'autres villes).
  const rect = (bbox?: BBox | null) => (bbox ? `rect:${bbox.join(',')}` : bbox === null ? 'countrycode:ma' : filter);
  const params = (text: string, limit: number, bbox?: BBox | null) => ({ text, filter: rect(bbox), bias, lang: 'fr', limit: String(limit), format: 'json' });

  return {
    name: 'geoapify',
    label: 'Geoapify',
    async suggest(q) {
      const data = await call('Geoapify', 'https://api.geoapify.com/v1/geocode/autocomplete', params(q, 7), key);
      const out: Suggestion[] = [];
      for (const r of (data.results ?? []) as GeoapifyResult[]) {
        if (!r.place_id || r.lat == null || r.lon == null) continue;
        const res = toResolved(r);
        picked.set(r.place_id, res);
        out.push({ id: r.place_id, title: r.address_line1 ?? res.label, label: res.label, resultType: res.resultType, position: res.position });
      }
      if (picked.size > 5000) picked.delete(picked.keys().next().value!);
      return out;
    },
    async lookup(id) {
      const r = picked.get(id);
      if (!r) throw new GeocodeError('Suggestion expirée : relancez la recherche.', 404);
      return r;
    },
    async geocode(q, bbox) {
      const data = await call('Geoapify', 'https://api.geoapify.com/v1/geocode/search', params(q, 1, bbox), key);
      const r = (data.results ?? [])[0] as GeoapifyResult | undefined;
      return r && r.lat != null && r.lon != null ? toResolved(r) : null;
    },
    async geocodeStructured(a) {
      const p: Record<string, string> = { city: a.city, country: 'Maroc', filter: rect(a.bbox), bias, lang: 'fr', limit: '1', format: 'json' };
      if (a.street) p.street = a.street;
      if (a.houseNumber) p.housenumber = a.houseNumber;
      const data = await call('Geoapify', 'https://api.geoapify.com/v1/geocode/search', p, key);
      const r = (data.results ?? [])[0] as GeoapifyResult | undefined;
      return r && r.lat != null && r.lon != null ? toResolved(r) : null;
    },
    async searchPlace(q, bbox) {
      // Le géocodeur Geoapify trouve aussi les lieux nommés (bâtiments, résidences) présents dans OpenStreetMap.
      return this.geocode(q, bbox);
    },
  };
}

// -------------------------------------------------------------------- HERE

interface HereItem {
  id?: string;
  title?: string;
  resultType?: string;
  houseNumberType?: string;
  address?: { label?: string; street?: string; houseNumber?: string };
  position?: { lat: number; lng: number };
  scoring?: { queryScore?: number };
}

function makeHere(key: string): Provider {
  const at = `${config.casablanca.lat},${config.casablanca.lng}`;
  const atOf = (bbox?: BBox | null) => (bbox ? `${(bbox[1] + bbox[3]) / 2},${(bbox[0] + bbox[2]) / 2}` : at);
  const toResolved = (i: HereItem): Resolved => ({
    id: i.id ?? null,
    label: i.address?.label ?? i.title ?? '',
    resultType: i.resultType ?? 'inconnu',
    houseNumberType: i.houseNumberType ?? null,
    queryScore: typeof i.scoring?.queryScore === 'number' ? i.scoring.queryScore : null,
    position: i.position!,
    street: i.address?.street ?? null,
    houseNumber: i.address?.houseNumber ?? null,
  });
  return {
    name: 'here',
    label: 'HERE',
    async suggest(q) {
      const data = await call('HERE', 'https://autosuggest.search.hereapi.com/v1/autosuggest', { q, at, in: 'countryCode:MAR', lang: 'fr', limit: '7' }, key);
      return ((data.items ?? []) as HereItem[])
        .filter((i) => i.id && i.position)
        .map((i) => ({ id: i.id!, title: i.title ?? '', label: i.address?.label ?? i.title ?? '', resultType: i.resultType ?? 'inconnu', position: i.position ?? null }));
    },
    async lookup(id) {
      const item: HereItem = await call('HERE', 'https://lookup.search.hereapi.com/v1/lookup', { id, lang: 'fr' }, key);
      if (!item?.position) throw new GeocodeError('HERE n’a renvoyé aucune position pour ce résultat.', 404);
      return toResolved(item);
    },
    async geocode(q, bbox) {
      const data = await call('HERE', 'https://geocode.search.hereapi.com/v1/geocode', { q, at: atOf(bbox), in: 'countryCode:MAR', lang: 'fr', limit: '1' }, key);
      const item = (data.items ?? [])[0] as HereItem | undefined;
      return item?.position ? toResolved(item) : null;
    },
    async geocodeStructured(a) {
      const qq = [
        a.houseNumber && `houseNumber=${a.houseNumber}`, a.street && `street=${a.street}`,
        a.district && `district=${a.district}`, `city=${a.city}`, 'country=MAR',
      ].filter(Boolean).join(';');
      const data = await call('HERE', 'https://geocode.search.hereapi.com/v1/geocode', { qq, at: atOf(a.bbox), in: 'countryCode:MAR', lang: 'fr', limit: '1' }, key);
      const item = (data.items ?? [])[0] as HereItem | undefined;
      return item?.position ? toResolved(item) : null;
    },
    async searchPlace(q, bbox) {
      // « discover » couvre les lieux nommés (résidences, immeubles, lotissements) en plus des adresses.
      const data = await call('HERE', 'https://discover.search.hereapi.com/v1/discover', { q, at: atOf(bbox), in: 'countryCode:MAR', lang: 'fr', limit: '1' }, key);
      const item = (data.items ?? [])[0] as HereItem | undefined;
      if (!item?.position) return null;
      const r = toResolved(item);
      // Le nom du lieu (title) est conservé dans le libellé pour pouvoir le vérifier.
      return item.title && !r.label.startsWith(item.title) ? { ...r, label: `${item.title}, ${r.label}` } : r;
    },
  };
}

// --------------------------------------------------------------- Sélection

function selectProviders(): Provider[] {
  const geoapify = config.geoapifyApiKey ? makeGeoapify(config.geoapifyApiKey) : null;
  const here = config.hereApiKey ? makeHere(config.hereApiKey) : null;
  switch (config.geocoder) {
    case 'here': return here ? [here] : [];
    case 'geoapify': return geoapify ? [geoapify] : [];
    default: return [geoapify, here].filter((x): x is Provider => x !== null); // combine / auto
  }
}

/** Fournisseurs dans l'ordre d'essai ; le premier sert aussi aux suggestions de l'onglet « Adresse unique ». */
let providersCache: Provider[] | null = null;
const providersList = () => (providersCache ??= selectProviders());

export const geocoderConfigured = () => providersList().length > 0;
export const geocoderName = (): string | null => (providersList().length ? providersList().map((p) => p.label).join(' + ') : null);

function active(): Provider {
  if (!providersList().length) {
    throw new GeocodeError('Géocodage indisponible : aucune clé configurée sur le serveur (GEOAPIFY_API_KEY ou HERE_API_KEY).', 503);
  }
  return providersList()[0];
}

const tag = (label: string) => (r: Resolved | null) => (r ? { ...r, provider: label } : r);

export interface GeocoderHandle {
  label: string;
  geocode(q: string, bbox?: BBox | null): Promise<Resolved | null>;
  geocodeStructured(a: StructuredQuery): Promise<Resolved | null>;
  searchPlace(q: string, bbox?: BBox | null): Promise<Resolved | null>;
}

/** Chaîne de fournisseurs pour le traitement par lot (essai successif). */
export function geocoderChain(): GeocoderHandle[] {
  return providersList().map((p) => ({
    label: p.label,
    geocode: (q, bbox) => p.geocode(q, bbox).then(tag(p.label)),
    geocodeStructured: (a) => p.geocodeStructured(a).then(tag(p.label)),
    searchPlace: (q, bbox) => p.searchPlace(q, bbox).then(tag(p.label)),
  }));
}

export const suggest = (q: string) => active().suggest(q);
export const lookup = (id: string) => active().lookup(id).then((r) => ({ ...r, provider: active().label }));
export const geocode = (q: string, bbox?: BBox | null) => active().geocode(q, bbox).then(tag(active().label));
