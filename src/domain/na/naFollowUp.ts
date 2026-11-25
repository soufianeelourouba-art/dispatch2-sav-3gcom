// NA (new FTTH connections): daily follow-up typed by the orienteur on the open Connect tickets.
// Connect stays the official source (and the basis of payment); the follow-up adds what Connect does not
// know: teams, progress, the NF report (what was installed, used for the reception and the payment) and
// the action taken on each litige. Pure module (server and screens).
import type { NaCompetence } from '../../types/index.js';

// ---------------------------------------------------------------- progress

export type NaStage = 'non_affecte' | 'affecte' | 'rdv' | 'tirage' | 'raccordement' | 'nf';
export const NA_STAGES: NaStage[] = ['non_affecte', 'affecte', 'rdv', 'tirage', 'raccordement', 'nf'];
export const NA_STAGE_LABELS: Record<NaStage, string> = {
  non_affecte: 'Non affecté',
  affecte: 'Équipe affectée',
  rdv: 'RDV planifié',
  tirage: 'Tirage câble',
  raccordement: 'Raccordement',
  nf: 'NF saisi',
};
/** Steps the orienteur can set by hand (NF only through the NF report, "non affecté" through the teams). */
export const NA_MANUAL_STAGES: NaStage[] = ['affecte', 'rdv', 'tirage', 'raccordement'];

export interface NaTeam { id: string; name: string }

export interface NaHistoryEntry {
  at: string;
  by: string;
  kind: 'equipes' | 'avancement' | 'nf' | 'litige';
  text: string;
}

// ---------------------------------------------------------------- NF report

export type NfType = 'realisable' | 'sortie_pco';
export const NF_TYPE_LABELS: Record<NfType, string> = { realisable: 'Réalisable', sortie_pco: 'Sortie PCO' };

/**
 * One billable article of the price list ("bordereau"), as in the reception file AVANCEMENT GLOBAL.
 * Only the articles used by the NA teams are offered (the file has ~480 columns, ~25 are ever filled).
 */
export interface NfArticle { key: string; code: string; label: string; unit: 'ml' | 'U'; group: 'cable' | 'equipement' }

export const NF_ARTICLES: NfArticle[] = [
  // Cable beyond the drop cable (billable), by laying mode — "FO16 et plus": conduit / PEHD, facade, aerial
  { key: 'cond_pco', code: '1CF11', label: 'Câble en conduite / sous PEHD — PCO', unit: 'ml', group: 'cable' },
  { key: 'cond_trs', code: '1CF11', label: 'Câble en conduite / sous PEHD — TRS', unit: 'ml', group: 'cable' },
  { key: 'cond_64', code: '1CF11', label: 'Câble en conduite / sous PEHD — 64 FO', unit: 'ml', group: 'cable' },
  { key: 'facade', code: '1CF12', label: 'Câble en façade', unit: 'ml', group: 'cable' },
  { key: 'immeuble', code: '1CF12', label: 'Câble en immeuble', unit: 'ml', group: 'cable' },
  { key: 'aerien', code: '1CF13', label: 'Câble en aérien', unit: 'ml', group: 'cable' },
  // Equipment
  { key: 'pco8', code: '3CF51', label: 'Pose et raccordement PCO 8 FO', unit: 'U', group: 'equipement' },
  { key: 'splitter32', code: '2CF23', label: 'Fixation et raccordement splitter 32 FO', unit: 'U', group: 'equipement' },
  { key: 'deriv2', code: '2CF30', label: 'Dérivation 01 à 02 fibres', unit: 'U', group: 'equipement' },
  { key: 'deriv4', code: '2CF31', label: 'Dérivation 04 fibres', unit: 'U', group: 'equipement' },
  { key: 'deriv8', code: '2CF32', label: 'Dérivation 08 fibres', unit: 'U', group: 'equipement' },
  { key: 'deriv16', code: '2CF33', label: 'Dérivation 16 fibres', unit: 'U', group: 'equipement' },
  { key: 'deriv24', code: '2CF34', label: 'Dérivation 24 fibres', unit: 'U', group: 'equipement' },
  { key: 'joint16', code: '2CF10', label: 'Joint 16 FO', unit: 'U', group: 'equipement' },
  { key: 'joint24', code: '2CF11', label: 'Joint 24 FO', unit: 'U', group: 'equipement' },
  { key: 'joint56', code: '2CF12', label: 'Joint 56 FO', unit: 'U', group: 'equipement' },
  { key: 'joint64', code: '2CF13', label: 'Joint 64 FO', unit: 'U', group: 'equipement' },
  { key: 'joint96', code: '2CF14', label: 'Joint 96 FO', unit: 'U', group: 'equipement' },
  { key: 'joint144', code: '2CF15', label: 'Joint 144 FO', unit: 'U', group: 'equipement' },
  { key: 'poteau_pose', code: '3CC10', label: 'Pose poteau simple', unit: 'U', group: 'equipement' },
  { key: 'poteau_depose', code: '3CC30', label: 'Dépose poteau simple', unit: 'U', group: 'equipement' },
  { key: 'tube_montee', code: '4CC16', label: 'Tube de montée avec 3 brides', unit: 'U', group: 'equipement' },
];
export const CABLE_CAPACITIES = [8, 16, 24, 56, 64, 96, 144] as const;

