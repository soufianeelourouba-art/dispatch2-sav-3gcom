// End-to-end check of /api/connect on the TEST project only: import of a Connect export in chunks,
// figures returned by the server, sector scope of an orienteur, corrections (reassignment, hors zone,
// cancellation) and export, separate SAV and NA imports. Temporary accounts, corrections and imports are
// deleted at the end, and the imports in use before the test are put back.
//   FIREBASE_ENV=test npx jiti scripts/e2e-connect.ts <export Connect.xlsx>
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import * as XLSX from 'xlsx';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { firebaseConfig } from './admin.ts';

if (firebaseConfig.projectId !== 'gcom-dispatch-sav-test') throw new Error('Ce test ne tourne que sur le projet de test (FIREBASE_ENV=test).');
// The API handler uses FIREBASE_SERVICE_ACCOUNT: the test project's key, from .env.local
const env = readFileSync('.env.local', 'utf8');
process.env.FIREBASE_SERVICE_ACCOUNT = /^FIREBASE_SERVICE_ACCOUNT=(.+)$/m.exec(env)?.[1]?.trim();

const { GET, POST } = await import('../api/connect.ts');
const naApi = await import('../api/na.ts');
const { activity } = await import('../src/domain/connect/sectorRules.ts');
const file = process.argv[2];
const auth = getAuth();
const db = getFirestore();
const tag = randomBytes(3).toString('hex');
const created: string[] = [];

let failures = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  if (!ok) failures++;
  console.log(`${ok ? 'OK ' : 'ÉCHEC'}  ${label}${ok ? '' : ` → ${JSON.stringify(detail)}`}`);
}

async function account(role: 'MANAGER' | 'DISPATCHER', sectorIds: string[]) {
  const email = `e2e-connect-${role.toLowerCase()}-${tag}@example.invalid`;
  const password = randomBytes(12).toString('hex');
  const { uid } = await auth.createUser({ email, password });
  created.push(uid);
  await db.doc(`users/${uid}`).set({ id: uid, email, username: email, name: `E2E ${role}`, role, sectorIds });
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${firebaseConfig.apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  return (await res.json()).idToken as string;
}
const get = async (token: string) => (await GET(new Request('https://test.local/api/connect', { headers: { Authorization: `Bearer ${token}` } }))).json() as Promise<any>;
const post = async (token: string, body: unknown) => {
  const res = await POST(new Request('https://test.local/api/connect', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }));
  return { status: res.status, data: await res.json() as any };
};

// Imports in use before the test: put back at the end
const stateRef = db.collection('connectReferentiel').doc('state');
const stateBefore = (await stateRef.get()).data() ?? {};
const e2eImports: string[] = [];

