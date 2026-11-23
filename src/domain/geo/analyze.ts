// Ported from the validated prototype (integration-kit/reference/geocodage-eligibilite/geo/analyze.ts).
import { CASABLANCA_BBOX } from './geoConfig.js';
import type { AttributeSummary, BBox, LayerReport, ZoneFeature } from './types.js';
import {
  bboxOfPolys, interiorPoint, polygonsOf, polysAreaM2, ringIsValid, ringSelfIntersects,
} from './geometry.js';
import { SpatialIndex } from './spatialIndex.js';

const nameOf = (f: ZoneFeature, i: number) => String(f.properties.name ?? f.properties.QUARTIER ?? `#${i}`);

/** Rapport de contrôle qualité présenté à l'opérateur avant toute validation de couche. */
export function analyzeLayer(features: ZoneFeature[], ignored: LayerReport['ignored']): LayerReport {
  const warnings: string[] = [];
  let polygonParts = 0, multiPartFeatures = 0, holes = 0, invalidRings = 0, selfIntersecting = 0, outside = 0;
  let bbox: BBox | null = null;
  const areas: number[] = [];
  const attrs = new Map<string, Map<string, number>>();
  const names = new Map<string, number>();
  const [cw, cs, ce, cn] = CASABLANCA_BBOX;

  features.forEach((f, i) => {
    const polys = polygonsOf(f);
    polygonParts += polys.length;
    if (polys.length > 1) multiPartFeatures++;
    let bad = false, kinks = false;
    for (const p of polys) {
      holes += Math.max(0, p.length - 1);
      for (const r of p) {
        if (!ringIsValid(r)) bad = true;
        else if (ringSelfIntersects(r)) kinks = true;
      }
    }
    if (bad) invalidRings++;
    if (kinks) selfIntersecting++;
    const [w, s, e, n] = bboxOfPolys(polys);
    bbox = bbox ? [Math.min(bbox[0], w), Math.min(bbox[1], s), Math.max(bbox[2], e), Math.max(bbox[3], n)] : [w, s, e, n];
    if (e < cw || w > ce || n < cs || s > cn) outside++;
    areas.push(polysAreaM2(polys));
    for (const [k, v] of Object.entries(f.properties)) {
      const m = attrs.get(k) ?? new Map<string, number>();
      const sv = String(v);
      m.set(sv, (m.get(sv) ?? 0) + 1);
      attrs.set(k, m);
    }
    const nm = nameOf(f, i);
    names.set(nm, (names.get(nm) ?? 0) + 1);
  });

  const attributes: AttributeSummary[] = [...attrs.entries()].map(([key, m]) => ({
    key,
    filled: [...m.values()].reduce((a, b) => a + b, 0),
    distinct: m.size,
    top: [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([value, count]) => ({ value, count })),
  }));

  // Chevauchements (indicatif) : le point intérieur d'une zone tombe-t-il dans une autre zone ?
  const index = new SpatialIndex(features);
  let overlapping = 0;
  const overlapExamples: { a: string; b: string }[] = [];
  features.forEach((f, i) => {
    const pt = interiorPoint(polygonsOf(f));
    if (!pt) return;
    const others = index.containing(pt[0], pt[1]).filter((j) => j !== i);
    if (others.length) {
      overlapping++;
      if (overlapExamples.length < 10) overlapExamples.push({ a: nameOf(f, i), b: nameOf(features[others[0]], others[0]) });
    }
  });

  const duplicateNames = [...names.values()].filter((c) => c > 1).reduce((a, c) => a + c, 0);
  areas.sort((a, b) => a - b);

  const keys = new Set(attrs.keys());
  const has = (re: RegExp) => [...keys].some((k) => re.test(k));
  if (!features.length) warnings.push('Aucun polygone exploitable dans le fichier.');
  if (!has(/(^|[_\s])zo([_\s]|$)/i)) warnings.push('Aucun attribut « ZO » détecté.');
  if (!has(/secteur|sector/i)) warnings.push('Aucun attribut « secteur » détecté.');
  if (!has(/eligib|ftth|fibre|fiber|couverture|coverage|statut|status|etat/i)) {
    warnings.push('Aucun attribut indiquant l’éligibilité FTTH / l’état de déploiement : la couche ressemble à un découpage géographique, pas à une couverture.');
  }
  if (overlapping) warnings.push(`${overlapping} zones chevauchent une autre zone (contrôle indicatif).`);
  if (outside) warnings.push(`${outside} zones sont hors de l’emprise du Grand Casablanca.`);
  if (invalidRings) warnings.push(`${invalidRings} zones ont un contour non fermé ou trop court.`);
  if (selfIntersecting) warnings.push(`${selfIntersecting} zones ont un contour auto-intersecté.`);

  return {
    featureCount: features.length,
    polygonParts,
    multiPartFeatures,
    holes,
    ignored,
    bbox,
    outsideCasablanca: outside,
    attributes,
    invalidRings,
    selfIntersecting,
    overlapping,
    overlapExamples,
    duplicateNames,
    areaM2: areas.length
      ? { min: Math.round(areas[0]), median: Math.round(areas[Math.floor(areas.length / 2)]), max: Math.round(areas[areas.length - 1]) }
      : null,
    warnings,
  };
}
