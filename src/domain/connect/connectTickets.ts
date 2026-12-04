// Connect "suivi FTTH" export: one row per ticket → activity, tracking state, true sector, gap with
// the Connect sector label, then the operations team's corrections (ticket, then quartier).
// Port of the validated prototype (integration-kit/SPEC.md §2). Pure module: the file itself is read
// by the caller (browser or script) with XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false }).
import {
  activity, assignSector, labelSector, locate, parseAddress, zoneKey,
  type Assignment, type Location, type Referentiel,
} from './sectorRules.js';
import { CONNECT_FORMAT_KEY } from './connectFormat.js';

export type Etat = 'en cours' | 'litige' | 'clos';

/** Network operator of the ticket: IAM, or unbundling ("dégroupage") with the operator when Connect gives it. */
export type Operateur = 'IAM' | 'Inwi' | 'Orange' | 'Dégroupage';

/**
 * NA (raccordement) tickets carry the operator ("Maroc Telecom", "Inwi", "Orange Maroc"); SAV tickets don't,
 * but their Type says IAM or Dégroupage ("SAV FTTH IAM" / "SAV FTTH Dégroupage").
 */
export function operateurOf(type: string, operateur: string): Operateur {
  const op = String(operateur ?? '').toLowerCase();
  if (/inwi/.test(op)) return 'Inwi';
  if (/orange/.test(op)) return 'Orange';
  if (/maroc telecom|iam/.test(op)) return 'IAM';
  return /d[ée]groupage/i.test(String(type ?? '')) ? 'Dégroupage' : 'IAM';
}

export const isDegroupage = (o: Operateur) => o !== 'IAM';
export type ConnectConfiance = Assignment['confiance'] | 'corrigé';

export interface ConnectTicket {
  ref: string;
  dateReception: string;
  type: string;
  activite: 'Production' | 'SAV';
  statut: string;
  etat: Etat;
  etape: string;
  attenteChez: string;
  attenteJours: number | null;
  avancement: string;
  technicien: string;
  operateur: string;
  /** IAM technician's debrief (litige reason, e.g. "PCO Saturé") */
  debrief: string;
  /** Reason of the OC escalation (e.g. "Client refuse installation") */
  motifOC: string;
  sro: string;
  pco: string;
  /** IAM or unbundling operator (see operateurOf) */
  reseau: Operateur;
  adresse: string;
  dc: string;
  /** DC|arrondissement|quartier key (null when the address cannot be read) */
  zone: string | null;
  commune: string;
  quartier: string;
  secteurConnect: string;
  /** Sector computed by the referentiel, before corrections */
  secteurAuto: string | null;
  confianceAuto: Assignment['confiance'];
  methodeAuto: string;
  /** Effective sector (after corrections) */
  secteur: string | null;
  confiance: ConnectConfiance;
  methode: string;
  horsZone: boolean;
  /** Scope of the correction applied, if any */
  correction: 'ticket' | 'quartier' | null;
  /** The Connect label names a sector different from the true sector */
  ecart: boolean;
  loc: Location | null;
  /** Exact position given by Connect ("GPS (lat, lng)" column), when filled. Never computed. */
  gps: { lat: number; lng: number } | null;
  raw: Record<string, string>;
}

