// "Suivi NA" check on the TEST project: NA teams, orienteur scope, progress, NF report (refused when
// incomplete), litige action (comment required), export in the reception file layout, blocking point
// (technique / commercial / autre, lifted) and sending a ticket to another sector (kept as a correction).
// Creates its own accounts and teams; the follow-ups and corrections it touches are restored at the end.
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
const savedFollowUps = new Map<string, any>();
const fuDoc = (ref: string) => db.collection('naFollowUps').doc(ref.replace(/[/\\.#$[\]]/g, '_'));
const startedAt = new Date().toISOString();
const reoriented: string[] = [];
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
  const ref = (body as any).ref;
  if (ref && !touched.has(ref)) {
    touched.add(ref);
    const snap = await fuDoc(ref).get();
    savedFollowUps.set(ref, snap.exists ? snap.data() : null);
  }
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

  const today = new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);
  const bad = await post(orienteur, { action: 'NF', ref: target.ref, report: { type: 'sortie_pco', date: today, sro: 'X', pco: 'Y', cables: [{ pose: 'conduite', capacite: 16, longueur: 10 }], articles: { cond_pco: 5 } } });
  check('NF incomplet refusé (conduite sans type, article de câble saisi à la main)', bad.status === 400 && /type de conduite/.test(bad.body.error) && /Article inconnu/.test(bad.body.error), bad.body);
  // Two cables on the same ticket: 16 FO in conduit (drum counter), 64 FO on the facade (length)
  const nf = await post(orienteur, { action: 'NF', ref: target.ref, report: {
    type: 'sortie_pco', date: today, sro: target.sro || 'SRO-TEST', pco: 'AS 422', cableBranchement: 35,
    cables: [{ pose: 'conduite', conduite: 'pco', capacite: 16, compteurDepart: 907, compteurArrivee: 645 }, { pose: 'facade', capacite: 64, longueur: 57 }],
    articles: { pco8: 1, deriv8: 1, splitter32: 1 }, gpsPco: { lat: 33.57573, lng: -7.56875 },
  } });
  check('NF sortie PCO avec deux câbles enregistré → étape « NF saisi »', nf.status === 200 && nf.body.stage === 'nf' && nf.body.nf.cables.length === 2, nf.body);
  check('Plus d’avancement possible après le NF', (await post(orienteur, { action: 'PROGRESS', ref: target.ref, stage: 'tirage' })).status === 400);

  const exp = await post(orienteur, { action: 'EXPORT', from: today, to: today });
  const [h, , row] = exp.body.sheet ?? [];
  check('Export AVANCEMENT GLOBAL : total 319 m, 1CF11 262 m, 1CF12 façade 57 m, PCO 1', exp.status === 200 && row?.[h.indexOf('N°DEMANDE')] === target.ref
    && row[h.indexOf('CHEF D\'EQUIPE')] === 'E2E Câblage + E2E Réalisable' && row[h.indexOf('TOTAL DE CABLE')] === 319 && row[h.indexOf('1CF11')] === 262
    && row[h.indexOf('1CF12')] === 57 && row[h.indexOf('3CF51')] === 1 && row[h.indexOf('CAPACITE (FO)')] === '16 / 64', { h, row });

  (await import('../api/_lib/org.js')).invalidateOrg(); // accounts created by the test, after the first call
  const dash = await get(manager);
  const teamCab = dash.activity.teams.find((t: any) => t.id === cab.id);
  check('Avancement par équipe : le NF du jour et le câble sont crédités à l’équipe câblage', teamCab?.nfToday === 1 && teamCab?.cable30d === 319, teamCab);
  const me = dash.activity.orienteurs.find((o: any) => o.name === 'E2E DISPATCHER' && o.secteurs.includes(target.secteur));
  check('Suivi des orienteurs (manager) : saisies du jour comptées', (me?.saisiesToday ?? 0) >= 3 && me?.nf7d === 1, me ?? dash.activity.orienteurs.filter((o: any) => o.name.startsWith('E2E')).map((o: any) => [o.name, o.secteurs, o.saisiesToday]));
  check('Un orienteur ne voit pas le suivi des orienteurs', (await get(orienteur)).activity.orienteurs.length === 0);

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
  // Blocking point declared by the orienteur, then lifted
  const free = mine.rows.find((r: any) => r.etat === 'en cours' && r.ref !== target.ref && r.followUp.stage !== 'nf');
  check('Le ticket porte « En attente depuis » de Connect', typeof free?.attenteChez === 'string' && 'attenteJours' in free, free);
  check('Blocage sans motif refusé', (await post(orienteur, { action: 'BLOCAGE', ref: free.ref, categorie: 'technique' })).status === 400);
  check('« Autre » sans texte refusé', (await post(orienteur, { action: 'BLOCAGE', ref: free.ref, categorie: 'autre', autre: '' })).status === 400);
  const bl = await post(orienteur, { action: 'BLOCAGE', ref: free.ref, categorie: 'technique', motif: 'gc', comment: 'Chambre cassée' });
  check('Litige technique « Problème GC » enregistré, sans équipe affectée', bl.status === 200 && bl.body.blocage?.label === 'Problème GC (génie civil)', bl.body);
  const blRow = (await get(manager)).rows.find((r: any) => r.ref === free.ref);
  check('Le manager voit le point bloquant', blRow?.followUp.blocage?.categorie === 'technique', blRow?.followUp);
  const com = await post(orienteur, { action: 'BLOCAGE', ref: free.ref, categorie: 'commercial', motif: 'hors_kmz' });
  check('Litige commercial « Hors KMZ » remplace le précédent', com.status === 200 && com.body.blocage.label === 'Hors KMZ (zone non couverte)', com.body);
  const au = await post(orienteur, { action: 'BLOCAGE', ref: free.ref, categorie: 'autre', autre: 'Immeuble en travaux' });
  check('Autre motif saisi à la main', au.status === 200 && au.body.blocage.label === 'Immeuble en travaux', au.body);
  const lv = await post(orienteur, { action: 'BLOCAGE_LEVE', ref: free.ref });
  check('Blocage levé (gardé dans l’historique)', lv.status === 200 && lv.body.blocage === null && lv.body.history.some((h: any) => h.kind === 'blocage'), lv.body);

  // Wrong sector: sent to another declared sector, kept as a ticket correction
  check('Réorientation vers un secteur inconnu refusée', (await post(orienteur, { action: 'REORIENT', ref: free.ref, secteur: 'Nulle part' })).status === 400);
  reoriented.push(free.ref);
  const ro = await post(orienteur, { action: 'REORIENT', ref: free.ref, secteur: other.connectName, comment: 'Adresse côté ' + other.connectName });
  check(`Ticket envoyé au secteur ${other.connectName}`, ro.status === 200, ro.body);
  check('Il sort de la liste de l’orienteur', !(await get(orienteur)).rows.some((r: any) => r.ref === free.ref));
  const there = (await get(outsider)).rows.find((r: any) => r.ref === free.ref);
  check('L’orienteur du nouveau secteur le reçoit, avec l’historique', there?.secteur === other.connectName && !!there.secteurNote && there.followUp.history.some((h: any) => h.kind === 'secteur'), there);
  const cor = (await db.collection('sectorCorrections').where('key', '==', free.ref).where('active', '==', true).get()).docs.map(d => d.data());
  check('Enregistré en correction de ticket (réappliquée à chaque import)', cor.length === 1 && cor[0].scope === 'ticket' && cor[0].cible === other.connectName, cor);
  check('Le nouvel orienteur ne peut plus être contourné par l’ancien', (await post(orienteur, { action: 'BLOCAGE', ref: free.ref, categorie: 'technique', motif: 'gc' })).status === 403);
} finally {
  for (const ref of touched) {
    const before = savedFollowUps.get(ref);
    if (before) await fuDoc(ref).set(before); else await fuDoc(ref).delete().catch(() => {});
  }
  // Sector corrections made by the test: removed, and those it replaced made active again
  for (const ref of reoriented) {
    for (const d of (await db.collection('sectorCorrections').where('key', '==', ref).get()).docs) {
      const c = d.data();
      if (c.createdAt >= startedAt) await d.ref.delete();
      else if (c.cancelledAt && c.cancelledAt >= startedAt) await d.ref.update({ active: true, cancelledAt: null, cancelledBy: null });
    }
  }
  for (const id of techIds) await db.collection('technicians').doc(id).delete();
  for (const uid of users) {
    await db.doc(`users/${uid}`).delete();
    await auth.deleteUser(uid).catch(() => {});
  }
}
console.log(failures === 0 ? 'Suivi NA : tout fonctionne.' : `${failures} vérification(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
