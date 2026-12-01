import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(scriptDirectory, '..');
const helpText = `Usage: npm run audit:ui -- [options]

Runs deterministic visual checks against the public application routes.
The Vite app must already be running (npm run dev -- --host 127.0.0.1 --port 4173).

Options:
  --base-url=<url>       App origin (default: http://127.0.0.1:4173)
  --output=<name>        Subdirectory under qa-screenshots (default: current)
  --chrome-path=<path>   Chrome/Chromium executable (or set CHROME_PATH)
  --mock-demo-session    Stub only the signed-session bootstrap for Vite-only visual audits
  --help, -h             Show this help
`;

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(helpText);
  process.exit(0);
}

function readArgument(name, fallback) {
  const prefix = `${name}=`;
  const match = process.argv.slice(2).find((argument) => argument.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
}

const unknownArguments = process.argv
  .slice(2)
  .filter(
    (argument) =>
      !['--help', '-h'].includes(argument) &&
      argument !== '--mock-demo-session' &&
      !['--base-url=', '--output=', '--chrome-path='].some((prefix) =>
        argument.startsWith(prefix),
      ),
  );

if (unknownArguments.length > 0) {
  throw new Error(`Unknown argument(s): ${unknownArguments.join(', ')}\n\n${helpText}`);
}

const baseUrl = readArgument('--base-url', 'http://127.0.0.1:4173');
const outputName = readArgument('--output', 'current');
const mockDemoSession = process.argv.includes('--mock-demo-session');
const chromePath = readArgument(
  '--chrome-path',
  process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
);
const parsedBaseUrl = new URL(baseUrl);

if (!['http:', 'https:'].includes(parsedBaseUrl.protocol)) {
  throw new Error('--base-url must use http or https.');
}

if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(outputName) || ['.', '..'].includes(outputName)) {
  throw new Error('--output must be a simple directory name.');
}

const outputDirectory = path.join(repositoryRoot, 'qa-screenshots', outputName);
const routes = [
  { name: 'landing', path: '/' },
  { name: 'landing-ar', path: '/ar' },
  { name: 'login', path: '/login' },
  { name: 'signup', path: '/signup' },
  { name: 'build-agent', path: '/build-agent' },
];
const viewports = [
  { name: 'phone-small', width: 320, height: 568, isMobile: true },
  { name: 'phone', width: 360, height: 800, isMobile: true },
  { name: 'phone-large', width: 390, height: 844, isMobile: true },
  { name: 'short-landscape', width: 844, height: 390, isMobile: true },
  { name: 'tablet', width: 768, height: 1024, isMobile: true },
  { name: 'desktop', width: 1440, height: 1000, isMobile: false },
];

await fs.mkdir(outputDirectory, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--disable-dev-shm-usage', '--disable-gpu', '--no-first-run', '--no-sandbox'],
});

const results = [];

