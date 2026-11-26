// History of the eligibility file checks on the TEST project: saved by blocks, listed, downloaded,
// visible to its author and to the manager only, removed after 7 days. Cleans up after itself.
//   FIREBASE_ENV=test npx jiti scripts/e2e-eligibility-runs.ts
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { firebaseConfig } from './admin.ts';

if (firebaseConfig.projectId !== 'gcom-dispatch-sav-test') throw new Error('Test réservé au projet de test (FIREBASE_ENV=test).');
process.env.FIREBASE_SERVICE_ACCOUNT = /^FIREBASE_SERVICE_ACCOUNT=(.+)$/m.exec(readFileSync('.env.local', 'utf8'))?.[1]?.trim();
const api = await import('../api/eligibility.ts');
const auth = getAuth();
const db = getFirestore();
let failures = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? 'OK ' : 'ÉCHEC'}  ${label}${ok ? '' : ` → ${JSON.stringify(detail)?.slice(0, 300)}`}`);
};
const users: string[] = [];
const runs: string[] = [];
async function login(role: 'MANAGER' | 'DISPATCHER', activites: string[]) {
  const email = `e2e-runs-${randomBytes(6).toString('hex')}@example.invalid`;
  const password = randomBytes(12).toString('hex');
  const { uid } = await auth.createUser({ email, password });
  users.push(uid);
  await db.doc(`users/${uid}`).set({ id: uid, email, username: email, name: `E2E ${role} ${users.length}`, role, sectorIds: [], activites });
  const token = (await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${firebaseConfig.apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  })).json()).idToken;
  return { Authorization: `Bearer ${token}` };
}
const post = async (h: Record<string, string>, body: unknown) => {
  const r = await api.POST(new Request('https://t/api/eligibility', { method: 'POST', headers: h, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() as any };
};
const list = async (h: Record<string, string>) => (await (await api.GET(new Request('https://t/api/eligibility', { headers: h }))).json() as any).runs as any[];

try {
  const manager = await login('MANAGER', []);
  const a = await login('DISPATCHER', ['NA']);
  const b = await login('DISPATCHER', ['NA']);
  const sav = await login('DISPATCHER', ['SAV']);

  check('Orienteur SAV seul : historique refusé', (await post(sav, { action: 'RUN_START', filename: 'x.xlsx', total: 1 })).status === 403);
  const start = await post(a, { action: 'RUN_START', filename: 'adresses-test.xlsx', column: 'Adresse', total: 150 });
  runs.push(start.body.run?.id);
  check('Vérification enregistrée, supprimée dans 7 jours', start.status === 200 && Math.round((new Date(start.body.run.expiresAt).getTime() - Date.now()) / 86_400_000) === 7, start.body);
  const rows = (n: number, off: number) => Array.from({ length: n }, (_, i) => ({ Adresse: `Rue ${off + i}`, 'Dans KMZ': i % 2 ? 'Oui' : 'Non' }));
  await post(a, { action: 'RUN_APPEND', runId: start.body.run.id, index: 0, rows: rows(100, 0), counts: { oui: 50, non: 50, introuvable: 0, erreur: 0 }, done: 100 });
  const mid = (await list(a)).find(r => r.id === start.body.run.id);
  check('Bloc enregistré au fur et à mesure (100 / 150, en cours)', mid?.done === 100 && mid.status === 'en_cours', mid);
  await post(a, { action: 'RUN_APPEND', runId: start.body.run.id, index: 1, rows: rows(50, 100), counts: { oui: 75, non: 75, introuvable: 0, erreur: 0 }, done: 150, finished: true });
  const end = (await list(a)).find(r => r.id === start.body.run.id);
  check('Vérification terminée : 150 adresses, 75 dans KMZ', end?.status === 'termine' && end.done === 150 && end.counts.oui === 75, end);
  const dl = await post(a, { action: 'RUN_ROWS', runId: start.body.run.id });
  check('Résultats retéléchargeables : 150 lignes dans l’ordre', dl.status === 200 && dl.body.rows.length === 150 && dl.body.rows[149].Adresse === 'Rue 149', dl.body.rows?.length);
  check('Un autre orienteur ne voit pas cette vérification', !(await list(b)).some(r => r.id === start.body.run.id) && (await post(b, { action: 'RUN_ROWS', runId: start.body.run.id })).status === 403);
  check('Le manager voit toutes les vérifications', (await list(manager)).some(r => r.id === start.body.run.id && r.createdBy.startsWith('E2E DISPATCHER')));

  // A run older than 7 days is removed
  const old = await post(b, { action: 'RUN_START', filename: 'ancien.xlsx', total: 1 });
  runs.push(old.body.run?.id);
  await db.collection('eligibilityRuns').doc(old.body.run.id).update({ expiresAt: new Date(Date.now() - 60_000).toISOString() });
  check('Après 7 jours : supprimée automatiquement', !(await list(b)).some(r => r.id === old.body.run.id) && !(await db.collection('eligibilityRuns').doc(old.body.run.id).get()).exists);
  const del = await post(a, { action: 'RUN_DELETE', runId: start.body.run.id });
  check('Suppression par son auteur', del.status === 200 && !(await db.collection('eligibilityRuns').doc(start.body.run.id).get()).exists);
} finally {
  for (const id of runs.filter(Boolean)) {
    const ref = db.collection('eligibilityRuns').doc(id);
    for (const c of (await ref.collection('chunks').get()).docs) await c.ref.delete();
    await ref.delete();
  }
  for (const uid of users) {
    await db.doc(`users/${uid}`).delete();
    await auth.deleteUser(uid).catch(() => {});
  }
}
console.log(failures === 0 ? 'Historique d’éligibilité : tout fonctionne.' : `${failures} vérification(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
