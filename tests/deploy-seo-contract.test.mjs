import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  HREFLANG_LINKS,
  MARKETING_LOCALES,
  canonicalForLocale,
  outputPathForLocale,
} from '../scripts/marketing-locales.mjs';
import {
  PUBLIC_DOCUMENT_ROUTES,
  canonicalForPublicDocument,
} from '../scripts/public-document-routes.mjs';
import {
  renderMarketingHtml,
  renderPrivateAppShell,
  renderPublicDocumentHtml,
} from '../scripts/prerender-marketing.mjs';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

const COMPILED_STYLE_LINKS = `    <link rel="stylesheet" crossorigin href="/assets/index-test.css" />
    <link rel="stylesheet" href="/assets/i18n-test.css" />`;

function withCompiledStyles(template) {
  return template.replace('</head>', `${COMPILED_STYLE_LINKS}\n  </head>`);
}

function withoutNoscript(html) {
  return html.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '');
}

function assertDeferredCompiledStyles(html, label) {
  const activeHtml = withoutNoscript(html);
  const preloads = activeHtml.match(
    /<link\b(?=[^>]*\brel="preload")(?=[^>]*\bas="style")(?=[^>]*\bdata-ordenai-deferred-style="true")(?=[^>]*\bhref="\/assets\/[^"]+\.css")(?=[^>]*\bonload="this\.onload=null;this\.rel=(?:'|&#39;)stylesheet(?:'|&#39;)")[^>]*>/gi,
  ) || [];
  const fallbacks = html.match(
    /<noscript\b[^>]*\bdata-ordenai-style-fallback="true"[^>]*>\s*<link\b(?=[^>]*\brel="stylesheet")(?=[^>]*\bhref="\/assets\/[^"]+\.css")[^>]*>\s*<\/noscript>/gi,
  ) || [];

  assert.equal(preloads.length, 2, `${label} must preload both compiled styles`);
  assert.equal(
    fallbacks.length,
    preloads.length,
    `${label} must retain a fallback for every compiled style`,
  );
  assert.doesNotMatch(
    activeHtml,
    /<link\b(?=[^>]*\brel="stylesheet")(?=[^>]*\bhref="\/assets\/[^"]+\.css")[^>]*>/i,
    `${label} must not render-block on compiled styles`,
  );
}

test('prerenderer emits deterministic localized HTML for every marketing URL', async () => {
  const template = await read('index.html');

  assert.equal(MARKETING_LOCALES.length, 11);
  assert.equal(new Set(MARKETING_LOCALES.map(({ path }) => path)).size, 11);
  assert.equal(
    new Set(MARKETING_LOCALES.map(outputPathForLocale)).size,
    MARKETING_LOCALES.length,
  );

  for (const locale of MARKETING_LOCALES) {
    const first = renderMarketingHtml(template, locale);
    const second = renderMarketingHtml(template, locale);
    const canonical = canonicalForLocale(locale);

    assert.equal(first, second, `${locale.code} output must be deterministic`);
    assert.match(
      first,
      new RegExp(
        `<html\\b(?=[^>]*lang="${locale.code}")(?=[^>]*dir="${locale.dir}")`,
        'i',
      ),
    );
    assert.ok(first.includes(locale.heading));
    assert.ok(first.includes(locale.intro));
    assert.ok(first.includes(`rel="canonical" href="${canonical}"`));
    assert.ok(first.includes(`property="og:url" content="${canonical}"`));
    assert.ok(first.includes(`"inLanguage": "${locale.code}"`));
    assert.equal((first.match(/<h1\b/gi) || []).length, 1);
    assert.equal((first.match(/<main\b/gi) || []).length, 1);
    assert.equal(
      (first.match(/\bdata-ordenai-hreflang\b/gi) || []).length,
      HREFLANG_LINKS.length,
    );
    assert.doesNotMatch(first, /<noscript>/i);
    assert.doesNotMatch(first, /noindex/i);
  }
});

test('prerenderer emits route-specific raw HTML for every public document', async () => {
  const [template, legalPage] = await Promise.all([
    read('index.html'),
    read('src/pages/LegalPage.tsx'),
  ]);

  assert.deepEqual(
    PUBLIC_DOCUMENT_ROUTES.map(({ path }) => path),
    ['/privacy', '/terms', '/accessibility', '/security', '/status'],
  );
  assert.equal(
    new Set(PUBLIC_DOCUMENT_ROUTES.map(({ outputPath }) => outputPath)).size,
    PUBLIC_DOCUMENT_ROUTES.length,
  );

  const renderedTitles = new Set();
  for (const documentRoute of PUBLIC_DOCUMENT_ROUTES) {
    const first = renderPublicDocumentHtml(template, documentRoute);
    const second = renderPublicDocumentHtml(template, documentRoute);
    const canonical = canonicalForPublicDocument(
      documentRoute,
      'https://ordenai.cloud',
    );

    assert.equal(first, second, `${documentRoute.path} output must be deterministic`);
    assert.ok(first.includes(`<title id="meta-title">${documentRoute.title}</title>`));
    assert.ok(first.includes(`content="${documentRoute.description}"`));
    assert.ok(first.includes(`rel="canonical" href="${canonical}"`));
    assert.ok(first.includes(`property="og:url" content="${canonical}"`));
    assert.ok(first.includes(`data-route="${documentRoute.path}"`));
    assert.ok(first.includes(`<h1>${documentRoute.heading}</h1>`));
    assert.ok(
      legalPage.includes(`title: '${documentRoute.heading}'`),
      `${documentRoute.path} raw h1 must match the hydrated document`,
    );
    assert.ok(first.includes(`"url": "${canonical}"`));
    assert.equal((first.match(/<h1\b/gi) || []).length, 1);
    assert.equal((first.match(/<main\b/gi) || []).length, 1);
    assert.equal((first.match(/\bdata-ordenai-hreflang\b/gi) || []).length, 0);
    assert.doesNotMatch(first, /noindex/i);
    assert.doesNotMatch(
      first,
      /<title id="meta-title">OrdenAI \| Pedidos por WhatsApp/,
    );
    renderedTitles.add(documentRoute.title);
  }
  assert.equal(renderedTitles.size, PUBLIC_DOCUMENT_ROUTES.length);
});

test('public prerenders defer compiled CSS while private routes keep a blocking noindex shell', async () => {
  const template = withCompiledStyles(await read('index.html'));
  const locale = MARKETING_LOCALES.find(({ code }) => code === 'ar');
  const documentRoute = PUBLIC_DOCUMENT_ROUTES[0];

  const marketing = renderMarketingHtml(template, locale);
  const rerenderedMarketing = renderMarketingHtml(marketing, locale);
  const publicDocument = renderPublicDocumentHtml(template, documentRoute);
  const privateShell = renderPrivateAppShell(template);

  assert.equal(
    marketing,
    rerenderedMarketing,
    'deferred stylesheet output must remain deterministic',
  );
  assertDeferredCompiledStyles(marketing, 'marketing output');
  assertDeferredCompiledStyles(publicDocument, 'public document output');
  assert.match(marketing, /<style id="ordenai-prerender-style">/);
  assert.match(publicDocument, /<style id="ordenai-prerender-style">/);

  assert.match(
    privateShell,
    /name="robots"\s+content="noindex, nofollow, noarchive"/i,
  );
  assert.match(
    privateShell,
    /<meta name="ordenai-app-shell" content="private" \/>/,
  );
  assert.equal(
    (
      privateShell.match(
        /<link\b(?=[^>]*\brel="stylesheet")(?=[^>]*\bhref="\/assets\/[^"]+\.css")[^>]*>/gi,
      ) || []
    ).length,
    2,
  );
  assert.doesNotMatch(privateShell, /data-ordenai-deferred-style/);
  assert.doesNotMatch(privateShell, /data-ordenai-style-fallback/);
  assert.doesNotMatch(privateShell, /ordenai-prerender/);
});

test('production build runs prerendering and artifact SEO validation', async () => {
  const packageJson = JSON.parse(await read('package.json'));

  assert.match(packageJson.scripts.build, /vite build/);
  assert.match(packageJson.scripts.build, /scripts\/prerender-marketing\.mjs/);
  assert.match(
    packageJson.scripts.build,
    /scripts\/check-prerendered-seo\.mjs/,
  );
  assert.equal(
    packageJson.scripts['check:seo'],
    'node scripts/check-prerendered-seo.mjs',
  );
});

test('marketing font loading avoids late swaps and CI retains Lighthouse evidence', async () => {
  const [template, workflow, lighthouseConfig] = await Promise.all([
    read('index.html'),
    read('.github/workflows/ci.yml'),
    read('lighthouserc.json').then(JSON.parse),
  ]);

  assert.match(
    template,
    /fonts\.googleapis\.com\/css2\?family=Outfit:[^"]+&amp;display=optional/,
  );
  assert.doesNotMatch(template, /fonts\.googleapis\.com[^"]+display=swap/);
  assert.match(
    workflow,
    /name: lighthouse-reports[\s\S]*?path: \.lighthouseci[\s\S]*?include-hidden-files: true/,
  );
  assert.equal(lighthouseConfig.ci.assert.aggregationMethod, 'median-run');
});

test('Vercel serves only known SPA routes and leaves unknown paths as real 404s', async () => {
  const config = JSON.parse(await read('vercel.json'));
  const rewrites = new Map(
    config.rewrites.map(({ source, destination }) => [source, destination]),
  );

  assert.equal(config.trailingSlash, false);
  assert.equal(rewrites.has('/((?!api).*)'), false);
  assert.equal(rewrites.has('/:path*'), false);

  for (const locale of MARKETING_LOCALES.filter(({ path }) => path !== '/')) {
    assert.equal(rewrites.get(locale.path), `/${outputPathForLocale(locale)}`);
  }

  for (const route of [
    '/login',
    '/signup',
    '/forgot-password',
    '/build-agent',
    '/invite',
    '/super-admin',
    '/owner',
    '/owner/:path*',
  ]) {
    assert.equal(
      rewrites.get(route),
      '/app/index.html',
      `${route} must use the private app shell`,
    );
  }
  for (const documentRoute of PUBLIC_DOCUMENT_ROUTES) {
    assert.equal(
      rewrites.get(documentRoute.path),
      `/${documentRoute.outputPath}`,
      `${documentRoute.path} must serve its route-specific prerender`,
    );
  }
  assert.equal(
    rewrites.get('/menu/:slug'),
    '/api/menu/:slug',
    'published menus must use the server-rendered route',
  );
  assert.equal(
    rewrites.get('/sitemaps/menus.xml'),
    '/api/sitemaps/menus',
  );

  assert.deepEqual(
    config.redirects.find(({ source }) => source === '/es'),
    {
      source: '/es',
      destination: '/',
      permanent: true,
    },
  );
});

test('Vercel registers authenticated operational crons and production headers', async () => {
  const [configSource, cronSource, ttlCronSource, reportCronSource] = await Promise.all([
    read('vercel.json'),
    read('api/cron-order-outbox.js'),
    read('api/cron-ttl-cleanup.js'),
    read('api/cron-daily-reports.js'),
  ]);
  const config = JSON.parse(configSource);

  assert.deepEqual(config.crons, [
    {
      path: '/api/cron-order-outbox',
      schedule: '* * * * *',
    },
    {
      path: '/api/cron-ttl-cleanup',
      schedule: '0 * * * *',
    },
    {
      path: '/api/cron-daily-reports',
      schedule: '*/15 * * * *',
    },
  ]);
  assert.equal(
    config.functions['api/cron-order-outbox.js']?.maxDuration,
    60,
  );
  assert.equal(
    config.functions['api/cron-ttl-cleanup.js']?.maxDuration,
    60,
  );
  assert.equal(
    config.functions['api/cron-daily-reports.js']?.maxDuration,
    60,
  );
  assert.match(cronSource, /process\.env\.CRON_SECRET/);
  assert.match(cronSource, /\^Bearer\\s\+/);
  assert.match(cronSource, /timingSafeEqual/);
  assert.match(ttlCronSource, /process\.env\.CRON_SECRET/);
  assert.match(ttlCronSource, /\^Bearer\\s\+/);
  assert.match(ttlCronSource, /timingSafeEqual/);
  assert.match(reportCronSource, /process\.env\.CRON_SECRET/);
  assert.match(reportCronSource, /\^Bearer\\s\+/);
  assert.match(reportCronSource, /timingSafeEqual/);

  const globalHeaders = new Map(
    config.headers
      .find(({ source }) => source === '/(.*)')
      .headers.map(({ key, value }) => [key, value]),
  );
  for (const key of [
    'Content-Security-Policy',
    'Cross-Origin-Opener-Policy',
    'Permissions-Policy',
    'Referrer-Policy',
    'Strict-Transport-Security',
    'X-Content-Type-Options',
    'X-Frame-Options',
  ]) {
    assert.ok(globalHeaders.has(key), `missing global ${key}`);
  }
  assert.match(globalHeaders.get('Content-Security-Policy'), /object-src 'none'/);
  assert.match(globalHeaders.get('Content-Security-Policy'), /frame-ancestors 'self'/);

  const noindexSources = new Set(
    config.headers
      .filter(({ headers }) =>
        headers.some(
          ({ key, value }) =>
            key === 'X-Robots-Tag' && value === 'noindex, nofollow, noarchive',
        ),
      )
      .map(({ source }) => source),
  );
  for (const source of [
    '/api/(.*)',
    '/login',
    '/signup',
    '/forgot-password',
    '/build-agent',
    '/build-chatbot',
    '/invite',
    '/super-admin',
    '/owner',
    '/owner/:path*',
  ]) {
    assert.ok(noindexSources.has(source), `${source} must emit X-Robots-Tag`);
  }
  assert.equal(noindexSources.has('/menu/:path*'), false);
  const menuHeaders = new Map(
    config.headers
      .find(({ source }) => source === '/menu/:path*')
      .headers.map(({ key, value }) => [key, value]),
  );
  assert.match(menuHeaders.get('Cache-Control'), /s-maxage=300/);
});

test('published-menu SEO is dynamic, server rendered, and discoverable', async () => {
  const [menuHandler, sitemapHandler, robots] = await Promise.all([
    read('api/menu/[slug].js'),
    read('api/sitemaps/menus.js'),
    read('public/robots.txt'),
  ]);

  assert.match(menuHandler, /application\/ld\+json/);
  assert.match(menuHandler, /buildCatalogStructuredData/);
  assert.match(menuHandler, /X-Robots-Tag', 'index, follow'/);
  assert.match(menuHandler, /X-Robots-Tag', 'noindex, nofollow, noarchive'/);
  assert.match(menuHandler, /statusCode = notFound \? 404 : 503/);
  assert.match(sitemapHandler, /where\('published', '==', true\)/);
  assert.match(sitemapHandler, /MAX_URLS = 50_000/);
  assert.match(robots, /Sitemap: https:\/\/ordenai\.cloud\/sitemaps\/menus\.xml/);
});

test('static 404 is branded and cannot be indexed', async () => {
  const notFound = await read('public/404.html');

  assert.match(
    notFound,
    /<meta name="robots" content="noindex, nofollow, noarchive" \/>/,
  );
  assert.equal((notFound.match(/<h1\b/gi) || []).length, 1);
  assert.equal((notFound.match(/<main\b/gi) || []).length, 1);
  assert.match(notFound, /href="\/"/);
});
