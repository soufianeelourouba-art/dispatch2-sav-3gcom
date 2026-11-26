// Control figures of the "Suivi Connect" port (integration-kit/SPEC.md §5): the export of the
// 1st to the 20/11/2026 must give exactly the prototype's counters, without any correction.
//   npx jiti scripts/check-connect.ts <export Connect.xlsx> [referentiel.json]
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { missingConnectColumns, readConnectRows, type ConnectTicket } from '../src/domain/connect/connectTickets.ts';
import { DC_SECTORS, fold, type Referentiel } from '../src/domain/connect/sectorRules.ts';

const [file, refFile = 'integration-kit/reference/suivi-secteurs/public/referentiel.json'] = process.argv.slice(2);
if (!file) {
  console.error('Usage : npx jiti scripts/check-connect.ts <export Connect.xlsx> [referentiel.json]');
  process.exit(1);
}

const ref = JSON.parse(readFileSync(refFile, 'utf8')) as Referentiel;
const wb = XLSX.read(readFileSync(file), { cellDates: false });
const rows = XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false });
const missing = missingConnectColumns(rows.length ? Object.keys(rows[0]) : []);
if (missing.length) throw new Error(`Colonnes manquantes : ${missing.join(', ')}`);
const tickets = readConnectRows(rows, ref);

const count = (list: ConnectTicket[], pred: (t: ConnectTicket) => boolean) => list.filter(pred).length;
const inZone = tickets.filter(t => !t.horsZone);
const sav = inZone.filter(t => t.activite === 'SAV');
const ofDc = (list: ConnectTicket[], dc: string) => list.filter(t => fold(t.dc) === dc);

const conf = (c: string) => count(inZone, t => t.confiance === c);
const dcLine = (dc: string) => {
  const list = ofDc(inZone, dc);
  return `${list.length} (${count(list, t => t.activite === 'Production')} / ${count(list, t => t.activite === 'SAV')})`;
};
const savEnCours = sav.filter(t => t.etat === 'en cours');

const checks: [string, string, string][] = [
  ['Total des tickets', '5457', String(tickets.length)],
  ['DC Aïn Chok El Fida (Production / SAV)', '2138 (355 / 1783)', dcLine('AIN CHOK EL FIDA')],
  ['DC Anfa', '949 (366 / 583)', dcLine('ANFA')],
  ['DC Aïn Sebaâ', '2370 (1085 / 1285)', dcLine('AIN SEBAA')],
  ['Confiance', 'validé 1691, sûr 3637, probable 81, à vérifier 42, non classé 6',
    `validé ${conf('validé')}, sûr ${conf('sûr')}, probable ${conf('probable')}, à vérifier ${conf('à vérifier')}, non classé ${conf('non classé') + conf('hors périmètre')}`],
  ['Tickets avec écart Connect', '110', String(count(inZone, t => t.ecart))],
  // SAV states: SPEC.md §5 gave 278 / 236 / 3137, 196 / 30 / 52 and 122 / 74. Manager's decision of
  // 2026-11-26: a SAV ticket whose intervention is "Clôturée" in Connect is closed (319 tickets here).
  ['SAV (en cours / litige / clos / tous)', '188 / 7 / 3456 / 3651',
    `${savEnCours.length} / ${count(sav, t => t.etat === 'litige')} / ${count(sav, t => t.etat === 'clos')} / ${sav.length}`],
  ['SAV en cours par DC (Aïn Chok / Anfa / Aïn Sebaâ)', '116 / 24 / 48',
    Object.keys(DC_SECTORS).map(dc => ofDc(savEnCours, dc).length).join(' / ')],
  ['SAV en cours Aïn Chok El Fida (FIDA / Haddaouia)', '62 / 54',
    DC_SECTORS['AIN CHOK EL FIDA'].map(s => count(ofDc(savEnCours, 'AIN CHOK EL FIDA'), t => t.secteur === s)).join(' / ')],
];

let failures = 0;
for (const [label, expected, actual] of checks) {
  const ok = expected === actual;
  if (!ok) failures++;
  console.log(`${ok ? 'OK ' : 'ÉCHEC'}  ${label} : ${actual}${ok ? '' : `   (attendu : ${expected})`}`);
}
console.log(failures === 0 ? '\nPortage conforme : tous les chiffres de contrôle sont identiques.' : `\n${failures} chiffre(s) différent(s).`);
process.exit(failures === 0 ? 0 : 1);
