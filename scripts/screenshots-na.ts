// Screens of "Suivi NA" on the LOCAL dev server (test project), for a visual check.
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
await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('button', { name: 'Suivi NA', exact: true }).click();
await page.getByText('Instance Connect — avancement saisi').waitFor({ timeout: 60000 });
await page.waitForTimeout(800);
await page.screenshot({ path: join(outDir, '1-na-dashboard.png') });
await page.getByRole('button', { name: /litige\(s\) NA à traiter/ }).click().catch(() => {});
await page.waitForTimeout(800);
await page.getByRole('button', { name: 'Suivre' }).first().click().catch(() => page.getByText('Suivre').first().click());
await page.waitForTimeout(800);
await page.screenshot({ path: join(outDir, '2-na-litige.png') });
await page.keyboard.press('Escape');
await page.getByRole('button', { name: 'Fermer' }).first().click();
await page.getByRole('button', { name: 'Instance', exact: true }).click();
await page.getByText('Suivre').first().click();
await page.waitForTimeout(500);
await page.getByRole('button', { name: 'Passer en NF…' }).click();
await page.waitForTimeout(500);
await page.locator('.max-w-2xl').evaluate(el => el.scrollTo(0, 600));
await page.screenshot({ path: join(outDir, '3-na-nf.png') });
await browser.close();
console.log(errors.length ? `Erreurs navigateur :\n- ${[...new Set(errors)].join('\n- ')}` : 'Aucune erreur navigateur.');
