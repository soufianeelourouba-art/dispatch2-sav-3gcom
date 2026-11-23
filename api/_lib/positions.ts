// Geocoded positions of the Connect addresses (connectReferentiel/positions), keyed by a hash of the address.
// "introuvable" is stored too: the address is never placed anywhere it was not verified.
import { createHash } from 'node:crypto';
import { adminDb } from './admin.js';
import type { GeoPosition } from '../../src/domain/connect/payload.js';

const MAX_ENTRIES = 20_000;
export const addressHash = (address: string) =>
  createHash('sha1').update(address.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 16);

const doc = () => adminDb().collection('connectReferentiel').doc('positions');

export async function loadPositions(): Promise<Record<string, GeoPosition>> {
  return ((await doc().get()).get('byAddress') as Record<string, GeoPosition> | undefined) ?? {};
}

export async function savePositions(add: Record<string, GeoPosition>) {
  const current = await loadPositions();
  let merged = { ...current, ...add };
  const keys = Object.keys(merged);
  if (keys.length > MAX_ENTRIES) {
    // Oldest positions first out (they stay in the geocoders' memory, so re-placing them costs nothing)
    const keep = keys.sort((a, b) => (merged[b].at || '').localeCompare(merged[a].at || '')).slice(0, MAX_ENTRIES);
    merged = Object.fromEntries(keep.map(k => [k, merged[k]]));
  }
  await doc().set({ byAddress: merged });
}
