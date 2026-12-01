// /api/connect — "Suivi Connect".
// GET: dashboard of the latest Connect export (true sector of each ticket, corrections, reconciliation
//      with the dispatch). The manager receives everything, an orienteur only his sectors.
// POST { action }:
//   IMPORT_START { filename, rowCount, headers, activite: 'SAV' | 'NA' } → { importId }   (manager)
//     each dashboard has its own import: only the rows of the activity are accepted
//   IMPORT_CHUNK { importId, index, rows }                              (manager, CHUNK_ROWS rows max)
//   IMPORT_FINISH { importId } → { import, votesAdded }                 (manager)
//   CORRECTION { scope, key, cible, note }       reassign a ticket / a quartier, or put it "hors zone"
//   CORRECTION_CANCEL { scope, key }
//   EXPORT { refs } → { rows }                    original Connect columns of the selection
import { randomBytes } from 'node:crypto';
import { adminDb } from './_lib/admin.js';
import { requireStaff, json, handleError, HttpError } from './_lib/http.js';
import {
  activeCorrections, allClassifiedTickets, bumpVersion, invalidateState, classifiedTickets, correctionsCol, CHUNK_ROWS, importsCol, invalidateReferentiel, latestImport, latestKey, loadRows, rowActivite, stateDoc,
  type ConnectImport, type ImportActivite, type SectorCorrection,
} from './_lib/connect.js';
import { CLOTURE, HORS_ZONE, missingConnectColumns, type ConnectTicket } from '../src/domain/connect/connectTickets.js';
import { addVotes, connectDate, type VotesDoc } from '../src/domain/connect/referentiel.js';
import { reconcile } from '../src/domain/connect/reconcile.js';
import { DC_SECTORS, fold } from '../src/domain/connect/sectorRules.js';
import type { ConnectDashboard, ConnectRow, GapRow } from '../src/domain/connect/payload.js';
import { addressHash, loadPositions } from './_lib/positions.js';
import { canSee, type Sector, type Technician, type Ticket, type User } from '../src/types/index.js';

const KEEP_IMPORTS = 3;

async function sectorsAndScope(user: User) {
  const sectors = (await adminDb().collection('sectors').get()).docs.map(d => ({ ...(d.data() as Sector), id: d.id }));
  const scope = user.role === 'MANAGER'
    ? null
    : sectors.filter(s => (user.sectorIds || []).includes(s.id) && s.connectName).map(s => s.connectName!);
  return { sectors, scope };
}

const visible = (scope: string[] | null, ...names: (string | null | undefined)[]) =>
  scope === null || names.some(n => n && scope.includes(n));

