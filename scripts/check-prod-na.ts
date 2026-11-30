// Checks the live production site after the NA start, with temporary accounts removed at the end:
// first sign-in password, NA dashboard, no SAV for NA accounts, eligibility (KMZ layer + geocoder).
//   npx jiti scripts/check-prod-na.ts [https://dispatch2-sav-3gcom.vercel.app]
import { randomBytes } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { chromium } from 'playwright-core';
import { firebaseConfig } from './admin.ts';

const base = process.argv[2] ?? 'https://dispatch2-sav-3gcom.vercel.app';
if (firebaseConfig.projectId !== 'gcom-dispatch-sav') throw new Error('Vérification de la production uniquement.');
const auth = getAuth(), db = getFirestore();
let failures = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? 'OK ' : 'ÉCHEC'}  ${label}${ok ? '' : ` → ${JSON.stringify(detail)?.slice(0, 300)}`}`);
};
const signIn = async (email: string, password: string) => (await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${firebaseConfig.apiKey}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
})).json()) as { idToken?: string };
const uids: string[] = [];
async function temp(profile: Record<string, unknown>) {
  const email = `verif-${randomBytes(5).toString('hex')}@example.invalid`;
  const password = `Verif-${randomBytes(6).toString('hex')}1`;
  const { uid } = await auth.createUser({ email, password });
  uids.push(uid);
  await db.doc(`users/${uid}`).set({ id: uid, email, username: email, ...profile });
  return { email, password, h: { Authorization: `Bearer ${(await signIn(email, password)).idToken}` } };
}
const api = async (path: string, h: Record<string, string>, body?: unknown) => {
  const r = await fetch(`${base}${path}`, body ? { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { headers: h });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};

try {
  const nubd = (await db.collection('sectors').where('connectName', '==', 'Nations Unies/Bandoeng').get()).docs[0];
  check('10 secteurs reliés à Connect', (await db.collection('sectors').get()).docs.filter(d => d.data().connectName).length === 10);
  check('Tickets remis à zéro', (await db.collection('tickets').count().get()).data().count === 0);
  const orienteur = await temp({ name: 'Vérification Orienteur', role: 'DISPATCHER', sectorIds: [nubd.id], sectorId: nubd.id, activites: ['NA'], mustChangePassword: true });
  const manager = await temp({ name: 'Vérification Manager NA', role: 'MANAGER', sectorIds: [], activites: ['NA'] });

  const na = await api('/api/na', orienteur.h);
  check(`Tableau de bord NA en ligne (${na.body?.rows?.length ?? '?'} tickets, aucun import pour l’instant)`, na.status === 200 && Array.isArray(na.body?.rows), na);
  check('Orienteur NA : SAV refusé', (await api('/api/connect', orienteur.h)).status === 403);
  check('Manager NA : SAV refusé', (await api('/api/connect', manager.h)).status === 403);
  check('Manager NA : tableau de bord NA', (await api('/api/na', manager.h)).body?.isManager === true);
  const el = await api('/api/eligibility', orienteur.h);
  check(`Éligibilité : couche KMZ validée présente, géocodage configuré (${el.body?.geocoder})`, el.status === 200 && el.body.layers?.some((l: any) => l.status === 'validee') && !!el.body.geocoder, el.body && { layers: el.body.layers?.length, geocoder: el.body.geocoder });

  // First sign-in in the browser: forced password, then the NA dashboard only
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base);
    await page.getByPlaceholder('prenom.nom@3gcom.ma').fill(orienteur.email);
    await page.getByPlaceholder('••••••••').fill(orienteur.password);
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await page.getByText('Bienvenue Vérification Orienteur').waitFor({ timeout: 30000 });
    check('Première connexion : choix du mot de passe obligatoire', true);
    const fields = page.locator('input[type=password]');
    await fields.nth(0).fill('Verification42');
    await fields.nth(1).fill('Verification42');
    await page.getByRole('button', { name: 'Enregistrer mon mot de passe' }).click();
    await page.locator('header').waitFor({ timeout: 30000 });
    const menu = (await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button').allTextContents()).map(t => t.trim());
    check(`Menu de l’orienteur NA : ${menu.join(' | ')}`, menu.some(m => m.startsWith('Tableau de bord NA')) && !menu.some(m => /Dispatch|Prestations|SAV/.test(m)), menu);
    check('Nouveau mot de passe actif', !!(await signIn(orienteur.email, 'Verification42')).idToken);
    check('Aucune erreur dans la page', errors.length === 0, errors);
  } finally {
    await browser.close();
  }
} finally {
  for (const uid of uids) {
    await db.doc(`users/${uid}`).delete();
    await auth.deleteUser(uid).catch(() => {});
  }
}
console.log(failures === 0 ? 'Production NA : tout fonctionne.' : `${failures} vérification(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
