import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { availableFulfillmentWindows, localDateAt } from '../shared/fulfillmentWindows.js';

// Real customer form, quote review and receipt. Only catalog/order API boundaries
// are mocked; no order, payment, provider message or stock write reaches a server.
const baseUrl = process.env.COMMERCE_TEST_URL || 'http://127.0.0.1:4173';
const output = path.resolve('output/playwright/fulfillment-schedule');
await fs.mkdir(output, { recursive: true });
const timezone = 'America/Mexico_City';
const date = new Date(`${localDateAt(new Date(), timezone)}T12:00:00Z`);
date.setUTCDate(date.getUTCDate() + 1);
const requestedDate = date.toISOString().slice(0, 10);
const definition = { id: 'morning', label: 'Mañana', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: '09:00', endTime: '11:00' };
const policy = { feeMinor: 0, minimumOrderMinor: 0, maxAdvanceDays: 30, fulfillmentWindows: { pickup: { allowAsap: true, windows: [definition] }, delivery: { allowAsap: false, windows: [definition] } } };
const businessHours = Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(day => [day, [{ start: '00:00', end: '23:59' }]]));
const window = availableFulfillmentWindows(policy, 'pickup', requestedDate, timezone)[0];
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-first-run', '--disable-gpu'] });
const results = [];
let activePage;
try {
    for (const width of [320, 1280]) {
        const context = await browser.createBrowserContext();
        const page = await context.newPage(); activePage = page;
        await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
        await page.emulateTimezone('Asia/Tokyo');
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
        const errors = [], requests = [], unexpectedWrites = [];
        page.on('pageerror', error => errors.push(error.message));
        let latestCommand;
        const item = { id: 'fixture-item', name: 'Arroz de prueba', categoryId: 'Abarrotes', priceMinor: 1200, saleUnit: 'each', quantityScale: 1, available: true, modifiers: [] };
        const catalog = { slug: 'schedule-fixture', orgId: 'schedule-org', locationId: 'schedule-location', revision: 'schedule-r1', published: true, locale: 'es-MX', currency: 'MXN', timezone, taxMode: 'inclusive', taxRateBps: 0, fulfillmentMethods: ['pickup', 'delivery'], paymentHandoffs: [], businessHours, deliveryPolicy: policy, businessType: 'retail_packaged', location: { name: 'Tienda horario' }, items: [item] };
        const orderFor = command => ({ ...command, id: 'schedule-order', status: 'pending', currency: 'MXN', timezone, subtotalMinor: 1200, taxMinor: 0, deliveryFeeMinor: 0, totalMinor: 1200, fulfillmentWindow: window, fulfillment: { ...command.fulfillment, requestedAt: window.startsAt }, items: [{ ...item, productId: item.id, quantity: 1, quantityScaled: 1, unitPriceMinor: 1200, lineTotalMinor: 1200 }] });
        await page.setRequestInterception(true);
        page.on('request', request => {
            const url = new URL(request.url());
            const respond = body => void request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
            if (url.pathname.endsWith('/catalog') && url.pathname.startsWith('/api/v1/public/locations/')) return respond({ ok: true, catalog });
            if (url.pathname === '/api/v1/public/quotes') {
                latestCommand = JSON.parse(request.postData()); requests.push({ kind: 'quote', command: latestCommand });
                return respond({ ok: true, quote: { quoteId: 'fixture-quote', quoteToken: 'fixture-quote-value', expiresAt: new Date(Date.now() + 600000).toISOString(), catalogRevision: catalog.revision, ...orderFor(latestCommand) } });
            }
            if (url.pathname === '/api/v1/public/orders' && request.method() === 'POST') {
                latestCommand = JSON.parse(request.postData()); requests.push({ kind: 'order', command: latestCommand });
                return respond({ ok: true, created: true, replayed: false, orderId: 'schedule-order', trackingToken: 'schedule-fixture-reference-000000000000000000000000', paymentLink: null, order: orderFor(latestCommand) });
            }
            if (url.pathname.endsWith('/amendment')) return respond({ ok: true, amendment: null });
            if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) { unexpectedWrites.push(url.pathname); void request.abort(); return; }
            void request.continue();
        });
        for (const type of ['pickup', 'delivery']) {
            await page.goto(baseUrl + '/menu/schedule-fixture', { waitUntil: 'domcontentloaded', timeout: 120000 });
            await page.waitForSelector('#product-fixture-item button', { visible: true, timeout: 120000 });
            await page.click('#product-fixture-item button');
            await page.select('[data-commerce-checkout] select', type);
            if (type === 'pickup') await page.select('[data-schedule-mode]', 'window');
            else assert.equal(await page.$eval('[data-schedule-mode]', select => select.value), 'window', 'Required delivery windows cannot default to ASAP');
            await page.$eval('[data-schedule-date]', (input, value) => { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); }, requestedDate);
            await page.waitForFunction(() => document.querySelector('[data-schedule-window] option[value="morning"]'));
            await page.select('[data-schedule-window]', 'morning');
            await page.type('[data-commerce-checkout] input[autocomplete="name"]', 'Cliente prueba');
            await page.type('[data-commerce-checkout] input[type="tel"]', '5512345678');
            if (type === 'delivery') await page.type('[data-commerce-checkout] textarea', 'Calle de prueba numero 123');
            assert.match(await page.$eval('[data-fulfillment-schedule]', element => element.textContent), /America\/Mexico_City/);
            await page.click('[data-commerce-checkout] button[type="submit"]');
            await page.waitForSelector('[data-commerce-confirm]', { visible: true, timeout: 30000 });
            assert.equal(latestCommand.fulfillment.requestedDate, requestedDate);
            assert.equal(latestCommand.fulfillment.windowId, 'morning');
            assert.equal(latestCommand.fulfillment.requestedAt, undefined, 'Browser timezone never rewrites the merchant local date');
            assert.match(await page.$eval('[role="dialog"] [data-fulfillment-window-summary]', element => element.textContent), /09:00–11:00.*America\/Mexico_City/);
            await page.screenshot({ path: path.join(output, `${type}-review-${width}.png`) });
            await page.click('[data-commerce-confirm]');
            await page.waitForFunction(() => Array.from(document.querySelectorAll('aside[role="status"]')).some(element => element.textContent.includes('schedule-order')));
            await page.waitForSelector('[data-commerce-confirm]', { hidden: true });
            assert.match(await page.$eval('aside[role="status"] [data-fulfillment-window-summary]', element => element.textContent), /09:00–11:00.*America\/Mexico_City/);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'No horizontal overflow');
        }
        // Exercise the exact component used by restored offline drafts after a
        // merchant removes a window: the customer must still be able to choose ASAP.
        await page.evaluate(async fixture => {
            const ReactModule = await import('/node_modules/.vite/deps/react.js');
            const React = ReactModule.default || ReactModule;
            const DomModule = await import('/node_modules/.vite/deps/react-dom_client.js');
            const { createRoot } = DomModule.default || DomModule;
            const { default: Schedule, FulfillmentWindowSummary } = await import('/src/components/commerce/FulfillmentSchedule.tsx');
            const host = document.createElement('div'); host.dataset.removedWindowFixture = ''; document.body.append(host);
            function Demo() {
                const [value, onChange] = React.useState({ mode: 'window', date: fixture.requestedDate, windowId: 'removed' });
                const [policy, setPolicy] = React.useState({ fulfillmentWindows: { pickup: { allowAsap: true, windows: [] } } });
                window.scheduleFixtureSelection = value;
                return React.createElement(React.Fragment, null,
                    React.createElement('button', { 'data-require-window': '', onClick: () => setPolicy(fixture.requiredPolicy) }, 'Change fixture policy'),
                    React.createElement(Schedule, { policy, type: 'pickup', timezone: fixture.timezone, value, onChange, fieldClassName: '' }),
                    React.createElement(FulfillmentWindowSummary, { type: 'pickup', requestedAt: '2026-09-06T05:00:00Z', timezone: fixture.timezone }));
            }
            createRoot(host).render(React.createElement(Demo));
        }, { requestedDate, timezone, requiredPolicy: { ...policy, fulfillmentWindows: { pickup: { allowAsap: false, windows: [definition] } } } });
        await page.waitForSelector('[data-removed-window-fixture] [data-schedule-mode]');
        await page.select('[data-removed-window-fixture] [data-schedule-mode]', 'asap');
        await page.waitForSelector('[data-removed-window-fixture] [data-schedule-mode]', { hidden: true });
        const legacySummary = await page.$eval('[data-removed-window-fixture] [data-fulfillment-window-summary]', element => element.textContent);
        assert.match(legacySummary, /America\/Mexico_City/);
        assert.doesNotMatch(legacySummary, /Lo antes posible/);
        await page.click('[data-require-window]');
        await page.waitForSelector('[data-removed-window-fixture] [data-schedule-date]');
        assert.equal(await page.$eval('[data-removed-window-fixture] [data-schedule-mode]', select => select.value), 'window');
        await page.select('[data-removed-window-fixture] [data-schedule-window]', 'morning');
        assert.equal(await page.evaluate(() => window.scheduleFixtureSelection.mode), 'window', 'Policy refresh keeps required selection recoverable');
        assert.deepEqual(errors, []); assert.deepEqual(unexpectedWrites, []);
        assert.equal(requests.filter(request => request.kind === 'quote').length, 2);
        assert.equal(requests.filter(request => request.kind === 'order').length, 2);
        results.push({ width, browserTimezone: 'Asia/Tokyo', businessTimezone: timezone, pickupAndDelivery: true, requestedDatePreserved: true, quoteAndReceiptWindow: true, removedWindowAsapRecovery: true, policyRefreshRequiredWindowRecovery: true, legacyTimestampShown: true, overflow: false, pageErrors: errors, unexpectedWrites });
        await context.close();
    }
} catch (error) {
    if (activePage && !activePage.isClosed()) {
        await activePage.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
        console.error(await activePage.evaluate(() => document.body.innerText).catch(() => ''));
    }
    throw error;
} finally { await browser.close(); }
await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify({ passed: results.length, results }));
