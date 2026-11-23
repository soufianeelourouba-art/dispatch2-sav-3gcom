// Imports a KMZ / KML layer into Firestore with status "en attente": it must then be validated by a person
// in the app (Suivi Connect › Éligibilité) before serving verdicts and geocoding areas.
//   FIREBASE_ENV=test npx jiti scripts/import-kmz.ts <fichier.kmz> [nom]     (without FIREBASE_ENV: production)
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import './admin.ts';
import { kmlToZones, readKmlText } from '../src/domain/geo/kmlImport.ts';
import { analyzeLayer } from '../src/domain/geo/analyze.ts';
import { addDerivedAttributes, suggestMapping } from '../src/domain/geo/layers.ts';
import type { LayerMeta } from '../src/domain/geo/types.ts';

const [file, name] = process.argv.slice(2);
if (!file) throw new Error('Usage : import-kmz.ts <fichier.kmz> [nom]');
const { saveLayer } = await import('../api/_lib/kmz.ts');

const { features, ignored } = kmlToZones(await readKmlText(readFileSync(file), file));
addDerivedAttributes(features);
const report = analyzeLayer(features, ignored);
const meta: LayerMeta = {
  id: `kmz-${Date.now()}`,
  name: name?.trim() || basename(file).replace(/\.(kmz|kml)$/i, ''),
  originalFilename: basename(file),
  importedAt: new Date().toISOString(),
  status: 'en_attente',
  role: null,
  fieldMapping: suggestMapping(report.attributes.map(a => a.key)),
  eligibilityFilter: null,
  eligibleCount: null,
  validation: null,
  report,
};
await saveLayer(meta, features);
console.log(`Couche « ${meta.name} » importée (${features.length} polygones), en attente de validation.`);
console.log('Alertes du contrôle :', report.warnings.join(' | ') || 'aucune');
