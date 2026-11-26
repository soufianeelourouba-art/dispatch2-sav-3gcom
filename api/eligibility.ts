// /api/eligibility — KMZ layers and FTTH eligibility of addresses (point in a polygon of the IAM KMZ).
// GET: layers (card + quality report).
// POST { action }:
//   LAYER_IMPORT { filename, name, data (base64 .kmz / .kml) }            manager — imported "en attente"
//   LAYER_UPDATE { id, fieldMapping, eligibilityFilter }                  manager — before validation
//   LAYER_VALIDATE { id, decision: 'validee' | 'rejetee', comment }       manager — a person decides
//   LAYER_DELETE { id }                                                   manager
//   CHECK { address } | { lat, lng }   → verdict "Dans KMZ" / "Hors KMZ" / "Introuvable"   (every staff member)
//   RUN_START { filename, column, total } / RUN_APPEND { runId, index, rows, counts, done, finished? }
//   RUN_ROWS { runId } / RUN_DELETE { runId }   history of the file checks, kept 7 days (GET lists them)
// Only validated layers declared "zone d'éligibilité" give verdicts; the rule is strict (inside = eligible).
import { requireStaff, json, handleError, HttpError } from './_lib/http.js';
import { adminDb } from './_lib/admin.js';
import { deleteLayer, eligibilityLayers, listLayerMetas, loadedLayers, saveLayer, updateLayerMeta } from './_lib/kmz.js';
import { resolveAddress } from './_lib/resolveAddress.js';
import { GeocodeError, geocoderConfigured, geocoderName } from './_lib/geocoder.js';
import { kmlToZones, readKmlText, ImportError } from '../src/domain/geo/kmlImport.js';
import { analyzeLayer } from '../src/domain/geo/analyze.js';
import { addDerivedAttributes, dcKey, matchesFilter, suggestMapping } from '../src/domain/geo/layers.js';
import { evaluate } from '../src/domain/geo/eligibility.js';
import type { CheckResult, EligibilityFilter, FieldMapping, GeoQuality, LayerMeta } from '../src/domain/geo/types.js';
import { canSee, type User } from '../src/types/index.js';
import { RUN_CHUNK_ROWS, RUN_KEEP_DAYS, RUN_MAX_ROWS, emptyCounts, isExpired, runStatus, type EligibilityRun } from '../src/domain/geo/runs.js';

export const maxDuration = 60;
const MAX_KMZ_BYTES = 3_000_000;

function requireManager(user: User) {
  if (user.role !== 'MANAGER') throw new HttpError(403, 'Réservé au manager.');
}

async function layerImport(user: User, body: any) {
  requireManager(user);
  const filename = String(body.filename || '');
  const buf = Buffer.from(String(body.data || ''), 'base64');
  if (!buf.length) throw new HttpError(400, 'Fichier vide.');
  if (buf.length > MAX_KMZ_BYTES) throw new HttpError(400, 'Fichier trop volumineux (3 Mo maximum).');
  let parsed;
  try {
    parsed = kmlToZones(await readKmlText(buf, filename));
  } catch (e) {
    if (e instanceof ImportError) throw new HttpError(400, e.message);
    throw e;
  }
  addDerivedAttributes(parsed.features);
  const report = analyzeLayer(parsed.features, parsed.ignored);
  if (!parsed.features.length) throw new HttpError(400, 'Aucun polygone exploitable dans ce fichier.');
  const meta: LayerMeta = {
    id: `kmz-${Date.now()}`,
    name: String(body.name || '').trim() || filename.replace(/\.(kmz|kml)$/i, ''),
    originalFilename: filename,
    importedAt: new Date().toISOString(),
    status: 'en_attente',
    role: null,
    fieldMapping: suggestMapping(report.attributes.map(a => a.key)),
    eligibilityFilter: null,
    eligibleCount: null,
    validation: null,
    report,
  };
  await saveLayer(meta, parsed.features);
  return { layer: meta };
}

async function layerUpdate(user: User, body: any) {
  requireManager(user);
  const { layers } = await loadedLayers();
  const layer = layers.find(l => l.meta.id === body.id);
  if (!layer) throw new HttpError(404, 'Couche introuvable.');
  if (layer.meta.status === 'validee') throw new HttpError(400, 'Couche déjà validée : rejetez-la puis réimportez-la pour la modifier.');
  const keys = new Set(layer.meta.report.attributes.map(a => a.key));
  const field = (v: unknown) => (typeof v === 'string' && keys.has(v) ? v : null);
  const m = (body.fieldMapping ?? {}) as Partial<FieldMapping>;
  const fieldMapping: FieldMapping = { secteur: field(m.secteur), dc: field(m.dc), zo: field(m.zo), label: field(m.label) };
  const f = body.eligibilityFilter as EligibilityFilter | null;
  const eligibilityFilter: EligibilityFilter | null = f && keys.has(f.key)
    ? { key: f.key, mode: f.mode === 'egal' ? 'egal' : 'renseigne', value: f.mode === 'egal' ? String(f.value ?? '') : null }
    : null;
  const eligibleCount = layer.features.reduce((n, x) => n + (matchesFilter(x, eligibilityFilter) ? 1 : 0), 0);
  await updateLayerMeta(layer.meta.id, { fieldMapping, eligibilityFilter, eligibleCount });
  return { layer: { ...layer.meta, fieldMapping, eligibilityFilter, eligibleCount } };
}

