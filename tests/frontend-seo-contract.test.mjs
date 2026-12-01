import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('public sitemap exposes locale and trust pages but no private app routes', async () => {
  const sitemap = await read('public/sitemap.xml');

  for (const path of [
    '/',
    '/en',
    '/fr',
    '/pt-br',
    '/de',
    '/it',
    '/ja',
    '/ar',
    '/nl',
    '/ko',
    '/zh',
    '/privacy',
    '/terms',
    '/accessibility',
    '/security',
    '/status',
  ]) {
    assert.match(sitemap, new RegExp(`<loc>https://ordenai\\.cloud${path === '/' ? '/' : path}</loc>`));
  }

  for (const privatePath of ['/login', '/signup', '/owner', '/super-admin', '/build-agent']) {
    assert.doesNotMatch(sitemap, new RegExp(`<loc>[^<]*${privatePath}`));
  }
  for (const trustPath of [
    '/privacy',
    '/terms',
    '/accessibility',
    '/security',
    '/status',
  ]) {
    assert.match(
      sitemap,
      new RegExp(
        `<loc>https://ordenai\\.cloud${trustPath}</loc><lastmod>2026-07-25</lastmod>`,
      ),
    );
  }
});

test('router owns locale, password recovery, trust, and real not-found surfaces', async () => {
  const app = await read('src/App.tsx');

  assert.match(app, /MARKETING_LOCALES/);
  assert.match(app, /path="\/forgot-password"/);
  assert.match(app, /kind="privacy"/);
  assert.match(app, /kind="terms"/);
  assert.match(app, /kind="accessibility"/);
  assert.match(app, /kind="security"/);
  assert.match(app, /kind="status"/);
  assert.match(app, /path="\*" element=\{<NotFound \/>}/);
  assert.doesNotMatch(app, /path="\*" element=\{<Navigate to="\/"/);
});

test('route metadata keeps private surfaces out of search indexes', async () => {
  const effects = await read('src/components/RouteEffects.tsx');

  for (const prefix of [
    '/login',
    '/signup',
    '/forgot-password',
    '/build-agent',
    '/owner',
    '/super-admin',
    '/invite',
  ]) {
    assert.match(effects, new RegExp(`'${prefix.replace('/', '\\/')}'`));
  }
  assert.match(effects, /noindex, nofollow, noarchive/);
  assert.match(effects, /normalizedPath\.startsWith\('\/menu\/'\)/);
});

test('landing maintains one brand heading and advertises all supported locales', async () => {
  const [landing, hero] = await Promise.all([
    read('src/pages/LandingPage.tsx'),
    read('src/components/landing/HeroCinematic.tsx'),
  ]);
  // The landing render tree spans the page and its landing/* scenes.
  const landingTree = landing + hero;

  assert.doesNotMatch(landingTree, /<h1[^>]*>\s*OrdenAI\s*<\/h1>/);
  assert.match(landingTree, /> 11 \{t\('landing\.languages'/);
  assert.match(landing, /aria-expanded=\{mobileMenuOpen}/);
  assert.match(landing, /aria-controls="mobile-navigation"/);
});
