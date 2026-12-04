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
  kind: 'equipes' | 'avancement' | 'nf' | 'litige' | 'blocage' | 'secteur';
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
  // Cable beyond the drop cable (billable), by laying mode — computed from the cable lines of the report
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

/** Equipment by category: the orienteur picks a category, then the type, then the quantity. */
export const EQUIPMENT_GROUPS: { key: string; label: string; options: { key: string; label: string }[] }[] = [
  { key: 'pco', label: 'PCO', options: [{ key: 'pco8', label: 'PCO 8 FO' }] },
  { key: 'splitter', label: 'Splitter', options: [{ key: 'splitter32', label: 'Splitter 32 FO' }] },
  { key: 'derivation', label: 'Dérivation', options: [
    { key: 'deriv2', label: '1 à 2 fibres' }, { key: 'deriv4', label: '4 fibres' }, { key: 'deriv8', label: '8 fibres' },
    { key: 'deriv16', label: '16 fibres' }, { key: 'deriv24', label: '24 fibres' }] },
  { key: 'joint', label: 'Joint', options: [
    { key: 'joint16', label: '16 FO' }, { key: 'joint24', label: '24 FO' }, { key: 'joint56', label: '56 FO' },
    { key: 'joint64', label: '64 FO' }, { key: 'joint96', label: '96 FO' }, { key: 'joint144', label: '144 FO' }] },
  { key: 'poteau', label: 'Poteau', options: [{ key: 'poteau_pose', label: 'Pose poteau simple' }, { key: 'poteau_depose', label: 'Dépose poteau simple' }] },
  { key: 'tube', label: 'Tube de montée', options: [{ key: 'tube_montee', label: 'Tube de montée 3 brides' }] },
];

export const CABLE_CAPACITIES = [8, 16, 24, 56, 64, 96, 144] as const;
export type CablePose = 'conduite' | 'facade' | 'immeuble' | 'aerien';
export const CABLE_POSE_LABELS: Record<CablePose, string> = { conduite: 'Conduite / sous PEHD', facade: 'Façade', immeuble: 'Immeuble', aerien: 'Aérien' };
/** Conduit lines of the price list (1CF11 PCO / TRS / 64) */
export type ConduiteType = 'pco' | 'trs' | '64';
export const CONDUITE_LABELS: Record<ConduiteType, string> = { pco: 'PCO', trs: 'TRS', '64': '64 FO' };

/** One cable laid on the ticket — several per ticket (e.g. 64 FO in conduit, then 16 FO on the facade). */
export interface CableLine {
  pose: CablePose;
  conduite: ConduiteType | null;
  capacite: number;
  /** Drum counter, optional: the length is |départ − arrivée| when both are given */
  compteurDepart: number | null;
  compteurArrivee: number | null;
  longueur: number;
}

export const lineLength = (l: Pick<CableLine, 'compteurDepart' | 'compteurArrivee' | 'longueur'>) =>
  l.compteurDepart != null && l.compteurArrivee != null ? Math.abs(l.compteurDepart - l.compteurArrivee) : l.longueur;
export const cableArticleKey = (l: Pick<CableLine, 'pose' | 'conduite'>) => (l.pose === 'conduite' ? `cond_${l.conduite ?? 'pco'}` : l.pose);

export interface GpsPoint { lat: number; lng: number }

export interface NfReport {
  type: NfType;
  /** Drop cable (m): inventory only, not paid — required for a "réalisable" */
  cableBranchement: number | null;
  /** Sortie PCO */
  sro: string;
  pco: string;
  cables: CableLine[];
  /** Equipment article key → quantity */
  articles: Record<string, number>;
  gpsPco: GpsPoint | null;
  gpsDerivation: GpsPoint | null;
  gpsSplitter: GpsPoint | null;
  date: string;          // day of the NF (yyyy-mm-dd)
  comment: string;
}

export const cableTotal = (r: Pick<NfReport, 'cables'>) => (r.cables ?? []).reduce((n, l) => n + lineLength(l), 0);

