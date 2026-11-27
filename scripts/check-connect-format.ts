// New Connect export (2026-11-27, sheets "RACC" and "SAV"): reads it like the import does and prints the
// figures of the dashboards (state by activity, sector classification, positions given by Connect).
//   npx jiti scripts/check-connect-format.ts <export Connect.xlsx> [referentiel.json]
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { connectWorkbookRows } from '../src/domain/connect/connectFormat.ts';
import { missingConnectColumns, readConnectRows, type ConnectTicket } from '../src/domain/connect/connectTickets.ts';
import type { Referentiel } from '../src/domain/connect/sectorRules.ts';

const [file, refFile = 'integration-kit/reference/suivi-secteurs/public/referentiel.json'] = process.argv.slice(2);
if (!file) throw new Error('Usage : npx jiti scripts/check-connect-format.ts <export Connect.xlsx>');
const ref = JSON.parse(readFileSync(refFile, 'utf8')) as Referentiel;
const wb = XLSX.read(readFileSync(file), { cellDates: false });
const rows = connectWorkbookRows(wb.SheetNames.map(n => XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets[n], { defval: '', raw: false })))
  .filter(r => r['Réf commande'] || r['Adresse']);
const missing = missingConnectColumns(rows.length ? Object.keys(rows[0]) : []);
console.log(`${file.split(/[\\/]/).pop()} — feuilles ${wb.SheetNames.join(' / ')} — ${rows.length} tickets — colonnes manquantes : ${missing.join(', ') || 'aucune'}`);
const tickets = readConnectRows(rows, ref);
const tally = (list: ConnectTicket[], f: (t: ConnectTicket) => string) => {
  const m = new Map<string, number>();
  for (const t of list) m.set(f(t), (m.get(f(t)) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}=${n}`).join(' ; ');
};
for (const act of ['SAV', 'Production'] as const) {
  const list = tickets.filter(t => t.activite === act);
  if (!list.length) continue;
  console.log(`\n== ${act === 'SAV' ? 'SAV' : 'NA'} : ${list.length} tickets`);
  console.log('  État :', tally(list, t => t.etat));
  console.log('  État par statut Connect :', tally(list, t => `${t.statut} → ${t.etat}`));
  const open = list.filter(t => t.etat !== 'clos');
  console.log('  Ouverts par étape :', tally(open, t => `${t.etape} → ${t.etat}`));
  console.log('  Ouverts par DC :', tally(open, t => t.dc));
  console.log('  Ouverts par secteur :', tally(open, t => t.secteur ?? '(aucun)'));
  console.log('  Confiance (ouverts) :', tally(open, t => t.confiance));
  console.log('  Réseau (ouverts) :', tally(open, t => t.reseau));
  console.log(`  Position GPS donnée par Connect : ${open.filter(t => t.gps).length} ouverts / ${list.filter(t => t.gps).length} au total`);
  console.log('  Motif des litiges :', tally(open.filter(t => t.etat === 'litige'), t => t.debrief || t.motifOC || t.etape).slice(0, 600));
  const dates = list.map(t => t.dateReception.replace(/^(\d\d)\/(\d\d)\/(\d{4}).*/, '$3-$2-$1')).sort();
  console.log(`  Période : ${dates[0]} → ${dates[dates.length - 1]}`);
}