async function dashboard(user: User): Promise<ConnectDashboard> {
  const db = adminDb();
  const { sectors, scope } = await sectorsAndScope(user);
  const [{ meta, tickets, corrections }, dispatchSnap, usersSnap, techSnap, positions] = await Promise.all([
    classifiedTickets('SAV'),
    db.collection('tickets').get(),
    db.collection('users').where('role', '==', 'DISPATCHER').get(),
    db.collection('technicians').get(),
    loadPositions(),
  ]);
  const dispatch = dispatchSnap.docs.map(d => ({ ...(d.data() as Ticket), id: d.id }));
  const techName = new Map(techSnap.docs.map(d => [d.id, (d.data() as Technician).fullName]));
  const sectorById = new Map(sectors.map(s => [s.id, s]));
  // Imported operator tickets only: the "hors ticket" interventions created in the app are not in Connect
  const dispatchByRef = new Map(dispatch.filter(d => d.origin !== 'MANUAL').map(d => [d.ticketNumber.trim(), d]));

  const period = meta?.periodFrom && meta.periodTo ? { from: meta.periodFrom, to: meta.periodTo } : null;
  const gaps: GapRow[] = (meta ? reconcile(tickets, dispatch, sectors, period) : [])
    .filter(g => visible(scope, g.connectSector, g.dispatchSector))
    .map(g => ({
      ref: g.ref,
      kinds: g.kinds,
      connectSector: g.connectSector,
      dispatchSector: g.dispatchSector,
      connect: g.connect && {
        statut: g.connect.statut, etat: g.connect.etat, etape: g.connect.etape, attenteJours: g.connect.attenteJours,
        adresse: g.connect.adresse, technicien: g.connect.technicien, dc: g.connect.dc, dateReception: g.connect.dateReception,
      },
      dispatch: g.dispatch && {
        id: g.dispatch.id,
        ticketNumber: g.dispatch.ticketNumber,
        currentStatus: g.dispatch.currentStatus,
        sectorName: sectorById.get(g.dispatch.sectorId || '')?.name || '',
        clientName: g.dispatch.clientName,
        technicianName: techName.get(g.dispatch.currentAssignedTechId || '') ?? null,
      },
    }));

  // Open tickets only (closed ones are not shown on the screen); orienteurs: their sectors (true sector after corrections)
  const rows: ConnectRow[] = tickets
    // SAV only: the NA tickets have their own dashboard (/api/na)
    .filter(t => t.etat !== 'clos' && t.activite === 'SAV' && visible(scope, t.secteur))
    .map(({ raw, ...t }) => {
      const d = dispatchByRef.get(t.ref.trim());
      return {
        ...t,
        geo: positions[addressHash(t.adresse)] ?? null,
        dispatch: d ? {
          id: d.id,
          status: d.currentStatus,
          sectorName: sectorById.get(d.sectorId || '')?.name || '',
          technicianName: techName.get(d.currentAssignedTechId || '') ?? d.lastVisitedTechName ?? null,
          visitCount: d.visitCount ?? 0,
          lastEventAt: d.lastEventAt ?? d.updatedAt ?? null,
          litigeReason: d.lastLitigeReasonLabel ?? null,
        } : null,
      };
    });

  const sectorContacts: Record<string, string[]> = {};
  for (const u of usersSnap.docs.map(d => d.data() as User)) {
    for (const id of u.sectorIds || []) {
      const name = sectorById.get(id)?.connectName;
      if (name) (sectorContacts[name] ??= []).push(u.name);
    }
  }

  const zoneSector = new Map(tickets.filter(t => t.zone).map(t => [t.zone!, t.secteurAuto]));
  return {
    import: meta && {
      id: meta.id, filename: meta.filename, importedAt: meta.importedAt, importedBy: meta.importedBy,
      rowCount: meta.activite ? meta.rowCount : tickets.length, periodFrom: meta.periodFrom, periodTo: meta.periodTo,
    },
    tickets: rows,
    gaps,
    corrections: corrections
      .filter(c => scope === null || visible(scope, c.cible, c.scope === 'ticket'
        ? tickets.find(t => t.ref === c.key)?.secteurAuto
        : zoneSector.get(c.key)))
      .map(({ id, scope: s, key, dc, cible, libelle, note, authorName, createdAt }) => ({ id, scope: s, key, dc, cible, libelle, note, authorName, createdAt })),
    sectorContacts,
    scope,
    canImport: user.role === 'MANAGER',
  };
}

function requireManager(user: User) {
  if (user.role !== 'MANAGER') throw new HttpError(403, 'Réservé au manager.');
}

async function importStart(user: User, body: any) {
  requireManager(user);
  const headers = Array.isArray(body.headers) ? body.headers.map(String) : [];
  const missing = missingConnectColumns(headers);
  if (missing.length) throw new HttpError(400, `Ce fichier ne ressemble pas à un export Connect : colonnes manquantes (${missing.join(', ')}).`);
  const rowCount = Number(body.rowCount);
  if (!Number.isInteger(rowCount) || rowCount < 1 || rowCount > 50_000) throw new HttpError(400, 'Nombre de lignes invalide.');
  const activite: ImportActivite | null = body.activite === 'SAV' || body.activite === 'NA' ? body.activite : null;
  if (!activite) throw new HttpError(400, 'Activité de l’import manquante (SAV ou NA).');
  if (!canSee(user, activite)) throw new HttpError(403, `Votre compte ne suit pas l’activité ${activite}.`);
  const id = `imp-${Date.now()}-${randomBytes(3).toString('hex')}`;
  const meta: ConnectImport = {
    id, filename: String(body.filename || 'export.xlsx').slice(0, 200), importedAt: new Date().toISOString(), importedBy: user.name,
    rowCount, chunkCount: Math.ceil(rowCount / CHUNK_ROWS), status: 'uploading', periodFrom: null, periodTo: null, activite,
  };
  await importsCol().doc(id).set(meta);
  return { importId: id, chunkRows: CHUNK_ROWS };
}

async function importChunk(user: User, body: any) {
  requireManager(user);
  const meta = (await importsCol().doc(String(body.importId)).get()).data() as ConnectImport | undefined;
  if (!meta || meta.status !== 'uploading') throw new HttpError(404, 'Import introuvable ou déjà terminé.');
  const index = Number(body.index);
  if (!Number.isInteger(index) || index < 0 || index >= meta.chunkCount) throw new HttpError(400, 'Bloc invalide.');
  if (!Array.isArray(body.rows) || body.rows.length > CHUNK_ROWS) throw new HttpError(400, `Bloc de ${CHUNK_ROWS} lignes au plus.`);
  const rows = (body.rows as Record<string, unknown>[]).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v ?? '')])));
  if (meta.activite && rows.some(r => rowActivite(r) !== meta.activite)) {
    throw new HttpError(400, `Import ${meta.activite} : le bloc contient des tickets d’une autre activité.`);
  }
  await importsCol().doc(meta.id).collection('chunks').doc(String(index).padStart(4, '0')).set({ index, rows: JSON.stringify(rows) });
  return { ok: true };
}

