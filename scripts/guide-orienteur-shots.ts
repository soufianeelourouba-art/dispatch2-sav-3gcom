// Screenshots of the orienteur guide (NA), taken on the LOCAL dev server (test project) with a temporary
// "Orienteur Démo" account (NA only, Haddaouia) and a demo team; the buttons to use are framed in red and
// numbered. Every follow-up touched is restored, the temporary account and team are removed at the end.
//   FIREBASE_ENV=test npx jiti scripts/guide-orienteur-shots.ts <dossier> [http://localhost:3001]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { chromium, type Locator, type Page } from 'playwright-core';
import { firebaseConfig } from './admin.ts';

const [outDir, base = 'http://localhost:3001'] = process.argv.slice(2);
if (!outDir) throw new Error('Usage : guide-orienteur-shots.ts <dossier> [url]');
if (firebaseConfig.projectId !== 'gcom-dispatch-sav-test') throw new Error('Captures sur le projet de test uniquement (FIREBASE_ENV=test).');
mkdirSync(outDir, { recursive: true });
const auth = getAuth(), db = getFirestore();

const email = 'orienteur.demo@example.invalid';
const password = 'Demo-2026x';
const had = (await db.collection('sectors').where('connectName', '==', 'Haddaouia').get()).docs[0];
await auth.getUserByEmail(email).then(u => auth.deleteUser(u.uid)).catch(() => {});
const { uid } = await auth.createUser({ email, password });
await db.doc(`users/${uid}`).set({ id: uid, email, username: email, name: 'Orienteur Démo', role: 'DISPATCHER', sectorIds: [had.id], sectorId: had.id, activites: ['NA'], mustChangePassword: true });
const team = db.collection('technicians').doc();
await team.set({ id: team.id, fullName: 'Équipe Démo (Karim)', normalizedName: 'equipe demo karim', phone: '0600000000', sectorId: had.id, sectorIds: [had.id], zoneIds: [], isActive: true, activite: 'NA', naCompetences: ['cablage', 'realisable'], createdAt: new Date().toISOString() });

const saved = new Map<string, any>();
const keep = async (ref: string) => {
  if (saved.has(ref)) return;
  const s = await db.collection('naFollowUps').doc(ref).get();
  saved.set(ref, s.exists ? s.data() : null);
};

/** Red frame + number over an element (fixed position, removed by clear()). */
async function mark(page: Page, loc: Locator, n: number, below = false) {
  await loc.first().scrollIntoViewIfNeeded().catch(() => {});
  const box = await loc.first().boundingBox();
  if (!box) throw new Error(`Élément introuvable pour le repère ${n}`);
  await page.evaluate(({ box, n, below }) => {
    const f = document.createElement('div');
    f.className = 'guide-mark';
    Object.assign(f.style, { position: 'fixed', left: `${box.x - 5}px`, top: `${box.y - 5}px`, width: `${box.width + 10}px`, height: `${box.height + 10}px`, border: '3px solid #e11d48', borderRadius: '10px', zIndex: '99999', pointerEvents: 'none', boxShadow: '0 0 0 3px rgba(225,29,72,.18)' });
    const b = document.createElement('div');
    b.className = 'guide-mark';
    b.textContent = String(n);
    Object.assign(b.style, { position: 'fixed', left: `${box.x + box.width - 6}px`, top: below ? `${box.y + box.height - 6}px` : `${box.y - 20}px`, width: '26px', height: '26px', borderRadius: '13px', background: '#e11d48', color: '#fff', font: 'bold 14px sans-serif', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: '100000', pointerEvents: 'none' });
    document.body.append(f, b);
  }, { box, n, below });
}
const clear = (page: Page) => page.evaluate(() => document.querySelectorAll('.guide-mark').forEach(e => e.remove()));
const shot = async (page: Page, name: string, target?: Locator) => {
  await page.waitForTimeout(250);
  if (target) await target.screenshot({ path: join(outDir, `${name}.png`) });
  else await page.screenshot({ path: join(outDir, `${name}.png`) });
  await clear(page);
  console.log('capture', name);
};

