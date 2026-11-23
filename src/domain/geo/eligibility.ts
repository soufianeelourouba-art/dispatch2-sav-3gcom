// Ported from the validated prototype (integration-kit/reference/geocodage-eligibilite/services/eligibility.ts).
import { BOUNDARY_MARGIN_M, CASABLANCA_BBOX, MIN_GEOCODE_SCORE, VERDICT } from './geoConfig.js';
import type { CheckResult, CheckStatus, GeoQuality, ZoneInfo } from './types.js';
import type { LoadedLayer } from './layers.js';

/**
 * Précision de la position (0-100) selon le niveau de résultat du géocodeur.
 * Barème volontairement prudent : seul un numéro de rue adressé (PA) ou un placement manuel
 * permet d'atteindre le seuil d'un verdict automatique.
 */
export function geocodePrecision(g: GeoQuality): number {
  if (g.source === 'manuel' || g.source === 'fichier') return 85;
  let base: number;
  switch (g.resultType) {
    case 'houseNumber': base = g.houseNumberType === 'interpolated' ? 75 : 95; break;
    case 'place': base = 75; break;
    case 'intersection': base = 60; break;
    case 'street': base = 45; break;
    case 'postalCodePoint': base = 40; break;
    case 'locality': base = 20; break;
    case 'administrativeArea': base = 5; break;
    default: base = 30;
  }
  return Math.round(g.queryScore != null ? base * Math.max(0, Math.min(1, g.queryScore)) : base);
}

function zoneInfo(layer: LoadedLayer, fid: number): ZoneInfo {
  const props = layer.features[fid].properties;
  const get = (k: string | null) => (k && props[k] != null ? String(props[k]) : null);
  const m = layer.meta.fieldMapping;
  return {
    layerId: layer.meta.id,
    layerName: layer.meta.name,
    featureId: fid,
    secteur: get(m.secteur),
    dc: get(m.dc),
    zo: get(m.zo),
    label: get(m.label),
    properties: props,
  };
}

const fmtM = (d: number) => `${Math.round(d)} m`;

/**
 * Plus petit rayon (m) auquel un point sondé sort de la couverture, ou null si la couverture
 * s'étend au-delà de 3 × marge dans toutes les directions. Résolution : marge/2, 16 directions.
 */
export function coverageEdgeDistance(lng: number, lat: number, layers: LoadedLayer[], margin: number): number | null {
  const kx = 111_320 * Math.cos((lat * Math.PI) / 180);
  const covered = (x: number, y: number) => layers.some((l) => l.eligible.covers(x, y));
  for (let r = margin / 2; r <= 3 * margin + 1e-9; r += margin / 2) {
    for (let k = 0; k < 16; k++) {
      const a = (k * Math.PI) / 8;
      if (!covered(lng + (r * Math.cos(a)) / kx, lat + (r * Math.sin(a)) / 110_574)) return r;
    }
  }
  return null;
}

/** Détermine le DC même hors zone, à partir de tous les polygones des couches d'éligibilité. */
function findDc(lng: number, lat: number, layers: LoadedLayer[], zone: ZoneInfo | null, nearest: CheckResult['nearestZone']): CheckResult['dcArea'] {
  if (zone?.dc) return { dc: zone.dc, source: 'zone', distanceM: 0 };
  for (const l of layers) {
    for (const fid of l.index.containing(lng, lat)) {
      const z = zoneInfo(l, fid);
      if (z.dc) return { dc: z.dc, source: 'polygone', distanceM: 0 };
    }
  }
  let best: CheckResult['dcArea'] = nearest?.dc ? { dc: nearest.dc, source: 'plus_proche', distanceM: nearest.distanceM } : null;
  for (const l of layers) {
    const nr = l.index.nearest(lng, lat);
    if (!nr) continue;
    const z = zoneInfo(l, nr.fid);
    if (z.dc && (!best || nr.distanceM < best.distanceM)) best = { dc: z.dc, source: 'plus_proche', distanceM: nr.distanceM };
  }
  return best;
}

export interface EvaluateInput {
  lat: number;
  lng: number;
  geocode: GeoQuality;
  eligibility: LoadedLayer[];
  others: LoadedLayer[];
  note?: string | null;
  marginM?: number;
  /** Règle binaire dans / hors polygone (par défaut selon config.verdict). */
  strict?: boolean;
  minGeocodeScore?: number;
}

