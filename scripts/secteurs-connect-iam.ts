// For IAM: under which Connect "Secteur" label the SAV tickets of each true sector appear.
// True sector = our referentiel (DC + address quartier, validated by the operations team).
// Reads the Connect exports given (old and new format), each ticket counted once (latest file wins).
//   npx jiti scripts/secteurs-connect-iam.ts <sortie.xlsx> <export1.xlsx> [export2.xlsx …]
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { connectWorkbookRows } from '../src/domain/connect/connectFormat.ts';
import { readConnectRows } from '../src/domain/connect/connectTickets.ts';
import { DC_LABELS, DC_SECTORS, labelSector, type Referentiel } from '../src/domain/connect/sectorRules.ts';

const [out, ...files] = process.argv.slice(2);
if (!out || !files.length) throw new Error('Usage : secteurs-connect-iam.ts <sortie.xlsx> <export.xlsx>…');
const ref = JSON.parse(readFileSync('integration-kit/reference/suivi-secteurs/public/referentiel.json', 'utf8')) as Referentiel;

const byRef = new Map<string, Record<string, string>>();
for (const f of files) {
  const wb = XLSX.read(readFileSync(f), { cellDates: false });
  for (const r of connectWorkbookRows(wb.SheetNames.map(n => XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets[n], { defval: '', raw: false })))) {
    if (r['Réf commande']) byRef.set(String(r['Réf commande']).trim(), r);
  }
}
const tickets = readConnectRows([...byRef.values()], ref).filter(t => t.activite === 'SAV');
const dates = tickets.map(t => t.dateReception.replace(/^(\d\d)\/(\d\d)\/(\d{4}).*/, '$3-$2-$1')).filter(Boolean).sort();
const classified = tickets.filter(t => t.secteur);
const labels = [...new Set(classified.map(t => (t.secteurConnect || '(vide)').trim().toUpperCase()))]
  .sort((a, b) => classified.filter(t => (t.secteurConnect || '(vide)').trim().toUpperCase() === b).length - classified.filter(t => (t.secteurConnect || '(vide)').trim().toUpperCase() === a).length);

const rows: (string | number)[][] = [];
const head = ['DC', 'Vrai secteur', 'Tickets SAV', ...labels, 'Étiquettes différentes', 'Bien rangés (%)'];
for (const [dc, sectors] of Object.entries(DC_SECTORS)) {
  for (const s of sectors) {
    const mine = classified.filter(t => t.secteur === s);
    if (!mine.length) continue;
    const counts = labels.map(l => mine.filter(t => (t.secteurConnect || '(vide)').trim().toUpperCase() === l).length);
    // Well filed: the Connect label names this very sector (MAINTENANCE <secteur>, AIN HARROUDA = Mohammedia…)
    const good = mine.filter(t => labelSector(t.secteurConnect) === s).length;
    rows.push([DC_LABELS[dc] ?? dc, s, mine.length, ...counts.map(n => n || ''), counts.filter(n => n > 0).length, Math.round((100 * good) / mine.length)]);
  }
}
console.log(`${tickets.length} tickets SAV (${dates[0]} → ${dates[dates.length - 1]}), ${classified.length} avec un vrai secteur`);
console.log(head.join(' | '));
for (const r of rows) console.log(r.join(' | '));

const title = [`Tickets SAV par vrai secteur et par étiquette « Secteur » de l’export Connect — reçus du ${dates[0].split('-').reverse().join('/')} au ${dates[dates.length - 1].split('-').reverse().join('/')} (${classified.length} tickets)`];
const note = ['Vrai secteur : déterminé par la DC et le quartier de l’adresse du ticket (référentiel validé par 3GCOM). Une cellule = nombre de tickets du vrai secteur (ligne) rangés sous cette étiquette Connect (colonne).'];
const ws = XLSX.utils.aoa_to_sheet([title, note, [], head, ...rows]);
ws['!cols'] = [{ wch: 18 }, { wch: 24 }, { wch: 11 }, ...labels.map(() => ({ wch: 16 })), { wch: 12 }, { wch: 12 }];
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, ws, 'Secteurs SAV');
XLSX.writeFile(wb, out);
console.log('Fichier :', out);
