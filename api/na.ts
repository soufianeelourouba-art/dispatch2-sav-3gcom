// /api/na — "Suivi NA": daily follow-up of the open NA (new connection) tickets of the latest Connect export.
// GET: NA tickets in instance or litige (manager: all; orienteur: his sectors), with the follow-up typed
//      by the orienteurs (teams, progress, NF report, litige action) and the NA teams.
// POST { action, ref, ... }:
//   TEAMS { cablage: id|null, realisable: id|null }
//   PROGRESS { stage, comment, rdvDate? }
//   NF { report }                          NF report (réalisable / sortie PCO), checked by nfErrors
//   LITIGE_ACTION { kind, comment, dueDate? }
//   BLOCAGE { categorie, motif, autre?, comment }   blocking point (technique / commercial / autre)
//   BLOCAGE_LEVE { comment }               the blocking point is lifted
//   REORIENT { secteur, comment }          wrong sector: the ticket goes to another declared sector, kept
//                                          after every new Connect import (ticket sector correction)
//   EXPORT { from, to } → { sheet }        NF typed between two dates, reception file layout
import { randomBytes } from 'node:crypto';
import { adminDb } from './_lib/admin.js';
import { requireStaff, json, handleError, HttpError } from './_lib/http.js';
import { activeCorrections, bumpVersion, classifiedTickets, correctionsCol, type SectorCorrection } from './_lib/connect.js';
import { sectorsCached, staffCached } from './_lib/org.js';
import { DC_SECTORS } from '../src/domain/connect/sectorRules.js';
import type { ConnectTicket } from '../src/domain/connect/connectTickets.js';
import {
  BLOCAGE_CATEGORIE_LABELS, CABLE_CAPACITIES, LITIGE_ACTION_LABELS, blocageLabel, MAX_HISTORY, NA_MANUAL_STAGES, NA_STAGE_LABELS, NF_TYPE_LABELS,
  activeBlocage, canTake, emptyFollowUp, litigeMotif, litigeState, nfErrors, receptionSheet,
  type BlocageCategorie, type CableLine, type CablePose, type GpsPoint, type LitigeActionKind, type NaFollowUp, type NaHistoryEntry, type NaStage, type NaTeam, type NfReport,
} from '../src/domain/na/naFollowUp.js';
import type { NaDashboard, NaRow, NaTechnician } from '../src/domain/na/payload.js';
import { orienteurActivity, teamActivity } from '../src/domain/na/activity.js';
import { canSee, type NaCompetence, type Technician, type User } from '../src/types/index.js';

