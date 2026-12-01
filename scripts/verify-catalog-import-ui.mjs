import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

// Mount the actual React panel and import service; replace only enterpriseApi.
// Generated harness files and CSV stay in ignored release evidence.
const baseUrl = process.env.COMMERCE_TEST_URL || 'http://127.0.0.1:4173';
const output = path.resolve('output/playwright/catalog-import-selection');
await fs.mkdir(output, { recursive: true });
await fs.mkdir('.release-evidence', { recursive: true });
const fixtureRoot = '.release-evidence/catalog-import-browser-fixture';
await fs.writeFile(fixtureRoot + '.html', '<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/' + fixtureRoot + '.tsx"></script></body></html>');
await fs.writeFile(fixtureRoot + '.tsx', `import React from 'react';
import { createRoot } from 'react-dom/client';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import translations from '../src/locales/es.json';
import CatalogImportPanel from '../src/components/commerce/CatalogImportPanel';
import '../src/index.css';
await i18n.use(initReactI18next).init({ lng: 'es', resources: { es: { translation: translations } }, interpolation: { escapeValue: false } });
createRoot(document.getElementById('root')!).render(<main className="p-3"><CatalogImportPanel orgId="fixture-org" locationId="fixture-location" currency="MXN" /></main>);
`);
const csvPath = path.resolve(fixtureRoot + '.csv');
await fs.writeFile(csvPath, 'name,price,sku\nLeche,25,LECHE\nArroz,30,ARROZ\nFrijol,35,FRIJOL\n');
const locale = JSON.parse(await fs.readFile('src/locales/es.json', 'utf8'));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-first-run', '--disable-gpu'] });
const results = [];
let activePage;
try {
    for (const width of [320, 1280]) {
        const context = await browser.createBrowserContext();
        const page = await context.newPage(); activePage = page;
        await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
        const errors = [], forbiddenWrites = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.evaluateOnNewDocument(() => {
            window.catalogFixture = { writes: [], reads: [], items: [{ id: 'existing-milk', sku: 'LECHE', name: 'Leche anterior', priceMinor: 2000, categoryId: 'Abarrotes', available: true, brand: 'Conservar', saleUnit: 'each', quantityScale: 1, inventoryMode: 'direct', modifiers: [] }] };
        });
        await page.setRequestInterception(true);
        page.on('request', request => {
            const url = new URL(request.url());
            if (url.pathname === '/src/services/enterpriseApi.ts') {
                void request.respond({ status: 200, contentType: 'application/javascript', body: `export async function getCatalogWorkspace(input) { window.catalogFixture.reads.push(input); return { items: window.catalogFixture.items }; } export async function saveCatalogItem(item) { window.catalogFixture.writes.push(structuredClone(item)); return { item }; }` }); return;
            }
            if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) { forbiddenWrites.push(url.pathname); void request.abort(); return; }
            void request.continue();
        });
        await page.goto(baseUrl + '/' + fixtureRoot + '.html', { waitUntil: 'domcontentloaded', timeout: 120000 });
        await page.waitForSelector('input[type="file"]', { visible: true, timeout: 120000 });
        await (await page.$('input[type="file"]')).uploadFile(csvPath);
        await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 3, { timeout: 60000 });
        const clickLabel = async text => {
            const buttons = await page.$$('button');
            for (const button of buttons) if (await button.evaluate(element => element.textContent.trim()) === text) { await button.click(); return; }
            throw new Error('Button not found: ' + text);
        };
        await clickLabel(locale.commerce.import_select_create);
        assert.deepEqual(await page.$$eval('tbody input[type="checkbox"]', inputs => inputs.map(input => input.checked)), [false, true, true]);
        await (await page.$$('tbody input[type="checkbox"]'))[2].click();
        await clickLabel(locale.commerce.apply_import);
        await page.waitForFunction(() => document.querySelectorAll('tbody input:disabled').length === 1);
        let writes = await page.evaluate(() => window.catalogFixture.writes);
        assert.deepEqual(writes.map(item => item.sku), ['ARROZ'], 'Only the selected new row is saved');
        assert.match(writes[0].itemId, /^csv-/);
        await clickLabel(locale.commerce.import_select_update);
        assert.deepEqual(await page.$$eval('tbody input[type="checkbox"]', inputs => inputs.map(input => ({ checked: input.checked, disabled: input.disabled }))), [{ checked: true, disabled: false }, { checked: true, disabled: true }, { checked: false, disabled: false }]);
        await clickLabel(locale.commerce.apply_import);
        await page.waitForFunction(() => document.querySelectorAll('tbody input:disabled').length === 2);
        writes = await page.evaluate(() => window.catalogFixture.writes);
        assert.deepEqual(writes.map(item => item.sku), ['ARROZ', 'LECHE'], 'Later update does not resend the confirmed create');
        assert.equal(writes[1].itemId, 'existing-milk'); assert.equal(writes[1].priceMinor, 2500); assert.equal(writes[1].brand, 'Conservar');
        await clickLabel(locale.commerce.import_select_all);
        await (await page.$$('tbody input[type="checkbox"]'))[2].click();
        const applyDisabled = await page.$$eval('button', (buttons, text) => buttons.find(button => button.textContent.trim() === text)?.disabled, locale.commerce.apply_import);
        assert.equal(applyDisabled, true, 'Excluding the remaining unsaved row disables import');
        const metrics = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth > innerWidth + 1, savedRows: document.querySelectorAll('tbody input:disabled').length, status: [...document.querySelectorAll('[role="status"]')].map(element => element.textContent), reads: window.catalogFixture.reads }));
        assert.equal(metrics.overflow, false); assert.equal(metrics.savedRows, 2);
        assert.deepEqual(errors, []); assert.deepEqual(forbiddenWrites, []);
        await page.screenshot({ path: path.join(output, `import-${width}.png`), fullPage: true });
        results.push({ width, selectedCreateOnly: true, individualExclusion: true, laterUpdateSkipsConfirmedCreate: true, updatePreservesIdAndMetadata: true, allRemainingExcludedDisablesImport: true, writes, ...metrics, errors, forbiddenWrites });
        await context.close();
    }
} catch (error) {
    if (activePage && !activePage.isClosed()) {
        await activePage.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
        console.error(await activePage.evaluate(() => ({ text: document.body.innerText, fixture: window.catalogFixture })).catch(() => ({})));
    }
    throw error;
} finally { await browser.close(); }
await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify({ passed: results.length, results }));
