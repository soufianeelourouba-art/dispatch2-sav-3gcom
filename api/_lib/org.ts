// Organisation data read by the API (sectors, staff accounts), kept a few minutes by warm instances to save
// Firestore reads (free plan: 50 000 a day). They are written from the screens (manager), rarely: a change
// shows within ORG_TTL. Technicians are not cached here: an orienteur must see the team he just created.
import { adminDb } from './admin.js';
import type { Sector, Technician, User } from '../../src/types/index.js';

const ORG_TTL = 5 * 60_000;
let sectors: { at: number; promise: Promise<Sector[]> } | null = null;
let staff: { at: number; promise: Promise<User[]> } | null = null;
let techs: { at: number; promise: Promise<Technician[]> } | null = null;

/** After an account or sector change made through the API (and in tests). */
export function invalidateOrg() {
  sectors = null;
  staff = null;
  techs = null;
}

export function sectorsCached(): Promise<Sector[]> {
  if (!sectors || Date.now() - sectors.at > ORG_TTL) {
    const promise = adminDb().collection('sectors').get().then(s => s.docs.map(d => ({ ...(d.data() as Sector), id: d.id })));
    promise.catch(() => { sectors = null; });
    sectors = { at: Date.now(), promise };
  }
  return sectors.promise;
}

/** Every staff account (managers and orienteurs). */
export function staffCached(): Promise<User[]> {
  if (!staff || Date.now() - staff.at > ORG_TTL) {
    const promise = adminDb().collection('users').get().then(s => s.docs.map(d => ({ ...(d.data() as User), id: d.id })));
    promise.catch(() => { staff = null; });
    staff = { at: Date.now(), promise };
  }
  return staff.promise;
}

/** Every technician (SAV dashboard: names only, a new one shows within ORG_TTL). */
export function techniciansCached(): Promise<Technician[]> {
  if (!techs || Date.now() - techs.at > ORG_TTL) {
    const promise = adminDb().collection('technicians').get().then(s => s.docs.map(d => ({ ...(d.data() as Technician), id: d.id })));
    promise.catch(() => { techs = null; });
    techs = { at: Date.now(), promise };
  }
  return techs.promise;
}