/** "33.5731, -7.5898" → position, only when both values are valid coordinates. */
export function parseGps(value: unknown): { lat: number; lng: number } | null {
  const m = /^\s*(-?\d+(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d+(?:[.,]\d+)?)\s*$/.exec(String(value ?? ''));
  if (!m) return null;
  const lat = Number(m[1].replace(',', '.'));
  const lng = Number(m[2].replace(',', '.'));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  return { lat, lng };
}

/**
 * Tracking state from the Connect status:
 * - litige: suspended, frozen ("Gelée") or failed (… NOK) — never "en cours";
 * - clos: closed, finished, cancelled, intervention finished (OK);
 * - en cours: everything else (new, in progress, planned, waiting for qualification, point bloquant / PBC…).
 */
export function etatOf(statut: string, newFormat?: { etape?: string; refus?: string }): Etat {
  // "Traitement PBC en Cours" (point bloquant: PCO saturé / absent, GC…) is being handled: en cours
  // (manager's decision of 2026-11-28, back to SPEC.md §2; it was a litige from 2026-11-25)
  if (/traitement pbc/i.test(statut)) return 'en cours';
  if (/nok|suspendu|gel[ée]e|wimtech - sus\b/i.test(statut)) return 'litige';
  if (/^(clos|termin|annul|intervention termin)/i.test(statut.trim())) return 'clos';
  if (newFormat) {
    // Format of 2026-11-27: "Envoyé à WimTech - MES / REJ / traité" and "Mise en service technique faite"
    // are finished (old Terminée / Annulée / Clos)…
    if (/wimtech - (mes|rej|trait)|^mise en service/i.test(statut)) return 'clos';
    // …and "En cours" no longer says NOK / PBC: the step does (old "Intervention Terminée NOK",
    // "Traitement IAM Qualification NOK"), or a refusal of qualification. Point bloquant / PBC steps are
    // being handled: en cours (manager's decision of 2026-11-28)
    if (/pbc|point bloq/i.test(newFormat.etape ?? '')) return 'en cours';
    if (/^traitement/i.test(newFormat.etape ?? '')) return 'litige';
    if (/^qualification/i.test(newFormat.etape ?? '') && newFormat.refus) return 'litige';
  }
  return 'en cours';
}

/**
 * NA, Connect format of 2026-11-27: who the ticket waits for decides (manager's decision of 2026-12-01).
 * "Chez Partenaire" (us): instance; "chez Interne" (IAM): litige Connect.
 * Closed and cancelled statuses stay closed. Without "En attente chez", the step rules of etatOf apply.
 * Replaces, for NA, the step rules of 2026-11-28 (point bloquant / PBC) and 2026-11-30 (Qualification + refus).
 * "Envoyé à WimTech - SUS": suspended at WimTech, nothing left to do for us, neither instance nor litige:
 * treated as closed (manager's decision of 2026-12-04; it was a litige Connect from 2026-12-01).
 */
export function etatNa(statut: string, attenteChez: string, step: { etape?: string; refus?: string }): Etat {
  if (/wimtech - sus\b/i.test(statut)) return 'clos';
  const byStatus = etatOf(statut, {});
  if (byStatus !== 'en cours') return byStatus;
  if (/interne/i.test(attenteChez ?? '')) return 'litige';
  if (/partenaire/i.test(attenteChez ?? '')) return 'en cours';
  return etatOf(statut, step);
}

/**
 * SAV only: an intervention marked "Clôturée" in Connect (column "État de l'intervention") closes the
 * ticket, whatever its status (manager's decision of 2026-11-26).
 */
export const savInterventionClosed = (activite: 'SAV' | 'Production', etatIntervention: unknown) =>
  activite === 'SAV' && /^cl[oô]tur/i.test(String(etatIntervention ?? '').trim());

export const REQUIRED_CONNECT_COLUMNS = ['Direction Commerciale', 'Adresse', 'Type', 'Statut'];

export function missingConnectColumns(headers: string[]): string[] {
  return REQUIRED_CONNECT_COLUMNS.filter(h => !headers.includes(h));
}

export function readConnectRows(rows: Record<string, string>[], ref: Referentiel): ConnectTicket[] {
  return rows.map((r): ConnectTicket => {
    const a = assignSector(ref, r['Direction Commerciale'], r['Adresse']);
    const addr = parseAddress(r['Adresse']);
    const days = Number(String(r['En attente depuis (jours)']).replace(',', '.'));
    const statut = String(r['Statut'] ?? '') || '(vide)';
    const t: ConnectTicket = {
      ref: String(r['Réf commande'] ?? ''),
      dateReception: String(r['Date réception commande'] ?? ''),
      type: String(r['Type'] ?? ''),
      activite: activity(r['Type']),
      statut,
      etat: savInterventionClosed(activity(r['Type']), r["État de l'intervention"]) ? 'clos'
        : r[CONNECT_FORMAT_KEY] && activity(r['Type']) === 'Production'
          ? etatNa(statut, r['En attente chez'], { etape: r['Étape en cours'], refus: r['Motif du refus de qualification'] })
          : etatOf(statut, r[CONNECT_FORMAT_KEY] ? { etape: r['Étape en cours'], refus: r['Motif du refus de qualification'] } : undefined),
      etape: String(r['Étape en cours'] ?? ''),
      attenteChez: String(r['En attente chez'] ?? ''),
      attenteJours: r['En attente depuis (jours)'] === '' || Number.isNaN(days) ? null : days,
      avancement: String(r['% Avancement'] ?? ''),
      technicien: String(r['Technicien'] ?? ''),
      operateur: String(r['Opérateur'] ?? ''),
      debrief: String(r['Débrief intervention'] ?? '').trim(),
      motifOC: String(r['Motif OC'] ?? '').trim(),
      sro: String(r['SRO'] ?? '').trim(),
      pco: String(r['PCO'] ?? '').trim(),
      reseau: operateurOf(r['Type'], r['Opérateur']),
      adresse: String(r['Adresse'] ?? ''),
      dc: String(r['Direction Commerciale'] ?? '').trim(),
      zone: addr ? zoneKey(r['Direction Commerciale'], addr.commune, addr.quartier) : null,
      commune: addr?.commune ?? '',
      quartier: addr?.quartier ?? '',
      secteurConnect: String(r['Secteur'] ?? ''),
      secteurAuto: a.secteur,
      confianceAuto: a.confiance,
      methodeAuto: a.methode,
      secteur: a.secteur,
      confiance: a.confiance,
      methode: a.methode,
      horsZone: false,
      correction: null,
      ecart: false,
      loc: locate(ref, r['Adresse']),
      gps: parseGps(r['GPS (lat, lng)']),
      raw: r,
    };
    return withEcart(t);
  });
}

function withEcart(t: ConnectTicket): ConnectTicket {
  const connect = labelSector(t.secteurConnect);
  return { ...t, ecart: Boolean(connect && t.secteur && connect !== t.secteur) };
}

// ---- Corrections (stored in the database, shared by every user)

export const HORS_ZONE = 'HORS_ZONE';
/**
 * Ticket closed in reality but left open in Connect by mistake: removed by the manager (ticket scope only),
 * treated as closed everywhere, as if it were not in the import. Cancellable like any correction.
 */
export const CLOTURE = 'CLOTURE';

export interface CorrectionEntry {
  /** Target sector (same DC), HORS_ZONE, or CLOTURE (ticket closed outside Connect) */
  cible: string;
  note: string;
  /** ISO date of the correction */
  date: string;
}

/** Active corrections: by Connect order reference, and by DC|arrondissement|quartier key. */
export interface CorrectionSet {
  tickets: Record<string, CorrectionEntry>;
  quartiers: Record<string, CorrectionEntry>;
}

export const emptyCorrections = (): CorrectionSet => ({ tickets: {}, quartiers: {} });

/** Ticket correction first, then quartier, otherwise the computed sector. HORS_ZONE keeps the computed sector. */
export function applyCorrections(tickets: ConnectTicket[], c: CorrectionSet): ConnectTicket[] {
  return tickets.map(t => {
    const byTicket = c.tickets[t.ref];
    const byZone = t.zone ? c.quartiers[t.zone] : undefined;
    const e = byTicket ?? byZone;
    if (!e) return t;
    const portee = byTicket ? 'ticket' : 'quartier';
    const date = new Date(e.date).toLocaleDateString('fr-FR');
    if (e.cible === CLOTURE) {
      // Only a ticket correction closes a ticket (never a whole quartier)
      if (!byTicket) return t;
      return { ...t, etat: 'clos', methode: `Retiré (déjà clôturé) le ${date}${e.note ? ` : ${e.note}` : ''}`, correction: 'ticket' };
    }
    if (e.cible === HORS_ZONE) {
      return withEcart({ ...t, secteur: t.secteurAuto, confiance: t.confianceAuto, methode: `Mis hors zone (${portee}) le ${date}`, horsZone: true, correction: portee });
    }
    return withEcart({ ...t, secteur: e.cible, confiance: 'corrigé', methode: `Réaffecté (${portee}) le ${date}${e.note ? ` : ${e.note}` : ''}`, horsZone: false, correction: portee });
  });
}

/** Excel export rows: true sector and computed columns first, then the original Connect columns. */
export function exportRows(tickets: ConnectTicket[]): Record<string, string>[] {
  return tickets.map(t => ({
    'Vrai secteur': t.horsZone ? 'Hors zone' : t.secteur ?? '(non classé)',
    'Activité': t.activite,
    'État': t.etat,
    'Confiance secteur': t.confiance,
    'Méthode': t.methode,
    'Écart avec Connect': t.ecart ? 'Oui' : '',
    ...t.raw,
  }));
}