/** Every billable quantity of the report: equipment + cable metres summed by price-list line. */
export function articleQuantities(r: Pick<NfReport, 'cables' | 'articles'>): Record<string, number> {
  const q: Record<string, number> = { ...r.articles };
  for (const l of r.cables ?? []) {
    const k = cableArticleKey(l);
    q[k] = (q[k] ?? 0) + lineLength(l);
  }
  return q;
}

/** Problems that block the NF (empty list = valid). */
export function nfErrors(r: NfReport, teams: { cablage: NaTeam | null; realisable: NaTeam | null }): string[] {
  const e: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) e.push('Date du NF manquante.');
  for (const [k, v] of Object.entries(r.articles)) {
    const a = NF_ARTICLES.find(x => x.key === k);
    if (!a || a.group !== 'equipement') e.push(`Article inconnu : ${k}.`);
    else if (!Number.isInteger(v) || v < 0) e.push(`Quantité invalide pour ${a.label}.`);
  }
  if (r.cableBranchement != null && r.cableBranchement < 0) e.push('Longueur du câble de branchement invalide.');
  if (r.type === 'realisable') {
    if (!r.cableBranchement || r.cableBranchement <= 0) e.push('Réalisable : longueur du câble de branchement obligatoire.');
    if (!teams.realisable && !teams.cablage) e.push('Aucune équipe affectée au ticket.');
  } else {
    if (!r.sro.trim()) e.push('Sortie PCO : SRO obligatoire.');
    if (!r.pco.trim()) e.push('Sortie PCO : référence du PCO obligatoire.');
    if (!r.cables.length) e.push('Sortie PCO : ajoutez au moins un câble posé.');
    r.cables.forEach((l, i) => {
      const n = `Câble ${i + 1}`;
      if (!CABLE_POSE_LABELS[l.pose]) e.push(`${n} : mode de pose manquant.`);
      if (l.pose === 'conduite' && !l.conduite) e.push(`${n} : type de conduite manquant (PCO, TRS, 64 FO).`);
      if (!(CABLE_CAPACITIES as readonly number[]).includes(l.capacite)) e.push(`${n} : capacité manquante.`);
      if (!(lineLength(l) > 0)) e.push(`${n} : longueur manquante.`);
    });
    if (!teams.cablage) e.push('Sortie PCO : aucune équipe câblage affectée.');
  }
  return e;
}

