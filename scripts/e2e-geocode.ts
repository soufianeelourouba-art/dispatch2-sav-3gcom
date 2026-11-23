// Real geocoding check on the TEST project: a few open Connect tickets are geocoded through /api/geocode
// (Geoapify then HERE), then the same request again must not call any provider (memory of the answers).
//   FIREBASE_ENV=test npx jiti scripts/e2e-geocode.ts [nombre]
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { firebaseConfig } from './admin.ts';

if (firebaseConfig.projectId !== 'gcom-dispatch-sav-test') throw new Error('Test réservé au projet de test (FIREBASE_ENV=test).');
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = /^(FIREBASE_SERVICE_ACCOUNT|GEOCODER|GEOAPIFY_API_KEY|HERE_API_KEY)=(.*)$/.exec(line);
  if (m) process.env[m[1]] = m[2].trim();
}
// Count the calls to the providers
let providerCalls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  if (/geoapify\.com|hereapi\.com/.test(String(input))) providerCalls++;
  return realFetch(input, init);
}) as typeof fetch;

const { POST } = await import('../api/geocode.ts');
const { GET } = await import('../api/connect.ts');
const count = Number(process.argv[2] ?? 5);
const auth = getAuth();
const db = getFirestore();
const email = `e2e-geo-${randomBytes(3).toString('hex')}@example.invalid`;
const password = randomBytes(12).toString('hex');
const { uid } = await auth.createUser({ email, password });
let failures = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? 'OK ' : 'ÉCHEC'}  ${label}${ok ? '' : ` → ${JSON.stringify(detail)}`}`);
};
try {
  await db.doc(`users/${uid}`).set({ id: uid, email, username: email, name: 'E2E géocodage', role: 'MANAGER', sectorIds: [] });
  const token = (await (await realFetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${firebaseConfig.apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  })).json()).idToken;
  const headers = { Authorization: `Bearer ${token}` };

  const dash = await (await GET(new Request('https://t/api/connect', { headers }))).json() as any;
  const todo = dash.tickets.filter((t: any) => t.activite === 'SAV' && t.etat === 'en cours').slice(0, count);
  const call = async (refs: string[]) => (await POST(new Request('https://t/api/geocode', { method: 'POST', headers, body: JSON.stringify({ action: 'CONNECT_BATCH', refs }) }))).json() as Promise<any>;

  const first = await call(todo.map((t: any) => t.ref));
  check(`Géocodage de ${todo.length} adresses réelles (${providerCalls} appels aux fournisseurs)`, !first.stopped && first.results.length === todo.length, first);
  for (const r of first.results) {
    const t = todo.find((x: any) => x.ref === r.ref);
    console.log(`   ${r.ref}  ${r.geo.found ? `${r.geo.precision.padEnd(5)} ${r.geo.provider} (${r.geo.lat.toFixed(5)}, ${r.geo.lng.toFixed(5)}) ${r.geo.why ?? ''}` : `introuvable (DC du quartier : ${r.geo.refDc ?? '?'})`}\n      ${t.adresse}`);
  }
  check('Aucune position inventée : chaque résultat est vérifié ou « introuvable »', first.results.every((r: any) => !r.geo.found || ['numero', 'rue', 'lieu'].includes(r.geo.precision)));
  const before = providerCalls;
  const second = await call(todo.map((t: any) => t.ref));
  check('Deuxième demande : aucune requête aux fournisseurs (mémoire)', providerCalls === before && second.results.length === todo.length, providerCalls - before);
  const after = await (await GET(new Request('https://t/api/connect', { headers }))).json() as any;
  check('Le tableau de bord renvoie les positions avec les tickets', todo.every((t: any) => after.tickets.find((x: any) => x.ref === t.ref)?.geo));
} finally {
  await db.doc(`users/${uid}`).delete();
  await auth.deleteUser(uid).catch(() => {});
}
console.log(failures === 0 ? 'Géocodage : tout fonctionne.' : `${failures} vérification(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
