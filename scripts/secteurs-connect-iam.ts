// For IAM: for each Connect "Secteur" label (rows), how many tickets of each true sector (columns) it holds,
// one table per activity (SAV, Production / NA). True sector = our referentiel (DC + address quartier,
// validated by the operations team). Reads the Connect exports given (old and new format), each ticket
// counted once (latest file wins).
//   npx jiti scripts/secteurs-connect-iam.ts <sortie.xlsx> <export1.xlsx> [export2.xlsx …]
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { connectWorkbookRows } from '../src/domain/connect/connectFormat.ts';
import { readConnectRows, type ConnectTicket } from '../src/domain/connect/connectTickets.ts';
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
const all = readConnectRows([...byRef.values()], ref);
const sectors = Object.entries(DC_SECTORS).flatMap(([dc, list]) => list.map(s => ({ dc, s })));
const label = (t: ConnectTicket) => (t.secteurConnect || '(vide)').trim().toUpperCase();
const day = (t: ConnectTicket) => t.dateReception.replace(/^(\d\d)\/(\d\d)\/(\d{4}).*/, '$3-$2-$1');
const fr = (d: string) => d.split('-').reverse().join('/');

function table(activite: ConnectTicket['activite'], name: string) {
  const tickets = all.filter(t => t.activite === activite && t.secteur);
  const dates = tickets.map(day).filter(Boolean).sort();
  const labels = [...new Set(tickets.map(label))];
  const lines = labels.map(l => {
    const mine = tickets.filter(t => label(t) === l);
    const counts = sectors.map(x => mine.filter(t => t.secteur === x.s).length);
    const named = labelSector(l);
    const dcs = [...new Set(sectors.filter((x, i) => counts[i] > 0).map(x => DC_LABELS[x.dc] ?? x.dc))];
    return {
      l, total: mine.length, counts,
      row: [
        l, mine.length, ...counts.map(n => n || ''),
        counts.filter(n => n > 0).length,
        named ?? 'aucun (étiquette sans secteur)',
        named ? `${Math.round((100 * mine.filter(t => t.secteur === named).length) / mine.length)} %` : '',
        dcs.join(', '),
      ],
    };
  }).sort((a, b) => b.total - a.total);
  const head1 = ['', '', ...sectors.map(x => DC_LABELS[x.dc] ?? x.dc), '', '', '', ''];
  const head2 = ['Étiquette « Secteur » dans l’export Connect', 'Tickets', ...sectors.map(x => x.s), 'Nb de vrais secteurs', 'Secteur désigné par l’étiquette', 'Dont dans ce secteur', 'DC concernées'];
  const total = ['Total', tickets.length, ...sectors.map(x => tickets.filter(t => t.secteur === x.s).length || ''), '', '', '', ''];
  const title = `${name} : tickets reçus du ${fr(dates[0])} au ${fr(dates[dates.length - 1])} (${tickets.length} tickets) — une ligne par étiquette Connect, une colonne par vrai secteur`;
  const note = 'Vrai secteur : déterminé par la DC et le quartier de l’adresse du ticket (référentiel validé par 3GCOM). Une cellule = nombre de tickets rangés sous cette étiquette (ligne) dont le vrai secteur est la colonne.';
  console.log(`\n== ${title}`);
  console.log(['Étiquette', 'Tickets', ...sectors.map(x => x.s), 'Nb', 'Désigné', '%'].join(' | '));
  for (const x of lines) console.log(x.row.slice(0, -1).join(' | '));
  const ws = XLSX.utils.aoa_to_sheet([[title], [note], [], head1, head2, ...lines.map(x => x.row), total]);
  ws['!cols'] = [{ wch: 30 }, { wch: 9 }, ...sectors.map(() => ({ wch: 13 })), { wch: 11 }, { wch: 26 }, { wch: 12 }, { wch: 26 }];
  ws['!merges'] = Object.entries(DC_SECTORS).reduce((acc, [, list]) => {
    const start = 2 + acc.col;
    acc.m.push({ s: { r: 3, c: start }, e: { r: 3, c: start + list.length - 1 } });
    acc.col += list.length;
    return acc;
  }, { m: [] as XLSX.Range[], col: 0 }).m;
  return ws;
}

/**
 * Examples IAM can check: only tickets whose true sector is certain (quartier validated by the operations
 * team, confidence "validé"), filed under a label that does not name that sector. A few per case.
 */
function examples(perCase = 5) {
  const sure = all.filter(t => t.secteur && t.confiance === 'validé' && labelSector(label(t)) !== t.secteur);
  const cases = new Map<string, ConnectTicket[]>();
  for (const t of sure) {
    const k = `${t.activite}|${label(t)}|${t.secteur}`;
    cases.set(k, [...(cases.get(k) ?? []), t]);
  }
  const rows = [...cases.values()]
    .sort((a, b) => a[0].activite.localeCompare(b[0].activite) || b.length - a.length)
    .flatMap(list => list.sort((a, b) => day(b).localeCompare(day(a))).slice(0, perCase).map(t => [
      t.activite === 'SAV' ? 'SAV' : 'Production (NA)', t.ref, fr(day(t)), t.dc, label(t), labelSector(label(t)) ?? 'aucun (étiquette sans secteur)',
      t.secteur!, `${t.commune} › ${t.quartier}`, t.adresse, list.length,
    ]));
  const head = ['Activité', 'Référence', 'Reçu le', 'Direction Commerciale', 'Étiquette « Secteur » Connect', 'Secteur désigné par l’étiquette', 'Vrai secteur', 'Quartier (validé)', 'Adresse', 'Tickets dans ce cas'];
  const note = `Uniquement des tickets dont le quartier est validé par 3GCOM (vrai secteur certain) et rangés sous une étiquette qui ne désigne pas ce secteur : ${sure.length} tickets en tout, ${perCase} exemples au plus par cas (les plus récents).`;
  console.log(`\n== Exemples : ${sure.length} tickets certains mal rangés, ${cases.size} cas, ${rows.length} exemples`);
  const ws = XLSX.utils.aoa_to_sheet([['Exemples à vérifier dans Connect'], [note], [], head, ...rows]);
  ws['!cols'] = [{ wch: 16 }, { wch: 18 }, { wch: 11 }, { wch: 18 }, { wch: 26 }, { wch: 26 }, { wch: 22 }, { wch: 40 }, { wch: 70 }, { wch: 10 }];
  return ws;
}

const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, table('SAV', 'SAV'), 'SAV');
XLSX.utils.book_append_sheet(wb, table('Production', 'Production (NA, raccordements)'), 'Production NA');
XLSX.utils.book_append_sheet(wb, examples(), 'Exemples certains');
XLSX.writeFile(wb, out);
console.log('\nFichier :', out);