async function importFinish(user: User, body: any) {
  requireManager(user);
  const db = adminDb();
  const ref = importsCol().doc(String(body.importId));
  const meta = (await ref.get()).data() as ConnectImport | undefined;
  if (!meta || meta.status !== 'uploading') throw new HttpError(404, 'Import introuvable ou déjà terminé.');
  const rows = await loadRows(meta.id);
  if (rows.length !== meta.rowCount) throw new HttpError(400, `Import incomplet : ${rows.length} lignes reçues sur ${meta.rowCount}. Relancez l'import.`);

  const dates = rows.map(r => connectDate(r['Date réception commande'])).filter((d): d is string => !!d).sort();

  // SAV history: new MAINTENANCE votes, each reference counted once (references kept per month)
  const votesRef = db.collection('connectReferentiel').doc('votes');
  const votes = (await votesRef.get()).data() as VotesDoc;
  const months = [...new Set(dates.map(d => d.slice(0, 7)))];
  const monthDocs = await Promise.all(months.map(m => db.collection('connectVotedRefs').doc(m).get()));
  const already = new Set(monthDocs.flatMap(d => (d.get('refs') as string[] | undefined) ?? []));
  // The quartier history is learnt from the SAV tickets only
  const { quartierVotes, communeVotes, counted } = meta.activite === 'NA' ? { ...votes, counted: [] as string[] } : addVotes(votes, rows, already);
  if (counted.length) {
    const countedSet = new Set(counted);
    const byMonth = new Map<string, string[]>();
    for (const r of rows) {
      const refNo = String(r['Réf commande'] ?? '').trim();
      if (!countedSet.delete(refNo)) continue;
      const m = connectDate(r['Date réception commande'])!.slice(0, 7);
      byMonth.set(m, [...(byMonth.get(m) ?? []), refNo]);
    }
    await votesRef.update({ quartierVotes, communeVotes, historyTickets: votes.historyTickets + counted.length, sources: [...votes.sources, meta.filename] });
    for (const [m, refs] of byMonth) {
      const existing = monthDocs.find(d => d.id === m)?.get('refs') as string[] | undefined ?? [];
      await db.collection('connectVotedRefs').doc(m).set({ refs: [...existing, ...refs] });
    }
    const vb = db.batch();
    bumpVersion(vb, 'referentielVersion');
    await vb.commit();
    invalidateReferentiel();
  }

  const done: ConnectImport = { ...meta, status: 'ready', periodFrom: dates[0] ?? null, periodTo: dates[dates.length - 1] ?? null, votesAdded: counted.length };
  await ref.set(done);
  await stateDoc().set({ [latestKey(meta.activite ?? 'SAV')]: meta.id }, { merge: true });
  invalidateState();

  // Keep the latest imports of each activity, and every import still in use
  const state = (await stateDoc().get()).data() ?? {};
  // the former common import stays in use until both activities have their own
  const inUse = new Set([state.latestSavImportId ?? state.latestImportId, state.latestNaImportId ?? state.latestImportId].filter(Boolean));
  const all = (await importsCol().orderBy('importedAt', 'desc').get()).docs;
  const keep = new Set<string>();
  for (const a of ['SAV', 'NA'] as const) all.filter(d => d.get('activite') === a).slice(0, KEEP_IMPORTS).forEach(d => keep.add(d.id));
  // Only separate (SAV / NA) imports are removed automatically: a former common import is never deleted here
  for (const old of all.filter(d => d.get('activite') && !keep.has(d.id) && !inUse.has(d.id) && d.get('status') === 'ready')) {
    const chunks = await old.ref.collection('chunks').get();
    const batch = db.batch();
    chunks.docs.forEach(c => batch.delete(c.ref));
    batch.delete(old.ref);
    await batch.commit();
  }
  return { import: done, votesAdded: counted.length };
}

/** Ticket(s) concerned by a correction, from the latest export: gives the DC and the current sector. */
async function correctionTarget(scope: 'ticket' | 'quartier', key: string): Promise<ConnectTicket[]> {
  const tickets = await allClassifiedTickets();
  const list = scope === 'ticket' ? tickets.filter(t => t.ref === key) : tickets.filter(t => t.zone === key);
  if (!list.length) throw new HttpError(404, scope === 'ticket' ? 'Ticket absent du dernier export Connect.' : 'Quartier absent du dernier export Connect.');
  return list;
}

