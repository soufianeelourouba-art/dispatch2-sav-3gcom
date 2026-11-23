// Reference test of the validated prototype (geo/geo.test.ts), unchanged except paths and runner.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { evaluate, geocodePrecision } from './eligibility.js';
import type { LoadedLayer } from './layers.js';
import type { GeoQuality, LayerMeta, ZoneFeature } from './types.js';
import { distanceToBoundaryM, pointInPolys } from './geometry.js';
import { kmlToZones } from './kmlImport.js';
import { SpatialIndex } from './spatialIndex.js';

// Carré d'environ 1 km de côté au centre de Casablanca, avec un trou.
const sq: ZoneFeature = {
  type: 'Feature',
  properties: { SECTEUR: 'S1', DC: 'DC-A', ZO: 'ZO-7', name: 'Carré' },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [[-7.60, 33.57], [-7.59, 33.57], [-7.59, 33.58], [-7.60, 33.58], [-7.60, 33.57]],
      [[-7.596, 33.574], [-7.594, 33.574], [-7.594, 33.576], [-7.596, 33.576], [-7.596, 33.574]],
    ],
  },
};

const meta = (status: LayerMeta['status'], role: LayerMeta['role']): LayerMeta => ({
  id: 'l1', name: 'Test', originalFilename: 't.kml', importedAt: '', status, role,
  fieldMapping: { secteur: 'SECTEUR', dc: 'DC', zo: 'ZO', label: 'name' }, validation: null,
  eligibilityFilter: null, eligibleCount: null, report: {} as LayerMeta['report'],
});
const layer = (status: LayerMeta['status'], role: LayerMeta['role']): LoadedLayer =>
  ({ meta: meta(status, role), features: [sq], index: new SpatialIndex([sq]), eligible: new SpatialIndex([sq]) });
const precise: GeoQuality = { source: 'here', query: 'x', label: 'x', resultType: 'houseNumber', houseNumberType: 'PA', queryScore: 1, hereId: 'h' };

test('point dans polygone avec trou', () => {
  const p = [sq.geometry.coordinates] as any;
  assert.equal(pointInPolys(-7.598, 33.572, p), true);
  assert.equal(pointInPolys(-7.595, 33.575, p), false, 'dans le trou');
  assert.equal(pointInPolys(-7.61, 33.575, p), false);
});

test('distance au contour', () => {
  const d = distanceToBoundaryM(-7.598, 33.575, [sq.geometry.coordinates] as any);
  assert.ok(Math.abs(d - 185.6) < 2, `distance ${d}`);
});

test('DANS ZONE avec attributs mappés', () => {
  const r = evaluate({ strict: false, lat: 33.5715, lng: -7.5985, geocode: precise, eligibility: [layer('validee', 'eligibilite')], others: [] });
  assert.equal(r.status, 'DANS_ZONE');
  assert.equal(r.zone?.dc, 'DC-A');
  assert.equal(r.zone?.zo, 'ZO-7');
  assert.ok(r.score >= 90);
});

test('HORS ZONE avec zone la plus proche', () => {
  const r = evaluate({ strict: false, lat: 33.575, lng: -7.62, geocode: precise, eligibility: [layer('validee', 'eligibilite')], others: [] });
  assert.equal(r.status, 'HORS_ZONE');
  assert.ok(r.nearestZone && r.nearestZone.distanceM > 1500);
});

test('À CONFIRMER près de la frontière', () => {
  const r = evaluate({ strict: false, lat: 33.5701, lng: -7.595, geocode: precise, eligibility: [layer('validee', 'eligibilite')], others: [], marginM: 25 });
  assert.equal(r.status, 'A_CONFIRMER');
});

test('plaques adjacentes : pas de faux bord entre deux zones voisines', () => {
  const east: ZoneFeature = { ...sq, properties: { ...sq.properties, ZO: 'ZO-8' }, geometry: { type: 'Polygon', coordinates: [[[-7.59, 33.57], [-7.58, 33.57], [-7.58, 33.58], [-7.59, 33.58], [-7.59, 33.57]]] } };
  const l: LoadedLayer = { meta: meta('validee', 'eligibilite'), features: [sq, east], index: new SpatialIndex([sq, east]), eligible: new SpatialIndex([sq, east]) };
  const r = evaluate({ strict: false, lat: 33.5715, lng: -7.5901, geocode: precise, eligibility: [l], others: [], marginM: 25 });
  assert.equal(r.status, 'DANS_ZONE', r.reasons.join(' / '));
  assert.equal(r.coverageEdge, 'loin');
});

test('filtre d’éligibilité : entités exclues ignorées', () => {
  const l: LoadedLayer = { meta: meta('validee', 'eligibilite'), features: [sq], index: new SpatialIndex([sq]), eligible: new SpatialIndex([sq], []) };
  const r = evaluate({ strict: false, lat: 33.5715, lng: -7.5985, geocode: precise, eligibility: [l], others: [] });
  assert.equal(r.status, 'HORS_ZONE');
});

test('À CONFIRMER si géocodage au niveau rue', () => {
  const r = evaluate({ strict: false, lat: 33.5715, lng: -7.5985, geocode: { ...precise, resultType: 'street' }, eligibility: [layer('validee', 'eligibilite')], others: [] });
  assert.equal(r.status, 'A_CONFIRMER');
});

test('couche non validée : jamais de verdict, seulement indicatif', () => {
  const r = evaluate({ strict: false, lat: 33.5715, lng: -7.5985, geocode: precise, eligibility: [], others: [layer('en_attente', null)] });
  assert.equal(r.status, 'A_CONFIRMER');
  assert.equal(r.zone, null);
  assert.equal(r.indicative.length, 1);
});

test('précision du géocodage', () => {
  assert.equal(geocodePrecision(precise), 95);
  assert.equal(geocodePrecision({ ...precise, resultType: 'locality' }), 20);
  assert.equal(geocodePrecision({ ...precise, source: 'manuel' }), 85);
});

test('import KML avec MultiGeometry', () => {
  const kml = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>A</name><ExtendedData><Data name="DC"><value>X</value></Data></ExtendedData>
  <MultiGeometry><Polygon><outerBoundaryIs><LinearRing><coordinates>0,0 1,0 1,1 0,0</coordinates></LinearRing></outerBoundaryIs></Polygon>
  <Polygon><outerBoundaryIs><LinearRing><coordinates>2,2 3,2 3,3 2,2</coordinates></LinearRing></outerBoundaryIs></Polygon><Point><coordinates>5,5</coordinates></Point></MultiGeometry></Placemark>
  <Placemark><name>P</name><Point><coordinates>1,1</coordinates></Point></Placemark></Document></kml>`;
  const { features, ignored } = kmlToZones(kml);
  assert.equal(features.length, 1);
  assert.equal(features[0].geometry.type, 'MultiPolygon');
  assert.equal(features[0].properties.DC, 'X');
  assert.equal(ignored.length, 2);
});

test('règle stricte : dans le polygone = DANS ZONE même près du bord ou géocodage imprécis', () => {
  const l = layer('validee', 'eligibilite');
  assert.equal(evaluate({ strict: true, lat: 33.5701, lng: -7.595, geocode: { ...precise, resultType: 'street' }, eligibility: [l], others: [] }).status, 'DANS_ZONE');
  assert.equal(evaluate({ strict: true, lat: 33.5699, lng: -7.595, geocode: precise, eligibility: [l], others: [] }).status, 'HORS_ZONE');
});
