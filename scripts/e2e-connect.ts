// End-to-end check of /api/connect on the TEST project only: import of a Connect export in chunks,
// figures returned by the server, sector scope of an orienteur, corrections (reassignment, hors zone,
// cancellation) and export. Temporary accounts and corrections are deleted at the end; the import stays
// as the latest one of the test project (useful to try the screen locally).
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

try {
  const fida = (await db.collection('sectors').where('connectName', '==', 'FIDA').get()).docs[0].id;
  const manager = await account('MANAGER', []);
  const orienteur = await account('DISPATCHER', [fida]);

  // 1. Import in chunks, as the screen does
  const wb = XLSX.read(readFileSync(file), { cellDates: false });
  const rows = XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false });
  const refused = await post(orienteur, { action: 'IMPORT_START', filename: 'x.xlsx', rowCount: 1, headers: Object.keys(rows[0]) });
  check('Import réservé au manager', refused.status === 403, refused);
  const bad = await post(manager, { action: 'IMPORT_START', filename: 'x.xlsx', rowCount: 1, headers: ['A', 'B'] });
  check('Fichier qui n\'est pas un export Connect : refusé', bad.status === 400 && /colonnes manquantes/.test(bad.data.error), bad);
  const start = await post(manager, { action: 'IMPORT_START', filename: file.split(/[\\/]/).pop(), rowCount: rows.length, headers: Object.keys(rows[0]) });
  const size = start.data.chunkRows;
  for (let i = 0; i * size < rows.length; i++) {
    const r = await post(manager, { action: 'IMPORT_CHUNK', importId: start.data.importId, index: i, rows: rows.slice(i * size, (i + 1) * size) });
    if (r.status !== 200) throw new Error(`bloc ${i} : ${JSON.stringify(r.data)}`);
  }
  const finish = await post(manager, { action: 'IMPORT_FINISH', importId: start.data.importId });
  check(`Import terminé (${rows.length} lignes, période ${finish.data.import?.periodFrom} → ${finish.data.import?.periodTo})`, finish.status === 200, finish);
  check('Historique déjà compté jusqu\'au 20/11 10h26 : aucun vote ajouté deux fois', finish.data.votesAdded === 0, finish.data.votesAdded);

  // 2. Figures returned by the server (manager: everything)
  const all = await get(manager);
  const sav = all.tickets.filter((t: any) => !t.horsZone && t.activite === 'SAV');
  const enCours = sav.filter((t: any) => t.etat === 'en cours');
  const na = all.tickets.filter((t: any) => !t.horsZone && t.activite === 'Production');
  check('Manager : tickets ouverts seulement, clos et terminés jamais envoyés (514 SAV + 559 NA)',
    all.tickets.length === 1073 && all.tickets.every((t: any) => t.etat !== 'clos'), all.tickets.length);
  check('SAV instance / litige : 278 / 236', `${enCours.length}/${sav.filter((t: any) => t.etat === 'litige').length}` === '278/236');
  check('NA instance / litige : 292 / 267', `${na.filter((t: any) => t.etat === 'en cours').length}/${na.filter((t: any) => t.etat === 'litige').length}` === '292/267');
  check('NA par réseau : IAM 294, Inwi 112, Orange 153',
    `${na.filter((t: any) => t.reseau === 'IAM').length}/${na.filter((t: any) => t.reseau === 'Inwi').length}/${na.filter((t: any) => t.reseau === 'Orange').length}` === '294/112/153');
  check('SAV en cours FIDA / Haddaouia : 122 / 74',
    `${enCours.filter((t: any) => t.secteur === 'FIDA').length}/${enCours.filter((t: any) => t.secteur === 'Haddaouia').length}` === '122/74');
  check('Données brutes non envoyées au navigateur', all.tickets.every((t: any) => !('raw' in t)));
  const absent = all.gaps.filter((g: any) => g.kinds.includes('ABSENT_DISPATCH'));
  check('Rapprochement : tickets SAV ouverts dans Connect et absents du dispatch signalés', absent.length === 278 + 236, absent.length);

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
  check('Hors zone : retiré des compteurs (277 en cours)', hz.status === 200 && enCoursHz === 277, enCoursHz);
  const oldOnes = await db.collection('sectorCorrections').where('key', '==', t.ref).get();
  check('Historique conservé : la réaffectation précédente est désactivée, pas supprimée', oldOnes.size === 2 && oldOnes.docs.filter(d => d.get('active')).length === 1);
  const cancel = await post(manager, { action: 'CORRECTION_CANCEL', scope: 'ticket', key: t.ref });
  const back = (await get(manager)).tickets.find((x: any) => x.ref === t.ref);
  check('Annulation : le ticket retrouve son secteur calculé', cancel.status === 200 && back.secteur === 'FIDA' && !back.horsZone, back);

  // 5. Export of the selection: original columns, sector scope
  const exp = await post(orienteur, { action: 'EXPORT', refs: [t.ref, other.ref] });
  check('Export : colonnes d\'origine, seulement les tickets de ses secteurs', exp.data.rows.length === 1 && exp.data.rows[0]['Réf commande'] === t.ref && 'Adresse' in exp.data.rows[0], exp.data.rows.length);
} finally {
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