async function layerValidate(user: User, body: any) {
  requireManager(user);
  const decision: 'validee' | 'rejetee' | null = body.decision === 'validee' ? 'validee' : body.decision === 'rejetee' ? 'rejetee' : null;
  if (!decision) throw new HttpError(400, 'Décision invalide.');
  const comment = String(body.comment || '').trim().slice(0, 500);
  if (!comment) throw new HttpError(400, 'Un commentaire est obligatoire pour valider ou rejeter une couche.');
  const metas = await listLayerMetas();
  const meta = metas.find(m => m.id === body.id);
  if (!meta) throw new HttpError(404, 'Couche introuvable.');
  if (decision === 'validee' && !meta.fieldMapping.dc) throw new HttpError(400, 'Choisissez d’abord l’attribut qui donne la DC.');
  const validation = { decision, by: user.name, at: new Date().toISOString(), comment };
  await updateLayerMeta(meta.id, {
    status: decision,
    role: decision === 'validee' ? 'eligibilite' : null,
    validation,
    eligibleCount: meta.eligibleCount ?? meta.report.featureCount,
  });
  // The search areas change: positions computed before are recomputed on the next "Localiser les adresses"
  await adminDb().collection('connectReferentiel').doc('positions').set({ byAddress: {} });
  return { ok: true };
}

async function check(body: any): Promise<{ result: CheckResult | null; query: string; state: 'ok' | 'introuvable'; refDc: string | null; message: string | null }> {
  const { eligibility, others, refs } = await eligibilityLayers();
  let pos: { lat: number; lng: number };
  let geo: GeoQuality;
  let why: string | null = null;
  let refDc: string | null = null;
  let refDcs: string[] = [];
  let query = '';
  const lat = Number(body.lat), lng = Number(body.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && body.lat !== undefined && body.lng !== undefined) {
    pos = { lat, lng };
    query = `${lat}, ${lng}`;
    geo = { source: 'manuel', query, label: query, resultType: null, houseNumberType: null, queryScore: null, hereId: null };
  } else {
    const address = String(body.address || '').trim();
    if (!address) throw new HttpError(400, 'Adresse vide.');
    if (!geocoderConfigured()) throw new HttpError(503, 'Géocodage indisponible : aucune clé configurée sur le serveur.');
    let res;
    try {
      res = await resolveAddress(address, refs);
    } catch (e) {
      if (e instanceof GeocodeError) throw new HttpError(e.httpStatus, e.message);
      throw e;
    }
    query = res.query;
    refDc = res.refDc;
    refDcs = res.refDcs;
    if (!res.r) {
      return { result: null, query, state: 'introuvable', refDc, message: `Rue / numéro introuvables par ${geocoderName()}${refDc ? ` (DC d’après le quartier : ${refDc})` : ''}` };
    }
    why = res.why;
    pos = res.r.position;
    geo = { source: 'here', query, label: res.r.label, resultType: res.r.resultType, houseNumberType: res.r.houseNumberType, queryScore: res.r.queryScore, hereId: res.r.id, provider: res.r.provider ?? geocoderName() };
  }
  const result = evaluate({ ...pos, geocode: geo, eligibility, others, strict: true });
  if (why) result.reasons.unshift(why);
  const pointDc = result.dcArea?.dc;
  const expected = refDcs.length ? refDcs : refDc ? [refDc] : [];
  if (expected.length && pointDc && !expected.some(d => dcKey(d) === dcKey(pointDc))) {
    result.reasons.push(`DC du point (${pointDc}) différent du DC du quartier indiqué (${expected.join(' / ')}).`);
  }
  return { result, query, state: 'ok', refDc, message: null };
}

// ---------------------------------------------------------------- history of the file checks (7 days)
// eligibilityRuns/{id} + /chunks: the result rows (original columns + verdict columns), kept RUN_KEEP_DAYS days.
// An orienteur sees his own runs, the manager every run.

const runsCol = () => adminDb().collection('eligibilityRuns');

async function deleteRun(id: string) {
  const ref = runsCol().doc(id);
  const chunks = await ref.collection('chunks').get();
  const batch = adminDb().batch();
  chunks.docs.forEach(c => batch.delete(c.ref));
  batch.delete(ref);
  await batch.commit();
}