export function evaluate(input: EvaluateInput): CheckResult {
  const { lat, lng, geocode, eligibility, others } = input;
  const margin = input.marginM ?? BOUNDARY_MARGIN_M;
  const minGeo = input.minGeocodeScore ?? MIN_GEOCODE_SCORE;
  const reasons: string[] = [];
  const geocodeScore = geocodePrecision(geocode);

  const indicative = others.flatMap((l) =>
    l.index.containing(lng, lat).map((fid) => ({ ...zoneInfo(l, fid), layerStatus: l.meta.status })),
  );

  const base = {
    id: globalThis.crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    position: { lat, lng },
    geocode,
    geocodeScore,
    indicative,
    eligibilityLayers: eligibility.map((l) => ({ id: l.meta.id, name: l.meta.name, validatedAt: l.meta.validation?.at ?? null })),
    note: input.note ?? null,
  };

  if (!eligibility.length) {
    return {
      ...base,
      status: 'A_CONFIRMER',
      score: 0,
      reasons: ['Aucune couche n’est encore validée comme zone d’éligibilité : aucun verdict automatique possible.'],
      zone: null,
      otherMatches: [],
      boundaryDistanceM: null,
      coverageEdge: null,
      nearestZone: null,
      dcArea: null,
    };
  }

  const [w, s, e, n] = CASABLANCA_BBOX;
  const outsideCity = lng < w || lng > e || lat < s || lat > n;
  if (outsideCity) reasons.push('Position hors de l’emprise du Grand Casablanca.');

  // Zones d'éligibilité contenant le point (après filtre de validation).
  const matches = eligibility.flatMap((l) =>
    l.eligible.containing(lng, lat).map((fid) => ({ layer: l, fid, d: l.eligible.boundaryDistanceM(fid, lng, lat) })),
  );
  matches.sort((a, b) => b.d - a.d);

  let status: CheckStatus;
  let boundaryDistanceM: number | null = null;
  let coverageEdge: CheckResult['coverageEdge'] = null;
  let nearestZone: CheckResult['nearestZone'] = null;
  const zone = matches[0] ? zoneInfo(matches[0].layer, matches[0].fid) : null;
  const otherMatches = matches.slice(1).map((m) => zoneInfo(m.layer, m.fid));

  if (matches.length) {
    status = 'DANS_ZONE';
    // Les plaques voisines se touchent : ce qui compte est le bord de la couverture (union des zones),
    // pas le contour de la plaque. On l'estime en sondant des cercles de rayon croissant.
    const edge = coverageEdgeDistance(lng, lat, eligibility, margin);
    coverageEdge = edge == null ? 'loin' : 'proche';
    boundaryDistanceM = edge;
    reasons.push(edge == null
      ? `Point à l’intérieur de la couverture, à plus de ${3 * margin} m de son bord.`
      : `Point à l’intérieur de la couverture, à moins de ${fmtM(edge)} de son bord.`);
    const sig = (z: ZoneInfo) => `${z.secteur}|${z.dc}|${z.zo}`;
    if (otherMatches.some((z) => sig(z) !== sig(zone!))) {
      status = 'A_CONFIRMER';
      reasons.push(`Le point appartient à ${matches.length} zones aux attributs différents (chevauchement) : rattachement à confirmer.`);
    } else if (matches[0].d < margin) {
      reasons.push(`Point à ${fmtM(matches[0].d)} du contour de sa plaque : rattachement (secteur/ZO) à vérifier si une plaque voisine diffère.`);
    }
  } else {
    status = 'HORS_ZONE';
    let best: { layer: LoadedLayer; fid: number; distanceM: number } | null = null;
    for (const l of eligibility) {
      const nr = l.eligible.nearest(lng, lat);
      if (nr && (!best || nr.distanceM < best.distanceM)) best = { layer: l, ...nr };
    }
    if (best) {
      boundaryDistanceM = best.distanceM;
      nearestZone = { ...zoneInfo(best.layer, best.fid), distanceM: best.distanceM };
      reasons.push(`Aucune zone d’éligibilité ne contient le point ; zone la plus proche à ${fmtM(best.distanceM)}.`);
    } else {
      reasons.push('Aucune zone d’éligibilité ne contient le point.');
    }
  }

  if (boundaryDistanceM != null && boundaryDistanceM < margin) {
    status = 'A_CONFIRMER';
    reasons.push(`Distance au bord de la couverture inférieure à la marge de sécurité (${margin} m).`);
  }
  if (geocodeScore < minGeo) {
    status = 'A_CONFIRMER';
    reasons.push(`Précision de la position insuffisante (${geocodeScore}/100, niveau « ${geocode.resultType ?? 'inconnu'} ») : positionnez le point manuellement.`);
  }
  if (outsideCity) status = 'A_CONFIRMER';

  // Fiabilité = précision de la position × robustesse vis-à-vis de la frontière.
  const d = boundaryDistanceM ?? Infinity;
  const boundaryFactor = d >= 3 * margin ? 1 : 0.6 + (0.4 * d) / (3 * margin);
  const score = Math.round(geocodeScore * boundaryFactor);

  // Règle stricte : seul compte le fait que le point soit dans un polygone KMZ.
  // Les motifs (précision, distance au bord…) restent affichés à titre d'information.
  if (input.strict ?? VERDICT === 'strict') status = matches.length ? 'DANS_ZONE' : 'HORS_ZONE';
  const dcArea = findDc(lng, lat, eligibility, zone, nearestZone);
  return { ...base, status, score, reasons, zone, otherMatches, boundaryDistanceM, coverageEdge, nearestZone, dcArea };
}
