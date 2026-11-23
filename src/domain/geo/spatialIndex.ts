// Ported from the validated prototype (integration-kit/reference/geocodage-eligibilite/geo/spatialIndex.ts).
import Flatbush from 'flatbush';
import type { BBox, ZoneFeature } from './types.js';
import { bboxOfPolys, distanceToBoundaryM, pointInPolys, polygonsOf, type Poly } from './geometry.js';

/**
 * Index spatial en mémoire (R-tree statique). Remplaçable par PostGIS :
 * containing() ≈ ST_Contains, nearest() ≈ ORDER BY geom <-> point, search() ≈ geom && ST_MakeEnvelope.
 * Les identifiants renvoyés sont toujours les positions dans le tableau `features` d'origine,
 * même quand l'index ne porte que sur un sous-ensemble (`subset`).
 */
export class SpatialIndex {
  private readonly ids: number[];
  private readonly polys: Poly[][];
  private readonly bboxes: BBox[];
  private readonly index: Flatbush | null;

  constructor(features: ZoneFeature[], subset?: number[]) {
    this.ids = subset ?? features.map((_, i) => i);
    this.polys = this.ids.map((fid) => polygonsOf(features[fid]));
    this.bboxes = this.polys.map(bboxOfPolys);
    if (!this.ids.length) {
      this.index = null;
      return;
    }
    this.index = new Flatbush(this.ids.length);
    for (const [w, s, e, n] of this.bboxes) this.index.add(w, s, e, n);
    this.index.finish();
  }

  get size() {
    return this.ids.length;
  }

  private slot(fid: number): number {
    const k = this.ids.length === this.polys.length && this.ids[fid] === fid ? fid : this.ids.indexOf(fid);
    if (k < 0) throw new Error(`Entité ${fid} absente de l'index`);
    return k;
  }

  bbox(fid: number): BBox {
    return this.bboxes[this.slot(fid)];
  }

  containing(lng: number, lat: number): number[] {
    if (!this.index) return [];
    return this.index.search(lng, lat, lng, lat).filter((k) => pointInPolys(lng, lat, this.polys[k])).map((k) => this.ids[k]);
  }

  covers(lng: number, lat: number): boolean {
    if (!this.index) return false;
    return this.index.search(lng, lat, lng, lat).some((k) => pointInPolys(lng, lat, this.polys[k]));
  }

  boundaryDistanceM(fid: number, lng: number, lat: number): number {
    return distanceToBoundaryM(lng, lat, this.polys[this.slot(fid)]);
  }

  /** Zone la plus proche (distance exacte au contour) parmi les candidats les plus proches en emprise. */
  nearest(lng: number, lat: number, candidates = 25): { fid: number; distanceM: number } | null {
    if (!this.index) return null;
    let best: { fid: number; distanceM: number } | null = null;
    for (const k of this.index.neighbors(lng, lat, candidates)) {
      const d = distanceToBoundaryM(lng, lat, this.polys[k]);
      if (!best || d < best.distanceM) best = { fid: this.ids[k], distanceM: d };
    }
    return best;
  }

  search([w, s, e, n]: BBox): number[] {
    return this.index ? this.index.search(w, s, e, n).map((k) => this.ids[k]) : [];
  }
}
