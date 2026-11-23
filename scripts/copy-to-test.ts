// Copies the production referential into the test project (gcom-dispatch-sav-test), so that new
// features are tried on real organisation data without touching production. Production is only read.
//   npx jiti scripts/copy-to-test.ts
// Copied: DC, sectors, zones, zone aliases, technicians (WITHOUT their Telegram link: a test can never
// message a real technician), staff accounts (same e-mails, one temporary password, printed at the end).
// Tickets are not copied.
import { readFileSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import productionConfig from '../firebase-applet-config.json' with { type: 'json' };
import testConfig from '../firebase-config.test.json' with { type: 'json' };

// Same credentials as scripts/admin.ts (Firebase CLI login), for two projects at once
const cli = JSON.parse(readFileSync(join(homedir(), '.config', 'configstore', 'firebase-tools.json'), 'utf8'));
const adcDir = mkdtempSync(join(tmpdir(), 'dispatch-adc-'));
const adcFile = join(adcDir, 'adc.json');
writeFileSync(adcFile, JSON.stringify({
  type: 'authorized_user',
  client_id: '563584335869-fgrhgmd47bqnekij5i8b5pr03ho849e6.apps.googleusercontent.com',
  client_secret: 'j9iVZfS8kkCEFUPaAeJV0sAi',
  refresh_token: cli.tokens.refresh_token,
  quota_project_id: testConfig.projectId,
}));
process.env.GOOGLE_APPLICATION_CREDENTIALS = adcFile;
process.on('exit', () => rmSync(adcDir, { recursive: true, force: true }));

const prod = getFirestore(initializeApp({ credential: applicationDefault(), projectId: productionConfig.projectId }, 'prod'));
const testApp = initializeApp({ credential: applicationDefault(), projectId: testConfig.projectId }, 'test');
const test = getFirestore(testApp);
const testAuth = getAuth(testApp);

async function copy(collection: string, transform: (data: Record<string, unknown>) => Record<string, unknown> = d => d) {
  const snap = await prod.collection(collection).get();
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = test.batch();
    snap.docs.slice(i, i + 400).forEach(d => batch.set(test.collection(collection).doc(d.id), transform(d.data())));
    await batch.commit();
  }
  console.log(`${collection.padEnd(16)} ${snap.size} copié(s)`);
}

await copy('dcs');
await copy('sectors');
await copy('technicalZones');
await copy('zoneAliases');
await copy('technicians', ({ telegramChatId, telegramUsername, telegramActivatedAt, ...t }) => ({
  ...t,
  telegramActivationStatus: 'PENDING',
}));

// Staff accounts: same e-mails, same roles and sectors, one temporary password for the test
const password = `Test-${randomBytes(4).toString('hex')}`;
const users = await prod.collection('users').get();
for (const doc of users.docs) {
  const profile = doc.data();
  let uid: string;
  try {
    uid = (await testAuth.getUserByEmail(profile.email)).uid;
    await testAuth.updateUser(uid, { password });
  } catch {
    uid = (await testAuth.createUser({ email: profile.email, password, displayName: profile.name })).uid;
  }
  await test.collection('users').doc(uid).set({ ...profile, id: uid });
  console.log(`compte ${profile.role.padEnd(10)} ${profile.email}`);
}
console.log(`\nMot de passe de test (tous les comptes, base de test uniquement) : ${password}`);