export interface GpsPoint { lat: number; lng: number }

export interface NfReport {
  type: NfType;
  /** Drop cable (m): inventory only, not paid — required for a "réalisable" */
  cableBranchement: number | null;
  /** Sortie PCO */
  sro: string;
  pco: string;
  /** Cable drum counter, start / end: total laid = |départ − arrivée| */
  compteurDepart: number | null;
  compteurArrivee: number | null;
  capaciteCable: number | null;
  /** Article key → quantity */
  articles: Record<string, number>;
  gpsPco: GpsPoint | null;
  gpsDerivation: GpsPoint | null;
  gpsSplitter: GpsPoint | null;
  date: string;          // day of the NF (yyyy-mm-dd)
  comment: string;
}

export const cableTotal = (r: Pick<NfReport, 'compteurDepart' | 'compteurArrivee'>) =>
  r.compteurDepart != null && r.compteurArrivee != null ? Math.abs(r.compteurDepart - r.compteurArrivee) : null;

export const cableByMode = (r: Pick<NfReport, 'articles'>) =>
  NF_ARTICLES.filter(a => a.group === 'cable').reduce((n, a) => n + (r.articles[a.key] ?? 0), 0);

/** Problems that block the NF (empty list = valid). */
export function nfErrors(r: NfReport, teams: { cablage: NaTeam | null; realisable: NaTeam | null }): string[] {
  const e: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) e.push('Date du NF manquante.');
  for (const [k, v] of Object.entries(r.articles)) {
    if (!NF_ARTICLES.some(a => a.key === k)) e.push(`Article inconnu : ${k}.`);
    else if (!Number.isFinite(v) || v < 0) e.push(`Quantité invalide pour ${NF_ARTICLES.find(a => a.key === k)!.label}.`);
  }
  if (r.type === 'realisable') {
    if (!r.cableBranchement || r.cableBranchement <= 0) e.push('Réalisable : longueur du câble de branchement obligatoire.');
    if (!teams.realisable && !teams.cablage) e.push('Aucune équipe affectée au ticket.');
  } else {
    if (!r.sro.trim()) e.push('Sortie PCO : SRO obligatoire.');
    if (!r.pco.trim()) e.push('Sortie PCO : référence du PCO obligatoire.');
    if (r.compteurDepart == null || r.compteurArrivee == null) e.push('Sortie PCO : compteur départ et arrivée du câble obligatoires.');
    if (cableByMode(r) <= 0) e.push('Sortie PCO : indiquez les mètres de câble posés par mode de pose (conduite / PEHD, façade, aérien…).');
    if (!r.capaciteCable) e.push('Sortie PCO : capacité du câble posé obligatoire.');
    if (!teams.cablage) e.push('Sortie PCO : aucune équipe câblage affectée.');
  }
  if (r.cableBranchement != null && r.cableBranchement < 0) e.push('Longueur du câble de branchement invalide.');
  return e;
}

/** Non-blocking warnings shown before saving. */
export function nfWarnings(r: NfReport): string[] {
  const w: string[] = [];
  const total = cableTotal(r);
  const byMode = cableByMode(r);
  if (r.type === 'sortie_pco' && total != null && byMode > 0 && Math.abs(total - byMode) > Math.max(10, total * 0.1)) {
    w.push(`Le compteur donne ${total} m mais les modes de pose totalisent ${byMode} m.`);
  }
  return w;
}

// ---------------------------------------------------------------- litiges

export type LitigeActionKind = 'recyclage' | 'annulation' | 'traitement';
export const LITIGE_ACTION_LABELS: Record<LitigeActionKind, string> = {
  recyclage: 'Recyclage demandé à IAM',
  annulation: 'Annulation demandée à IAM',
  traitement: 'Traitement en cours',
};

export interface LitigeAction {
  kind: LitigeActionKind;
  comment: string;
  /** "traitement": date planned for the fix (yyyy-mm-dd) */
  dueDate: string | null;
  by: string;
  at: string;
}

/** Hours after which a litige without action, or an IAM request without effect, is an alert. */
export const LITIGE_NO_ACTION_HOURS = 24;
export const IAM_REACTION_HOURS = 48;

export type LitigeState =
  | 'sans_action'      // nothing done yet
  | 'en_attente_iam'   // request sent to IAM, within the delay
  | 'iam_sans_reponse' // request sent more than 48 h ago, still in litige in Connect: chase IAM
  | 'en_traitement'    // being fixed by us, before the planned date
  | 'traitement_retard'; // planned date passed, still in litige
