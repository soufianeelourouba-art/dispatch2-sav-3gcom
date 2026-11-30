// "Manager NA" and first sign-in password on the TEST project: a manager limited to NA sees the NA
// dashboard (read-only, orienteur activity, NA import) and nothing of SAV, neither through the API nor
// directly in Firestore; a new account must choose its own password. Cleans up after itself.
//   FIREBASE_ENV=test npx jiti scripts/e2e-manager-na.ts
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { firebaseConfig } from './admin.ts';

if (firebaseConfig.projectId !== 'gcom-dispatch-sav-test') throw new Error('Test réservé au projet de test (FIREBASE_ENV=test).');
process.env.FIREBASE_SERVICE_ACCOUNT = /^FIREBASE_SERVICE_ACCOUNT=(.+)$/m.exec(readFileSync('.env.local', 'utf8'))?.[1]?.trim();
const na = await import('../api/na.ts');
const connect = await import('../api/connect.ts');
const accounts = await import('../api/accounts.ts');
const auth = getAuth();
const db = getFirestore();
let failures = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? 'OK ' : 'ÉCHEC'}  ${label}${ok ? '' : ` → ${JSON.stringify(detail)?.slice(0, 300)}`}`);
};
const users: string[] = [];
const signIn = async (email: string, password: string) => (await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${firebaseConfig.apiKey}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
})).json()) as { idToken?: string };
async function account(role: 'MANAGER' | 'DISPATCHER', activites: string[] | null) {
  const email = `e2e-mgr-${randomBytes(6).toString('hex')}@example.invalid`;
  const password = `Pw${randomBytes(8).toString('hex')}1`;
  const { uid } = await auth.createUser({ email, password });
  users.push(uid);
  await db.doc(`users/${uid}`).set({ id: uid, email, username: email, name: `E2E ${role}`, role, sectorIds: [], ...(activites ? { activites } : {}) });
  return { uid, email, password, h: { Authorization: `Bearer ${(await signIn(email, password)).idToken}` } };
}
const call = async (mod: any, method: 'GET' | 'POST', h: Record<string, string>, body?: unknown) => {
  const r = await mod[method](new Request('https://t/api', { method, headers: h, ...(body ? { body: JSON.stringify(body) } : {}) }));
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
/** Direct Firestore read with the user's token (security rules apply). */
const firestoreRead = async (h: Record<string, string>, path: string) =>
  (await fetch(`https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/${path}?pageSize=1`, { headers: h })).status;

try {
  const full = await account('MANAGER', null);
  const mgrNa = await account('MANAGER', ['NA']);

  const d = await call(na, 'GET', mgrNa.h);
  check(`Manager NA : tableau de bord NA (${d.body?.rows?.length} tickets), en manager`, d.status === 200 && d.body.isManager && d.body.rows.length > 0, d.status);
  check('Manager NA : voit l’activité des orienteurs', Array.isArray(d.body?.activity?.orienteurs));
  check('Manager NA : tableau de bord SAV refusé', (await call(connect, 'GET', mgrNa.h)).status === 403);
  check('Manager NA : correction SAV refusée', (await call(connect, 'POST', mgrNa.h, { action: 'CORRECTION', scope: 'ticket', key: 'x', cible: 'FIDA' })).status === 403);
  check('Manager NA : import SAV refusé', (await call(connect, 'POST', mgrNa.h, { action: 'IMPORT_START', activite: 'SAV', filename: 'x.xlsx', rowCount: 1, headers: ['Direction Commerciale', 'Adresse', 'Type', 'Statut'] })).status === 403);
  const imp = await call(connect, 'POST', mgrNa.h, { action: 'IMPORT_START', activite: 'NA', filename: 'e2e.xlsx', rowCount: 1, headers: ['Direction Commerciale', 'Adresse', 'Type', 'Statut'] });
  check('Manager NA : import NA autorisé', imp.status === 200 && !!imp.body.importId, imp.body);
  if (imp.body?.importId) await db.collection('connectImports').doc(imp.body.importId).delete();
  check('Manager NA : création de comptes refusée', (await call(accounts, 'POST', mgrNa.h, { action: 'CREATE', name: 'x', email: 'x@example.invalid', password: 'Abcdefg1', role: 'DISPATCHER', sectorIds: [] })).status === 403);
  check('Manager NA : tickets SAV illisibles dans Firestore', (await firestoreRead(mgrNa.h, 'tickets')) === 403);
  check('Manager NA : comptes illisibles dans Firestore', (await firestoreRead(mgrNa.h, 'users')) === 403);
  check('Manager complet : tickets SAV lisibles', (await firestoreRead(full.h, 'tickets')) === 200);
  check('Manager complet : tableau de bord SAV', (await call(connect, 'GET', full.h)).status === 200);

  // Manager NA who also follows a sector as orienteur: fills in that sector, read-only elsewhere
  const nubd = (await db.collection('sectors').where('connectName', '==', 'Nations Unies/Bandoeng').get()).docs[0];
  await db.collection('users').doc(mgrNa.uid).update({ sectorIds: [nubd.id], sectorId: nubd.id });
  const d2 = await call(na, 'GET', mgrNa.h);
  check('Manager NA + secteur : saisie ouverte sur Nations Unies/Bandoeng seulement', JSON.stringify(d2.body.editable) === '["Nations Unies/Bandoeng"]' && d2.body.rows.length === d.body.rows.length, d2.body.editable);
  const own = d2.body.rows.find((r: any) => r.secteur === 'Nations Unies/Bandoeng' && r.followUp.stage !== 'nf');
  const elsewhere = d2.body.rows.find((r: any) => r.secteur && r.secteur !== 'Nations Unies/Bandoeng');
  check('Saisie refusée sur un autre secteur', (await call(na, 'POST', mgrNa.h, { action: 'PROGRESS', ref: elsewhere.ref, stage: 'tirage' })).status === 403);
  const before = (await db.collection('naFollowUps').doc(own.ref).get()).data();
  const bl = await call(na, 'POST', mgrNa.h, { action: 'BLOCAGE', ref: own.ref, categorie: 'commercial', motif: 'injoignable' });
  check('Saisie acceptée sur son secteur (point bloquant)', bl.status === 200, bl.body);
  if (before) await db.collection('naFollowUps').doc(own.ref).set(before); else await db.collection('naFollowUps').doc(own.ref).delete();
  check('Le manager complet reste en lecture seule', (await call(na, 'POST', full.h, { action: 'BLOCAGE', ref: own.ref, categorie: 'commercial', motif: 'injoignable' })).status === 403);

  // New account: must choose its own password
  const email = `e2e-mgr-${randomBytes(6).toString('hex')}@example.invalid`;
  const created = await call(accounts, 'POST', full.h, { action: 'CREATE', name: 'E2E Nouveau', email, password: 'Defaut-123', role: 'DISPATCHER', sectorIds: [], activites: ['NA'] });
  if (created.body?.user?.id) users.push(created.body.user.id);
  check('Compte créé avec « changer le mot de passe » à la première connexion', created.status === 200 && created.body.user.mustChangePassword === true, created.body);
  const nh = { Authorization: `Bearer ${(await signIn(email, 'Defaut-123')).idToken}` };
  check('Mot de passe trop faible refusé', (await call(accounts, 'POST', nh, { action: 'CHANGE_PASSWORD', password: 'abc' })).status === 400);
  const ch = await call(accounts, 'POST', nh, { action: 'CHANGE_PASSWORD', password: 'MonMotDePasse7' });
  check('Mot de passe changé par l’orienteur lui-même', ch.status === 200, ch.body);
  check('Plus d’obligation ensuite', (await db.doc(`users/${created.body.user.id}`).get()).data()?.mustChangePassword === false);
  check('L’ancien mot de passe ne marche plus', !(await signIn(email, 'Defaut-123')).idToken);
  check('Le nouveau marche', !!(await signIn(email, 'MonMotDePasse7')).idToken);
} finally {
  for (const uid of users) {
    await db.doc(`users/${uid}`).delete();
    await auth.deleteUser(uid).catch(() => {});
  }
}
console.log(failures === 0 ? 'Manager NA et mot de passe : tout fonctionne.' : `${failures} vérification(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
