// Pure part of the prototype's layerStore.ts (integration-kit/reference/geocodage-eligibilite/services/):
// loaded layers, eligibility filter, suggested field mapping, and the arrondissement / quartier → extent + DC
// reference used to restrict geocoding to the right area. Storage is handled by the server (api/_lib/kmz.ts).
import type { BBox, EligibilityFilter, FieldMapping, LayerMeta, ZoneFeature } from './types.js';
import { SpatialIndex } from './spatialIndex.js';

/** Extent and DC of an arrondissement or a quartier, from the COMMUNE / QUARTIER attributes of the KMZ. */
export interface AreaRef {
  bbox: BBox;
  dc: string | null;
  /** Every DC present in the area (a quartier or an arrondissement can overlap several) */
  dcs: string[];
  count: number;
}

const foldKey = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** DC comparison key: ignores case, accents and the "CHOCK" / "CHOK" variant of the IAM KMZ. */
export const dcKey = (s: unknown) => foldKey(s).replace(/ck/g, 'k');

export const areaKey = (commune: string, quartier?: string | null) => (quartier ? `${foldKey(commune)}|${foldKey(quartier)}` : foldKey(commune));

export interface LoadedLayer {
  meta: LayerMeta;
  features: ZoneFeature[];
  /** Every feature (display, information) */
  index: SpatialIndex;
  /** Features kept as eligibility zones (after the validation filter) */
  eligible: SpatialIndex;
}

/** Structural attributes derived from a coded name "PREFIX-TYPE-…" (e.g. OCCHA04-ZO-111.422/2). */
export const DERIVED_PREFIX = 'NOM_PREFIXE';
export const DERIVED_TYPE = 'NOM_TYPE';
const CODED_NAME = /^([A-Za-z0-9]+)-([A-Za-z]+)-\S/;

export function addDerivedAttributes(features: ZoneFeature[]) {
  for (const f of features) {
    const m = CODED_NAME.exec(String(f.properties.name ?? ''));
    if (m) {
      f.properties[DERIVED_PREFIX] = m[1];
      f.properties[DERIVED_TYPE] = m[2].toUpperCase();
    }
  }
}

export function matchesFilter(f: ZoneFeature, filter: EligibilityFilter | null): boolean {
  if (!filter) return true;
  const v = f.properties[filter.key];
  if (v === undefined || v === null || v === '') return false;
  return filter.mode === 'renseigne' || String(v) === filter.value;
}

export function buildEligible(features: ZoneFeature[], filter: EligibilityFilter | null) {
  const ids = features.flatMap((f, i) => (matchesFilter(f, filter) ? [i] : []));
  return new SpatialIndex(features, ids);
}

export function loadLayer(meta: LayerMeta, features: ZoneFeature[]): LoadedLayer {
  return { meta, features, index: new SpatialIndex(features), eligible: buildEligible(features, meta.eligibilityFilter) };
}

/** Suggested attribute mapping, to be confirmed by the operator when validating. */
export function suggestMapping(keys: string[]): FieldMapping {
  const find = (re: RegExp) => keys.find(k => re.test(k)) ?? null;
  return {
    secteur: find(/^secteur$|^sector$/i),
    dc: find(/^dc$/i),
    zo: find(/^zo$/i),
    label: find(/^name$/i) ?? find(/^quartier$/i),
  };
}

/** Only layers validated AND declared "eligibility zone" take part in the verdict. */
export const isEligibilityLayer = (m: LayerMeta) => m.status === 'validee' && m.role === 'eligibilite';

/**
 * Arrondissement / quartier → extent + dominant DC, from the validated eligibility layers. Used to restrict
 * geocoding to the right quartier and to give the DC of an address that cannot be geocoded.
 */
export function buildAreaRefs(layers: LoadedLayer[]): { communes: Map<string, AreaRef>; quartiers: Map<string, AreaRef> } {
  const communes = new Map<string, AreaRef>();
  const quartiers = new Map<string, AreaRef>();
  const dcCounts = new Map<AreaRef, Map<string, number>>();
  const add = (m: Map<string, AreaRef>, key: string, [w, s, e, n]: BBox, dc: string | null) => {
    let ref = m.get(key);
    if (!ref) {
      ref = { bbox: [w, s, e, n], dc: null, dcs: [], count: 0 };
      m.set(key, ref);
      dcCounts.set(ref, new Map());
    } else {
      ref.bbox = [Math.min(ref.bbox[0], w), Math.min(ref.bbox[1], s), Math.max(ref.bbox[2], e), Math.max(ref.bbox[3], n)];
    }
    ref.count++;
    if (dc) dcCounts.get(ref)!.set(dc, (dcCounts.get(ref)!.get(dc) ?? 0) + 1);
  };
  for (const l of layers.filter(x => isEligibilityLayer(x.meta))) {
    const dcField = l.meta.fieldMapping.dc;
    l.features.forEach((f, fid) => {
      const c = f.properties.COMMUNE;
      if (!c) return;
      const dc = dcField && f.properties[dcField] != null ? String(f.properties[dcField]) : null;
      const bb = l.index.bbox(fid);
      add(communes, areaKey(String(c)), bb, dc);
      if (f.properties.QUARTIER) add(quartiers, areaKey(String(c), String(f.properties.QUARTIER)), bb, dc);
    });
  }
  for (const [ref, counts] of dcCounts) {
    // Spelling variants of the same DC are merged; the most frequent spelling is kept
    const merged = new Map<string, { name: string; best: number; total: number }>();
    for (const [name, n] of counts) {
      const k = dcKey(name);
      const m = merged.get(k) ?? { name, best: 0, total: 0 };
      if (n > m.best) { m.best = n; m.name = name; }
      m.total += n;
      merged.set(k, m);
    }
    const sorted = [...merged.values()].sort((a, b) => b.total - a.total);
    ref.dc = sorted[0]?.name ?? null;
    ref.dcs = sorted.map(m => m.name);
  }
  return { communes, quartiers };
}
