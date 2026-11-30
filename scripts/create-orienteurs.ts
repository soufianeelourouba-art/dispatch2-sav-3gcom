// Creates (or updates) the orienteur accounts listed in "Fiche de renseignements des orienteurs.xlsx"
// (sheet Feuil2): sign-in account + profile with sectors, activities (SAV / NA) and phone. Each account
// gets a default password, written to the credentials file given (never to the repository).
// The CIN is not stored. Existing accounts (same e-mail) are updated and get the default password.
// Every account must choose its own password at its first sign-in.
//   FIREBASE_ENV=test npx jiti scripts/create-orienteurs.ts <fichier.xlsx> <credentials.csv> [--apply]
// Options:
//   --na-only                      only the orienteurs following NA, and they see NA only (NA start)
//   --add-sector=<e-mail>:<secteur> one more Connect sector for an orienteur (repeatable),
//                                  e.g. --add-sector=ms.3gcom@gmail.com:Haddaouia
import { writeFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import * as XLSX from 'xlsx';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { firebaseConfig } from './admin.ts';
import type { Sector, User } from '../src/types/index.ts';

const [file, credentialsFile] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const apply = process.argv.includes('--apply');
const naOnly = process.argv.includes('--na-only');
const addSectors = new Map<string, string[]>();
for (const a of process.argv.filter(x => x.startsWith('--add-sector='))) {
  const [email, sector] = a.slice('--add-sector='.length).split(':');
  addSectors.set(email.trim().toLowerCase(), [...(addSectors.get(email.trim().toLowerCase()) ?? []), sector.trim()]);
}
if (!file || !credentialsFile) throw new Error('Usage : create-orienteurs.ts <fichier.xlsx> <credentials.csv> [--apply]');

// Sector column of the file → Connect sector names (the app's sectors carry them in connectName)
const SECTORS: Record<string, string[]> = {
  'GAR/HAY MOHAMMADI': ['Hay Mohammadi'],
  'AIN CHOUK/FIDA': ['FIDA'],
  'ANASSI': ['Anassi'],
  'CNU/CBD': ['Nations Unies/Bandoeng'],
  'AIN SEBAA': ['Ain Sebaa'],
  'ANFA': ['ANFA'],
  'MAARIF': ['Maarif'],
  'BERNOUSSI': ['Bernoussi'],
  'MOHAMMEDIA/BNIYKHLF/AIN HAROUDA CHALLALATE/LMANSORYA': ['Mohammedia'],
  'HADDAOUIA': ['Haddaouia'],
};
const cap = (s: string) => s.trim().toLowerCase().replace(/(^|[\s-])\p{L}/gu, m => m.toUpperCase());
const activitesOf = (scope: string): ('SAV' | 'NA')[] => {
  const s = scope.toUpperCase();
  return [...(s.includes('SAV') ? ['SAV' as const] : []), ...(s.includes('NA') ? ['NA' as const] : [])];
};

const wb = XLSX.readFile(file);
const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Feuil2'], { defval: '' });
const db = getFirestore();
const auth = getAuth();
const sectors = (await db.collection('sectors').get()).docs.map(d => ({ ...(d.data() as Sector), id: d.id }));

console.log(`Projet Firebase : ${firebaseConfig.projectId} — ${apply ? 'CRÉATION' : 'essai à blanc (ajoutez --apply)'}\n`);
const credentials: string[] = ['Nom;E-mail;Mot de passe par défaut;Activités;Secteurs'];
let problems = 0;
for (const r of rows) {
  const email = String(r['Adresse e-mail'] ?? '').trim().toLowerCase();
  if (!email) continue;
  const name = `${cap(String(r['Prénom']))} ${cap(String(r['Nom']))}`;
  const phone = String(r['Numéro de téléphone'] ?? '').trim();
  const fileActivites = activitesOf(String(r['Scope'] ?? ''));
  if (naOnly && !fileActivites.includes('NA')) { console.log(`IGNORÉ       ${name.padEnd(24)} ${email.padEnd(30)} (SAV seul)`); continue; }
  const activites: ('SAV' | 'NA')[] = naOnly ? ['NA'] : fileActivites;
  const sectorLabel = String(r['Secteur'] ?? '').trim().toUpperCase();
  const connectNames = SECTORS[sectorLabel] && [...SECTORS[sectorLabel], ...(addSectors.get(email) ?? [])];
  const sectorIds = (connectNames ?? []).map(n => sectors.find(s => s.connectName === n)?.id).filter((x): x is string => !!x);
  if (!connectNames || sectorIds.length !== connectNames.length || !activites.length) {
    problems++;
    console.log(`PROBLÈME  ${name} <${email}> : secteur « ${sectorLabel} » ou activité « ${r['Scope']} » non reconnu`);
    continue;
  }
  const password = `${cap(String(r['Prénom'])).split(' ')[0]}@3G${randomInt(1000, 10000)}`;
  let existing: string | null = null;
  try { existing = (await auth.getUserByEmail(email)).uid; } catch { /* new account */ }
  console.log(`${existing ? 'MISE À JOUR' : 'CRÉATION   '}  ${name.padEnd(24)} ${email.padEnd(30)} ${activites.join('+').padEnd(6)} ${connectNames.join(', ')}`);
  credentials.push([name, email, password, activites.join(' + '), connectNames.join(', ')].join(';'));
  if (!apply) continue;

  let uid = existing;
  if (uid) {
    await auth.updateUser(uid, { password, displayName: name, disabled: false });
    await auth.revokeRefreshTokens(uid);
  } else {
    uid = (await auth.createUser({ email, password, displayName: name })).uid;
  }
  const previous = (await db.collection('users').doc(uid).get()).data() as User | undefined;
  const profile: User = {
    ...(previous ?? {}),
    id: uid, username: email, email, name, role: 'DISPATCHER',
    sectorId: sectorIds[0], sectorIds, activites, phone,
    createdAt: previous?.createdAt ?? new Date().toISOString(),
    mustChangePassword: true,
  };
  await db.collection('users').doc(uid).set(profile);
}
if (apply) {
  writeFileSync(credentialsFile, '﻿' + credentials.join('\r\n'), 'utf8');
  console.log(`\nIdentifiants écrits dans ${credentialsFile}`);
}
console.log(problems ? `\n${problems} ligne(s) à corriger.` : '\nToutes les lignes sont reconnues.');
process.exit(0);
