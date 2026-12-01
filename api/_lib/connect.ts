// "Suivi Connect" data on the server: latest Connect export (stored in chunks), referentiel, shared
// corrections, and the classification of each ticket. Firestore is only reached through this module
// (the collections are closed to browsers), so that orienteurs only receive their sectors.
import { FieldValue, type WriteBatch } from 'firebase-admin/firestore';
import { adminDb } from './admin.js';
import { applyCorrections, readConnectRows, type ConnectTicket, type CorrectionSet } from '../../src/domain/connect/connectTickets.js';
import { buildReferentiel, type CentroidsDoc, type VotesDoc, type ZoneRule } from '../../src/domain/connect/referentiel.js';
import { activity, type Referentiel } from '../../src/domain/connect/sectorRules.js';

/** Each dashboard has its own Connect import: SAV (Tableau de bord SAV) or NA (Tableau de bord NA). */
export type ImportActivite = 'SAV' | 'NA';
export const rowActivite = (r: Record<string, string>): ImportActivite => (activity(r['Type']) === 'SAV' ? 'SAV' : 'NA');
export const latestKey = (a: ImportActivite) => (a === 'SAV' ? 'latestSavImportId' : 'latestNaImportId');

export interface ConnectImport {
  id: string;
  filename: string;
  importedAt: string;
  importedBy: string;
  rowCount: number;
  chunkCount: number;
  status: 'uploading' | 'ready';
  /** Reception dates covered by the export ("YYYY-MM-DDTHH:MM") */
  periodFrom: string | null;
  periodTo: string | null;
  votesAdded?: number;
  /** Activity of the rows kept; absent for the imports made before the split (SAV and NA together) */
  activite?: ImportActivite;
}

/** sectorCorrections/{id}: reassignment or "hors zone" of a ticket or of a whole quartier. History is kept. */
export interface SectorCorrection {
  id: string;
  scope: 'ticket' | 'quartier';
  /** Connect order reference, or DC|arrondissement|quartier key */
  key: string;
  dc: string;
  /** Target sector (same DC) or HORS_ZONE */
  cible: string;
  libelle: string;
  note: string;
  authorId: string;
  authorName: string;
  createdAt: string;
  active: boolean;
  cancelledAt?: string;
  cancelledBy?: string;
}

export const CHUNK_ROWS = 500;
const db = () => adminDb();
export const importsCol = () => db().collection('connectImports');
export const correctionsCol = () => db().collection('sectorCorrections');
export const stateDoc = () => db().collection('connectReferentiel').doc('state');

// ---- Reads budget (Firestore free plan: 50 000 reads a day)
// Warm function instances keep the data between calls. The state document (connectReferentiel/state), read
// once per request, carries version counters bumped by every write of shared data: an instance re-reads the
// referentiel or the corrections only when their version changed. Import rows and metas never change.
export interface ConnectState {
  latestImportId?: string;
  latestSavImportId?: string;
  latestNaImportId?: string;
  /** Bumped when the referentiel changes (SAV import votes) */
  referentielVersion?: number;
  /** Bumped when a sector correction is made or cancelled (SAV dashboard, NA réorientation) */
  correctionsVersion?: number;
}
let stateCache: { at: number; promise: Promise<ConnectState> } | null = null;
/** The state document, shared by the calls of the same request (2 s). */
export function readState(): Promise<ConnectState> {
  if (!stateCache || Date.now() - stateCache.at > 2_000) {
    stateCache = { at: Date.now(), promise: stateDoc().get().then(s => (s.data() ?? {}) as ConnectState) };
  }
  return stateCache.promise;
}
export function invalidateState() {
  stateCache = null;
}
/** Records in a batch that shared data changed, so every instance reloads it. */
export function bumpVersion(batch: WriteBatch, field: 'referentielVersion' | 'correctionsVersion') {
  batch.set(stateDoc(), { [field]: FieldValue.increment(1) }, { merge: true });
  stateCache = null;
  if (field === 'referentielVersion') refCache = null;
  else corrCache = null;
}

let refCache: { at: number; version: number; ref: Referentiel } | null = null;
let corrCache: { at: number; version: number; value: { list: SectorCorrection[]; set: CorrectionSet } } | null = null;
const rowsCache = new Map<string, Record<string, string>[]>();
const metaCache = new Map<string, ConnectImport>();
/** Safety net: even without a version change, shared data is re-read after this delay. */
const MAX_AGE = 30 * 60_000;

