// Ported from the validated prototype (integration-kit/reference/geocodage-eligibilite/types.ts).
import type { Feature, MultiPolygon, Polygon } from 'geojson';

export type BBox = [number, number, number, number];
export type ZoneFeature = Feature<Polygon | MultiPolygon, Record<string, unknown>>;

export type LayerStatus = 'en_attente' | 'validee' | 'rejetee';
/** eligibilite = frontière de couverture utilisée pour le verdict ; reference = affichage seul. */
export type LayerRole = 'eligibilite' | 'reference';

export interface FieldMapping {
  secteur: string | null;
  dc: string | null;
  zo: string | null;
  label: string | null;
}

/** Restreint les entités d'une couche utilisées comme zones d'éligibilité. */
export interface EligibilityFilter {
  key: string;
  mode: 'renseigne' | 'egal';
  value: string | null;
}

export interface AttributeSummary {
  key: string;
  filled: number;
  distinct: number;
  top: { value: string; count: number }[];
}

export interface LayerReport {
  featureCount: number;
  polygonParts: number;
  multiPartFeatures: number;
  holes: number;
  ignored: { reason: string; count: number }[];
  bbox: BBox | null;
  outsideCasablanca: number;
  attributes: AttributeSummary[];
  invalidRings: number;
  selfIntersecting: number;
  overlapping: number;
  overlapExamples: { a: string; b: string }[];
  duplicateNames: number;
  areaM2: { min: number; median: number; max: number } | null;
  warnings: string[];
}

export interface LayerMeta {
  id: string;
  name: string;
  originalFilename: string;
  importedAt: string;
  status: LayerStatus;
  role: LayerRole | null;
  fieldMapping: FieldMapping;
  eligibilityFilter: EligibilityFilter | null;
  /** Nombre d'entités retenues comme zones d'éligibilité après filtre. */
  eligibleCount: number | null;
  validation: { decision: LayerStatus; by: string; at: string; comment: string } | null;
  report: LayerReport;
}

export type CheckStatus = 'DANS_ZONE' | 'HORS_ZONE' | 'A_CONFIRMER';

export interface GeoQuality {
  source: 'here' | 'manuel' | 'fichier';
  query: string | null;
  label: string | null;
  resultType: string | null;
  houseNumberType: string | null;
  queryScore: number | null;
  hereId: string | null;
  /** Fournisseur ayant géocodé l'adresse (Geoapify, HERE). Absent dans l'historique ancien = HERE. */
  provider?: string | null;
}

export interface ZoneInfo {
  layerId: string;
  layerName: string;
  featureId: number;
  secteur: string | null;
  dc: string | null;
  zo: string | null;
  label: string | null;
  properties: Record<string, unknown>;
}

export interface CheckResult {
  id: string;
  createdAt: string;
  status: CheckStatus;
  score: number;
  geocodeScore: number;
  reasons: string[];
  position: { lat: number; lng: number };
  geocode: GeoQuality;
  zone: ZoneInfo | null;
  otherMatches: ZoneInfo[];
  /** Dans une zone : distance approximative au bord de la couverture (borne inférieure, null si > 3 × marge). Hors zone : distance à la zone la plus proche. */
  boundaryDistanceM: number | null;
  coverageEdge: 'loin' | 'proche' | null;
  nearestZone: (ZoneInfo & { distanceM: number }) | null;
  /** DC du point : zone contenante, sinon polygone IAM contenant, sinon zone la plus proche. */
  dcArea: { dc: string; source: 'zone' | 'polygone' | 'plus_proche'; distanceM: number } | null;
  /** Correspondances dans des couches NON validées : information seulement, jamais utilisée pour le verdict. */
  indicative: (ZoneInfo & { layerStatus: LayerStatus })[];
  eligibilityLayers: { id: string; name: string; validatedAt: string | null }[];
  note: string | null;
}
