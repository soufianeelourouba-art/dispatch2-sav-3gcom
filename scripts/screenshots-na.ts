// Screens of the "Tableau de bord NA" on the LOCAL dev server (test project), manager account (read-only).
//   npx jiti scripts/screenshots-na.ts <output-dir> <base-url> <email> <password>
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const [outDir, baseUrl, email, password] = process.argv.slice(2);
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
await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Tableau de bord NA', exact: true }).click();
await page.getByText('Avancement par équipe').waitFor({ timeout: 60000 });
await page.waitForTimeout(1000);
await page.screenshot({ path: join(outDir, '1-na-dashboard.png') });
await page.getByText('Avancement par équipe').scrollIntoViewIfNeeded();
await page.waitForTimeout(300);
await page.screenshot({ path: join(outDir, '2-na-equipes-orienteurs.png') });
await page.getByRole('button', { name: /litige\(s\) NA à traiter/ }).click().catch(() => {});
await page.waitForTimeout(800);
await page.getByText('Voir', { exact: true }).first().click();
await page.waitForTimeout(1000);
await page.screenshot({ path: join(outDir, '3-na-fiche-lecture-seule.png') });
await page.keyboard.press('Escape');
await page.getByRole('button', { name: 'Fermer' }).first().click().catch(() => {});
await page.getByRole('button', { name: 'Éligibilité', exact: true }).click();
await page.getByText('Vérifier une adresse').waitFor({ timeout: 30000 });
await page.waitForTimeout(800);
await page.screenshot({ path: join(outDir, '4-na-eligibilite.png') });
await browser.close();
console.log(errors.length ? `Erreurs navigateur :\n- ${[...new Set(errors)].join('\n- ')}` : 'Aucune erreur navigateur.');
