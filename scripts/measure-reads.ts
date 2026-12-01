// Firestore reads of a day-like scenario on the TEST project (reads budget: free plan 50 000 a day).
// Counts the documents returned by every server read (a query with no result counts 1, as Firestore bills).
// Scenario: an orienteur opens the NA dashboard (cold, then warm), saves a blocking point and the screen
// reloads, the manager opens the dashboard, 5 eligibility checks. Restores what it changed.
//   FIREBASE_ENV=test npx jiti scripts/measure-reads.ts
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Query, DocumentReference, Transaction } from 'firebase-admin/firestore';
import { firebaseConfig } from './admin.ts';

if (firebaseConfig.projectId !== 'gcom-dispatch-sav-test') throw new Error('Mesure réservée au projet de test (FIREBASE_ENV=test).');
process.env.FIREBASE_SERVICE_ACCOUNT = /^FIREBASE_SERVICE_ACCOUNT=(.+)$/m.exec(readFileSync('.env.local', 'utf8'))?.[1]?.trim();

let reads = 0;
const qGet = Query.prototype.get;
Query.prototype.get = async function (this: Query) { const s = await qGet.call(this); reads += Math.max(1, s.size); return s; } as any;
const dGet = DocumentReference.prototype.get;
DocumentReference.prototype.get = async function (this: DocumentReference) { reads += 1; return dGet.call(this); } as any;
const tGet = Transaction.prototype.get;
Transaction.prototype.get = async function (this: Transaction, ref: any) { const r: any = await (tGet as any).call(this, ref); reads += r?.size ?? 1; return r; } as any;

const na = await import('../api/na.ts');
const eligibility = await import('../api/eligibility.ts');
const auth = getAuth(), db = getFirestore();
const uids: string[] = [];
async function account(profile: Record<string, unknown>) {
  const email = `mesure-${randomBytes(5).toString('hex')}@example.invalid`, password = `Pw-${randomBytes(6).toString('hex')}1`;
  const { uid } = await auth.createUser({ email, password });
  uids.push(uid);
  await db.doc(`users/${uid}`).set({ id: uid, email, username: email, ...profile });
  const tok = (await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${firebaseConfig.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) })).json()).idToken;
  return { Authorization: `Bearer ${tok}` };
}
const step = async (label: string, fn: () => Promise<unknown>) => {
  const before = reads;
  await fn();
  console.log(`${String(reads - before).padStart(6)} lectures  ${label}`);
  return reads - before;
};
const get = (mod: any, h: Record<string, string>) => mod.GET(new Request('https://t/api', { headers: h })).then((r: Response) => r.json());
const post = (mod: any, h: Record<string, string>, body: unknown) => mod.POST(new Request('https://t/api', { method: 'POST', headers: h, body: JSON.stringify(body) })).then((r: Response) => r.json());

const had = (await db.collection('sectors').where('connectName', '==', 'Haddaouia').get()).docs[0];
const orienteur = await account({ name: 'Mesure Orienteur', role: 'DISPATCHER', sectorIds: [had.id], sectorId: had.id, activites: ['NA'] });
const manager = await account({ name: 'Mesure Manager', role: 'MANAGER', sectorIds: [], activites: ['NA'] });
let ref = '';
let saved: any = null;
try {
  reads = 0;
  const r1 = await step('Orienteur : ouvre le tableau de bord NA (instance froide)', async () => { const d = await get(na, orienteur); ref = d.rows.find((r: any) => r.etat === 'en cours' && !r.followUp.blocage)?.ref; });
  const r2 = await step('Orienteur : rouvre le tableau de bord', () => get(na, orienteur));
  const snap = await dGet.call(db.collection('naFollowUps').doc(ref));
  saved = snap.exists ? snap.data() : null;
  const r3 = await step('Orienteur : enregistre un point bloquant', () => post(na, orienteur, { action: 'BLOCAGE', ref, categorie: 'technique', motif: 'gc' }));
  const r4 = await step('Orienteur : l’écran se recharge', () => get(na, orienteur));
  const r5 = await step('Manager : ouvre le tableau de bord NA', () => get(na, manager));
  const r6 = await step('Éligibilité : 5 adresses déjà vérifiées (mémoire)', async () => {
    for (let i = 0; i < 5; i++) await post(eligibility, orienteur, { action: 'CHECK', lat: 33.6 + i / 1000, lng: -7.53 });
  });
  const click = r3 + r4;
  console.log(`\nTotal du scénario : ${reads} lectures · par clic (saisie + rechargement) : ${click} · par affichage : ${r2}`);
  console.log(`Quota gratuit 50 000/jour ≈ ${Math.floor(50_000 / Math.max(1, click))} saisies par jour (après le premier affichage à ${r1})`);
  void r5; void r6;
} finally {
  if (ref) { if (saved) await db.collection('naFollowUps').doc(ref).set(saved); else await db.collection('naFollowUps').doc(ref).delete(); }
  for (const uid of uids) { await db.doc(`users/${uid}`).delete(); await auth.deleteUser(uid).catch(() => {}); }
}
process.exit(0);