async function correction(user: User, body: any) {
  const scope = body.scope === 'quartier' ? 'quartier' : 'ticket';
  const key = String(body.key || '').trim();
  const cible = String(body.cible || '');
  const note = String(body.note || '').trim().slice(0, 500);
  if (!key) throw new HttpError(400, 'Ticket ou quartier manquant.');
  const targets = await correctionTarget(scope, key);
  const t = targets[0];
  const dcSectors = DC_SECTORS[fold(t.dc)] ?? [];
  if (cible === CLOTURE) {
    // Removing a ticket closed outside Connect: manager only, one ticket at a time, with the reason
    if (user.role !== 'MANAGER') throw new HttpError(403, 'Seul le manager peut retirer un ticket.');
    if (scope !== 'ticket') throw new HttpError(400, 'On ne retire qu’un ticket à la fois.');
    if (note.length < 5) throw new HttpError(400, 'Indiquez pourquoi le ticket est retiré (ex. clôturé, fausse manipulation Connect).');
  } else if (cible !== HORS_ZONE && !dcSectors.includes(cible)) throw new HttpError(400, `Secteur invalide : choisissez un secteur de la DC ${t.dc} ou « Hors zone ».`);
  const { scope: mine } = await sectorsAndScope(user);
  if (cible !== CLOTURE && !visible(mine, cible, ...targets.map(x => x.secteur))) throw new HttpError(403, 'Ce ticket ou ce quartier n’est pas dans vos secteurs.');

  const { list } = await activeCorrections();
  const batch = adminDb().batch();
  const now = new Date().toISOString();
  for (const prev of list.filter(c => c.scope === scope && c.key === key)) {
    batch.update(correctionsCol().doc(prev.id), { active: false, cancelledAt: now, cancelledBy: user.name });
  }
  const id = `cor-${Date.now()}-${randomBytes(3).toString('hex')}`;
  const entry: SectorCorrection = {
    id, scope, key, dc: t.dc, cible, note, active: true, createdAt: now, authorId: user.id, authorName: user.name,
    libelle: scope === 'ticket' ? t.ref : `${t.commune} › ${t.quartier}`,
  };
  batch.set(correctionsCol().doc(id), entry);
  bumpVersion(batch, 'correctionsVersion');
  await batch.commit();
  return { correction: entry, tickets: targets.length };
}

async function cancelCorrection(user: User, body: any) {
  const scope = body.scope === 'quartier' ? 'quartier' : 'ticket';
  const key = String(body.key || '').trim();
  const { list } = await activeCorrections();
  const current = list.filter(c => c.scope === scope && c.key === key);
  if (!current.length) throw new HttpError(404, 'Aucune correction active sur ce ticket ou ce quartier.');
  const { scope: mine } = await sectorsAndScope(user);
  const targets = await correctionTarget(scope, key).catch(() => [] as ConnectTicket[]);
  if (!visible(mine, ...current.map(c => c.cible), ...targets.map(t => t.secteurAuto))) throw new HttpError(403, 'Ce ticket ou ce quartier n’est pas dans vos secteurs.');
  const now = new Date().toISOString();
  const batch = adminDb().batch();
  current.forEach(c => batch.update(correctionsCol().doc(c.id), { active: false, cancelledAt: now, cancelledBy: user.name }));
  bumpVersion(batch, 'correctionsVersion');
  await batch.commit();
  return { ok: true };
}

async function exportRows(user: User, body: any) {
  const refs = new Set<string>(Array.isArray(body.refs) ? body.refs.map(String).slice(0, 50_000) : []);
  const { scope } = await sectorsAndScope(user);
  const imp = await latestImport('SAV');
  if (!imp) return { rows: [] };
  const { tickets } = await classifiedTickets('SAV');
  const allowed = new Set(tickets.filter(t => refs.has(t.ref) && visible(scope, t.secteur)).map(t => t.ref));
  return { rows: imp.rows.filter(r => allowed.has(String(r['Réf commande'] ?? ''))) };
}

export async function GET(request: Request): Promise<Response> {
  try {
    const user = await requireStaff(request);
    if (!canSee(user, 'SAV')) throw new HttpError(403, 'Votre compte ne suit pas l’activité SAV.');
    return json(await dashboard(user));
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireStaff(request);
    const body = await request.json().catch(() => ({}));
    // Imports are checked against their own activity (SAV or NA); everything else is the SAV dashboard
    if (!String(body.action ?? '').startsWith('IMPORT_') && !canSee(user, 'SAV')) throw new HttpError(403, 'Votre compte ne suit pas l’activité SAV.');
    switch (body.action) {
      case 'IMPORT_START': return json(await importStart(user, body));
      case 'IMPORT_CHUNK': return json(await importChunk(user, body));
      case 'IMPORT_FINISH': return json(await importFinish(user, body));
      case 'CORRECTION': return json(await correction(user, body));
      case 'CORRECTION_CANCEL': return json(await cancelCorrection(user, body));
      case 'EXPORT': return json(await exportRows(user, body));
      default: throw new HttpError(400, 'Action inconnue.');
    }
  } catch (err) {
    return handleError(err);
  }
}