const col = () => adminDb().collection('naFollowUps');
// Ticket numbers become document ids: keep them safe
const docId = (ref: string) => ref.trim().replace(/[/\\.#$[\]]/g, '_');

/**
 * NA teams of the orienteur's sectors, read fresh (he must see the team he just created). Uses the composite
 * index technicians (activite, sectorIds) of firestore.indexes.json so that the SAV technicians of the sector
 * are not read; until the index is ready, falls back to every technician of the sector.
 */
async function sectorTeams(ids: string[]) {
  const col = adminDb().collection('technicians');
  try {
    return (await col.where('activite', '==', 'NA').where('sectorIds', 'array-contains-any', ids).get()).docs;
  } catch (err: any) {
    if (err?.code !== 9 && !/index/i.test(String(err?.message))) throw err;
    return (await col.where('sectorIds', 'array-contains-any', ids).get()).docs;
  }
}

async function context(user: User) {
  const db = adminDb();
  // Sectors and accounts are kept a few minutes (reads budget); the teams are always read fresh, and only
  // those of the orienteur's sectors (the manager: every NA team)
  const [sectors, staff] = await Promise.all([sectorsCached(), staffCached()]);
  const scope = user.role === 'MANAGER' ? null : sectors.filter(s => (user.sectorIds || []).includes(s.id) && s.connectName).map(s => s.connectName!);
  const connectNameOf = new Map(sectors.map(s => [s.id, s.connectName ?? null]));
  const ownIds = (user.sectorIds || []).slice(0, 30);
  const techDocs = user.role === 'MANAGER'
    ? (await db.collection('technicians').where('activite', '==', 'NA').get()).docs
    : ownIds.length ? await sectorTeams(ownIds) : [];
  const technicians: NaTechnician[] = techDocs
    .map(d => ({ ...(d.data() as Technician), id: d.id }))
    .filter(t => t.activite === 'NA' && t.isActive)
    .map(t => ({ id: t.id, name: t.fullName, sectorId: t.sectorId, connectName: connectNameOf.get(t.sectorId) ?? null, competences: t.naCompetences ?? [] }))
    .filter(t => scope === null || (t.connectName && scope.includes(t.connectName)));
  const sectorContacts: Record<string, string[]> = {};
  const orienteurs: { name: string; secteurs: string[] }[] = [];
  // Everyone who follows sectors: the orienteurs, and a manager who also follows one
  for (const u of staff.filter(x => x.role === 'DISPATCHER' || (x.sectorIds ?? []).length > 0)) {
    const secteurs = (u.sectorIds || []).map(id => connectNameOf.get(id)).filter((x): x is string => !!x);
    for (const name of secteurs) (sectorContacts[name] ??= []).push(u.name);
    orienteurs.push({ name: u.name, secteurs });
  }
  // Sectors this account fills in (a manager: only his own sectors, the rest is read-only)
  const editable = user.role === 'MANAGER' ? sectors.filter(s => (user.sectorIds || []).includes(s.id) && s.connectName).map(s => s.connectName!) : null;
  return { scope, editable, technicians, sectorContacts, orienteurs };
}

const isNa = (t: ConnectTicket) => t.activite === 'Production';

// Follow-ups kept by the warm instance: only those changed since the last call are read (reads budget).
// Every write sets updatedAt; a full read is done on a cold start, then every FULL_RELOAD.
let followUpCache: { at: number; since: string; map: Map<string, NaFollowUp> } | null = null;
const FULL_RELOAD = 6 * 3_600_000;
async function loadFollowUps(): Promise<Map<string, NaFollowUp>> {
  if (!followUpCache || Date.now() - followUpCache.at > FULL_RELOAD) {
    const snap = await col().get();
    const map = new Map(snap.docs.map(d => [(d.data() as NaFollowUp).ref, d.data() as NaFollowUp]));
    followUpCache = { at: Date.now(), since: maxUpdatedAt(map.values(), ''), map };
    return map;
  }
  const snap = await col().where('updatedAt', '>=', followUpCache.since).get();
  for (const d of snap.docs) followUpCache.map.set((d.data() as NaFollowUp).ref, d.data() as NaFollowUp);
  followUpCache.since = maxUpdatedAt(snap.docs.map(d => d.data() as NaFollowUp), followUpCache.since);
  return followUpCache.map;
}
function maxUpdatedAt(list: Iterable<NaFollowUp>, start: string) {
  let max = start;
  for (const f of list) if ((f.updatedAt ?? '') > max) max = f.updatedAt;
  return max;
}

async function dashboard(user: User): Promise<NaDashboard> {
  const [{ meta, tickets }, ctx, followUps] = await Promise.all([classifiedTickets('NA'), context(user), loadFollowUps()]);
  const now = new Date();
  const rows: NaRow[] = tickets
    .filter(t => isNa(t) && t.etat !== 'clos' && !t.horsZone && (ctx.scope === null || (t.secteur && ctx.scope.includes(t.secteur))))
    .map(t => {
      const stored = followUps.get(t.ref) ?? emptyFollowUp(t.ref);
      // Blocking point declared before the latest import while Connect shows the ticket at our place: over
      const f = { ...stored, blocage: activeBlocage(stored.blocage, t.etat, meta?.importedAt) };
      return {
        ref: t.ref, dateReception: t.dateReception, statut: t.statut, etat: t.etat, etape: t.etape, attenteJours: t.attenteJours, attenteChez: t.attenteChez,
        reseau: t.reseau, operateur: t.operateur, adresse: t.adresse, dc: t.dc, secteur: t.secteur, secteurNote: t.correction === 'ticket' ? t.methode : null,
        sro: t.sro, pco: t.pco,
        motif: litigeMotif(t), gps: t.gps, loc: t.loc,
        followUp: { ...f, history: f.history.slice(-30) },
        litigeState: t.etat === 'litige' ? litigeState(f.litigeAction, now) : null,
        recycled: t.etat === 'en cours' && f.litigeAction?.kind === 'recyclage',
        // NF saved before the latest export, and Connect still shows the ticket at our place
        pendingConnect: !meta || t.etat !== 'en cours' ? null
          : f.nf && (f.nfAt ?? '') < meta.importedAt ? 'nf' : null,
      };
    });
  const open = rows.map(r => ({ ref: r.ref, secteur: r.secteur, etat: r.etat, stage: r.followUp.stage, litigeState: r.litigeState }));
  const all = [...followUps.values()];
  return {
    import: meta && { filename: meta.filename, importedAt: meta.importedAt, importedBy: meta.importedBy, rowCount: meta.activite ? meta.rowCount : tickets.length, periodFrom: meta.periodFrom, periodTo: meta.periodTo },
    activity: {
      teams: teamActivity(ctx.technicians, all, open, now),
      orienteurs: user.role === 'MANAGER' ? orienteurActivity(ctx.orienteurs, all, open, now) : [],
    },
    rows,
    technicians: ctx.technicians,
    sectorContacts: ctx.sectorContacts,
    scope: ctx.scope,
    editable: ctx.editable,
    isManager: user.role === 'MANAGER',
  };
}

/** The NA ticket of the latest export, refused when out of the user's sectors. */
async function ticketFor(user: User, ref: string) {
  const [{ tickets }, ctx] = await Promise.all([classifiedTickets('NA'), context(user)]);
  const t = tickets.find(x => x.ref === ref);
  if (!t || !isNa(t)) throw new HttpError(404, 'Ticket NA introuvable dans le dernier export Connect.');
  if (ctx.scope !== null && !(t.secteur && ctx.scope.includes(t.secteur))) throw new HttpError(403, 'Ce ticket n’est pas dans vos secteurs.');
  if (ctx.editable !== null && !(t.secteur && ctx.editable.includes(t.secteur))) throw new HttpError(403, 'Lecture seule : ce ticket n’est pas dans les secteurs que vous suivez.');
  return { t, ctx };
}

async function update(user: User, ref: string, kind: NaHistoryEntry['kind'], change: (f: NaFollowUp) => string) {
  const doc = col().doc(docId(ref));
  return adminDb().runTransaction(async tx => {
    const snap = await tx.get(doc);
    const f: NaFollowUp = snap.exists ? (snap.data() as NaFollowUp) : emptyFollowUp(ref);
    const at = new Date().toISOString();
    const text = change(f);
    const entry: NaHistoryEntry = { at, by: user.name, kind, text };
    f.history = [...(f.history ?? []), entry].slice(-MAX_HISTORY);
    f.updatedAt = at;
    f.updatedBy = user.name;
    tx.set(doc, JSON.parse(JSON.stringify(f)));
    return f;
  }).then(f => {
    // This instance sees its own write at once
    followUpCache?.map.set(f.ref, f);
    return f;
  });
}

const str = (v: unknown, max = 500) => String(v ?? '').trim().slice(0, max);
const num = (v: unknown): number | null => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const gps = (v: any): GpsPoint | null => {
  const lat = num(v?.lat), lng = num(v?.lng);
  return lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
};

function readReport(body: any): NfReport {
  const r = body.report ?? {};
  const articles: Record<string, number> = {};
  // Every key is kept (unknown or cable keys are then refused by nfErrors); zero quantities are dropped
  for (const k of Object.keys(r.articles ?? {}).slice(0, 60)) {
    const v = num(r.articles[k]);
    if (v !== 0) articles[k] = v ?? -1;
  }
  const realisable = r.type === 'realisable';
  const cables: CableLine[] = realisable ? [] : (Array.isArray(r.cables) ? r.cables.slice(0, 20) : []).map((l: any): CableLine => ({
    pose: (['conduite', 'facade', 'immeuble', 'aerien'] as CablePose[]).includes(l?.pose) ? l.pose : ('' as CablePose),
    conduite: l?.pose === 'conduite' && ['pco', 'trs', '64'].includes(l?.conduite) ? l.conduite : null,
    capacite: (CABLE_CAPACITIES as readonly number[]).includes(Number(l?.capacite)) ? Number(l.capacite) : 0,
    compteurDepart: num(l?.compteurDepart),
    compteurArrivee: num(l?.compteurArrivee),
    longueur: num(l?.longueur) ?? 0,
  }));
  return {
    type: realisable ? 'realisable' : 'sortie_pco',
    cableBranchement: num(r.cableBranchement),
    sro: str(r.sro, 80), pco: str(r.pco, 80),
    cables,
    articles: realisable ? {} : articles,
    gpsPco: gps(r.gpsPco), gpsDerivation: gps(r.gpsDerivation), gpsSplitter: gps(r.gpsSplitter),
    date: str(r.date, 10),
    comment: str(r.comment),
  };
}

async function post(user: User, body: any) {
  const ref = str(body.ref, 60);
  if (body.action === 'EXPORT') return exportSheet(user, body);
  if (!ref) throw new HttpError(400, 'Numéro de ticket manquant.');
  const { t, ctx } = await ticketFor(user, ref);

  switch (body.action) {
    case 'TEAMS': {
      const pick = (id: unknown, slot: NaCompetence): NaTeam | null => {
        if (!id) return null;
        const tech = ctx.technicians.find(x => x.id === id);
        if (!tech) throw new HttpError(400, 'Équipe NA inconnue ou hors de vos secteurs.');
        if (!canTake(tech.competences, slot)) throw new HttpError(400, `${tech.name} n’a pas la compétence ${slot === 'cablage' ? 'câblage' : 'réalisable'}.`);
        return { id: tech.id, name: tech.name };
      };
      const cablage = pick(body.cablage, 'cablage');
      const realisable = pick(body.realisable, 'realisable');
      return update(user, ref, 'equipes', f => {
        f.cablage = cablage;
        f.realisable = realisable;
        if (f.stage === 'non_affecte' && (cablage || realisable)) f.stage = 'affecte';
        if (!cablage && !realisable && f.stage !== 'nf') f.stage = 'non_affecte';
        return `Équipes : câblage ${cablage?.name ?? '—'} · réalisable ${realisable?.name ?? '—'}`;
      });
    }
    case 'PROGRESS': {
      const stage = body.stage as NaStage;
      if (!NA_MANUAL_STAGES.includes(stage)) throw new HttpError(400, 'Étape invalide.');
      const comment = str(body.comment);
      const rdvDate = stage === 'rdv' ? str(body.rdvDate, 16) : null;
      if (stage === 'rdv' && !rdvDate) throw new HttpError(400, 'Indiquez la date du RDV.');
      return update(user, ref, 'avancement', f => {
        if (!f.cablage && !f.realisable) throw new HttpError(400, 'Affectez d’abord une équipe.');
        if (f.stage === 'nf') throw new HttpError(400, 'NF déjà saisi pour ce ticket.');
        f.stage = stage;
        if (rdvDate) f.rdvDate = rdvDate;
        f.lastComment = comment;
        return `${NA_STAGE_LABELS[stage]}${rdvDate ? ` (${rdvDate.replace('T', ' ')})` : ''}${comment ? ` — ${comment}` : ''}`;
      });
    }
    case 'NF': {
      const report = readReport(body);
      return update(user, ref, 'nf', f => {
        const errors = nfErrors(report, { cablage: f.cablage, realisable: f.realisable });
        if (errors.length) throw new HttpError(400, errors.join(' '));
        if (!report.sro) report.sro = t.sro;
        f.nf = report;
        f.nfAt = new Date().toISOString();
        f.stage = 'nf';
        // Installed: whatever blocked the ticket is over
        f.blocage = null;
        return `NF ${NF_TYPE_LABELS[report.type]} du ${report.date.split('-').reverse().join('/')}`;
      });
    }
    case 'LITIGE_ACTION': {
      if (t.etat !== 'litige') throw new HttpError(400, 'Ce ticket n’est pas en litige dans Connect.');
      const kind = body.kind as LitigeActionKind;
      if (!LITIGE_ACTION_LABELS[kind]) throw new HttpError(400, 'Action invalide.');
      const comment = str(body.comment);
      if (comment.length < 5) throw new HttpError(400, 'Un commentaire est obligatoire (ce qui a été fait, avec qui chez IAM…).');
      const dueDate = kind === 'traitement' ? str(body.dueDate, 10) : null;
      if (kind === 'traitement' && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate!)) throw new HttpError(400, 'Indiquez la date prévue de traitement.');
      return update(user, ref, 'litige', f => {
        f.litigeAction = { kind, comment, dueDate, by: user.name, at: new Date().toISOString() };
        return `Litige (${litigeMotif(t)}) : ${LITIGE_ACTION_LABELS[kind]}${dueDate ? ` pour le ${dueDate.split('-').reverse().join('/')}` : ''} — ${comment}`;
      });
    }
    case 'BLOCAGE': {
      const categorie = body.categorie as BlocageCategorie;
      if (!BLOCAGE_CATEGORIE_LABELS[categorie]) throw new HttpError(400, 'Choisissez le type de blocage (technique, commercial ou autre).');
      const label = blocageLabel(categorie, str(body.motif, 40), str(body.autre, 120));
      if (!label) throw new HttpError(400, categorie === 'autre' || body.motif === 'autre' ? 'Décrivez le motif (3 caractères minimum).' : 'Choisissez le motif.');
      const comment = str(body.comment);
      return update(user, ref, 'blocage', f => {
        if (f.stage === 'nf') throw new HttpError(400, 'NF déjà saisi pour ce ticket.');
        f.blocage = { categorie, motif: categorie === 'autre' ? 'autre' : str(body.motif, 40), label, comment, by: user.name, at: new Date().toISOString() };
        return `Point bloquant — ${BLOCAGE_CATEGORIE_LABELS[categorie]} : ${label}${comment ? ` — ${comment}` : ''}`;
      });
    }
    case 'BLOCAGE_LEVE': {
      const comment = str(body.comment);
      return update(user, ref, 'blocage', f => {
        if (!f.blocage) throw new HttpError(400, 'Aucun point bloquant sur ce ticket.');
        const was = f.blocage.label;
        f.blocage = null;
        return `Point bloquant levé (${was})${comment ? ` — ${comment}` : ''}`;
      });
    }
    case 'REORIENT':
      return reorient(user, t, body);
    default:
      throw new HttpError(400, 'Action inconnue.');
  }
}

/**
 * Wrong sector: the ticket goes to another declared sector. Stored as a ticket sector correction (the same
 * as "Réaffecter" in the SAV dashboard), so it is applied again after every new Connect import and shows in
 * the "Corrections" list, where it can be cancelled.
 */
async function reorient(user: User, t: ConnectTicket, body: any) {
  const secteur = str(body.secteur, 60);
  const all = Object.values(DC_SECTORS).flat();
  if (!all.includes(secteur)) throw new HttpError(400, 'Choisissez un secteur parmi les secteurs déclarés.');
  if (secteur === t.secteur) throw new HttpError(400, `Le ticket est déjà dans le secteur ${secteur}.`);
  const comment = str(body.comment);
  const { list } = await activeCorrections();
  const batch = adminDb().batch();
  const now = new Date().toISOString();
  for (const prev of list.filter(c => c.scope === 'ticket' && c.key === t.ref)) {
    batch.update(correctionsCol().doc(prev.id), { active: false, cancelledAt: now, cancelledBy: user.name });
  }
  const id = `cor-${Date.now()}-${randomBytes(3).toString('hex')}`;
  const entry: SectorCorrection = {
    id, scope: 'ticket', key: t.ref, dc: t.dc, cible: secteur, libelle: t.ref, active: true, createdAt: now, authorId: user.id, authorName: user.name,
    note: `Réorienté NA depuis ${t.secteur ?? 'non classé'}${comment ? ` : ${comment}` : ''}`,
  };
  batch.set(correctionsCol().doc(id), entry);
  bumpVersion(batch, 'correctionsVersion');
  await batch.commit();
  await update(user, t.ref, 'secteur', () => `Réorienté du secteur ${t.secteur ?? 'non classé'} vers ${secteur}${comment ? ` — ${comment}` : ''}`);
  return { ok: true, secteur };
}

/** NF typed between two dates (NF date), in the reception file layout; closed Connect tickets included. */
async function exportSheet(user: User, body: any) {
  const from = str(body.from, 10), to = str(body.to, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new HttpError(400, 'Période invalide.');
  const [{ tickets }, ctx, followUps] = await Promise.all([classifiedTickets('NA'), context(user), loadFollowUps()]);
  const byRef = new Map(tickets.map(t => [t.ref, t]));
  const items = [...followUps.values()]
    .filter(f => f.nf && f.nf.date >= from && f.nf.date <= to)
    .map(f => {
      const t = byRef.get(f.ref);
      return { ref: f.ref, secteur: t?.secteur ?? null, dc: t?.dc ?? '', adresse: t?.adresse ?? '', followUp: f };
    })
    .filter(i => ctx.scope === null || (i.secteur && ctx.scope.includes(i.secteur)))
    .sort((a, b) => a.followUp.nf!.date.localeCompare(b.followUp.nf!.date));
  return { sheet: receptionSheet(items), count: items.length };
}

/** The NA follow-up is reserved to the accounts that follow the NA activity. */
async function requireNa(request: Request) {
  const user = await requireStaff(request);
  if (!canSee(user, 'NA')) throw new HttpError(403, 'Votre compte ne suit pas l’activité NA.');
  return user;
}

export async function GET(request: Request): Promise<Response> {
  try {
    return json(await dashboard(await requireNa(request)));
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireNa(request);
    return json(await post(user, await request.json().catch(() => ({}))));
  } catch (err) {
    return handleError(err);
  }
}
