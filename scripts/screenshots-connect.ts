// Screens of "Suivi Connect" on the LOCAL dev server (test project), for a visual check.
//   npx jiti scripts/screenshots-connect.ts <output-dir> <base-url> <email> <password>
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const [outDir, baseUrl, email, password] = process.argv.slice(2);
if (!password) throw new Error('Usage : screenshots-connect.ts <dossier> <url locale> <email> <mot de passe>');
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors: string[] = [];
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(baseUrl);
await page.getByPlaceholder('prenom.nom@3gcom.ma').fill(email);
await page.getByPlaceholder('••••••••').fill(password);
await page.getByRole('button', { name: 'Se connecter' }).click();
await page.locator('header').waitFor({ timeout: 30000 });
await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Tableau de bord SAV', exact: true }).click();
await page.getByText('Où en sont les tickets Connect').waitFor({ timeout: 60000 }).catch(() => {});
await page.waitForTimeout(1000);
await page.screenshot({ path: join(outDir, '0-pilotage.png'), fullPage: true });
await page.getByRole('button', { name: /Hors SLA 24 h, non dispatchés/ }).click();
await page.waitForTimeout(1200);
await page.screenshot({ path: join(outDir, '0b-pilotage-liste.png') });
await page.getByRole('button', { name: 'Volumes et carte', exact: true }).click();
await page.getByText('Toutes les DC').first().waitFor({ timeout: 60000 }).catch(() => {});
await page.waitForTimeout(2500);
await page.screenshot({ path: join(outDir, '1-dashboard.png') });

const firstDc = page.getByRole('button', { name: /Aïn Chok El Fida/ }).first();
if (await firstDc.isVisible().catch(() => false)) {
  await firstDc.click();
  await page.waitForTimeout(2000);
  await page.screenshot({ path: join(outDir, '2-dc-secteurs.png') });
  await page.getByRole('button', { name: 'Réaffecter' }).first().click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(outDir, '3-reaffecter.png') });
  await page.getByRole('button', { name: 'Fermer', exact: true }).last().click();
}
await page.getByRole('button', { name: /^Rapprochement/ }).click();
await page.waitForTimeout(800);
await page.screenshot({ path: join(outDir, '4-rapprochement.png'), fullPage: true });
await page.getByRole('button', { name: /^Éligibilité/ }).click();
await page.getByText('Couches KMZ').waitFor({ timeout: 30000 }).catch(() => {});
await page.getByPlaceholder(/CASA ANFA/).fill('CASA EL FIDA DERB SOLTANE ,CASABLANCA BOUCHENTOUF ,Hay Smara ,Rue 7 ,Numéro 26');
await page.getByRole('button', { name: 'Vérifier', exact: true }).click();
await page.getByText(/Dans KMZ|Hors KMZ|introuvable/).first().waitFor({ timeout: 60000 }).catch(() => {});
await page.screenshot({ path: join(outDir, '5-eligibilite.png'), fullPage: true });
await browser.close();
console.log(errors.length ? `Erreurs navigateur :\n- ${[...new Set(errors)].join('\n- ')}` : 'Aucune erreur navigateur.');
