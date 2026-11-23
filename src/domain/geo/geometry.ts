// Ported from the validated prototype (integration-kit/reference/geocodage-eligibilite/geo/geometry.ts).
import type { Position } from 'geojson';
import type { BBox, ZoneFeature } from './types.js';

export type Ring = Position[];
export type Poly = Ring[];

export function polygonsOf(f: ZoneFeature): Poly[] {
  return f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
}

export function bboxOfPolys(polys: Poly[]): BBox {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const poly of polys) for (const [x, y] of poly[0] ?? []) {
    if (x < w) w = x;
    if (x > e) e = x;
    if (y < s) s = y;
    if (y > n) n = y;
  }
  return [w, s, e, n];
}

/** Ray casting ; un point exactement sur le bord peut tomber d'un côté ou de l'autre (géré par la marge de frontière). */
export function pointInRing(x: number, y: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInPolys(x: number, y: number, polys: Poly[]): boolean {
  return polys.some((p) => p.length > 0 && pointInRing(x, y, p[0]) && !p.slice(1).some((h) => pointInRing(x, y, h)));
}

const M_PER_DEG_LAT = 110_574;

/** Projection équirectangulaire locale (précise à quelques cm sur l'échelle d'une ville). */
function projector(lat0: number) {
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  return (p: Position, lng0: number): [number, number] => [(p[0] - lng0) * kx, (p[1] - lat0) * M_PER_DEG_LAT];
}

/** Distance minimale (m) entre un point et le contour (anneaux extérieurs et trous) d'un polygone. */
export function distanceToBoundaryM(lng: number, lat: number, polys: Poly[]): number {
  const proj = projector(lat);
  let best = Infinity;
  for (const poly of polys) for (const ring of poly) {
    for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = proj(ring[i - 1], lng);
      const [bx, by] = proj(ring[i], lng);
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (-ax * dx - ay * dy) / len2));
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (d < best) best = d;
    }
  }
  return best;
}

export function ringAreaM2(ring: Ring): number {
  if (ring.length < 3) return 0;
  const lat0 = ring[0][1], lng0 = ring[0][0];
  const proj = projector(lat0);
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = proj(ring[i], lng0);
    const [xj, yj] = proj(ring[j], lng0);
    a += xj * yi - xi * yj;
  }
  return Math.abs(a) / 2;
}

export function polysAreaM2(polys: Poly[]): number {
  return polys.reduce((s, p) => s + ringAreaM2(p[0] ?? []) - p.slice(1).reduce((h, r) => h + ringAreaM2(r), 0), 0);
}

function segmentsCross(a: Position, b: Position, c: Position, d: Position): boolean {
  const o = (p: Position, q: Position, r: Position) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
  return o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0 && o1 !== o2 && o3 !== o4;
}

/** Détection naïve d'auto-intersection (croisements stricts entre segments non adjacents). */
export function ringSelfIntersects(ring: Ring, maxVertices = 3000): boolean {
  const n = ring.length - 1;
  if (n < 4 || n > maxVertices) return false;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsCross(ring[i], ring[i + 1], ring[j], ring[j + 1])) return true;
    }
  }
  return false;
}

export function ringIsValid(ring: Ring): boolean {
  if (ring.length < 4) return false;
  const a = ring[0], b = ring[ring.length - 1];
  return a[0] === b[0] && a[1] === b[1];
}

/** Point représentatif : moyenne des sommets de l'anneau extérieur le plus grand, s'il est intérieur. */
export function interiorPoint(polys: Poly[]): Position | null {
  let best: Poly | null = null, bestArea = -1;
  for (const p of polys) {
    const a = ringAreaM2(p[0] ?? []);
    if (a > bestArea) { bestArea = a; best = p; }
  }
  if (!best) return null;
  const ring = best[0].slice(0, -1);
  if (!ring.length) return null;
  const x = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  const y = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  return pointInPolys(x, y, [best]) ? [x, y] : null;
}
