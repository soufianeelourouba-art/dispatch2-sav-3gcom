// TEST PROJECT ONLY: creates sample dispatch tickets for ~70 % of the open SAV tickets of the latest
// Connect export, so that "Suivi Connect > Pilotage" can be tried locally. Every ticket created is marked
// testSeed: true and is removed by --clean. Never runs on the production project.
//   FIREBASE_ENV=test npx jiti scripts/seed-test-dispatch.ts          create
//   FIREBASE_ENV=test npx jiti scripts/seed-test-dispatch.ts --clean  remove them
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { firebaseConfig } from './admin.ts';
import type { Sector, Technician, Ticket, TicketStatus } from '../src/types/index.ts';

if (firebaseConfig.projectId !== 'gcom-dispatch-sav-test') throw new Error('Réservé au projet de test (FIREBASE_ENV=test).');
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = /^(FIREBASE_SERVICE_ACCOUNT)=(.*)$/.exec(line);
  if (m) process.env[m[1]] = m[2].trim();
}
const db = getFirestore();
const existing = await db.collection('tickets').where('testSeed', '==', true).get();
for (let i = 0; i < existing.docs.length; i += 400) {
  const b = db.batch();
  existing.docs.slice(i, i + 400).forEach(d => b.delete(d.ref));
  await b.commit();
}
console.log(`${existing.size} ticket(s) de test supprimé(s).`);
if (process.argv.includes('--clean')) process.exit(0);

const { classifiedTickets } = await import('../api/_lib/connect.ts');
const { connectDate } = await import('../src/domain/connect/referentiel.ts');
const { tickets } = await classifiedTickets('SAV');
const sectors = (await db.collection('sectors').get()).docs.map(d => ({ ...(d.data() as Sector), id: d.id }));
const techs = (await db.collection('technicians').get()).docs.map(d => ({ ...(d.data() as Technician), id: d.id }));
const sectorByName = new Map(sectors.filter(s => s.connectName).map(s => [s.connectName!, s]));
// Deterministic "random" from the ticket number
const roll = (ref: string, salt: string) => parseInt(createHash('sha1').update(salt + ref).digest('hex').slice(0, 8), 16) / 0xffffffff;

const open = tickets.filter(t => t.activite === 'SAV' && t.etat !== 'clos' && !t.horsZone);
const now = new Date().toISOString();
const created: Record<string, number> = {};
let batch = db.batch(), inBatch = 0;
for (const c of open) {
  if (roll(c.ref, 'present') > 0.7) continue; // ~30 % absent from the dispatch
  const sector = c.secteur ? sectorByName.get(c.secteur) : undefined;
  const r = roll(c.ref, 'status');
  let status: TicketStatus = r < 0.15 ? 'TO_ASSIGN' : r < 0.6 ? 'ASSIGNED' : r < 0.75 ? 'LITIGE' : 'COMPLETED';
  if (c.etat === 'litige' && status === 'ASSIGNED') status = 'LITIGE';
  const pool = techs.filter(t => sector && (t.sectorId === sector.id || t.sectorIds?.includes(sector.id)));
  const tech = status !== 'TO_ASSIGN' && pool.length ? pool[Math.floor(roll(c.ref, 'tech') * pool.length)] : undefined;
  const iso = connectDate(c.dateReception);
  const registeredAt = iso ? new Date(`${iso}:00+01:00`).toISOString() : now;
  const ref = db.collection('tickets').doc();
  const t: Partial<Ticket> & { testSeed: true } = {
    id: ref.id,
    ticketNumber: c.ref,
    clientNumber: '',
    clientName: 'Client test',
    clientPhone: '',
    clientAddress: c.adresse,
    rawZoneText: c.zone ?? '',
    sectorId: sector?.id,
    registeredAt,
    visitCount: status === 'TO_ASSIGN' ? 0 : 1,
    currentAssignedTechId: tech?.id,
    currentStatus: status,
    isClosed: status === 'COMPLETED',
    slaDeadline: new Date(new Date(registeredAt).getTime() + 24 * 3600_000).toISOString(),
    slaStatus: 'ON_TIME',
    slaRemainingHours: 0,
    lastLitigeReasonLabel: status === 'LITIGE' ? (roll(c.ref, 'motif') < 0.5 ? 'Client injoignable' : 'RDV') : undefined,
    lastEventAt: now,
    origin: 'IMPORT',
    createdAt: now,
    updatedAt: now,
    testSeed: true,
  };
  batch.set(ref, JSON.parse(JSON.stringify(t)));
  created[status] = (created[status] ?? 0) + 1;
  if (++inBatch === 400) { await batch.commit(); batch = db.batch(); inBatch = 0; }
}
if (inBatch) await batch.commit();
const n = Object.values(created).reduce((a, b) => a + b, 0);
console.log(`${n} ticket(s) de test créés sur ${open.length} tickets SAV ouverts dans Connect : ${JSON.stringify(created)}`);
process.exit(0);
