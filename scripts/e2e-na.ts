// "Suivi NA" check on the TEST project: NA teams, orienteur scope, progress, NF report (refused when
// incomplete), litige action (comment required), export in the reception file layout.
// Creates its own accounts, teams and follow-ups and removes them at the end.
//   FIREBASE_ENV=test npx jiti scripts/e2e-na.ts
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { firebaseConfig } from './admin.ts';
import type { Sector } from '../src/types/index.ts';

if (firebaseConfig.projectId !== 'gcom-dispatch-sav-test') throw new Error('Test réservé au projet de test (FIREBASE_ENV=test).');
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = /^(FIREBASE_SERVICE_ACCOUNT)=(.*)$/.exec(line);
  if (m) process.env[m[1]] = m[2].trim();
}
const na = await import('../api/na.ts');
const auth = getAuth();
const db = getFirestore();
let failures = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? 'OK ' : 'ÉCHEC'}  ${label}${ok ? '' : ` → ${JSON.stringify(detail)?.slice(0, 400)}`}`);
};
const users: string[] = [];
const techIds: string[] = [];
const touched = new Set<string>();
async function login(role: 'MANAGER' | 'DISPATCHER', sectorIds: string[] = []) {
  const email = `e2e-na-${randomBytes(6).toString('hex')}@example.invalid`;
  const password = randomBytes(12).toString('hex');
  const { uid } = await auth.createUser({ email, password });
  users.push(uid);
  await db.doc(`users/${uid}`).set({ id: uid, email, username: email, name: `E2E ${role}`, role, sectorIds });
  const token = (await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${firebaseConfig.apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  })).json()).idToken;
  return { Authorization: `Bearer ${token}` };
}
const get = async (h: Record<string, string>) => (await na.GET(new Request('https://t/api/na', { headers: h }))).json() as Promise<any>;
const post = async (h: Record<string, string>, body: unknown) => {
  if ((body as any).ref) touched.add((body as any).ref);
  const r = await na.POST(new Request('https://t/api/na', { method: 'POST', headers: h, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() as any };
};

try {
  const sectors = (await db.collection('sectors').get()).docs.map(d => ({ ...(d.data() as Sector), id: d.id }));
  const manager = await login('MANAGER');
  const all = await get(manager);
  const instance = all.rows.filter((r: any) => r.etat === 'en cours' && r.secteur);
  const litige = all.rows.filter((r: any) => r.etat === 'litige' && r.secteur);
  check(`Manager : ${all.rows.length} tickets NA ouverts (${instance.length} instance, ${litige.length} litige), aucun clos`, all.rows.length > 0 && all.rows.every((r: any) => r.etat !== 'clos'), all.rows.length);
  check('Chaque litige porte un motif et un état d’action', litige.every((r: any) => r.motif && r.litigeState));

  const target = instance[0];
  const sector = sectors.find(s => s.connectName === target.secteur)!;
  const other = sectors.find(s => s.connectName && s.connectName !== target.secteur)!;
  const orienteur = await login('DISPATCHER', [sector.id]);
  const mine = await get(orienteur);
  check(`Orienteur ${sector.name} : uniquement ses tickets (${mine.rows.length})`, mine.rows.length > 0 && mine.rows.every((r: any) => r.secteur === target.secteur));
  const outsider = await login('DISPATCHER', [other.id]);
  check('Orienteur d’un autre secteur : refusé sur ce ticket', (await post(outsider, { action: 'PROGRESS', ref: target.ref, stage: 'tirage' })).status === 403);

  // NA teams: one cabling only, one "réalisable" only
  for (const [name, comps] of [['E2E Câblage', ['cablage']], ['E2E Réalisable', ['realisable']]] as const) {
    const ref = db.collection('technicians').doc();
    techIds.push(ref.id);
    await ref.set({ id: ref.id, fullName: name, normalizedName: name.toLowerCase(), phone: '0600000000', sectorId: sector.id, sectorIds: [sector.id], zoneIds: [], isActive: true, activite: 'NA', naCompetences: comps, createdAt: new Date().toISOString() });
  }
  const teams = (await get(orienteur)).technicians;
  const cab = teams.find((t: any) => t.name === 'E2E Câblage'), rea = teams.find((t: any) => t.name === 'E2E Réalisable');
  check('Les équipes NA du secteur sont proposées à l’orienteur', !!cab && !!rea, teams);
  check('Une équipe sans la compétence est refusée', (await post(orienteur, { action: 'TEAMS', ref: target.ref, cablage: rea.id })).status === 400);
  check('Avancement refusé tant qu’aucune équipe n’est affectée', (await post(orienteur, { action: 'PROGRESS', ref: target.ref, stage: 'tirage' })).status === 400);
  const t1 = await post(orienteur, { action: 'TEAMS', ref: target.ref, cablage: cab.id, realisable: rea.id });
  check('Deux équipes affectées (câblage + réalisable) → étape « Équipe affectée »', t1.status === 200 && t1.body.stage === 'affecte', t1.body);
  check('RDV sans date refusé', (await post(orienteur, { action: 'PROGRESS', ref: target.ref, stage: 'rdv' })).status === 400);
  const p = await post(orienteur, { action: 'PROGRESS', ref: target.ref, stage: 'tirage', comment: 'Tirage 120 m en conduite' });
  check('Avancement « Tirage câble » enregistré avec historique', p.status === 200 && p.body.stage === 'tirage' && p.body.history.length >= 2, p.body);

  const bad = await post(orienteur, { action: 'NF', ref: target.ref, report: { type: 'sortie_pco', date: '2026-11-25', articles: {} } });
  check('NF sortie PCO incomplet refusé (compteur, mètres, capacité…)', bad.status === 400 && /compteur/.test(bad.body.error), bad.body);
  const nf = await post(orienteur, { action: 'NF', ref: target.ref, report: {
    type: 'sortie_pco', date: '2026-11-25', sro: target.sro || 'SRO-TEST', pco: 'AS 422', compteurDepart: 907, compteurArrivee: 645, capaciteCable: 16,
    cableBranchement: 35, articles: { cond_pco: 200, facade: 57, pco8: 1, deriv8: 1, splitter32: 1 }, gpsPco: { lat: 33.57573, lng: -7.56875 },
  } });
  check('NF sortie PCO complet enregistré → étape « NF saisi »', nf.status === 200 && nf.body.stage === 'nf' && nf.body.nf.articles.cond_pco === 200, nf.body);
  check('Plus d’avancement possible après le NF', (await post(orienteur, { action: 'PROGRESS', ref: target.ref, stage: 'tirage' })).status === 400);

  const exp = await post(orienteur, { action: 'EXPORT', from: '2026-11-25', to: '2026-11-25' });
  const [h, , row] = exp.body.sheet ?? [];
  check('Export au format AVANCEMENT GLOBAL (type, équipes, total câble, 1CF11, 3CF51)', exp.status === 200 && row?.[h.indexOf('N°DEMANDE')] === target.ref
    && row[h.indexOf('CHEF D\'EQUIPE')] === 'E2E Câblage + E2E Réalisable' && row[h.indexOf('TOTAL DE CABLE')] === 262 && row[h.indexOf('1CF11')] === 200 && row[h.indexOf('3CF51')] === 1, exp.body);

  if (litige.length) {
    const l = litige.find((r: any) => r.secteur === target.secteur) ?? litige[0];
    const sectorL = sectors.find(s => s.connectName === l.secteur)!;
    const orL = sectorL.id === sector.id ? orienteur : await login('DISPATCHER', [sectorL.id]);
    check('Action litige sans commentaire refusée', (await post(orL, { action: 'LITIGE_ACTION', ref: l.ref, kind: 'recyclage', comment: '' })).status === 400);
    check('Traitement sans date refusé', (await post(orL, { action: 'LITIGE_ACTION', ref: l.ref, kind: 'traitement', comment: 'PCO saturé, extension prévue' })).status === 400);
    const a = await post(orL, { action: 'LITIGE_ACTION', ref: l.ref, kind: 'recyclage', comment: 'PCO libéré, demande de recyclage envoyée à IAM' });
    check(`Litige ${l.ref} (${l.motif}) : recyclage demandé à IAM`, a.status === 200 && a.body.litigeAction.kind === 'recyclage', a.body);
    const after = (await get(orL)).rows.find((r: any) => r.ref === l.ref);
    check('Le litige passe « En attente IAM »', after?.litigeState === 'en_attente_iam', after?.litigeState);
    check('Action litige refusée sur un ticket en instance', (await post(orienteur, { action: 'LITIGE_ACTION', ref: target.ref, kind: 'annulation', comment: 'test test' })).status === 400);
  }
} finally {
  for (const ref of touched) await db.collection('naFollowUps').doc(ref.replace(/[/\\.#$[\]]/g, '_')).delete().catch(() => {});
  for (const id of techIds) await db.collection('technicians').doc(id).delete();
  for (const uid of users) {
    await db.doc(`users/${uid}`).delete();
    await auth.deleteUser(uid).catch(() => {});
  }
}
console.log(failures === 0 ? 'Suivi NA : tout fonctionne.' : `${failures} vérification(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
