// Eligibility check on the TEST project: rights, validation of the IAM layer with a comment, verdicts
// for real Connect addresses and for coordinates, then the Connect positions recomputed with the quartiers.
//   FIREBASE_ENV=test npx jiti scripts/e2e-eligibility.ts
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
const elig = await import('../api/eligibility.ts');
const geocode = await import('../api/geocode.ts');
const connect = await import('../api/connect.ts');
const auth = getAuth();
const db = getFirestore();
let failures = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? 'OK ' : 'ÉCHEC'}  ${label}${ok ? '' : ` → ${JSON.stringify(detail)?.slice(0, 400)}`}`);
};
const users: string[] = [];
async function login(role: 'MANAGER' | 'ORIENTEUR') {
  const email = `e2e-elig-${randomBytes(3).toString('hex')}@example.invalid`;
  const password = randomBytes(12).toString('hex');
  const { uid } = await auth.createUser({ email, password });
  users.push(uid);
  await db.doc(`users/${uid}`).set({ id: uid, email, username: email, name: `E2E ${role}`, role, sectorIds: [] });
  const token = (await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${firebaseConfig.apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  })).json()).idToken;
  return { Authorization: `Bearer ${token}` };
}
const post = async (h: Record<string, string>, body: unknown, mod: any = elig, path = 'eligibility') => {
  const r = await mod.POST(new Request(`https://t/api/${path}`, { method: 'POST', headers: h, body: JSON.stringify(body) }));
  return { status: r.status as number, body: await r.json() as any };
};
try {
  const manager = await login('MANAGER');
  const orienteur = await login('ORIENTEUR');
  const list = await (await elig.GET(new Request('https://t/api/eligibility', { headers: orienteur }))).json() as any;
  const layer = list.layers.find((l: any) => /iam/i.test(l.name)) ?? list.layers[0];
  check(`Couches visibles par un orienteur (${list.layers.length}, géocodeur ${list.geocoder})`, !!layer, list);
  console.log(`   couche « ${layer.name} » : ${layer.status}, attributs ${layer.report.attributes.map((a: any) => a.key).join(', ')}, mapping ${JSON.stringify(layer.fieldMapping)}`);

  check('Un orienteur ne peut pas valider une couche', (await post(orienteur, { action: 'LAYER_VALIDATE', id: layer.id, decision: 'validee', comment: 'x' })).status === 403);
  if (layer.status !== 'validee') {
    check('Validation refusée sans commentaire', (await post(manager, { action: 'LAYER_VALIDATE', id: layer.id, decision: 'validee', comment: ' ' })).status === 400);
    if (!layer.fieldMapping.dc) {
      const key = layer.report.attributes.find((a: any) => /dc|direction/i.test(a.key))?.key;
      const up = await post(manager, { action: 'LAYER_UPDATE', id: layer.id, fieldMapping: { ...layer.fieldMapping, dc: key }, eligibilityFilter: null });
      check(`Attribut DC enregistré (${key})`, up.status === 200, up.body);
    }
    const v = await post(manager, { action: 'LAYER_VALIDATE', id: layer.id, decision: 'validee', comment: 'Couche officielle IAM — validée pour le test e2e' });
    check('Couche validée par le manager avec commentaire', v.status === 200, v.body);
  }
  const after = (await (await elig.GET(new Request('https://t/api/eligibility', { headers: manager }))).json() as any).layers.find((l: any) => l.id === layer.id);
  check('Trace de validation (décision, auteur, date, commentaire)', after.status === 'validee' && after.role === 'eligibilite' && !!after.validation?.comment && !!after.validation?.by, after.validation);

  const sea = await post(orienteur, { action: 'CHECK', lat: 33.70, lng: -7.75 });
  check('Point en mer → Hors KMZ', sea.status === 200 && sea.body.result?.status === 'HORS_ZONE', sea.body);

  const dash = await (await connect.GET(new Request('https://t/api/connect', { headers: manager }))).json() as any;
  const sample = dash.tickets.filter((t: any) => t.activite === 'SAV' && t.etat === 'en cours').slice(0, 6);
  const verdicts: Record<string, number> = {};
  for (const t of sample) {
    const r = await post(orienteur, { action: 'CHECK', address: t.adresse });
    const v = r.body.state === 'introuvable' ? 'Introuvable' : r.body.result?.status;
    verdicts[v] = (verdicts[v] ?? 0) + 1;
    console.log(`   ${t.ref}  ${String(v).padEnd(11)} ${r.body.result ? `DC ${r.body.result.dcArea?.dc ?? '?'} · ${r.body.result.geocode.label}` : r.body.message}\n      ${t.adresse}`);
    if (r.status !== 200) check(`CHECK ${t.ref}`, false, r.body);
    if (r.body.result) check(`${t.ref} : position vérifiée, jamais inventée`, Number.isFinite(r.body.result.position.lat) && !!r.body.result.geocode.label);
  }
  console.log(`   verdicts : ${JSON.stringify(verdicts)}`);
  const inside = Object.entries(verdicts).filter(([k]) => k === 'DANS_ZONE').length;
  check('Au moins une adresse réelle trouvée dans le KMZ', inside > 0, verdicts);

  const pos = await db.doc('connectReferentiel/positions').get();
  check('Positions Connect remises à zéro après validation (recalcul avec les quartiers)', Object.keys(pos.data()?.byAddress ?? {}).length <= sample.length + 10);
  const g = await post(manager, { action: 'CONNECT_BATCH', refs: sample.slice(0, 5).map((t: any) => t.ref) }, geocode, 'geocode');
  const found = g.body.results?.filter((r: any) => r.geo.found).length ?? 0;
  check(`« Localiser les adresses » après validation : ${found} / 5 trouvées`, g.status === 200 && found >= 1, g.body);
} finally {
  for (const uid of users) {
    await db.doc(`users/${uid}`).delete();
    await auth.deleteUser(uid).catch(() => {});
  }
}
console.log(failures === 0 ? 'Éligibilité : tout fonctionne.' : `${failures} vérification(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
