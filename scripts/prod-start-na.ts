// NA start in production (2026-11-30), after setup-connect-sectors and seed-connect-referentiel:
//   1. backup of the production data into a local folder (never committed);
//   2. the eligibility KMZ layer validated on the test project is copied, validated, into production;
//   3. ticket data reset to zero (SAV tickets, events, photos, Connect imports and corrections, NA
//      follow-ups, eligibility checks): the orienteurs start on a clean base. Kept: organisation (DC,
//      sectors, zones, technicians), accounts, referentiel, KMZ layer, settings;
//   4. accounts: Issam El Karanti becomes manager NA (password kept); the orienteurs without NA lose
//      their access (sign-in account disabled, profile kept: re-enabled later in one step).
//   npx jiti scripts/prod-start-na.ts <dossier de sauvegarde> [--apply]
import { readFileSync, writeFileSync, rmSync, mkdtempSync, mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import productionConfig from '../firebase-applet-config.json' with { type: 'json' };
import testConfig from '../firebase-config.test.json' with { type: 'json' };

const [backupDir] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const apply = process.argv.includes('--apply');
if (!backupDir) throw new Error('Usage : prod-start-na.ts <dossier de sauvegarde> [--apply]');

// Same credentials as scripts/admin.ts (Firebase CLI login), for two projects at once
const cli = JSON.parse(readFileSync(join(homedir(), '.config', 'configstore', 'firebase-tools.json'), 'utf8'));
const adcDir = mkdtempSync(join(tmpdir(), 'dispatch-adc-'));
const adcFile = join(adcDir, 'adc.json');
writeFileSync(adcFile, JSON.stringify({
  type: 'authorized_user',
  client_id: '563584335869-fgrhgmd47bqnekij5i8b5pr03ho849e6.apps.googleusercontent.com',
  client_secret: 'j9iVZfS8kkCEFUPaAeJV0sAi',
  refresh_token: cli.tokens.refresh_token,
  quota_project_id: productionConfig.projectId,
}));
process.env.GOOGLE_APPLICATION_CREDENTIALS = adcFile;
process.on('exit', () => rmSync(adcDir, { recursive: true, force: true }));

const prodApp = initializeApp({ credential: applicationDefault(), projectId: productionConfig.projectId }, 'prod');
const prod = getFirestore(prodApp);
const prodAuth = getAuth(prodApp);
const test = getFirestore(initializeApp({ credential: applicationDefault(), projectId: testConfig.projectId }, 'test'));
console.log(`Production : ${productionConfig.projectId} — ${apply ? 'EXÉCUTION' : 'essai à blanc (ajoutez --apply)'}\n`);

// ---- 1. backup
const BACKUP = ['users', 'dcs', 'sectors', 'technicalZones', 'zoneAliases', 'technicians', 'settings', 'tickets', 'events', 'photos'];
mkdirSync(backupDir, { recursive: true });
for (const c of BACKUP) {
  const docs = (await prod.collection(c).get()).docs.map(d => ({ id: d.id, ...d.data() }));
  writeFileSync(join(backupDir, `${c}.json`), JSON.stringify(docs, null, 1));
  console.log(`Sauvegarde ${c} : ${docs.length}`);
}

// ---- 2. KMZ layer validated on test → production
const layers = (await test.collection('kmzLayers').where('status', '==', 'validee').get()).docs
  .map(d => ({ id: d.id, ...(d.data() as any) }))
  .filter(l => !/e2e/i.test(`${l.name ?? ''} ${l.createdBy ?? ''} ${l.validation?.by ?? ''}`))
  .sort((a, b) => String(b.validation?.at ?? '').localeCompare(String(a.validation?.at ?? '')));
const layer = layers[0];
if (!layer) throw new Error('Aucune couche KMZ validée sur le projet de test.');
const already = (await prod.collection('kmzLayers').doc(layer.id).get()).exists;
console.log(`\nCouche KMZ : « ${layer.name} » validée le ${layer.validation?.at?.slice(0, 10)} par ${layer.validation?.by} → ${already ? 'déjà en production' : 'copiée en production'}`);
if (apply && !already) {
  const chunks = await test.collection('kmzLayers').doc(layer.id).collection('chunks').get();
  const batch = prod.batch();
  // The layer document keeps its "id" field: the server loads the zones with it (LayerMeta.id)
  const id = layer.id as string;
  chunks.docs.forEach(c => batch.set(prod.collection('kmzLayers').doc(id).collection('chunks').doc(c.id), c.data()));
  batch.set(prod.collection('kmzLayers').doc(id), layer);
  await batch.commit();
}

// ---- 3. ticket data reset to zero
async function wipe(db: Firestore, collection: string, subcollections: string[] = []) {
  const snap = await db.collection(collection).get();
  console.log(`Remise à zéro ${collection} : ${snap.size} document(s)`);
  if (!apply) return;
  for (const d of snap.docs) {
    for (const sub of subcollections) for (const s of (await d.ref.collection(sub).get()).docs) await s.ref.delete();
  }
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db.batch();
    snap.docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
    await batch.commit();
  }
}
console.log('');
await wipe(prod, 'tickets');
await wipe(prod, 'events');
await wipe(prod, 'photos');
await wipe(prod, 'connectImports', ['chunks']);
await wipe(prod, 'sectorCorrections');
await wipe(prod, 'naFollowUps');
await wipe(prod, 'eligibilityRuns', ['chunks']);
const state = await prod.collection('connectReferentiel').doc('state').get();
if (state.exists && apply) await state.ref.update({ latestImportId: null, latestSavImportId: null, latestNaImportId: null });

// ---- 4. accounts
console.log('');
const users = (await prod.collection('users').get()).docs.map(d => ({ id: d.id, ...(d.data() as any) }));
for (const u of users) {
  if (u.role === 'MANAGER' && /issam/i.test(u.name)) {
    console.log(`Manager NA : ${u.name} (mot de passe inchangé)`);
    if (apply) await prod.collection('users').doc(u.id).update({ activites: ['NA'] });
  } else if (u.role === 'DISPATCHER' && !(u.activites ?? []).includes('NA')) {
    console.log(`Accès coupé : ${u.name} <${u.email}> (profil gardé)`);
    if (apply) {
      await prodAuth.updateUser(u.id, { disabled: true });
      await prodAuth.revokeRefreshTokens(u.id);
    }
  } else {
    console.log(`Inchangé : ${u.role === 'MANAGER' ? 'manager' : 'orienteur'} ${u.name}${u.activites ? ` (${u.activites.join('+')})` : ''}`);
  }
}
console.log(apply ? '\nTerminé.' : '\nEssai à blanc : relancer avec --apply.');
process.exit(0);