async function ownRun(user: User, id: unknown): Promise<EligibilityRun> {
  const run = (await runsCol().doc(String(id || '_')).get()).data() as EligibilityRun | undefined;
  if (!run) throw new HttpError(404, 'Vérification introuvable (supprimée après 7 jours ?).');
  if (user.role !== 'MANAGER' && run.createdById !== user.id) throw new HttpError(403, 'Cette vérification appartient à un autre utilisateur.');
  return run;
}

/** Runs visible to the user, the expired ones being deleted on the way. */
async function listRuns(user: User): Promise<EligibilityRun[]> {
  const now = new Date();
  const all = (await runsCol().get()).docs.map(d => d.data() as EligibilityRun);
  for (const r of all.filter(r => isExpired(r, now))) await deleteRun(r.id);
  return all
    .filter(r => !isExpired(r, now) && (user.role === 'MANAGER' || r.createdById === user.id))
    .map(r => ({ ...r, status: runStatus(r, now) }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function runStart(user: User, body: any) {
  const total = Number(body.total);
  if (!Number.isInteger(total) || total < 1 || total > RUN_MAX_ROWS) throw new HttpError(400, `Fichier de 1 à ${RUN_MAX_ROWS} lignes.`);
  const now = new Date();
  const run: EligibilityRun = {
    id: `run-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
    filename: String(body.filename || 'adresses.xlsx').slice(0, 200),
    column: String(body.column || '').slice(0, 120),
    total, done: 0, counts: emptyCounts(), status: 'en_cours',
    createdAt: now.toISOString(), updatedAt: now.toISOString(),
    createdBy: user.name, createdById: user.id,
    expiresAt: new Date(now.getTime() + RUN_KEEP_DAYS * 86_400_000).toISOString(),
  };
  await runsCol().doc(run.id).set(run);
  return { run };
}

async function runAppend(user: User, body: any) {
  const run = await ownRun(user, body.runId);
  if (run.createdById !== user.id) throw new HttpError(403, 'Seul l’auteur complète sa vérification.');
  const index = Number(body.index);
  const rows = Array.isArray(body.rows) ? body.rows.slice(0, RUN_CHUNK_ROWS) : [];
  if (!Number.isInteger(index) || index < 0 || index * RUN_CHUNK_ROWS >= run.total || !rows.length) throw new HttpError(400, 'Bloc invalide.');
  const clean = rows.map((r: Record<string, unknown>) => Object.fromEntries(Object.entries(r ?? {}).slice(0, 80).map(([k, v]) => [String(k).slice(0, 120), typeof v === 'number' ? v : String(v ?? '').slice(0, 1000)])));
  await runsCol().doc(run.id).collection('chunks').doc(String(index).padStart(4, '0')).set({ index, rows: JSON.stringify(clean) });
  const c = body.counts ?? {};
  const counts = { oui: Number(c.oui) || 0, non: Number(c.non) || 0, introuvable: Number(c.introuvable) || 0, erreur: Number(c.erreur) || 0 };
  const done = Math.min(run.total, Number(body.done) || 0);
  await runsCol().doc(run.id).update({ counts, done, updatedAt: new Date().toISOString(), ...(body.finished ? { status: done >= run.total ? 'termine' : 'interrompu' } : {}) });
  return { ok: true };
}

async function runRows(user: User, body: any) {
  const run = await ownRun(user, body.runId);
  const chunks = await runsCol().doc(run.id).collection('chunks').orderBy('index').get();
  return { run, rows: chunks.docs.flatMap(d => JSON.parse(d.get('rows') as string) as Record<string, unknown>[]) };
}

export async function GET(request: Request): Promise<Response> {
  try {
    const user = await requireStaff(request);
    if (!canSee(user, 'NA')) throw new HttpError(403, 'L’éligibilité est réservée à l’activité NA.');
    const [metas, runs] = await Promise.all([listLayerMetas(), listRuns(user)]);
    const layers = metas.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
    return json({ layers, geocoder: geocoderName(), runs });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireStaff(request);
    if (!canSee(user, 'NA')) throw new HttpError(403, 'L’éligibilité est réservée à l’activité NA.');
    const body = await request.json().catch(() => ({}));
    switch (body.action) {
      case 'LAYER_IMPORT': return json(await layerImport(user, body));
      case 'LAYER_UPDATE': return json(await layerUpdate(user, body));
      case 'LAYER_VALIDATE': return json(await layerValidate(user, body));
      case 'LAYER_DELETE': requireManager(user); await deleteLayer(String(body.id)); return json({ ok: true });
      case 'CHECK': return json(await check(body));
      case 'RUN_START': return json(await runStart(user, body));
      case 'RUN_APPEND': return json(await runAppend(user, body));
      case 'RUN_ROWS': return json(await runRows(user, body));
      case 'RUN_DELETE': await ownRun(user, body.runId); await deleteRun(String(body.runId)); return json({ ok: true });
      default: throw new HttpError(400, 'Action inconnue.');
    }
  } catch (err) {
    return handleError(err);
  }
}
