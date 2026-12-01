import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { getBusinessPage } from '../shared/business-pages.js';

// Run against the production build/preview. Prerender mode blocks application
// modules, applies the ThemeProvider's root class, and keeps actual CSS active.
const baseUrl = process.env.BUSINESS_CONTRAST_URL || 'http://127.0.0.1:4173';
const localPreview = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseUrl).hostname);
const output = path.resolve('output/playwright/business-contrast');
await fs.mkdir(output, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-first-run', '--disable-gpu'] });
const results = [];
let activePage;
try {
    for (const route of ['/para/tiendas-de-abarrotes', '/en/for/grocery-stores']) {
        for (const width of [320, 1280]) for (const theme of ['light', 'dark']) for (const mode of ['runtime', 'prerender']) {
            const context = await browser.createBrowserContext();
            const page = await context.newPage(); activePage = page;
            const errors = [], httpErrors = [], blockedWrites = [], blockedScripts = [];
            await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
            await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
            await page.evaluateOnNewDocument(selected => localStorage.setItem('theme', selected), theme);
            page.on('pageerror', error => errors.push(error.message));
            page.on('response', response => { if (response.status() >= 400) httpErrors.push({ url: response.url(), status: response.status() }); });
            await page.setRequestInterception(true);
            page.on('request', request => {
                if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) { blockedWrites.push(new URL(request.url()).pathname); void request.abort(); return; }
                if (mode === 'prerender' && request.resourceType() === 'script' && new URL(request.url()).origin === new URL(baseUrl).origin) { blockedScripts.push(new URL(request.url()).pathname); void request.abort(); return; }
                void request.continue();
            });
            // Vite preview does not apply Vercel's industry-document rewrites.
            const documentPath = mode === 'prerender' && localPreview ? `${route}/index.html` : route;
            await page.goto(baseUrl + documentPath, { waitUntil: 'domcontentloaded', timeout: 90000 });
            if (mode === 'prerender') assert.ok(await page.$('[data-prerendered-public-document][data-business-page]'), `Expected generated business HTML at ${documentPath}; check preview routing before measuring contrast`);
            await page.waitForSelector(mode === 'runtime' ? '[data-business-hero]' : '[data-prerendered-public-document][data-business-page] h1', { visible: true, timeout: 90000 });
            if (mode === 'prerender') await page.evaluate(selected => { document.documentElement.classList.remove('light', 'dark'); document.documentElement.classList.add(selected); }, theme);
            await page.waitForFunction(selected => document.documentElement.classList.contains(selected) && getComputedStyle(document.documentElement).getPropertyValue('--text-primary').trim(), {}, theme);
            await page.evaluate(() => document.fonts.ready);
            await page.waitForNetworkIdle({ idleTime: 400, timeout: 15000 }).catch(() => {});
            const actualHeading = await page.$eval('h1', element => element.textContent.trim());
            assert.equal(actualHeading, getBusinessPage(route).heading);
            const collect = async () => page.evaluate(phase => {
                const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
                const context = canvas.getContext('2d', { willReadFrequently: true });
                const rgba = value => { context.clearRect(0, 0, 1, 1); context.fillStyle = value; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data].map((number, index) => index === 3 ? number / 255 : number); };
                const composite = (foreground, background) => foreground.slice(0, 3).map((value, index) => value * foreground[3] + background[index] * (1 - foreground[3]));
                const luminance = color => color.slice(0, 3).reduce((sum, value, index) => { const unit = value / 255; return sum + (unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][index]; }, 0);
                const ratio = (first, second) => { const left = luminance(first), right = luminance(second); return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05); };
                const backgroundStops = element => {
                    if (!element) return [[255, 255, 255]];
                    const style = getComputedStyle(element);
                    const colors = style.backgroundImage === 'none' ? [] : style.backgroundImage.match(/(?:rgba?\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\)|color\([^)]*\)|#[0-9a-f]{3,8})/gi) || [];
                    if (colors.length) return colors.flatMap(value => backgroundStops(element.parentElement).map(background => composite(rgba(value), background)));
                    const fill = rgba(style.backgroundColor);
                    if (fill[3] === 1) return [fill.slice(0, 3)];
                    return backgroundStops(element.parentElement).map(background => composite(fill, background));
                };
                const measure = (element, icon = false) => {
                    const style = getComputedStyle(element);
                    const foreground = icon ? style.color : style.webkitTextFillColor || style.color;
                    const backgrounds = backgroundStops(element);
                    const ratios = backgrounds.map(background => ratio(composite(rgba(foreground), background), background));
                    return { text: icon ? element.tagName : element.textContent.trim(), color: style.color, paintedColor: foreground, backgroundStops: backgrounds, minimumRatio: Math.min(...ratios), fontSize: style.fontSize, fontWeight: style.fontWeight };
                };
                const hero = document.querySelector(phase === 'runtime' ? '[data-business-hero]' : '[data-business-page] #main-content');
                const heading = hero.querySelector('h1');
                const intro = phase === 'runtime' ? heading.nextElementSibling : hero.querySelector('.prerender-intro');
                const cta = hero.querySelector('a[href="/signup"]');
                const measured = { heading: measure(heading), intro: measure(intro), cta: measure(cta) };
                if (phase === 'runtime') {
                    measured.badge = measure(hero.querySelector('p'));
                    measured.badgeIcon = measure(hero.querySelector('p svg'), true);
                    measured.ctaIcon = measure(cta.querySelector('svg'), true);
                } else {
                    measured.sectionHeading = measure(hero.querySelector('h2'));
                    measured.sectionParagraph = measure(hero.querySelector('.prerender-document-sections p'));
                    measured.breadcrumb = measure(hero.querySelector('nav'));
                    measured.breadcrumbLink = measure(hero.querySelector('nav a'));
                }
                return { measured, theme: document.documentElement.className, stylesheetsLoaded: [...document.styleSheets].filter(sheet => sheet.href).length, overflow: document.documentElement.scrollWidth > innerWidth + 1, h1Count: document.querySelectorAll('h1').length, applicationMounted: !!document.querySelector('[data-business-hero]') };
            }, mode);
            const normal = await collect();
            assert.equal(normal.overflow, false); assert.equal(normal.h1Count, 1); assert.ok(normal.stylesheetsLoaded > 0, 'Global production CSS is active');
            assert.equal(normal.applicationMounted, mode === 'runtime');
            for (const [name, value] of Object.entries(normal.measured)) assert.ok(value.minimumRatio >= (name.endsWith('Icon') ? 3 : 4.5), `${route} ${theme} ${mode} ${name} contrast ${value.minimumRatio.toFixed(2)}`);
            const screenshot = path.join(output, `${getBusinessPage(route).language}-${width}-${theme}-${mode}.png`);
            await page.screenshot({ path: screenshot });
            const ctaSelector = mode === 'runtime' ? '[data-business-hero] a[href="/signup"]' : '[data-business-page] a.prerender-primary';
            await page.hover(ctaSelector);
            const hovered = await collect();
            assert.ok(hovered.measured.cta.minimumRatio >= 4.5, 'Hovered CTA stays readable');
            if (hovered.measured.ctaIcon) assert.ok(hovered.measured.ctaIcon.minimumRatio >= 3);
            const cta = await page.$eval(ctaSelector, element => { element.focus(); const box = element.getBoundingClientRect(); return { href: element.getAttribute('href'), height: box.height, focusable: document.activeElement === element, hitTarget: element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) }; });
            assert.equal(cta.href, '/signup'); assert.ok(cta.height >= 44); assert.equal(cta.focusable, true); assert.equal(cta.hitTarget, true);
            assert.deepEqual(errors, []); assert.deepEqual(httpErrors, []);
            if (mode === 'prerender') assert.ok(blockedScripts.length > 0, 'App modules were blocked while selected theme and production CSS remained active');
            results.push({ route, documentPath, width, theme, mode, ...normal, hoveredCta: hovered.measured.cta, cta, screenshot, errors, httpErrors, blockedWrites, blockedScripts });
            console.log(JSON.stringify({ route, width, theme, mode, ratios: Object.fromEntries(Object.entries(normal.measured).map(([name, value]) => [name, Number(value.minimumRatio.toFixed(2))])) }));
            await context.close();
            await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
        }
    }
} catch (error) {
    if (activePage && !activePage.isClosed()) {
        await activePage.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
        console.error(await activePage.evaluate(() => ({ text: document.body.innerText.slice(0, 1500), theme: document.documentElement.className, h1: document.querySelector('h1') && { color: getComputedStyle(document.querySelector('h1')).color } })).catch(() => ({})));
    }
    throw error;
} finally { await browser.close(); }
console.log(JSON.stringify({ passed: results.length, evidence: path.join(output, 'results.json') }));
