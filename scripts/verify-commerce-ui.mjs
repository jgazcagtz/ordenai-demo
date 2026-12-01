import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

// Real browser behavior against isolated network fixtures. No orders or
// provider messages are sent. Start Vite first, then run this script.
const baseUrl = process.env.COMMERCE_TEST_URL || 'http://127.0.0.1:4173';
const output = path.resolve('output/playwright/commerce-checkout');
await fs.mkdir(output, { recursive: true });
const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--no-first-run', '--disable-gpu'],
});
const results = [];
let activePage;
try {
    for (const width of [320, 1280]) {
        const context = await browser.createBrowserContext();
        const page = await context.newPage();
        activePage = page;
        await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
        const errors = [], writes = [], searches = [];
        page.on('pageerror', error => errors.push(error.message));
        const catalog = {
            slug: 'commerce-fixture', orgId: 'fixture-org', locationId: 'fixture-location',
            businessType: 'retail_weighted', published: true, revision: 'fixture-r1', locale: 'es-MX',
            currency: 'MXN', timezone: 'America/Mexico_City', taxMode: 'exclusive', taxRateBps: 1600,
            fulfillmentMethods: ['pickup'], businessHours: {}, paymentHandoffs: [],
            location: { name: 'Tienda de prueba', phone: '+525555550000', primaryColor: '#f97316' },
            items: [{ id: 'rice', name: 'Arroz por kilo', description: 'Producto de prueba', categoryId: 'Abarrotes',
                priceMinor: 2500, saleUnit: 'kg', quantityScale: 1000, available: true, sku: 'RICE-1', barcode: '750000000001',
                modifiers: [{ id: 'bag', name: 'Bolsa especial', priceMinor: 100, available: true },
                    { id: 'box', name: 'Caja especial', priceMinor: 200, available: true }] },
                { id: 'sold-out', name: 'Producto agotado', categoryId: 'Abarrotes', priceMinor: 1000, saleUnit: 'each', quantityScale: 1, available: false, barcode: '750000000099', modifiers: [] }],
        };
        let lastQuote = null;
        let quotedCommand = null;
        let orderAttempts = 0;
        let amendmentAccepted = false;
        let changedBasket = null;
        await page.setRequestInterception(true);
        page.on('request', request => {
            const url = new URL(request.url());
            const respond = value => request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
            if (url.pathname.endsWith('/amendment')) {
                if (request.method() === 'POST') {
                    const command = JSON.parse(request.postData()); writes.push({ path: url.pathname, command });
                    assert.equal(command.decision, 'accept'); assert.equal(command.trackingToken, 'a'.repeat(64)); assert.equal(command.amendmentId, 'fixture-amendment');
                    amendmentAccepted = true; void respond({ amendment: null, orderVersion: 1 }); return;
                }
                if (!lastQuote || amendmentAccepted) { void respond({ amendment: null, orderVersion: amendmentAccepted ? 1 : 0 }); return; }
                const items = lastQuote.items.map((item, index) => index ? item : { ...item, quantity: 0.6, quantityScaled: 600, lineTotalMinor: 1560 });
                changedBasket = { ...lastQuote, items, subtotalMinor: 4260, taxMinor: 682, totalMinor: 4942 };
                void respond({ orderVersion: 0, amendment: { id: 'fixture-amendment', status: 'proposed', reason: 'Peso final verificado', expiresAt: new Date(Date.now() + 300000).toISOString(), before: lastQuote, after: changedBasket, orderVersion: 0 } }); return;
            }
            if (request.method() === 'GET' && url.pathname.startsWith('/api/v1/public/orders/fixture-order')) {
                void respond({ ok: true, order: { ...quotedCommand, ...(amendmentAccepted ? changedBasket : lastQuote), id: 'fixture-order', status: 'pending' } }); return;
            }
            if (url.pathname.endsWith('/catalog') && url.pathname.startsWith('/api/v1/public/locations/')) {
                if (url.searchParams.get('search') === '750005000') {
                    searches.push('750005000');
                    void respond({ ok: true, catalog: { ...catalog, items: [{ ...catalog.items[0], id: 'later-page', name: 'Producto de la última página', barcode: '750005000' }] } }); return;
                }
                void respond({ ok: true, catalog }); return;
            }
            if (url.pathname === '/api/v1/public/quotes') {
                const command = JSON.parse(request.postData());
                quotedCommand = command;
                const items = command.items.map(line => {
                    const modifiers = catalog.items[0].modifiers.filter(option => line.modifierIds.includes(option.id));
                    const modifierMinor = modifiers.reduce((sum, option) => sum + option.priceMinor, 0);
                    return { ...line, name: 'Arroz por kilo', quantity: line.quantityScaled / 1000,
                        quantityScale: 1000, unitPriceMinor: 2500, modifiersMinor: modifierMinor, modifiers,
                        lineTotalMinor: Math.round((2500 + modifierMinor) * line.quantityScaled / 1000) };
                });
                const subtotalMinor = items.reduce((sum, item) => sum + item.lineTotalMinor, 0);
                const taxMinor = Math.round(subtotalMinor * 0.16);
                lastQuote = { quoteId: 'fixture-quote', quoteToken: 'fixture-signed-quote',
                    expiresAt: new Date(Date.now() + 300000).toISOString(), catalogRevision: catalog.revision,
                    currency: 'MXN', items, subtotalMinor, taxMinor, deliveryFeeMinor: 0, totalMinor: subtotalMinor + taxMinor };
                writes.push({ path: url.pathname, command });
                void respond({ ok: true, quote: lastQuote }); return;
            }
            if (url.pathname === '/api/v1/public/orders') {
                const command = JSON.parse(request.postData());
                writes.push({ path: url.pathname, command });
                if (width === 320 && orderAttempts++ === 0) {
                    void request.respond({ status: 409, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'quote_expired' }) }); return;
                }
                void respond({ ok: true, orderId: 'fixture-order', trackingToken: 'a'.repeat(64), paymentLink: null,
                    order: { ...quotedCommand, ...lastQuote, id: 'fixture-order', status: 'pending' } }); return;
            }
            if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
                errors.push('Unexpected write: ' + url.pathname); void request.abort(); return;
            }
            void request.continue();
        });
        await page.goto(baseUrl + '/menu/commerce-fixture', { waitUntil: 'domcontentloaded', timeout: 120000 });
        await page.waitForSelector('#product-rice button', { timeout: 60000 });
        assert.equal(await page.$eval('#product-sold-out button', button => button.disabled), true, 'Unavailable product remains visible with disabled add');
        await page.type('section input', '750005000');
        await page.waitForSelector('#product-later-page button');
        assert.deepEqual(searches, ['750005000'], 'Global barcode search queries the server beyond the current page');
        await page.focus('section input'); await page.keyboard.down('Control'); await page.keyboard.press('A'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace');
        await page.waitForFunction(() => document.querySelector('section input').value === '');
        await page.waitForSelector('#product-rice button');
        await page.click('#product-rice button');
        await page.waitForSelector('[role="dialog"] form');
        await page.click('[role="dialog"] input[type="checkbox"]');
        await page.$eval('[role="dialog"] input[type="number"]', input => { input.select(); });
        await page.type('[role="dialog"] input[type="number"]', '0.5');
        await page.click('[role="dialog"] button[type="submit"]');
        await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
        await page.click('#product-rice button');
        await page.waitForSelector('[role="dialog"] form');
        const checkboxes = await page.$$('[role="dialog"] input[type="checkbox"]');
        await checkboxes[1].click();
        await page.click('[role="dialog"] button[type="submit"]');
        await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
        await page.type('[data-commerce-checkout] input[autocomplete="name"]', 'Cliente de prueba');
        await page.type('[data-commerce-checkout] input[type="tel"]', '+525555550000');
        await page.click('[data-commerce-checkout] button[type="submit"]');
        await page.waitForSelector('[data-commerce-confirm]');
        assert.equal(quotedCommand.items.length, 2, 'Different modifiers must remain distinct lines');
        assert.deepEqual(quotedCommand.items.map(item => item.quantityScaled), [500, 1000]);
        assert.equal(lastQuote.subtotalMinor, 4000);
        assert.equal(lastQuote.taxMinor, 640);
        assert.equal(lastQuote.totalMinor, 4640);
        const review = await page.$eval('[role="dialog"]', element => element.innerText);
        assert.match(review, /46[.,]40/, 'Review must show server total including tax');
        assert.match(review, /6[.,]40/, 'Review must show server tax');
        await page.click('[data-commerce-confirm]');
        if (width === 320) {
            await page.waitForSelector('[role="alert"]');
            await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
            await page.click('[data-commerce-checkout] button[type="submit"]');
            await page.waitForSelector('[data-commerce-confirm]');
            await page.click('[data-commerce-confirm]');
        }
        await page.waitForFunction(() => document.body.innerText.includes('fixture-order'));
        const order = writes.find(write => write.path === '/api/v1/public/orders').command;
        assert.equal(order.quoteToken, 'fixture-signed-quote');
        assert.equal(order.idempotencyKey, quotedCommand.idempotencyKey);
        assert.ok(writes.filter(write => write.path.endsWith('/orders')).every(write => write.command.idempotencyKey === order.idempotencyKey), 'Retries preserve the idempotency key');
        for (const key of ['items', 'customer', 'fulfillment', 'payment', 'catalogRevision']) assert.deepEqual(order[key], quotedCommand[key]);
        const metrics = await page.evaluate(() => ({
            overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
            text: document.body.innerText, language: document.documentElement.lang,
            canonical: document.querySelector('link[rel="canonical"]')?.href,
        }));
        assert.equal(metrics.overflow, false);
        assert.equal(metrics.language, 'es');
        assert.doesNotMatch(metrics.text, /confirmar tu pedido por WhatsApp|Welcome to/);
        assert.match(metrics.text, /46[.,]40/);
        await page.waitForFunction(() => Array.from(document.querySelectorAll('section[aria-label]')).some(section => section.textContent.includes('Peso final verificado')));
        const proposedText = await page.evaluate(() => Array.from(document.querySelectorAll('section[aria-label]')).find(section => section.textContent.includes('Peso final verificado')).textContent);
        assert.match(proposedText, /46[.,]40/); assert.match(proposedText, /49[.,]42/);
        await page.evaluate(() => Array.from(document.querySelectorAll('section[aria-label]')).find(section => section.textContent.includes('Peso final verificado')).querySelector('button').click());
        await page.waitForFunction(() => Array.from(document.querySelectorAll('aside[role="status"]')).some(element => /49[.,]42/.test(element.textContent)));
        assert.equal(amendmentAccepted, true);
        assert.deepEqual(errors, []);
        await page.screenshot({ path: path.join(output, `checkout-${width}.png`), fullPage: true });
        results.push({ width, globalBarcodeSearch: searches[0], quoteTotalMinor: lastQuote.totalMinor, taxMinor: lastQuote.taxMinor, lines: order.items, retriedExpiredQuote: width === 320, acceptedFinalWeightTotalMinor: changedBasket.totalMinor, overflow: metrics.overflow, errors });
        await context.close();
    }
} catch (error) {
    if (activePage && !activePage.isClosed()) {
        await activePage.screenshot({ path: path.join(output, 'failure.png'), fullPage: true });
        console.error(await activePage.evaluate(() => ({ text: document.body.innerText, invalid: Array.from(document.querySelectorAll(':invalid')).map(element => ({ tag: element.tagName, message: element.validationMessage, value: element.value })) })));
    }
    throw error;
} finally { await browser.close(); }
await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify({ passed: results.length, results }));
