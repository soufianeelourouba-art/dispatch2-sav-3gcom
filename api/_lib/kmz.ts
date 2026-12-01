// KMZ layers in Firestore: the layer card (kmzLayers/{id}, LayerMeta: status, role, mapping, validation)
// and its polygons, gzip-compressed JSON split into chunks (kmzLayers/{id}/chunks). A layer is used for
// verdicts and geocoding areas only once validated by a person (status "validee", role "eligibilite").
import { gzipSync, gunzipSync } from 'node:zlib';
import { adminDb } from './admin.js';
import { buildAreaRefs, isEligibilityLayer, loadLayer, type LoadedLayer } from '../../src/domain/geo/layers.js';
import type { LayerMeta, ZoneFeature } from '../../src/domain/geo/types.js';
import type { AreaRefs } from './resolveAddress.js';

const CHUNK_BYTES = 700_000; // base64 of the compressed data, under the 1 MB document limit
const layersCol = () => adminDb().collection('kmzLayers');

export async function saveLayer(meta: LayerMeta, features: ZoneFeature[]) {
  const data = gzipSync(Buffer.from(JSON.stringify(features))).toString('base64');
  const ref = layersCol().doc(meta.id);
  const old = await ref.collection('chunks').get();
  const batch = adminDb().batch();
  old.docs.forEach(d => batch.delete(d.ref));
  for (let i = 0; i * CHUNK_BYTES < data.length; i++) {
    batch.set(ref.collection('chunks').doc(String(i).padStart(3, '0')), { index: i, data: data.slice(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES) });
  }
  batch.set(ref, meta);
  await batch.commit();
  invalidateLayers();
}

export async function updateLayerMeta(id: string, patch: Partial<LayerMeta>) {
  await layersCol().doc(id).update(patch);
  invalidateLayers();
}

export async function deleteLayer(id: string) {
  const ref = layersCol().doc(id);
  const chunks = await ref.collection('chunks').get();
  const batch = adminDb().batch();
  chunks.docs.forEach(d => batch.delete(d.ref));
  batch.delete(ref);
  await batch.commit();
  invalidateLayers();
}

// Layer cards kept 2 minutes (read for every address checked: reads budget); cleared by every layer change
let metasCache: { at: number; promise: Promise<LayerMeta[]> } | null = null;
export async function listLayerMetas(): Promise<LayerMeta[]> {
  if (!metasCache || Date.now() - metasCache.at > 120_000) {
    // The document id is the layer id (a card copied without its id field still loads)
    const promise = layersCol().get().then(s => s.docs.map(d => ({ ...(d.data() as LayerMeta), id: d.id })));
    promise.catch(() => { metasCache = null; });
    metasCache = { at: Date.now(), promise };
  }
  return metasCache.promise;
}

async function loadFeatures(id: string): Promise<ZoneFeature[]> {
  const chunks = await layersCol().doc(id).collection('chunks').orderBy('index').get();
  const data = chunks.docs.map(d => d.get('data') as string).join('');
  return JSON.parse(gunzipSync(Buffer.from(data, 'base64')).toString('utf8')) as ZoneFeature[];
}

// Warm instances keep the loaded layers (a 21 000-polygon layer takes about a second to load)
let cache: { signature: string; layers: LoadedLayer[]; refs: AreaRefs } | null = null;

export function invalidateLayers() {
  cache = null;
  metasCache = null;
}

/** Layers useful on the server: every non-rejected layer (eligibility ones for verdicts, others as information). */
export async function loadedLayers(): Promise<{ layers: LoadedLayer[]; refs: AreaRefs }> {
  const metas = (await listLayerMetas()).filter(m => m.status !== 'rejetee');
  const signature = metas.map(m => `${m.id}:${m.status}:${m.role}:${JSON.stringify(m.eligibilityFilter)}:${JSON.stringify(m.fieldMapping)}`).sort().join('|');
  if (cache?.signature === signature) return cache;
  const layers = await Promise.all(metas.map(async m => loadLayer(m, await loadFeatures(m.id))));
  cache = { signature, layers, refs: buildAreaRefs(layers) };
  return cache;
}

export async function eligibilityLayers(): Promise<{ eligibility: LoadedLayer[]; others: LoadedLayer[]; refs: AreaRefs }> {
  const { layers, refs } = await loadedLayers();
  return { eligibility: layers.filter(l => isEligibilityLayer(l.meta)), others: layers.filter(l => !isEligibilityLayer(l.meta)), refs };
}
