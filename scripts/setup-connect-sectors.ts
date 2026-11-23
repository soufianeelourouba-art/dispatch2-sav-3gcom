// Links our DC and sectors to the Connect names used by "Suivi Connect" (connectName), and creates
// the sectors of DC_SECTORS that do not exist yet (without orienteur). Idempotent.
//   FIREBASE_ENV=test npx jiti scripts/setup-connect-sectors.ts            → dry run on the test project
//   FIREBASE_ENV=test npx jiti scripts/setup-connect-sectors.ts --apply    → writes
// (without FIREBASE_ENV: production)
import { getFirestore } from 'firebase-admin/firestore';
import './admin.ts';
import { DC_SECTORS, fold } from '../src/domain/connect/sectorRules.ts';

const apply = process.argv.includes('--apply');
const db = getFirestore();

// Our DC code → Connect "Direction Commerciale"
const DC_BY_CODE: Record<string, string> = { 'DC AINCHOK': 'AIN CHOK EL FIDA', 'DC ANFA': 'ANFA', 'DC AINSEBAA': 'AIN SEBAA' };
// Existing sector names → Connect true sector (names that differ)
const SECTOR_ALIASES: Record<string, string> = { 'EL FIDA': 'FIDA', 'NATION UNI BOENGOND': 'Nations Unies/Bandoeng' };
const CODES: Record<string, string> = {
  FIDA: 'FIDA', Haddaouia: 'HADDAOUIA', Maarif: 'MAARIF', ANFA: 'ANFA', 'Nations Unies/Bandoeng': 'NU/BD',
  Bernoussi: 'BERNOUSSI', 'Ain Sebaa': 'AINSEBAA', 'Hay Mohammadi': 'HAYMOHAMMADI', Mohammedia: 'MOHAMMEDIA', Anassi: 'ANASSI',
};

const dcs = (await db.collection('dcs').get()).docs.map(d => ({ id: d.id, ...d.data() } as any));
const sectors = (await db.collection('sectors').get()).docs.map(d => ({ id: d.id, ...d.data() } as any));

for (const [connectDc, names] of Object.entries(DC_SECTORS)) {
  const dc = dcs.find(d => DC_BY_CODE[d.code] === connectDc || d.connectName === connectDc);
  if (!dc) {
    console.log(`⚠️  DC ${connectDc} absente : à créer dans le Référentiel d'abord`);
    continue;
  }
  if (dc.connectName !== connectDc) {
    console.log(`DC ${dc.name} → ${connectDc}`);
    if (apply) await db.collection('dcs').doc(dc.id).update({ connectName: connectDc });
  }
  for (const name of names) {
    const existing = sectors.find(s => s.dcId === dc.id
      && (s.connectName === name || fold(s.name) === fold(name) || SECTOR_ALIASES[fold(s.name)] === name));
    if (existing) {
      if (existing.connectName !== name) {
        console.log(`  secteur « ${existing.name} » → ${name}`);
        if (apply) await db.collection('sectors').doc(existing.id).update({ connectName: name });
      } else {
        console.log(`  secteur « ${existing.name} » déjà lié`);
      }
      continue;
    }
    const id = `sec-${fold(name).toLowerCase().replace(/\s+/g, '-')}`;
    console.log(`  + création du secteur « ${name} » (${id})`);
    if (apply) {
      await db.collection('sectors').doc(id).set({
        id, dcId: dc.id, code: CODES[name] || fold(name), name, connectName: name, dispatcherIds: [], createdAt: new Date().toISOString(),
      });
    }
  }
}
console.log(apply ? '\nTerminé.' : '\nSimulation : relancer avec --apply pour écrire.');
