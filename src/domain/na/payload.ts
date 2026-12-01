// Data exchanged between /api/na and the "Suivi NA" screen.
import type { NaCompetence } from '../../types/index.js';
import type { Location } from '../connect/sectorRules.js';
import type { Operateur, Etat } from '../connect/connectTickets.js';
import type { LitigeState, NaFollowUp } from './naFollowUp.js';
import type { OrienteurActivity, TeamActivity } from './activity.js';

export interface NaRow {
  ref: string;
  dateReception: string;
  statut: string;
  etat: Etat;
  etape: string;
  attenteJours: number | null;
  /** Connect: who the ticket waits for (Partenaire, Interne…) */
  attenteChez: string;
  reseau: Operateur;
  operateur: string;
  adresse: string;
  dc: string;
  secteur: string | null;
  /** The sector was changed by hand (réorientation, correction): how and when */
  secteurNote: string | null;
  sro: string;
  pco: string;
  /** Litige reason given by IAM (debrief, OC reason…) */
  motif: string;
  gps: { lat: number; lng: number } | null;
  loc: Location | null;
  followUp: NaFollowUp;
  /** Litige only: where the orienteur's action stands */
  litigeState: LitigeState | null;
  /** The ticket left the litige after a request to IAM ("recyclé": back in instance) */
  recycled: boolean;
  /**
   * Typed in the app before the latest Connect import, but Connect still shows the ticket at our place:
   * the blocking point (litige orienteur) or the NF was not reported in Connect yet.
   */
  pendingConnect: 'blocage' | 'nf' | null;
}

export interface NaTechnician { id: string; name: string; sectorId: string; connectName: string | null; competences: NaCompetence[] }

export interface NaDashboard {
  /** What the teams and (manager only) the orienteurs did */
  activity: { teams: TeamActivity[]; orienteurs: OrienteurActivity[] };
  import: { filename: string; importedAt: string; importedBy: string; rowCount: number; periodFrom: string | null; periodTo: string | null } | null;
  rows: NaRow[];
  technicians: NaTechnician[];
  sectorContacts: Record<string, string[]>;
  scope: string[] | null;
  /**
   * Sectors whose tickets this account fills in. Orienteur: null (all the tickets he sees). Manager: his own
   * sectors, if any (a manager NA who also follows a sector as orienteur); the rest is read-only.
   */
  editable: string[] | null;
  isManager: boolean;
}
