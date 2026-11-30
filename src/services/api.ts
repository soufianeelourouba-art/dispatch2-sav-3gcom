// Calls to the server functions (Vercel /api), authenticated with the Firebase ID token.
import { auth } from './firebase';
import type { User } from '../types';
import type { ConnectDashboard, GeoPosition } from '../domain/connect/payload';
import type { CheckResult, LayerMeta } from '../domain/geo/types';

async function authedPost<T>(path: string, body: unknown): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('Session expirée, veuillez vous reconnecter.');
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${await user.getIdToken()}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erreur serveur (${res.status})`);
  return data as T;
}

export interface NotifyResult {
  ticketId: string;
  sent: boolean;
  reason?: string;
}

export function notifyTechnicians(ticketIds: string[]) {
  return authedPost<{ results: NotifyResult[] }>('/api/notify', { ticketIds });
}

export function setupTelegramBot() {
  return authedPost<{ username: string; webhookUrl: string }>('/api/telegram-setup', {});
}

// Staff accounts (manager only): sign-in account + profile, created or removed together
export function createStaffAccount(data: { name: string; email: string; password: string; role: User['role']; sectorIds: string[]; activites?: ('SAV' | 'NA')[]; phone?: string }) {
  return authedPost<{ user: User }>('/api/accounts', { action: 'CREATE', ...data });
}

// Any account: its own new password (first sign-in, or from the menu)
export function changeOwnPassword(password: string) {
  return authedPost<{ ok: true }>('/api/accounts', { action: 'CHANGE_PASSWORD', password });
}

export function deleteStaffAccount(userId: string) {
  return authedPost<{ ok: true }>('/api/accounts', { action: 'DELETE', userId });
}

// Before an import: tickets of the file already handled by a sector the user cannot see
export function ticketOwners(ticketNumbers: string[]) {
  return authedPost<{ owners: Record<string, string> }>('/api/ticket-owners', { ticketNumbers });
}

async function authedGet<T>(path: string): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('Session expirée, veuillez vous reconnecter.');
  const res = await fetch(path, { headers: { Authorization: `Bearer ${await user.getIdToken()}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erreur serveur (${res.status})`);
  return data as T;
}

// ---- Suivi Connect (/api/connect)
export function connectDashboard() {
  return authedGet<ConnectDashboard>('/api/connect');
}

/** Sends the export rows in chunks (the server stores them), then finishes the import. */
export async function connectImport(activite: 'SAV' | 'NA', filename: string, rows: Record<string, string>[], onProgress: (done: number) => void) {
  const headers = rows.length ? Object.keys(rows[0]) : [];
  const { importId, chunkRows } = await authedPost<{ importId: string; chunkRows: number }>('/api/connect', { action: 'IMPORT_START', activite, filename, rowCount: rows.length, headers });
  for (let i = 0; i * chunkRows < rows.length; i++) {
    await authedPost('/api/connect', { action: 'IMPORT_CHUNK', importId, index: i, rows: rows.slice(i * chunkRows, (i + 1) * chunkRows) });
    onProgress(Math.min(rows.length, (i + 1) * chunkRows));
  }
  return authedPost<{ votesAdded: number }>('/api/connect', { action: 'IMPORT_FINISH', importId });
}

export function connectCorrection(scope: 'ticket' | 'quartier', key: string, cible: string, note: string) {
  return authedPost<{ tickets: number }>('/api/connect', { action: 'CORRECTION', scope, key, cible, note });
}

export function connectCancelCorrection(scope: 'ticket' | 'quartier', key: string) {
  return authedPost('/api/connect', { action: 'CORRECTION_CANCEL', scope, key });
}

export function connectExportRows(refs: string[]) {
  return authedPost<{ rows: Record<string, string>[] }>('/api/connect', { action: 'EXPORT', refs });
}

// ---- Geocoding (/api/geocode, server only)
export function geocodeConnectBatch(refs: string[]) {
  return authedPost<{ results: { ref: string; geo: GeoPosition }[]; stopped: string | null }>('/api/geocode', { action: 'CONNECT_BATCH', refs });
}

// ---- KMZ layers and eligibility (/api/eligibility)
export interface EligibilityCheck {
  result: CheckResult | null;
  query: string;
  state: 'ok' | 'introuvable';
  refDc: string | null;
  message: string | null;
}
export function eligibilityLayers() {
  return authedGet<{ layers: LayerMeta[]; geocoder: string | null; runs: import('../domain/geo/runs').EligibilityRun[] }>('/api/eligibility');
}
export function eligibilityPost<T>(body: Record<string, unknown>) {
  return authedPost<T>('/api/eligibility', body);
}
export function checkEligibility(input: { address: string } | { lat: number; lng: number }) {
  return authedPost<EligibilityCheck>('/api/eligibility', { action: 'CHECK', ...input });
}

// ---------------------------------------------------------------- Suivi NA
export function naDashboard() {
  return authedGet<import('../domain/na/payload').NaDashboard>('/api/na');
}
export function naPost<T = import('../domain/na/naFollowUp').NaFollowUp>(body: Record<string, unknown>) {
  return authedPost<T>('/api/na', body);
}
