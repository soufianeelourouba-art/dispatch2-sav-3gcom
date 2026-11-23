// Data exchanged between /api/connect and the "Suivi Connect" screen.
import type { ConnectTicket } from './connectTickets.js';
import type { GapKind } from './reconcile.js';

/** Connect ticket without its raw columns (the Excel export asks for them separately). */
export type ConnectRow = Omit<ConnectTicket, 'raw'>;

export interface GapRow {
  ref: string;
  kinds: GapKind[];
  connectSector: string | null;
  dispatchSector: string | null;
  connect: Pick<ConnectTicket, 'statut' | 'etat' | 'etape' | 'attenteJours' | 'adresse' | 'technicien' | 'dc' | 'dateReception'> | null;
  dispatch: { id: string; ticketNumber: string; currentStatus: string; sectorName: string; clientName: string; technicianName: string | null } | null;
}

export interface CorrectionRow {
  id: string;
  scope: 'ticket' | 'quartier';
  key: string;
  dc: string;
  cible: string;
  libelle: string;
  note: string;
  authorName: string;
  createdAt: string;
}

export interface ConnectDashboard {
  import: { id: string; filename: string; importedAt: string; importedBy: string; rowCount: number; periodFrom: string | null; periodTo: string | null } | null;
  tickets: ConnectRow[];
  gaps: GapRow[];
  corrections: CorrectionRow[];
  /** Connect sector name → orienteurs to contact (from the accounts assigned to the sector) */
  sectorContacts: Record<string, string[]>;
  /** Connect sector names visible to the user (null: every sector, manager) */
  scope: string[] | null;
  canImport: boolean;
}