try {
  const fida = (await db.collection('sectors').where('connectName', '==', 'FIDA').get()).docs[0].id;
  const manager = await account('MANAGER', []);
  const orienteur = await account('DISPATCHER', [fida]);

  // 1. Import in chunks, as the screen does: one import per activity
  const wb = XLSX.read(readFileSync(file), { cellDates: false });
  const allRows = XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false });
  const rows = allRows.filter(r => activity(r['Type']) === 'SAV');
  const naRows = allRows.filter(r => activity(r['Type']) !== 'SAV');
  const refused = await post(orienteur, { action: 'IMPORT_START', activite: 'SAV', filename: 'x.xlsx', rowCount: 1, headers: Object.keys(rows[0]) });
  check('Import réservé au manager', refused.status === 403, refused);
  const noActivity = await post(manager, { action: 'IMPORT_START', filename: 'x.xlsx', rowCount: 1, headers: Object.keys(rows[0]) });
  check('Import sans activité (SAV / NA) : refusé', noActivity.status === 400, noActivity);
  const bad = await post(manager, { action: 'IMPORT_START', activite: 'SAV', filename: 'x.xlsx', rowCount: 1, headers: ['A', 'B'] });
  check('Fichier qui n\'est pas un export Connect : refusé', bad.status === 400 && /colonnes manquantes/.test(bad.data.error), bad);
  const mixed = await post(manager, { action: 'IMPORT_START', activite: 'SAV', filename: 'x.xlsx', rowCount: 2, headers: Object.keys(rows[0]) });
  e2eImports.push(mixed.data.importId);
  const mixedChunk = await post(manager, { action: 'IMPORT_CHUNK', importId: mixed.data.importId, index: 0, rows: [rows[0], naRows[0]] });
  check('Import SAV : un bloc contenant un ticket NA est refusé', mixedChunk.status === 400, mixedChunk);
  const importOf = async (activite: 'SAV' | 'NA', list: Record<string, string>[]) => {
    const start = await post(manager, { action: 'IMPORT_START', activite, filename: file.split(/[\\/]/).pop(), rowCount: list.length, headers: Object.keys(list[0]) });
    e2eImports.push(start.data.importId);
    const size = start.data.chunkRows;
    for (let i = 0; i * size < list.length; i++) {
      const r = await post(manager, { action: 'IMPORT_CHUNK', importId: start.data.importId, index: i, rows: list.slice(i * size, (i + 1) * size) });
      if (r.status !== 200) throw new Error(`bloc ${i} : ${JSON.stringify(r.data)}`);
    }
    return post(manager, { action: 'IMPORT_FINISH', importId: start.data.importId });
  };
  const finish = await importOf('SAV', rows);
  check(`Import SAV terminé (${rows.length} lignes, période ${finish.data.import?.periodFrom} → ${finish.data.import?.periodTo})`, finish.status === 200 && finish.data.import?.activite === 'SAV', finish);
  check('Historique déjà compté jusqu\'au 20/11 10h26 : aucun vote ajouté deux fois', finish.data.votesAdded === 0, finish.data.votesAdded);

  const finishNa = await importOf('NA', naRows);
  check(`Import NA séparé terminé (${naRows.length} lignes), sans vote d’historique`, finishNa.status === 200 && finishNa.data.import?.activite === 'NA' && finishNa.data.votesAdded === 0, finishNa.data);
  const naDash = await (await naApi.GET(new Request('https://test.local/api/na', { headers: { Authorization: `Bearer ${manager}` } }))).json() as any;
  check('Tableau de bord NA : son propre import, uniquement des tickets NA ouverts (559)', naDash.import?.rowCount === naRows.length && naDash.rows.length === 559, { import: naDash.import, rows: naDash.rows.length });

  // 2. Figures returned by the server (manager: everything)
  const all = await get(manager);
  const sav = all.tickets.filter((t: any) => !t.horsZone && t.activite === 'SAV');
  const enCours = sav.filter((t: any) => t.etat === 'en cours');
  // SAV whose intervention is "Clôturée" in Connect are closed (decision of 2026-11-26): 188 + 7 open
  check('Tableau de bord SAV : tickets SAV ouverts seulement (195), aucun NA ni clos', all.tickets.length === 195 && all.tickets.every((t: any) => t.etat !== 'clos' && t.activite === 'SAV'), all.tickets.length);
  check('Tableau de bord SAV : son propre import', all.import?.filename && all.import.rowCount === rows.length, all.import);
  const na = naDash.rows;
  check('SAV instance / litige : 188 / 7', `${enCours.length}/${sav.filter((t: any) => t.etat === 'litige').length}` === '188/7');
  const pbc = allRows.filter(r => /traitement pbc/i.test(r['Statut'])).length;
  check(`NA instance / litige : ${292 - pbc} / ${267 + pbc} (les ${pbc} « Traitement PBC » passent en litige)`, `${na.filter((t: any) => t.etat === 'en cours').length}/${na.filter((t: any) => t.etat === 'litige').length}` === `${292 - pbc}/${267 + pbc}`);
  check('NA par réseau : IAM 294, Inwi 112, Orange 153',
    `${na.filter((t: any) => t.reseau === 'IAM').length}/${na.filter((t: any) => t.reseau === 'Inwi').length}/${na.filter((t: any) => t.reseau === 'Orange').length}` === '294/112/153');
  check('SAV en cours FIDA / Haddaouia : 62 / 54',
    `${enCours.filter((t: any) => t.secteur === 'FIDA').length}/${enCours.filter((t: any) => t.secteur === 'Haddaouia').length}` === '62/54');
  check('Données brutes non envoyées au navigateur', all.tickets.every((t: any) => !('raw' in t)));
  const absent = all.gaps.filter((g: any) => g.kinds.includes('ABSENT_DISPATCH'));
  // Expected: open SAV tickets of Connect whose number is not in the dispatch (the test project may hold sample dispatch tickets)
  const dispatchRefs = new Set((await db.collection('tickets').get()).docs.filter(d => d.get('origin') !== 'MANUAL').map(d => String(d.get('ticketNumber')).trim()));
  const expectedAbsent = sav.filter((t: any) => !dispatchRefs.has(t.ref)).length;
  check(`Rapprochement : ${expectedAbsent} tickets SAV ouverts dans Connect et absents du dispatch signalés`, absent.length === expectedAbsent, absent.length);

  // 3. Orienteur: his sectors only
  const mine = await get(orienteur);
  check('Orienteur FIDA : uniquement ses tickets', mine.tickets.length > 0 && mine.tickets.every((t: any) => t.secteur === 'FIDA'), mine.tickets.length);
  check('Orienteur FIDA : uniquement ses écarts', mine.gaps.every((g: any) => g.connectSector === 'FIDA' || g.dispatchSector === 'FIDA'));
  check('Orienteur : pas le droit d\'importer', mine.canImport === false);

  // 4. Corrections: reassignment, hors zone, cancellation, permissions
  const t = enCours.find((x: any) => x.secteur === 'FIDA');
  const other = enCours.find((x: any) => x.secteur === 'Haddaouia');
  const wrongDc = await post(manager, { action: 'CORRECTION', scope: 'ticket', key: t.ref, cible: 'Maarif', note: '' });
  check('Réaffectation vers un secteur d\'une autre DC : refusée', wrongDc.status === 400, wrongDc);
  const forbidden = await post(orienteur, { action: 'CORRECTION', scope: 'ticket', key: other.ref, cible: 'Haddaouia', note: '' });
  check('Orienteur FIDA : ne peut pas corriger un ticket Haddaouia', forbidden.status === 403, forbidden);
  const moved = await post(orienteur, { action: 'CORRECTION', scope: 'ticket', key: t.ref, cible: 'Haddaouia', note: 'vu sur place' });
  check('Orienteur FIDA : réaffecte son ticket à Haddaouia', moved.status === 200, moved);
  const after = await get(manager);
  const tt = after.tickets.find((x: any) => x.ref === t.ref);
  check('Réaffectation partagée : visible par le manager (corrigé, Haddaouia)', tt.secteur === 'Haddaouia' && tt.confiance === 'corrigé', tt);
  check('Historique : auteur et commentaire enregistrés', after.corrections.some((c: any) => c.key === t.ref && c.authorName === 'E2E DISPATCHER' && c.note === 'vu sur place'));
  const hz = await post(manager, { action: 'CORRECTION', scope: 'ticket', key: t.ref, cible: 'HORS_ZONE', note: '' });
  const afterHz = await get(manager);
  const enCoursHz = afterHz.tickets.filter((x: any) => !x.horsZone && x.activite === 'SAV' && x.etat === 'en cours').length;
  check('Hors zone : retiré des compteurs (187 en cours)', hz.status === 200 && enCoursHz === 187, enCoursHz);
  const oldOnes = await db.collection('sectorCorrections').where('key', '==', t.ref).get();
  check('Historique conservé : la réaffectation précédente est désactivée, pas supprimée', oldOnes.size === 2 && oldOnes.docs.filter(d => d.get('active')).length === 1);
  const cancel = await post(manager, { action: 'CORRECTION_CANCEL', scope: 'ticket', key: t.ref });
  const back = (await get(manager)).tickets.find((x: any) => x.ref === t.ref);
  check('Annulation : le ticket retrouve son secteur calculé', cancel.status === 200 && back.secteur === 'FIDA' && !back.horsZone, back);

  // 5. Export of the selection: original columns, sector scope
  const exp = await post(orienteur, { action: 'EXPORT', refs: [t.ref, other.ref] });
  check('Export : colonnes d\'origine, seulement les tickets de ses secteurs', exp.data.rows.length === 1 && exp.data.rows[0]['Réf commande'] === t.ref && 'Adresse' in exp.data.rows[0], exp.data.rows.length);
} finally {
  // Imports in use before the test are put back, the test imports removed
  await stateRef.set(stateBefore);
  for (const id of e2eImports.filter(Boolean)) {
    const chunks = await db.collection('connectImports').doc(id).collection('chunks').get();
    const b = db.batch();
    chunks.docs.forEach(c => b.delete(c.ref));
    b.delete(db.collection('connectImports').doc(id));
    await b.commit();
  }
  for (const uid of created) {
    await db.doc(`users/${uid}`).delete();
    await auth.deleteUser(uid).catch(() => {});
  }
  const mineCorrections = await db.collection('sectorCorrections').where('authorName', 'in', ['E2E MANAGER', 'E2E DISPATCHER']).get();
  const batch = db.batch();
  mineCorrections.docs.forEach(d => batch.delete(d.ref));
  await batch.commit();
  console.log(`Comptes et corrections de test supprimés (${created.length} comptes, ${mineCorrections.size} corrections).`);
}
console.log(failures === 0 ? 'Suivi Connect (serveur) : tout fonctionne.' : `${failures} vérification(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