const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 }, deviceScaleFactor: 1.5 });
  page.on('pageerror', e => console.log('Erreur page :', e.message));
  const drawer = page.locator('div.max-w-xl.h-full');

  // 1. Sign in
  await page.goto(base);
  await page.getByPlaceholder('prenom.nom@3gcom.ma').fill(email);
  await page.getByPlaceholder('••••••••').fill(password);
  await mark(page, page.getByPlaceholder('prenom.nom@3gcom.ma'), 1);
  await mark(page, page.getByPlaceholder('••••••••'), 2);
  await mark(page, page.getByRole('button', { name: 'Se connecter' }), 3);
  await shot(page, '01-connexion');
  await page.getByRole('button', { name: 'Se connecter' }).click();

  // 2. First sign-in: own password
  await page.getByText('Bienvenue Orienteur Démo').waitFor({ timeout: 30000 });
  const pw = page.locator('input[type=password]');
  await pw.nth(0).fill('MonMotDePasse26');
  await pw.nth(1).fill('MonMotDePasse26');
  await mark(page, pw.nth(0), 1);
  await mark(page, pw.nth(1), 2);
  await mark(page, page.getByRole('button', { name: 'Enregistrer mon mot de passe' }), 3);
  await shot(page, '02-premier-mot-de-passe');
  await page.getByRole('button', { name: 'Enregistrer mon mot de passe' }).click();
  await page.locator('header').waitFor({ timeout: 30000 });
  const nav = page.getByRole('navigation', { name: 'Navigation principale' });

  // 3. Teams
  await nav.getByRole('button', { name: /Mes équipes NA/ }).click();
  await page.getByText('Ajouter un technicien').first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(800);
  await mark(page, nav.getByRole('button', { name: /Mes équipes NA/ }), 1);
  await mark(page, page.getByText('Ajouter un technicien').first(), 2);
  await shot(page, '03-mes-equipes');
  await page.getByText('Ajouter un technicien').first().click();
  await page.getByPlaceholder('ex: Khalid Bennani').fill('Youssef Amrani');
  await page.getByPlaceholder('ex: +212 661 234567').fill('0661 23 45 67');
  await page.getByRole('button', { name: 'NA (nouveaux raccordements)' }).click().catch(() => {});
  for (const c of await page.locator('form input[type=checkbox]').all()) if (!(await c.isChecked())) await c.check().catch(() => {});
  await mark(page, page.getByPlaceholder('ex: Khalid Bennani'), 1);
  await mark(page, page.getByPlaceholder('ex: +212 661 234567'), 2);
  await mark(page, page.getByText('Compétences :').locator('..'), 3);
  const submit = page.locator('form button[type=submit]').last();
  await mark(page, submit, 4);
  await shot(page, '04-nouvelle-equipe');

  // 4. NA dashboard
  await nav.getByRole('button', { name: 'Tableau de bord NA', exact: true }).click();
  const list = page.locator('#na-liste');
  await list.waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  await mark(page, page.getByRole('button', { name: /NA en instance Connect/ }), 1);
  await mark(page, page.getByRole('button', { name: /Non affectés/ }), 2);
  await mark(page, page.getByRole('button', { name: /Points bloquants/ }), 3);
  await mark(page, page.getByRole('button', { name: /Litiges NA/ }), 4);
  await shot(page, '05-tableau-de-bord');

  await list.getByRole('button', { name: 'Instance', exact: true }).click();
  await page.waitForTimeout(500);
  await list.scrollIntoViewIfNeeded();
  // The list header just below the page header (sticky), so the filters are visible
  await page.evaluate(() => { const el = document.getElementById('na-liste'); if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 110 }); });
  await page.waitForTimeout(300);
  await mark(page, list.getByRole('button', { name: 'Instance', exact: true }), 1);
  await mark(page, list.getByPlaceholder('Réf, adresse, équipe, motif…'), 2);
  await mark(page, list.getByRole('button', { name: 'Exporter' }), 3);
  await mark(page, list.locator('th', { hasText: 'En attente depuis' }), 4, true);
  await mark(page, list.locator('tbody tr').first().getByText('Suivre'), 5, true);
  await shot(page, '06-liste-tickets');

  // 5. A ticket: teams, RDV, tirage, raccordement
  const rows = list.locator('tbody tr');
  const refA = (await rows.nth(0).locator('td').first().textContent())!.trim();
  const refB = (await rows.nth(1).locator('td').first().textContent())!.trim();
  await keep(refA); await keep(refB);
  await rows.nth(0).click();
  await drawer.waitFor();
  await page.waitForTimeout(500);
  await drawer.getByRole('button', { name: /Équipe Démo/ }).first().click();
  await mark(page, drawer.getByText('En attente depuis'), 1);
  await mark(page, drawer.getByRole('button', { name: /Équipe Démo/ }).first(), 2);
  await mark(page, drawer.getByRole('button', { name: 'Enregistrer et continuer' }), 3);
  await shot(page, '07-affecter-equipe', drawer);
  await drawer.getByRole('button', { name: 'Enregistrer et continuer' }).click();
  await drawer.locator('input[type=datetime-local]').waitFor();
  const d = new Date(Date.now() + 86_400_000);
  await drawer.locator('input[type=datetime-local]').fill(`${d.toISOString().slice(0, 10)}T10:00`);
  await drawer.getByPlaceholder(/Commentaire \(client joint/).fill('Client joint, RDV demain 10 h');
  await mark(page, drawer.locator('input[type=datetime-local]'), 1);
  await mark(page, drawer.getByPlaceholder(/Commentaire \(client joint/), 2);
  await mark(page, drawer.getByRole('button', { name: /Valider « RDV planifié »/ }), 3);
  await mark(page, drawer.getByText('Passer cette étape'), 4, true);
  await shot(page, '08-rdv', drawer);
  await drawer.getByRole('button', { name: /Valider « RDV planifié »/ }).click();
  await drawer.getByRole('button', { name: /Valider « Tirage câble »/ }).waitFor();
  await drawer.getByPlaceholder(/mètres tirés/).fill('Tirage 80 m en façade');
  await drawer.getByRole('button', { name: /Valider « Tirage câble »/ }).click();
  await drawer.getByRole('button', { name: /Valider « Raccordement »/ }).waitFor();
  await drawer.getByPlaceholder(/soudure/).fill('Soudure et test OK');
  await mark(page, drawer.getByRole('button', { name: /Valider « Raccordement »/ }), 1);
  await shot(page, '09-tirage-raccordement', drawer);
  await drawer.getByRole('button', { name: /Valider « Raccordement »/ }).click();

  // 6. NF (sortie PCO)
  await drawer.getByText(/Étape 1 \//).waitFor();
  await drawer.getByRole('button', { name: /Sortie PCO/ }).first().click();
  await mark(page, drawer.getByRole('button', { name: /Sortie PCO/ }).first(), 1);
  await mark(page, drawer.getByRole('button', { name: /Réalisable/ }).first(), 2);
  await mark(page, drawer.getByRole('button', { name: 'Suivant' }), 3);
  await shot(page, '10-nf-type', drawer);
  await drawer.getByRole('button', { name: 'Suivant' }).click();
  const pcoInput = drawer.getByPlaceholder('ex. AS 422');
  await pcoInput.fill('AS 422');
  const sroInput = drawer.locator('label', { hasText: 'SRO' }).locator('input');
  if (!(await sroInput.inputValue())) await sroInput.fill('OCHA2F3-ZO-SP01');
  await drawer.getByRole('button', { name: 'Suivant' }).click();
  await drawer.getByRole('button', { name: '16 FO', exact: true }).click();
  await drawer.getByRole('button', { name: 'Façade', exact: true }).click();
  await drawer.getByRole('button', { name: 'Longueur directe' }).click();
  await drawer.locator('label', { hasText: 'Mètres posés' }).locator('input').fill('80');
  await mark(page, drawer.getByRole('button', { name: '16 FO', exact: true }), 1);
  await mark(page, drawer.getByRole('button', { name: 'Façade', exact: true }), 2);
  await mark(page, drawer.locator('label', { hasText: 'Mètres posés' }).locator('input'), 3);
  await mark(page, drawer.getByRole('button', { name: 'Ajouter ce câble' }), 4);
  await shot(page, '11-nf-cable', drawer);
  await drawer.getByRole('button', { name: 'Ajouter ce câble' }).click();
  await drawer.getByRole('button', { name: 'Suivant' }).click();
  await page.waitForTimeout(300);
  await shot(page, '12-nf-equipements', drawer);
  for (let i = 0; i < 4 && !(await drawer.getByRole('button', { name: 'Valider le NF' }).isVisible()); i++) {
    await drawer.getByRole('button', { name: 'Suivant' }).click();
  }
  await mark(page, drawer.getByRole('button', { name: 'Valider le NF' }), 1);
  await shot(page, '13-nf-recap', drawer);
  await drawer.getByRole('button', { name: 'Valider le NF' }).click();
  await drawer.getByText('NF enregistré.').waitFor();
  await page.keyboard.press('Escape').catch(() => {});
  await drawer.getByRole('button', { name: 'Fermer' }).first().click();

  // 7. Blocking point and wrong sector
  await list.getByRole('button', { name: 'Instance', exact: true }).click();
  await list.getByPlaceholder('Réf, adresse, équipe, motif…').fill(refB);
  await page.waitForTimeout(400);
  await list.locator('tbody tr').first().click();
  await drawer.waitFor();
  await mark(page, drawer.getByRole('button', { name: 'Signaler un blocage / mauvais secteur' }), 1);
  await shot(page, '14-signaler', drawer);
  await drawer.getByRole('button', { name: 'Signaler un blocage / mauvais secteur' }).click();
  await drawer.getByRole('button', { name: 'Litige technique', exact: true }).click();
  await drawer.getByRole('button', { name: 'Problème GC (génie civil)' }).click();
  await drawer.getByPlaceholder(/Commentaire \(détails/).fill('Chambre cassée devant l’immeuble');
  await mark(page, drawer.getByRole('button', { name: 'Litige technique', exact: true }), 1);
  await mark(page, drawer.getByRole('button', { name: 'Problème GC (génie civil)' }), 2);
  await mark(page, drawer.getByPlaceholder(/Commentaire \(détails/), 3);
  await mark(page, drawer.getByRole('button', { name: 'Enregistrer le blocage' }), 4);
  await shot(page, '15-blocage-technique', drawer);
  await drawer.getByRole('button', { name: 'Litige commercial', exact: true }).click();
  await mark(page, drawer.getByRole('button', { name: 'Litige commercial', exact: true }), 1);
  await mark(page, drawer.getByRole('button', { name: 'Hors KMZ (zone non couverte)' }), 2);
  await mark(page, drawer.getByRole('button', { name: 'Client injoignable' }), 3);
  await shot(page, '16-blocage-commercial', drawer);
  await drawer.getByRole('button', { name: 'Litige technique', exact: true }).click();
  await drawer.getByRole('button', { name: 'Problème GC (génie civil)' }).click();
  await drawer.getByPlaceholder(/Commentaire \(détails/).fill('Chambre cassée devant l’immeuble');
  await drawer.getByRole('button', { name: 'Enregistrer le blocage' }).click();
  await drawer.getByText('Point bloquant enregistré.').waitFor();
  await mark(page, drawer.getByRole('button', { name: 'Blocage levé' }), 1);
  await mark(page, drawer.getByRole('button', { name: 'Modifier' }), 2);
  await shot(page, '17-blocage-enregistre', drawer);
  await drawer.getByRole('button', { name: 'Modifier' }).click();
  await drawer.getByRole('button', { name: 'Pas dans mon secteur', exact: true }).click();
  await drawer.getByRole('button', { name: 'Hay Mohammadi', exact: true }).click();
  await mark(page, drawer.getByRole('button', { name: 'Pas dans mon secteur', exact: true }), 1);
  await mark(page, drawer.getByRole('button', { name: 'Hay Mohammadi', exact: true }), 2);
  await mark(page, drawer.getByRole('button', { name: /Envoyer au secteur/ }), 3);
  await shot(page, '18-mauvais-secteur', drawer);
  await drawer.getByRole('button', { name: 'Fermer' }).first().click();
  await list.getByPlaceholder('Réf, adresse, équipe, motif…').fill('');

  // 8. Litige
  await list.getByRole('button', { name: 'Litiges', exact: true }).click();
  await page.waitForTimeout(400);
  const refL = (await list.locator('tbody tr').first().locator('td').first().textContent())!.trim();
  await keep(refL);
  await list.locator('tbody tr').first().click();
  await drawer.waitFor();
  await drawer.getByRole('button', { name: 'Recyclage demandé à IAM' }).click();
  await drawer.getByPlaceholder(/Commentaire obligatoire/).fill('Appel IAM, demande de recyclage n° 12345');
  await mark(page, drawer.getByText(/Motif IAM/), 1);
  await mark(page, drawer.getByRole('button', { name: 'Recyclage demandé à IAM' }), 2);
  await mark(page, drawer.getByPlaceholder(/Commentaire obligatoire/), 3);
  await mark(page, drawer.getByRole('button', { name: 'Enregistrer l’action' }), 4);
  await shot(page, '19-litige', drawer);
  await drawer.getByRole('button', { name: 'Fermer' }).first().click();

  // 9. Eligibility
  await page.getByRole('button', { name: 'Éligibilité', exact: true }).click();
  await page.waitForTimeout(1500);
  await mark(page, page.getByRole('button', { name: 'Éligibilité', exact: true }), 1);
  await shot(page, '20-eligibilite');
  await page.evaluate(() => window.scrollTo({ top: 0 }));
  await page.getByRole('button', { name: 'Tableau de bord', exact: true }).click();

  // 10. Change password
  await page.getByRole('button', { name: 'Changer mon mot de passe' }).click();
  await page.waitForTimeout(400);
  await shot(page, '21-changer-mot-de-passe');
  await page.getByRole('button', { name: 'Fermer' }).last().click().catch(() => {});
} finally {
  await browser.close();
  for (const [ref, data] of saved) {
    if (data) await db.collection('naFollowUps').doc(ref).set(data); else await db.collection('naFollowUps').doc(ref).delete();
  }
  await team.delete();
  await db.doc(`users/${uid}`).delete();
  await auth.deleteUser(uid).catch(() => {});
  console.log(`Remis en état : ${saved.size} ticket(s), compte et équipe de démonstration supprimés.`);
}
process.exit(0);
