// Creates (or updates) a manager account limited to one activity ("manager NA": NA dashboard only,
// read-only, orienteur activity, NA import). Default password written to the credentials file given
// (never to the repository); the manager must choose his own at the first sign-in.
//   FIREBASE_ENV=test npx jiti scripts/create-manager.ts <e-mail> <nom> <NA|SAV> <credentials.csv> [--apply]
//   (without FIREBASE_ENV: production)
import { writeFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { firebaseConfig } from './admin.ts';
import type { User } from '../src/types/index.ts';

const [rawEmail, name, activite, credentialsFile] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const apply = process.argv.includes('--apply');
if (!rawEmail || !name || (activite !== 'NA' && activite !== 'SAV') || !credentialsFile) {
  throw new Error('Usage : create-manager.ts <e-mail> <nom> <NA|SAV> <credentials.csv> [--apply]');
}
const email = rawEmail.trim().toLowerCase();
const auth = getAuth();
const db = getFirestore();
let existing: string | null = null;
try { existing = (await auth.getUserByEmail(email)).uid; } catch { /* new account */ }
const password = `${name.split(' ')[0]}@3G${randomInt(1000, 10000)}`;
console.log(`Projet Firebase : ${firebaseConfig.projectId} — ${apply ? 'CRÉATION' : 'essai à blanc (ajoutez --apply)'}`);
console.log(`${existing ? 'MISE À JOUR' : 'CRÉATION'}  Manager ${activite} ${name} <${email}>`);
if (apply) {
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
    id: uid, username: email, email, name, role: 'MANAGER', sectorIds: [], activites: [activite],
    createdAt: previous?.createdAt ?? new Date().toISOString(),
    mustChangePassword: true,
  };
  await db.collection('users').doc(uid).set(profile);
  writeFileSync(credentialsFile, '﻿' + ['Nom;E-mail;Mot de passe par défaut;Rôle', [name, email, password, `Manager ${activite}`].join(';')].join('\r\n'), 'utf8');
  console.log(`Identifiants écrits dans ${credentialsFile}`);
}
process.exit(0);