export function invalidateReferentiel() {
  refCache = null;
}

/**
 * The validated quartier rules (zoneRules/{key}), read from their copy in one document
 * (connectReferentiel/rules: 1 read instead of one per rule). The copy is written by
 * scripts/seed-connect-referentiel.ts, or here the first time it is missing.
 */
export const RULES_DOC = 'rules';
async function zoneRules(): Promise<ZoneRule[]> {
  const copy = await db().collection('connectReferentiel').doc(RULES_DOC).get();
  if (copy.exists) return (copy.get('rules') as ZoneRule[] | undefined) ?? [];
  const rules = (await db().collection('zoneRules').get()).docs.map(d => d.data() as ZoneRule);
  await db().collection('connectReferentiel').doc(RULES_DOC).set({ rules, at: new Date().toISOString() });
  return rules;
}

export async function loadReferentiel(): Promise<Referentiel> {
  const version = (await readState()).referentielVersion ?? 0;
  if (refCache && refCache.version === version && Date.now() - refCache.at < MAX_AGE) return refCache.ref;
  const [rules, votes, centroids] = await Promise.all([
    zoneRules(),
    db().collection('connectReferentiel').doc('votes').get(),
    db().collection('connectReferentiel').doc('centroids').get(),
  ]);
  if (!votes.exists || !centroids.exists) throw new Error('Référentiel Connect absent de la base.');
  const ref = buildReferentiel(rules, votes.data() as VotesDoc, centroids.data() as CentroidsDoc);
  refCache = { at: Date.now(), version, ref };
  return ref;
}

/**
 * Latest import of an activity, its rows restricted to that activity. Until a separate import is made,
 * the former common import (SAV and NA together) is used.
 */
export async function latestImport(activite: ImportActivite): Promise<{ meta: ConnectImport; rows: Record<string, string>[] } | null> {
  const state = await readState();
  const id = (state[latestKey(activite)] ?? state.latestImportId) as string | undefined;
  if (!id) return null;
  // A ready import never changes: its meta is read once per instance
  let meta = metaCache.get(id);
  if (!meta) {
    meta = (await importsCol().doc(id).get()).data() as ConnectImport | undefined;
    if (!meta || meta.status !== 'ready') return null;
    metaCache.set(id, meta);
  }
  if (!rowsCache.has(id)) {
    if (rowsCache.size > 4) rowsCache.clear();
    rowsCache.set(id, await loadRows(id));
  }
  return { meta, rows: rowsCache.get(id)!.filter(r => rowActivite(r) === activite) };
}

export async function loadRows(importId: string): Promise<Record<string, string>[]> {
  const chunks = await importsCol().doc(importId).collection('chunks').orderBy('index').get();
  return chunks.docs.flatMap(d => JSON.parse(d.get('rows') as string) as Record<string, string>[]);
}

export async function activeCorrections(): Promise<{ list: SectorCorrection[]; set: CorrectionSet }> {
  const version = (await readState()).correctionsVersion ?? 0;
  if (corrCache && corrCache.version === version && Date.now() - corrCache.at < MAX_AGE) return corrCache.value;
  const snap = await correctionsCol().where('active', '==', true).get();
  const list = snap.docs.map(d => d.data() as SectorCorrection);
  const set: CorrectionSet = { tickets: {}, quartiers: {} };
  for (const c of list) {
    (c.scope === 'ticket' ? set.tickets : set.quartiers)[c.key] = { cible: c.cible, note: c.note, date: c.createdAt };
  }
  corrCache = { at: Date.now(), version, value: { list, set } };
  return { list, set };
}

/** Tickets of the latest import of an activity, true sector and corrections applied. */
export async function classifiedTickets(activite: ImportActivite): Promise<{ meta: ConnectImport | null; tickets: ConnectTicket[]; corrections: SectorCorrection[] }> {
  const [imp, ref, corr] = await Promise.all([latestImport(activite), loadReferentiel(), activeCorrections()]);
  if (!imp) return { meta: null, tickets: [], corrections: corr.list };
  return { meta: imp.meta, tickets: applyCorrections(readConnectRows(imp.rows, ref), corr.set), corrections: corr.list };
}

/** SAV and NA tickets of the latest imports (a quartier correction applies to both). */
export async function allClassifiedTickets(): Promise<ConnectTicket[]> {
  const [sav, na] = await Promise.all([classifiedTickets('SAV'), classifiedTickets('NA')]);
  return [...sav.tickets, ...na.tickets];
}
