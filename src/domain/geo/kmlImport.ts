// Ported from the validated prototype (integration-kit/reference/geocodage-eligibilite/geo/kmlImport.ts).
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { kml } from '@tmcw/togeojson';
import type { Geometry, Position } from 'geojson';
import type { ZoneFeature } from './types.js';

export class ImportError extends Error {}

/** Propriétés de style ajoutées par togeojson, sans valeur métier. */
const STYLE_KEYS = new Set([
  'styleUrl', 'styleHash', 'styleMapHash', 'stroke', 'stroke-opacity', 'stroke-width',
  'fill', 'fill-opacity', 'icon', 'icon-scale', 'icon-color', 'icon-opacity', 'label-scale',
]);

export async function readKmlText(buf: Uint8Array, filename: string): Promise<string> {
  const lower = filename.toLowerCase();
  const isZip = buf.length > 1 && buf[0] === 0x50 && buf[1] === 0x4b;
  if (lower.endsWith('.kmz') || isZip) {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(buf);
    } catch {
      throw new ImportError('Archive KMZ illisible.');
    }
    const entries = Object.values(zip.files).filter((f) => !f.dir && f.name.toLowerCase().endsWith('.kml'));
    if (!entries.length) throw new ImportError('Aucun fichier .kml trouvé dans le KMZ.');
    const main = entries.find((e) => /(^|\/)doc\.kml$/i.test(e.name)) ?? entries[0];
    return main.async('string');
  }
  if (lower.endsWith('.kml')) return new TextDecoder().decode(buf);
  throw new ImportError('Format non supporté : fichier .kmz ou .kml attendu.');
}

function collectPolygons(g: Geometry | null, out: Position[][][]): number {
  if (!g) return 1;
  switch (g.type) {
    case 'Polygon':
      out.push(g.coordinates);
      return 0;
    case 'MultiPolygon':
      out.push(...g.coordinates);
      return 0;
    case 'GeometryCollection':
      return g.geometries.reduce((n, c) => n + collectPolygons(c, out), 0);
    default:
      return 1;
  }
}

const to2d = (p: Position): Position => [p[0], p[1]];

export interface ParsedLayer {
  features: ZoneFeature[];
  ignored: { reason: string; count: number }[];
}

/** Convertit un KML en entités GeoJSON polygonales (Polygon / MultiPolygon). */
export function kmlToZones(kmlText: string): ParsedLayer {
  const doc = new DOMParser().parseFromString(kmlText, 'text/xml');
  if (!doc || !doc.documentElement || doc.getElementsByTagName('kml').length === 0) {
    throw new ImportError('Document KML invalide.');
  }
  const fc = kml(doc as unknown as Document);
  const features: ZoneFeature[] = [];
  let noPolygon = 0;
  let mixedParts = 0;

  for (const f of fc.features) {
    const polys: Position[][][] = [];
    const nonPoly = collectPolygons(f.geometry as Geometry | null, polys);
    if (!polys.length) {
      noPolygon++;
      continue;
    }
    if (nonPoly) mixedParts++;
    const properties: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(f.properties ?? {})) {
      if (!STYLE_KEYS.has(k) && v !== null && v !== undefined && v !== '') properties[k] = v;
    }
    const clean = polys.map((rings) => rings.map((r) => r.map(to2d)));
    features.push({
      type: 'Feature',
      properties,
      geometry: clean.length === 1
        ? { type: 'Polygon', coordinates: clean[0] }
        : { type: 'MultiPolygon', coordinates: clean },
    });
  }

  const ignored = [];
  if (noPolygon) ignored.push({ reason: 'Entités sans polygone (points, lignes) ignorées', count: noPolygon });
  if (mixedParts) ignored.push({ reason: 'Parties non polygonales retirées d’entités mixtes', count: mixedParts });
  return { features, ignored };
}
