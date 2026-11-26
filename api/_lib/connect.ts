// "Suivi Connect" data on the server: latest Connect export (stored in chunks), referentiel, shared
// corrections, and the classification of each ticket. Firestore is only reached through this module
// (the collections are closed to browsers), so that orienteurs only receive their sectors.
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

// Warm function instances keep the heavy data between calls (refreshed when it changes)
let refCache: { at: number; ref: Referentiel } | null = null;
const rowsCache = new Map<string, Record<string, string>[]>();

export function invalidateReferentiel() {
  refCache = null;
}

export async function loadReferentiel(): Promise<Referentiel> {
  if (refCache && Date.now() - refCache.at < 60_000) return refCache.ref;
  const [rules, votes, centroids] = await Promise.all([
    db().collection('zoneRules').get(),
    db().collection('connectReferentiel').doc('votes').get(),
    db().collection('connectReferentiel').doc('centroids').get(),
  ]);
  if (!votes.exists || !centroids.exists) throw new Error('Référentiel Connect absent de la base.');
  const ref = buildReferentiel(rules.docs.map(d => d.data() as ZoneRule), votes.data() as VotesDoc, centroids.data() as CentroidsDoc);
  refCache = { at: Date.now(), ref };
  return ref;
}

/**
 * Latest import of an activity, its rows restricted to that activity. Until a separate import is made,
 * the former common import (SAV and NA together) is used.
 */
export async function latestImport(activite: ImportActivite): Promise<{ meta: ConnectImport; rows: Record<string, string>[] } | null> {
  const state = await stateDoc().get();
  const id = (state.get(latestKey(activite)) ?? state.get('latestImportId')) as string | undefined;
  if (!id) return null;
  const meta = (await importsCol().doc(id).get()).data() as ConnectImport | undefined;
  if (!meta || meta.status !== 'ready') return null;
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
  const snap = await correctionsCol().where('active', '==', true).get();
  const list = snap.docs.map(d => d.data() as SectorCorrection);
  const set: CorrectionSet = { tickets: {}, quartiers: {} };
  for (const c of list) {
    (c.scope === 'ticket' ? set.tickets : set.quartiers)[c.key] = { cible: c.cible, note: c.note, date: c.createdAt };
  }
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