/** Non-blocking warnings shown before saving. */
export function nfWarnings(r: NfReport): string[] {
  const w: string[] = [];
  if (r.type === 'sortie_pco' && !Object.values(r.articles).some(v => v > 0)) w.push('Aucun équipement déclaré (PCO, splitter, dérivation…).');
  if (r.type === 'sortie_pco' && cableTotal(r) > 2000) w.push(`Longueur totale élevée : ${cableTotal(r)} m.`);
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

// ---------------------------------------------------------------- blocking point declared by the orienteur

/**
 * What stops an instance ticket, declared by the orienteur in his daily follow-up (Connect may still show
 * it "en cours"): technical (sortie PCO, GC…), commercial (client injoignable, refus, hors KMZ…) or another
 * reason typed by hand. A wrong sector is not a blocking point: the ticket is sent to the right sector.
 */
export type BlocageCategorie = 'technique' | 'commercial' | 'autre';
export const BLOCAGE_CATEGORIE_LABELS: Record<BlocageCategorie, string> = {
  technique: 'Litige technique',
  commercial: 'Litige commercial',
  autre: 'Autre motif',
};
export const BLOCAGE_MOTIFS: Record<Exclude<BlocageCategorie, 'autre'>, { key: string; label: string }[]> = {
  technique: [
    { key: 'sortie_pco', label: 'Sortie PCO à réaliser' },
    { key: 'gc', label: 'Problème GC (génie civil)' },
    { key: 'pco_sature', label: 'PCO saturé' },
    { key: 'pco_absent', label: 'PCO absent / introuvable' },
    { key: 'splitter', label: 'Splitter saturé / défaut signal' },
    { key: 'acces', label: 'Accès / passage câble impossible' },
    { key: 'riverain', label: 'Opposition riverain / syndic' },
  ],
  commercial: [
    { key: 'injoignable', label: 'Client injoignable' },
    { key: 'refus', label: 'Client refuse l’installation' },
    { key: 'hors_kmz', label: 'Hors KMZ (zone non couverte)' },
    { key: 'report', label: 'Client reporte le RDV' },
    { key: 'adresse', label: 'Adresse erronée' },
  ],
};

export interface Blocage {
  categorie: BlocageCategorie;
  /** Key of BLOCAGE_MOTIFS, or 'autre' */
  motif: string;
  /** Text shown everywhere (label of the reason, or what the orienteur typed for "autre") */
  label: string;
  comment: string;
  by: string;
  at: string;
}

/** The reason picked, checked; null when invalid. */
export function blocageLabel(categorie: string, motif: string, autre: string): string | null {
  if (categorie === 'autre') return autre.trim().length >= 3 ? autre.trim().slice(0, 120) : null;
  const list = BLOCAGE_MOTIFS[categorie as Exclude<BlocageCategorie, 'autre'>];
  if (!list) return null;
  if (motif === 'autre') return autre.trim().length >= 3 ? autre.trim().slice(0, 120) : null;
  return list.find(m => m.key === motif)?.label ?? null;
}

/**
 * Where an open NA ticket stands (manager's decision of 2026-12-01):
 * - instance: at our place in Connect ("chez Partenaire"), no blocking point declared;
 * - litige_connect: litige in the Connect export (at IAM, "chez Interne", or suspended);
 * - litige_orienteur: still at our place in Connect, but the orienteur declared a blocking point during the
 *   day; he must then report it in Connect (the next export shows it as a litige Connect).
 */
export type NaCategorie = 'instance' | 'litige_connect' | 'litige_orienteur';
export const naCategorie = (r: { etat: string; followUp: { blocage?: Blocage | null } }): NaCategorie =>
  r.etat === 'litige' ? 'litige_connect' : r.followUp.blocage ? 'litige_orienteur' : 'instance';

/**
 * Blocking point still in force. Connect is the reference: when the latest import shows the ticket at our
 * place ("chez Partenaire", instance), a blocking point declared before that import is over, and the ticket
 * is an instance again (manager's decision of 2026-12-04). It stays in the ticket history. A blocking point
 * declared after the latest import holds until the next one.
 */
export function activeBlocage(blocage: Blocage | null | undefined, etat: string, importedAt: string | null | undefined): Blocage | null {
  if (!blocage) return null;
  return etat === 'en cours' && importedAt && blocage.at < importedAt ? null : blocage;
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
  /** Blocking point declared by the orienteur (null: none, or lifted) */
  blocage?: Blocage | null;
  history: NaHistoryEntry[];
  updatedAt: string;
  updatedBy: string;
}

export const emptyFollowUp = (ref: string): NaFollowUp => ({
  ref, stage: 'non_affecte', cablage: null, realisable: null, rdvDate: null, lastComment: '', nf: null, nfAt: null,
  litigeAction: null, blocage: null, history: [], updatedAt: '', updatedBy: '',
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
    const q = articleQuantities(r);
    const teams = [f.cablage?.name, f.realisable?.name].filter((x, i, a) => x && a.indexOf(x) === i).join(' + ');
    // Drum counter: given only when the ticket has a single cable measured with it
    const one = r.cables?.length === 1 ? r.cables[0] : null;
    const total = cableTotal(r);
    return [
      r.type, teams, r.date.split('-').reverse().join('/'), ref, dc, secteur ?? '', one?.compteurDepart ?? '', one?.compteurArrivee ?? '', total || '',
      [...new Set((r.cables ?? []).map(l => l.capacite))].join(' / '), adresse,
      r.gpsPco?.lat ?? '', r.gpsPco?.lng ?? '', r.gpsDerivation?.lat ?? '', r.gpsDerivation?.lng ?? '', r.gpsSplitter?.lat ?? '', r.gpsSplitter?.lng ?? '',
      r.sro, r.pco, r.cableBranchement ?? '',
      ...NF_ARTICLES.map(a => (q[a.key] ? q[a.key] : '')), q.tube_montee || '', r.comment,
    ];
  });
  return [head1, head2, ...rows];
}
