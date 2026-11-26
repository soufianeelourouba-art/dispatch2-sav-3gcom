// /api/na — "Suivi NA": daily follow-up of the open NA (new connection) tickets of the latest Connect export.
// GET: NA tickets in instance or litige (manager: all; orienteur: his sectors), with the follow-up typed
//      by the orienteurs (teams, progress, NF report, litige action) and the NA teams.
// POST { action, ref, ... }:
//   TEAMS { cablage: id|null, realisable: id|null }
//   PROGRESS { stage, comment, rdvDate? }
//   NF { report }                          NF report (réalisable / sortie PCO), checked by nfErrors
//   LITIGE_ACTION { kind, comment, dueDate? }
//   EXPORT { from, to } → { sheet }        NF typed between two dates, reception file layout
import { adminDb } from './_lib/admin.js';
import { requireStaff, json, handleError, HttpError } from './_lib/http.js';
import { classifiedTickets } from './_lib/connect.js';
import type { ConnectTicket } from '../src/domain/connect/connectTickets.js';
import {
  CABLE_CAPACITIES, LITIGE_ACTION_LABELS, MAX_HISTORY, NA_MANUAL_STAGES, NA_STAGE_LABELS, NF_TYPE_LABELS,
  canTake, emptyFollowUp, litigeMotif, litigeState, nfErrors, receptionSheet,
  type CableLine, type CablePose, type GpsPoint, type LitigeActionKind, type NaFollowUp, type NaHistoryEntry, type NaStage, type NaTeam, type NfReport,
} from '../src/domain/na/naFollowUp.js';
import type { NaDashboard, NaRow, NaTechnician } from '../src/domain/na/payload.js';
import { orienteurActivity, teamActivity } from '../src/domain/na/activity.js';
import { canSee, type NaCompetence, type Sector, type Technician, type User } from '../src/types/index.js';

const col = () => adminDb().collection('naFollowUps');
// Ticket numbers become document ids: keep them safe
const docId = (ref: string) => ref.trim().replace(/[/\\.#$[\]]/g, '_');

async function context(user: User) {
  const db = adminDb();
  const [sectorsSnap, techSnap, usersSnap] = await Promise.all([
    db.collection('sectors').get(),
    db.collection('technicians').get(),
    db.collection('users').where('role', '==', 'DISPATCHER').get(),
  ]);
  const sectors = sectorsSnap.docs.map(d => ({ ...(d.data() as Sector), id: d.id }));
  const scope = user.role === 'MANAGER' ? null : sectors.filter(s => (user.sectorIds || []).includes(s.id) && s.connectName).map(s => s.connectName!);
  const connectNameOf = new Map(sectors.map(s => [s.id, s.connectName ?? null]));
  const technicians: NaTechnician[] = techSnap.docs
    .map(d => ({ ...(d.data() as Technician), id: d.id }))
    .filter(t => t.activite === 'NA' && t.isActive)
    .map(t => ({ id: t.id, name: t.fullName, sectorId: t.sectorId, connectName: connectNameOf.get(t.sectorId) ?? null, competences: t.naCompetences ?? [] }))
    .filter(t => scope === null || (t.connectName && scope.includes(t.connectName)));
  const sectorContacts: Record<string, string[]> = {};
  const orienteurs: { name: string; secteurs: string[] }[] = [];
  for (const u of usersSnap.docs.map(d => d.data() as User)) {
    const secteurs = (u.sectorIds || []).map(id => connectNameOf.get(id)).filter((x): x is string => !!x);
    for (const name of secteurs) (sectorContacts[name] ??= []).push(u.name);
    orienteurs.push({ name: u.name, secteurs });
  }
  return { scope, technicians, sectorContacts, orienteurs };
}

const isNa = (t: ConnectTicket) => t.activite === 'Production';

async function loadFollowUps(): Promise<Map<string, NaFollowUp>> {
  const snap = await col().get();
  return new Map(snap.docs.map(d => [(d.data() as NaFollowUp).ref, d.data() as NaFollowUp]));
}

async function dashboard(user: User): Promise<NaDashboard> {
  const [{ meta, tickets }, ctx, followUps] = await Promise.all([classifiedTickets('NA'), context(user), loadFollowUps()]);
  const now = new Date();
  const rows: NaRow[] = tickets
    .filter(t => isNa(t) && t.etat !== 'clos' && !t.horsZone && (ctx.scope === null || (t.secteur && ctx.scope.includes(t.secteur))))
    .map(t => {
      const f = followUps.get(t.ref) ?? emptyFollowUp(t.ref);
      return {
        ref: t.ref, dateReception: t.dateReception, statut: t.statut, etat: t.etat, etape: t.etape, attenteJours: t.attenteJours,
        reseau: t.reseau, operateur: t.operateur, adresse: t.adresse, dc: t.dc, secteur: t.secteur, sro: t.sro, pco: t.pco,
        motif: litigeMotif(t), gps: t.gps, loc: t.loc,
        followUp: { ...f, history: f.history.slice(-30) },
        litigeState: t.etat === 'litige' ? litigeState(f.litigeAction, now) : null,
        recycled: t.etat === 'en cours' && f.litigeAction?.kind === 'recyclage',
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
    isManager: user.role === 'MANAGER',
  };
}

/** The NA ticket of the latest export, refused when out of the user's sectors. */
async function ticketFor(user: User, ref: string) {
  const [{ tickets }, ctx] = await Promise.all([classifiedTickets('NA'), context(user)]);
  const t = tickets.find(x => x.ref === ref);
  if (!t || !isNa(t)) throw new HttpError(404, 'Ticket NA introuvable dans le dernier export Connect.');
  if (ctx.scope !== null && !(t.secteur && ctx.scope.includes(t.secteur))) throw new HttpError(403, 'Ce ticket n’est pas dans vos secteurs.');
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
    default:
      throw new HttpError(400, 'Action inconnue.');
  }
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
