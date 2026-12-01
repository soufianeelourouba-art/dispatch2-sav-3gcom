// Loads the validated "Suivi Secteurs" referentiel into Firestore (zoneRules + connectReferentiel),
// then checks that the database gives back exactly the prototype's referentiel.json.
//   FIREBASE_ENV=test npx jiti scripts/seed-connect-referentiel.ts [--apply]   (without FIREBASE_ENV: production)
// Sources: integration-kit/reference/suivi-secteurs/{data/corrections.json, public/referentiel.json} (never committed).
import { readFileSync } from 'node:fs';
import { getFirestore } from 'firebase-admin/firestore';
import './admin.ts';
import { buildReferentiel, ruleFromCorrection, type CentroidsDoc, type VotesDoc, type ZoneRule } from '../src/domain/connect/referentiel.ts';
import type { Referentiel } from '../src/domain/connect/sectorRules.ts';

const apply = process.argv.includes('--apply');
const base = 'integration-kit/reference/suivi-secteurs';
const corrections = JSON.parse(readFileSync(`${base}/data/corrections.json`, 'utf8')) as any[];
const ref = JSON.parse(readFileSync(`${base}/public/referentiel.json`, 'utf8')) as Referentiel;
const db = getFirestore();

const rules: ZoneRule[] = corrections.map(ruleFromCorrection);
const votes: VotesDoc = {
  quartierVotes: ref.quartierVotes,
  communeVotes: ref.communeVotes,
  historyTickets: ref.historyTickets,
  sources: ref.sources,
  generatedAt: ref.generatedAt,
  // Latest export counted in the history: suivi-ftth-connect-recus-du-2026-11-01-au-2026-11-20_2026-11-20_10h26m58
  countedUpTo: '2026-11-20T10:26',
};
const centroids: CentroidsDoc = { centroids: ref.centroids, communeCentroids: ref.communeCentroids };

// The rebuilt referentiel must be identical to the prototype's
const rebuilt = buildReferentiel(rules, votes, centroids);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sortKeys = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
for (const k of ['rules', 'shared', 'quartierVotes', 'communeVotes', 'centroids', 'communeCentroids'] as const) {
  const ok = same(sortKeys(rebuilt[k] as Record<string, unknown>), sortKeys(ref[k] as Record<string, unknown>));
  console.log(`${ok ? 'OK ' : 'ÉCHEC'}  ${k} : ${Object.keys(rebuilt[k]).length}`);
  if (!ok) process.exit(1);
}

if (apply) {
  for (let i = 0; i < rules.length; i += 400) {
    const batch = db.batch();
    rules.slice(i, i + 400).forEach(r => batch.set(db.collection('zoneRules').doc(r.key), r));
    await batch.commit();
  }
  // Copy of the rules in one document, read by the server (api/_lib/connect.ts zoneRules)
  await db.collection('connectReferentiel').doc('rules').set({ rules, at: new Date().toISOString() });
  await db.collection('connectReferentiel').doc('votes').set(votes);
  await db.collection('connectReferentiel').doc('centroids').set(centroids);
  console.log(`\nÉcrit : ${rules.length} règles de quartier, votes (${ref.historyTickets} tickets d'historique), ${Object.keys(ref.centroids).length} centres.`);

  // Read back from the database
  const back = buildReferentiel(
    (await db.collection('zoneRules').get()).docs.map(d => d.data() as ZoneRule),
    (await db.collection('connectReferentiel').doc('votes').get()).data() as VotesDoc,
    (await db.collection('connectReferentiel').doc('centroids').get()).data() as CentroidsDoc,
  );
  const ok = ['rules', 'shared', 'quartierVotes', 'communeVotes', 'centroids', 'communeCentroids']
    .every(k => same(sortKeys((back as any)[k]), sortKeys((ref as any)[k])));
  console.log(ok ? 'Relecture depuis la base : identique au référentiel du prototype.' : 'ÉCHEC : la relecture diffère.');
  if (!ok) process.exit(1);
} else {
  console.log('\nSimulation : relancer avec --apply pour écrire.');
}