try {
  for (const route of routes) {
    for (const viewport of viewports) {
      const page = await browser.newPage();
      const consoleErrors = [];
      const pageErrors = [];
      const screenshotName = `${route.name}-${viewport.name}.png`;
      let navigationError = null;
      let metrics = {
        title: '',
        language: '',
        direction: 'ltr',
        bodyTextLength: 0,
        h1Count: 0,
        interactiveCount: 0,
        horizontalOverflow: false,
        scrollWidth: 0,
        clientWidth: viewport.width,
        smallControls: [],
        appError: true,
      };

      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      page.on('pageerror', (error) => pageErrors.push(error.message));

      try {
        if (mockDemoSession && route.path === '/build-agent') {
          await page.setRequestInterception(true);
          page.on('request', (request) => {
            const requestUrl = new URL(request.url());
            if (
              request.method() === 'POST' &&
              requestUrl.pathname === '/api/v1/public/demo-sessions'
            ) {
              request.respond({
                status: 201,
                contentType: 'application/json',
                body: JSON.stringify({
                  ok: true,
                  session: {
                    id: '00000000-0000-4000-8000-000000000001',
                    token: 'visual-audit.stub',
                    expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
                  },
                }),
              });
              return;
            }
            request.continue();
          });
        }
        await page.setViewport({
          width: viewport.width,
          height: viewport.height,
          deviceScaleFactor: 1,
          isMobile: viewport.isMobile,
          hasTouch: viewport.isMobile,
        });
        await page.emulateMediaFeatures([
          { name: 'prefers-reduced-motion', value: 'reduce' },
        ]);

        const url = new URL(route.path, parsedBaseUrl).toString();

        try {
          await page.goto(url, { waitUntil: 'networkidle2', timeout: 45_000 });
          await page.evaluate(async () => {
            await document.fonts?.ready;
          });
          // Capture the settled UI, not a route's intentional entrance fade.
          await new Promise((resolve) => setTimeout(resolve, 800));
        } catch (error) {
          navigationError = error instanceof Error ? error.message : String(error);
        }

        metrics = await page.evaluate(() => {
          const root = document.documentElement;
          const body = document.body;
          const appRoot = document.querySelector('#root');
          const visibleControls = Array.from(
            document.querySelectorAll('button, a, input, select, textarea, [role="button"]'),
          ).filter((element) => {
            const rect = element.getBoundingClientRect();
            const style = window.getComputedStyle(element);
            return (
              rect.width > 0 &&
              rect.height > 0 &&
              style.visibility !== 'hidden' &&
              style.display !== 'none'
            );
          });

          const smallControls = visibleControls
            .map((element) => {
              const rect = element.getBoundingClientRect();
              return {
                label:
                  element.getAttribute('aria-label') ||
                  element.textContent?.trim().replace(/\s+/g, ' ').slice(0, 80) ||
                  element.tagName.toLowerCase(),
                tag: element.tagName.toLowerCase(),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              };
            })
            .filter((control) => control.width < 44 || control.height < 44)
            .slice(0, 20);

          const errorOverlay = Boolean(
            document.querySelector(
              'vite-error-overlay, [data-nextjs-dialog], #webpack-dev-server-client-overlay, [data-error-boundary]',
            ),
          );

          return {
            title: document.title,
            language: root.lang,
            direction: root.dir || body.dir || 'ltr',
            bodyTextLength: body.innerText.trim().length,
            h1Count: document.querySelectorAll('h1').length,
            interactiveCount: visibleControls.length,
            horizontalOverflow: root.scrollWidth > root.clientWidth + 1,
            scrollWidth: root.scrollWidth,
            clientWidth: root.clientWidth,
            smallControls,
            appError: errorOverlay || !appRoot || appRoot.childElementCount === 0,
          };
        });

        await page.screenshot({
          path: path.join(outputDirectory, screenshotName),
          fullPage: true,
        });
      } catch (error) {
        navigationError ??= error instanceof Error ? error.message : String(error);
      } finally {
        results.push({
          route: route.path,
          viewport,
          finalUrl: page.url(),
          screenshot: screenshotName,
          navigationError,
          consoleErrors: [...new Set(consoleErrors)],
          pageErrors: [...new Set(pageErrors)],
          demoSessionMocked: mockDemoSession && route.path === '/build-agent',
          ...metrics,
        });
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
}

const reportPath = path.join(outputDirectory, 'report.json');
await fs.writeFile(reportPath, `${JSON.stringify(results, null, 2)}\n`, 'utf8');

function failureReasons(result) {
  return [
    result.navigationError && 'navigation',
    result.horizontalOverflow && 'horizontal overflow',
    result.h1Count !== 1 && `h1 count ${result.h1Count}`,
    result.consoleErrors.length > 0 && 'console errors',
    result.pageErrors.length > 0 && 'page errors',
    result.appError && 'app error',
  ].filter(Boolean);
}

const summary = results.map((result) => ({
  route: result.route,
  viewport: result.viewport.name,
  finalUrl: result.finalUrl,
  overflow: result.horizontalOverflow,
  h1: result.h1Count,
  controls: result.interactiveCount,
  smallControls: result.smallControls.length,
  consoleErrors: result.consoleErrors.length,
  pageErrors: result.pageErrors.length,
  appError: result.appError,
  status: failureReasons(result).length === 0 ? 'pass' : 'fail',
}));
const failures = results
  .map((result) => ({ result, reasons: failureReasons(result) }))
  .filter(({ reasons }) => reasons.length > 0);

console.table(summary);
console.log(`UI audit report: ${reportPath}`);

if (failures.length > 0) {
  for (const { result, reasons } of failures) {
    console.error(`${result.route} at ${result.viewport.name}: ${reasons.join(', ')}`);
  }
  process.exitCode = 1;
} else {
  console.log(`UI audit passed: ${results.length} route/viewport combinations.`);
}
