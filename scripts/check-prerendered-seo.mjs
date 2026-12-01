import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { BUSINESS_PAGES } from '../shared/business-pages.js';
import { businessAlternates } from '../shared/businessRoutes.js';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  HREFLANG_LINKS,
  MARKETING_LOCALES,
  canonicalForLocale,
  outputPathForLocale,
} from './marketing-locales.mjs';
import {
  PUBLIC_DOCUMENT_ROUTES,
  canonicalForPublicDocument,
} from './public-document-routes.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..');
const DIST_DIR = path.resolve(PROJECT_ROOT, 'dist');

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function countMatches(value, pattern) {
  return [...value.matchAll(pattern)].length;
}

function record(condition, errors, message) {
  if (!condition) errors.push(message);
}

function getTagAttribute(tag, name) {
  const match = tag.match(
    new RegExp(
      `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
      'i',
    ),
  );
  return match ? (match[1] ?? match[2] ?? match[3]) : null;
}

function getLocalCssLinks(html) {
  return [...html.matchAll(/<link\b[^>]*>/gi)]
    .map(([tag]) => ({
      tag,
      href: getTagAttribute(tag, 'href'),
      rel: getTagAttribute(tag, 'rel'),
      as: getTagAttribute(tag, 'as'),
      marker: getTagAttribute(tag, 'data-ordenai-deferred-style'),
      onload: getTagAttribute(tag, 'onload'),
    }))
    .filter(({ href }) => /^\/assets\/[^/]+\.css$/i.test(href || ''));
}

function validateDeferredPublicStyles(html, label, errors) {
  const fallbackBlocks = [
    ...html.matchAll(
      /<noscript\b(?=[^>]*\bdata-ordenai-style-fallback\b)[^>]*>([\s\S]*?)<\/noscript>/gi,
    ),
  ];
  const activeHtml = html.replace(
    /<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi,
    '',
  );
  const activeLinks = getLocalCssLinks(activeHtml);
  const fallbackLinks = fallbackBlocks.flatMap((match) =>
    getLocalCssLinks(match[1]),
  );

  record(
    /<style\b[^>]*\bid="ordenai-prerender-style"[^>]*>/i.test(html),
    errors,
    `${label}: inline critical prerender styles are missing`,
  );
  record(
    activeLinks.length > 0,
    errors,
    `${label}: compiled stylesheets are missing`,
  );
  for (const link of activeLinks) {
    const normalizedOnload = link.onload?.replaceAll('&#39;', "'");
    record(
      link.rel === 'preload' &&
        link.as === 'style' &&
        link.marker === 'true' &&
        normalizedOnload === "this.onload=null;this.rel='stylesheet'",
      errors,
      `${label}: ${link.href} is not a valid deferred stylesheet preload`,
    );
  }
  record(
    !activeLinks.some(({ rel }) => rel === 'stylesheet'),
    errors,
    `${label}: a compiled stylesheet remains render-blocking`,
  );
  record(
    fallbackLinks.length === activeLinks.length,
    errors,
    `${label}: compiled stylesheet fallback count does not match`,
  );
  const activeHrefs = activeLinks.map(({ href }) => href).sort();
  const fallbackHrefs = fallbackLinks.map(({ href }) => href).sort();
  record(
    JSON.stringify(fallbackHrefs) === JSON.stringify(activeHrefs) &&
      fallbackLinks.every(({ rel }) => rel === 'stylesheet'),
    errors,
    `${label}: compiled stylesheet fallbacks do not match their preloads`,
  );
}

export async function checkPrerenderedSeo({
  distDir = DIST_DIR,
} = {}) {
  const resolvedDist = path.resolve(distDir);
  const errors = [];

  for (const locale of MARKETING_LOCALES) {
    const relativePath = outputPathForLocale(locale);
    const label = `${locale.code} (${relativePath})`;
    let html = '';
    try {
      html = await readFile(path.join(resolvedDist, relativePath), 'utf8');
    } catch (error) {
      errors.push(`${label}: output is missing (${error.code || error.message})`);
      continue;
    }

    const canonical = canonicalForLocale(locale);
    record(
      new RegExp(
        `<html\\b(?=[^>]*\\blang="${locale.code}")(?=[^>]*\\bdir="${locale.dir}")[^>]*>`,
        'i',
      ).test(html),
      errors,
      `${label}: html lang/dir does not match`,
    );
    record(
      html.includes(`<title id="meta-title">${escapeHtml(locale.title)}</title>`),
      errors,
      `${label}: localized title is missing`,
    );
    record(
      html.includes(`id="meta-desc"`) &&
        html.includes(`content="${escapeHtml(locale.description)}"`),
      errors,
      `${label}: localized description is missing`,
    );
    record(
      html.includes(`rel="canonical" href="${canonical}"`),
      errors,
      `${label}: canonical URL is missing`,
    );
    record(
      html.includes(`property="og:url" content="${canonical}"`) &&
        html.includes(`name="twitter:url" content="${canonical}"`),
      errors,
      `${label}: social URL metadata is missing`,
    );
    record(
      html.includes(`property="og:locale" content="${locale.ogLocale}"`),
      errors,
      `${label}: Open Graph locale is missing`,
    );
    record(
      html.includes(`data-prerendered-marketing data-locale="${locale.code}"`) &&
        html.includes(escapeHtml(locale.heading)) &&
        html.includes(escapeHtml(locale.intro)),
      errors,
      `${label}: localized crawlable content is missing`,
    );
    const faqSchemaMatch = html.match(
      /<script\b(?=[^>]*\bid="ordenai-landing-faq")[^>]*>([\s\S]*?)<\/script>/i,
    );
    record(
      Boolean(faqSchemaMatch) &&
        (() => {
          try {
            const schema = JSON.parse(faqSchemaMatch[1]);
            return (
              schema['@type'] === 'FAQPage' &&
              schema.inLanguage === locale.code &&
              Array.isArray(schema.mainEntity) &&
              schema.mainEntity.length >= 4 &&
              schema.mainEntity.every(
                (entry) =>
                  entry['@type'] === 'Question' &&
                  typeof entry.name === 'string' &&
                  entry.acceptedAnswer?.text,
              )
            );
          } catch {
            return false;
          }
        })(),
      errors,
      `${label}: localized FAQPage structured data is missing or invalid`,
    );
    record(
      countMatches(html, /<h1\b/gi) === 1,
      errors,
      `${label}: expected exactly one h1`,
    );
    record(
      countMatches(html, /<main\b/gi) === 1,
      errors,
      `${label}: expected exactly one main landmark`,
    );
    record(
      !/<meta\b(?=[^>]*name="robots")(?=[^>]*content="[^"]*noindex)/i.test(html),
      errors,
      `${label}: marketing page is unexpectedly noindex`,
    );
    record(
      !html.includes('/src/main.tsx'),
      errors,
      `${label}: development entrypoint leaked into production HTML`,
    );
    record(
      html.includes(`"inLanguage": "${locale.code}"`) &&
        html.includes(`"url": "${canonical}"`),
      errors,
      `${label}: localized WebPage structured data is missing`,
    );

    for (const alternate of HREFLANG_LINKS) {
      record(
        html.includes(
          `hreflang="${alternate.hreflang}" href="${alternate.href}"`,
        ),
        errors,
        `${label}: hreflang ${alternate.hreflang} is missing`,
      );
    }
    record(
      countMatches(html, /\bdata-ordenai-hreflang\b/gi) ===
        HREFLANG_LINKS.length,
      errors,
      `${label}: hreflang link count is not deterministic`,
    );
    validateDeferredPublicStyles(html, label, errors);
  }

  for (const documentRoute of PUBLIC_DOCUMENT_ROUTES) {
    const label = `${documentRoute.path} (${documentRoute.outputPath})`;
    let html = '';
    try {
      html = await readFile(
        path.join(resolvedDist, documentRoute.outputPath),
        'utf8',
      );
    } catch (error) {
      errors.push(`${label}: output is missing (${error.code || error.message})`);
      continue;
    }

    const canonical = canonicalForPublicDocument(
      documentRoute,
      'https://ordenai.cloud',
    );
    record(
      html.includes(
        `<title id="meta-title">${escapeHtml(documentRoute.title)}</title>`,
      ),
      errors,
      `${label}: route-specific title is missing`,
    );
    record(
      html.includes('id="meta-desc"') &&
        html.includes(`content="${escapeHtml(documentRoute.description)}"`),
      errors,
      `${label}: route-specific description is missing`,
    );
    record(
      html.includes(`rel="canonical" href="${canonical}"`),
      errors,
      `${label}: self canonical URL is missing`,
    );
    record(
      html.includes(`property="og:url" content="${canonical}"`) &&
        html.includes(`name="twitter:url" content="${canonical}"`),
      errors,
      `${label}: route-specific social URL metadata is missing`,
    );
    record(
      html.includes(
        `data-prerendered-public-document data-route="${documentRoute.path}"`,
      ) &&
        html.includes(`<h1>${escapeHtml(documentRoute.heading)}</h1>`) &&
        html.includes(escapeHtml(documentRoute.intro)),
      errors,
      `${label}: route-specific crawlable content is missing`,
    );
    record(
      countMatches(html, /<h1\b/gi) === 1,
      errors,
      `${label}: expected exactly one h1`,
    );
    record(
      countMatches(html, /<main\b/gi) === 1,
      errors,
      `${label}: expected exactly one main landmark`,
    );
    record(
      countMatches(html, /\bdata-ordenai-hreflang\b/gi) === 0,
      errors,
      `${label}: unrelated marketing hreflang links leaked`,
    );
    record(
      !/<meta\b(?=[^>]*name="robots")(?=[^>]*content="[^"]*noindex)/i.test(html),
      errors,
      `${label}: public document is unexpectedly noindex`,
    );
    record(
      html.includes('"inLanguage": "es"') &&
        html.includes(`"url": "${canonical}"`),
      errors,
      `${label}: route-specific WebPage structured data is missing`,
    );
    record(
      !html.includes('OrdenAI | Pedidos por WhatsApp, Telegram y web con IA'),
      errors,
      `${label}: generic landing metadata leaked`,
    );
    validateDeferredPublicStyles(html, label, errors);
  }

  try {
    const privateShell = await readFile(
      path.join(resolvedDist, 'app', 'index.html'),
      'utf8',
    );
    const privateCssLinks = getLocalCssLinks(privateShell);
    record(
      /<meta\b(?=[^>]*\bname="ordenai-app-shell")(?=[^>]*\bcontent="private")[^>]*>/i.test(
        privateShell,
      ),
      errors,
      'app/index.html: private app-shell marker is missing',
    );
    record(
      /<meta\b(?=[^>]*\bname="robots")(?=[^>]*\bcontent="noindex,\s*nofollow,\s*noarchive")[^>]*>/i.test(
        privateShell,
      ),
      errors,
      'app/index.html: noindex metadata is missing',
    );
    record(
      privateCssLinks.length > 0 &&
        privateCssLinks.every(({ rel }) => rel === 'stylesheet'),
      errors,
      'app/index.html: compiled styles must remain blocking',
    );
    record(
      !/data-ordenai-(?:deferred-style|style-fallback)|ordenai-prerender/i.test(
        privateShell,
      ),
      errors,
      'app/index.html: public prerender markers leaked into the private shell',
    );
    record(
      !privateShell.includes('/src/main.tsx'),
      errors,
      'app/index.html: development entrypoint leaked into production HTML',
    );
  } catch (error) {
    errors.push(
      `app/index.html: private app shell is missing (${error.code || error.message})`,
    );
  }

  try {
    const notFound = await readFile(path.join(resolvedDist, '404.html'), 'utf8');
    record(
      /name="robots"\s+content="noindex,\s*nofollow,\s*noarchive"/i.test(notFound),
      errors,
      '404.html: noindex metadata is missing',
    );
    record(
      countMatches(notFound, /<h1\b/gi) === 1,
      errors,
      '404.html: expected exactly one h1',
    );
  } catch (error) {
    errors.push(`404.html: output is missing (${error.code || error.message})`);
  }

  for (const page of BUSINESS_PAGES) {
    try {
      const html = await readFile(path.join(resolvedDist, page.path.slice(1), 'index.html'), 'utf8');
      const canonical = `https://ordenai.cloud${page.path}`;
      record(html.includes(`rel="canonical" href="${canonical}"`), errors, `${page.path}: incorrect canonical`);
      record(countMatches(html, /<h1\b/gi) === 1, errors, `${page.path}: expected exactly one h1`);
      record(html.includes(escapeHtml(page.heading)) && html.includes(escapeHtml(page.intro)), errors, `${page.path}: missing visible shared content`);
      for (const [question, answer] of page.faqs) record(html.includes(escapeHtml(question)) && html.includes(escapeHtml(answer)), errors, `${page.path}: incomplete answers`);
      for (const route of businessAlternates(page.key)) record(html.includes(`hreflang="${route.language}" href="https://ordenai.cloud${route.path}"`), errors, `${page.path}: missing reciprocal alternate`);
      record(!html.includes('noindex'), errors, `${page.path}: public business page cannot be noindex`);
      const schema = html.match(/id="ordenai-business-schema"[^>]*>([\s\S]*?)<\/script>/)?.[1];
      record(Boolean(schema && JSON.parse(schema)['@graph']), errors, `${page.path}: missing structured data`);
    } catch (error) { errors.push(`${page.path}: invalid business page (${error.message})`); }
  }

  try {
    const sitemap = await readFile(path.join(resolvedDist, 'sitemap.xml'), 'utf8');
    for (const page of BUSINESS_PAGES) record(sitemap.includes(`<loc>https://ordenai.cloud${page.path}</loc>`), errors, `sitemap.xml: missing ${page.path}`);
    for (const locale of MARKETING_LOCALES) {
      const canonical = canonicalForLocale(locale);
      record(
        sitemap.includes(`<loc>${canonical}</loc>`),
        errors,
        `sitemap.xml: missing ${canonical}`,
      );
    }
    for (const documentRoute of PUBLIC_DOCUMENT_ROUTES) {
      const canonical = canonicalForPublicDocument(
        documentRoute,
        'https://ordenai.cloud',
      );
      record(
        sitemap.includes(`<loc>${canonical}</loc>`),
        errors,
        `sitemap.xml: missing ${canonical}`,
      );
    }
    for (const privatePath of [
      '/login',
      '/signup',
      '/forgot-password',
      '/build-agent',
      '/invite',
      '/owner',
      '/super-admin',
      '/menu/',
    ]) {
      record(
        !sitemap.includes(privatePath),
        errors,
        `sitemap.xml: private route leaked (${privatePath})`,
      );
    }
  } catch (error) {
    errors.push(`sitemap.xml: output is missing (${error.code || error.message})`);
  }

  if (errors.length > 0) {
    throw new Error(
      `Prerendered SEO validation failed:\n${errors.map((error) => `- ${error}`).join('\n')}`,
    );
  }

  return {
    locales: MARKETING_LOCALES.length,
    publicDocuments: PUBLIC_DOCUMENT_ROUTES.length,
    hreflangLinksPerPage: HREFLANG_LINKS.length,
  };
}

const invokedDirectly =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  const result = await checkPrerenderedSeo();
  process.stdout.write(
    `Verified ${result.locales} localized marketing pages with ${result.hreflangLinksPerPage} hreflang links each and ${result.publicDocuments} route-specific public documents.\n`,
  );
}
