import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

// Real React/browser flow with only camera and catalog API boundaries mocked.
// No camera hardware, uploaded frames, orders, payments or provider messages.
const baseUrl = process.env.COMMERCE_TEST_URL || 'http://127.0.0.1:4173';
const output = path.resolve('output/playwright/camera-scanner');
await fs.mkdir(output, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-first-run', '--disable-gpu'] });
const results = [];
let activePage;
try {
    for (const { width, height } of [{ width: 320, height: 900 }, { width: 1280, height: 900 }, { width: 320, height: 568 }]) {
        const context = await browser.createBrowserContext();
        const page = await context.newPage(); activePage = page;
        await page.setViewport({ width, height, deviceScaleFactor: 1 });
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
        const errors = [], searches = [], writes = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.evaluateOnNewDocument(() => {
            const fixture = window.cameraFixture = { calls: 0, stopped: 0, detects: 0, mode: 'ok', hidden: false, values: [], formats: ['ean_13', 'code_128'], resolve: null };
            Object.defineProperty(document, 'hidden', { configurable: true, get: () => fixture.hidden });
            const media = () => {
                const track = new EventTarget();
                track.stop = () => { if (!track.stopped) { track.stopped = true; fixture.stopped++; } };
                const stream = new MediaStream();
                stream.getTracks = () => [track];
                return stream;
            };
            Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async constraints => {
                fixture.calls++; fixture.constraints = constraints;
                if (fixture.mode === 'denied') throw new DOMException('Denied by fixture', 'NotAllowedError');
                if (fixture.mode === 'pending') return new Promise(resolve => { fixture.resolve = () => resolve(media()); });
                return media();
            } });
            Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { configurable: true, get: () => 4 });
            HTMLMediaElement.prototype.play = async () => {};
            HTMLMediaElement.prototype.pause = () => {};
            window.BarcodeDetector = fixture.Detector = class {
                static async getSupportedFormats() { return fixture.formats; }
                async detect() { fixture.detects++; return fixture.values.map(rawValue => ({ rawValue })); }
            };
        });
        await page.setRequestInterception(true);
        page.on('request', request => {
            const url = new URL(request.url());
            if (url.pathname.endsWith('/catalog') && url.pathname.startsWith('/api/v1/public/locations/')) {
                const search = url.searchParams.get('search'); if (search) searches.push(search);
                const catalog = { slug: 'camera-fixture', orgId: 'camera-org', locationId: 'camera-location', revision: 'camera-r1', published: true, locale: 'es-MX', currency: 'MXN', timezone: 'America/Mexico_City', taxMode: 'inclusive', taxRateBps: 0, fulfillmentMethods: ['pickup'], paymentHandoffs: [], businessType: 'retail_packaged', location: { name: 'Tienda cámara' }, items: [{ id: 'found', name: 'Producto encontrado', barcode: search || '750000000001', sku: search || 'FIRST', categoryId: 'Abarrotes', priceMinor: 1200, saleUnit: 'each', quantityScale: 1, available: true, modifiers: [] }] };
                void request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, catalog }) }); return;
            }
            if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) { writes.push(url.pathname); void request.abort(); return; }
            void request.continue();
        });
        await page.goto(baseUrl + '/menu/camera-fixture', { waitUntil: 'domcontentloaded', timeout: 120000 });
        await page.waitForSelector('[data-camera-open]', { visible: true, timeout: 120000 });
        const open = async () => { await page.click('[data-camera-open]'); await page.waitForSelector('[data-camera-scanner]', { visible: true }); };
        const close = async () => { await page.keyboard.press('Escape'); await page.waitForSelector('[data-camera-scanner]', { hidden: true }); };
        const start = async count => { await page.click('[data-camera-start]'); await page.waitForFunction(expected => window.cameraFixture.calls === expected, {}, count); };
        const stopped = async count => page.waitForFunction(expected => window.cameraFixture.stopped === expected, {}, count);
        await open();
        assert.equal(await page.evaluate(() => window.cameraFixture.calls), 0, 'Opening does not request camera permission');
        await page.evaluate(() => { window.cameraFixture.values = ['750005000', '750005001']; });
        await start(1);
        await page.waitForFunction(() => document.querySelector('[data-camera-scanner]')?.textContent.includes('Hay varios códigos visibles'));
        assert.deepEqual(searches, [], 'Multiple visible barcodes do not trigger a lookup');
        const dialogFits = await page.$eval('[role="dialog"] > div:last-child', element => { const box = element.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight; });
        assert.equal(dialogFits, true, 'Scanner and its scrollable body fit short mobile viewports');
        await page.screenshot({ path: path.join(output, `camera-${width}x${height}.png`) });
        await page.evaluate(() => { window.cameraFixture.values = ['750005000']; });
        await page.waitForSelector('[data-camera-scanner]', { hidden: true });
        await page.waitForFunction(() => Array.from(document.querySelectorAll('input')).some(input => input.value === '750005000'));
        await page.waitForNetworkIdle({ idleTime: 500, timeout: 30000 });
        assert.ok(searches.includes('750005000'), 'Scanned barcode uses global catalog search');
        assert.equal(await page.$$eval('[data-commerce-checkout] input[type="number"]', elements => elements.length), 0, 'Scanning does not silently add a product');
        await stopped(1);

        await page.evaluate(() => { window.cameraFixture.values = []; });
        await open(); await start(2);
        await page.click('[data-camera-stop]'); await stopped(2);
        await page.waitForSelector('[data-camera-start]'); await start(3);
        await page.evaluate(() => { window.cameraFixture.hidden = true; document.dispatchEvent(new Event('visibilitychange')); });
        await stopped(3);
        await page.evaluate(() => { window.cameraFixture.hidden = false; document.dispatchEvent(new Event('visibilitychange')); });
        assert.equal(await page.evaluate(() => window.cameraFixture.calls), 3, 'Returning to a tab does not restart the camera');
        await close();
        assert.equal(await page.$eval('[data-camera-open]', element => element === document.activeElement), true, 'Escape restores scanner trigger focus');

        await page.evaluate(() => { window.cameraFixture.mode = 'denied'; });
        await open(); await start(4);
        await page.waitForFunction(() => document.querySelector('[data-camera-scanner]')?.textContent.includes('Se denegó el acceso'));
        await page.type('[data-camera-manual]', 'MANUAL-SKU'); await page.click('[data-camera-scanner] button[type="submit"]');
        await page.waitForSelector('[data-camera-scanner]', { hidden: true });
        await page.waitForFunction(() => Array.from(document.querySelectorAll('input')).some(input => input.value === 'MANUAL-SKU'));

        await page.evaluate(() => { window.cameraFixture.mode = 'pending'; });
        await open(); await start(5); await close();
        await page.evaluate(() => window.cameraFixture.resolve());
        await stopped(4);
        assert.equal(await page.$('[data-camera-scanner]'), null, 'Late permission does not reopen a closed scanner');

        await page.evaluate(() => { window.BarcodeDetector = undefined; });
        await open();
        assert.match(await page.$eval('[data-camera-scanner]', element => element.textContent), /Este navegador no permite escanear/);
        assert.equal(await page.$('[data-camera-start]'), null, 'Unsupported browser offers manual entry without camera permission');
        await page.type('[data-camera-manual]', 'FALLBACK-SKU'); await page.click('[data-camera-scanner] button[type="submit"]');
        await page.waitForSelector('[data-camera-scanner]', { hidden: true });
        assert.equal(await page.evaluate(() => window.cameraFixture.calls), 5);

        await page.evaluate(() => { window.BarcodeDetector = window.cameraFixture.Detector; window.cameraFixture.formats = ['qr_code']; window.cameraFixture.mode = 'ok'; });
        await open(); await page.click('[data-camera-start]');
        await page.waitForFunction(() => document.querySelector('[data-camera-scanner]')?.textContent.includes('Este navegador no permite escanear'));
        assert.equal(await page.evaluate(() => window.cameraFixture.calls), 5, 'No camera request when retail formats are unavailable');
        await close();
        await page.evaluate(() => { window.cameraFixture.formats = ['ean_13']; });
        await open(); await start(6);
        await page.waitForFunction(() => document.querySelector('[data-camera-scanner] video')?.srcObject !== null);
        const metrics = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth > innerWidth + 1, constraints: window.cameraFixture.constraints }));
        assert.equal(metrics.overflow, false);
        assert.equal(metrics.constraints.audio, false);
        assert.equal(metrics.constraints.video.facingMode.ideal, 'environment');
        await page.evaluate(() => { history.pushState(null, '', '/'); dispatchEvent(new PopStateEvent('popstate')); });
        await page.waitForSelector('[data-camera-scanner]', { hidden: true }); await stopped(5);
        assert.deepEqual(errors, []); assert.deepEqual(writes, []);
        results.push({ width, height, dialogFits, globalScanSearch: searches.includes('750005000'), noAutomaticCartAdd: true, permissionDeniedFallback: true, unsupportedFallback: true, multipleCodesRejected: true, unsupportedRetailFormats: true, latePermissionStopped: true, hiddenTabStopped: true, unmountStopped: true, manualStop: true, focusRestored: true, calls: 6, stoppedStreams: 5, overflow: metrics.overflow, errors, writes });
        await context.close();
    }
} catch (error) {
    if (activePage && !activePage.isClosed()) {
        await activePage.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
        console.error(await activePage.evaluate(() => ({ text: document.body.innerText, fixture: window.cameraFixture })).catch(() => ({})));
    }
    throw error;
} finally { await browser.close(); }
await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify({ passed: results.length, results }));