export const LITIGE_STATE_LABELS: Record<LitigeState, string> = {
  sans_action: 'Sans action',
  en_attente_iam: 'En attente IAM',
  iam_sans_reponse: 'IAM sans réponse — relancer',
  en_traitement: 'En traitement',
  traitement_retard: 'Traitement en retard',
};
export const LITIGE_ALERT_STATES: ReadonlySet<LitigeState> = new Set<LitigeState>(['sans_action', 'iam_sans_reponse', 'traitement_retard']);

export function litigeState(action: LitigeAction | null | undefined, now: Date): LitigeState {
  if (!action) return 'sans_action';
  if (action.kind === 'traitement') {
    const due = action.dueDate ? new Date(`${action.dueDate}T23:59:59+01:00`) : null;
    return due && now > due ? 'traitement_retard' : 'en_traitement';
  }
  const hours = (now.getTime() - new Date(action.at).getTime()) / 3_600_000;
  return hours >= IAM_REACTION_HOURS ? 'iam_sans_reponse' : 'en_attente_iam';
}

/** Reason of a Connect litige, from the IAM debrief, then the OC reason, then the step. */
export function litigeMotif(t: { debrief?: string; motifOC?: string; etape?: string; statut?: string }): string {
  return t.debrief || t.motifOC || (t.statut && /qualification nok/i.test(t.statut) ? 'Échec qualification' : '') || t.etape || 'Motif non renseigné';
}

// ---------------------------------------------------------------- follow-up document

/** Firestore naFollowUps/{ref}: what the orienteurs typed for one Connect NA ticket. */
export interface NaFollowUp {
  ref: string;
  stage: NaStage;
  cablage: NaTeam | null;
  realisable: NaTeam | null;
  rdvDate: string | null;
  lastComment: string;
  nf: NfReport | null;
  nfAt: string | null;
  litigeAction: LitigeAction | null;
  history: NaHistoryEntry[];
  updatedAt: string;
  updatedBy: string;
}

export const emptyFollowUp = (ref: string): NaFollowUp => ({
  ref, stage: 'non_affecte', cablage: null, realisable: null, rdvDate: null, lastComment: '', nf: null, nfAt: null,
  litigeAction: null, history: [], updatedAt: '', updatedBy: '',
});

export const MAX_HISTORY = 200;

/** A team can take a slot if it has the competence (or nothing declared yet). */
export const canTake = (competences: NaCompetence[] | undefined, slot: NaCompetence) => !competences?.length || competences.includes(slot);

// ---------------------------------------------------------------- export (reception file format)

/**
 * Rows in the layout of "AVANCEMENT GLOBAL": identification columns, then one column per price-list
 * article (code on the first header row, label on the second).
 */
export function receptionSheet(items: { ref: string; secteur: string | null; dc: string; adresse: string; followUp: NaFollowUp }[]): (string | number)[][] {
  const head1 = ['TYPE D\'INTERVENTION', 'CHEF D\'EQUIPE', 'DATE', 'N°DEMANDE', 'DC', 'SECTEUR', 'DEPART', 'ARRIVEE', 'TOTAL DE CABLE', 'CAPACITE (FO)', 'adresse',
    'GPS PCO X', 'GPS PCO Y', 'GPS DRV X', 'GPS DRV Y', 'GPS SPLITTER X', 'GPS SPLITTER Y', 'SRO', 'PCO', 'CABLE BRANCHEMENT (m, inventaire)',
    ...NF_ARTICLES.map(a => a.code), '6CC1', 'COMMENTAIRE'];
  const head2 = ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ...NF_ARTICLES.map(a => `${a.label} (${a.unit})`), 'Fourniture tube de montée galvanisé (U)', ''];
  const rows = items.filter(i => i.followUp.nf).map(({ ref, secteur, dc, adresse, followUp: f }) => {
    const r = f.nf!;
    const teams = [f.cablage?.name, f.realisable?.name].filter((x, i, a) => x && a.indexOf(x) === i).join(' + ');
    return [
      r.type, teams, r.date.split('-').reverse().join('/'), ref, dc, secteur ?? '', r.compteurDepart ?? '', r.compteurArrivee ?? '', cableTotal(r) ?? '', r.capaciteCable ?? '', adresse,
      r.gpsPco?.lat ?? '', r.gpsPco?.lng ?? '', r.gpsDerivation?.lat ?? '', r.gpsDerivation?.lng ?? '', r.gpsSplitter?.lat ?? '', r.gpsSplitter?.lng ?? '',
      r.sro, r.pco, r.cableBranchement ?? '',
      ...NF_ARTICLES.map(a => (r.articles[a.key] ? r.articles[a.key] : '')), r.articles.tube_montee || '', r.comment,
    ];
  });
  return [head1, head2, ...rows];
}
