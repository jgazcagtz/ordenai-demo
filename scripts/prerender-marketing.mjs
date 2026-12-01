import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BUSINESS_PAGES } from '../shared/business-pages.js';
import { BUSINESS_ROUTES, businessAlternates } from '../shared/businessRoutes.js';
import { businessPageSchema } from '../shared/businessSchema.js';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  HREFLANG_LINKS,
  MARKETING_LOCALES,
  PUBLIC_ORIGIN,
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

const FAQ_KEYS = ['faq_1_q', 'faq_1_a', 'faq_2_q', 'faq_2_a', 'faq_3_q', 'faq_3_a', 'faq_4_q', 'faq_4_a'];

function loadLandingFaqs(localeCode) {
  const catalogPath = path.join(PROJECT_ROOT, 'src', 'locales', `${localeCode}.json`);
  let catalog;
  try {
    catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  } catch {
    return [];
  }
  const landing = catalog && typeof catalog === 'object' ? catalog.landing : null;
  if (!landing) return [];
  const entries = [];
  for (let i = 0; i < FAQ_KEYS.length; i += 2) {
    const question = landing[FAQ_KEYS[i]];
    const answer = landing[FAQ_KEYS[i + 1]];
    if (typeof question === 'string' && question && typeof answer === 'string' && answer) {
      entries.push([question, answer]);
    }
  }
  return entries;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function replaceRequired(html, pattern, replacement, label) {
  let matched = false;
  const output = html.replace(pattern, (...args) => {
    matched = true;
    return typeof replacement === 'function' ? replacement(...args) : replacement;
  });

  if (!matched) {
    throw new Error(`Unable to prerender marketing HTML: missing ${label}.`);
  }
  return output;
}

function setAttribute(tag, name, value) {
  const attribute = ` ${name}="${escapeHtml(value)}"`;
  const pattern = new RegExp(`\\s${escapeRegExp(name)}=(?:"[^"]*"|'[^']*')`, 'i');
  if (pattern.test(tag)) {
    return tag.replace(pattern, attribute);
  }
  return tag.replace(
    /\s*\/?>$/,
    (ending) => `${attribute}${ending.includes('/') ? ' />' : '>'}`,
  );
}

function removeAttribute(tag, name) {
  const pattern = new RegExp(
    `\\s${escapeRegExp(name)}(?:=(?:"[^"]*"|'[^']*'|[^\\s>]+))?`,
    'gi',
  );
  return tag.replace(pattern, '');
}

function stripDeferredStyleFallbacks(html) {
  return html.replace(
    /\s*<noscript\b(?=[^>]*\bdata-ordenai-style-fallback\b)[^>]*>[\s\S]*?<\/noscript>/gi,
    '',
  );
}

function deferViteStylesheets(html) {
  const withoutFallbacks = stripDeferredStyleFallbacks(html);
  return withoutFallbacks.replace(
    /<link\b(?=[^>]*\bhref=(?:"\/assets\/[^"]+\.css"|'\/assets\/[^']+\.css'))(?=[^>]*(?:\brel=(?:"stylesheet"|'stylesheet')|\bdata-ordenai-deferred-style\b))[^>]*>/gi,
    (tag) => {
      let blockingTag = removeAttribute(tag, 'as');
      blockingTag = removeAttribute(blockingTag, 'onload');
      blockingTag = removeAttribute(
        blockingTag,
        'data-ordenai-deferred-style',
      );
      blockingTag = setAttribute(blockingTag, 'rel', 'stylesheet');

      let preloadTag = setAttribute(blockingTag, 'rel', 'preload');
      preloadTag = setAttribute(preloadTag, 'as', 'style');
      preloadTag = setAttribute(
        preloadTag,
        'data-ordenai-deferred-style',
        'true',
      );
      preloadTag = setAttribute(
        preloadTag,
        'onload',
        "this.onload=null;this.rel='stylesheet'",
      );

      return `${preloadTag}
    <noscript data-ordenai-style-fallback="true">${blockingTag}</noscript>`;
    },
  );
}

function replaceTagAttribute(
  html,
  tagName,
  markerName,
  markerValue,
  attributeName,
  attributeValue,
  label,
) {
  const pattern = new RegExp(
    `<${tagName}\\b(?=[^>]*\\b${escapeRegExp(markerName)}="${escapeRegExp(markerValue)}")[^>]*>`,
    'i',
  );
  return replaceRequired(
    html,
    pattern,
    (tag) => setAttribute(tag, attributeName, attributeValue),
    label,
  );
}

function renderHreflangLinks() {
  return HREFLANG_LINKS.map(
    ({ hreflang, href }) =>
      `    <link data-ordenai-hreflang rel="alternate" hreflang="${escapeHtml(hreflang)}" href="${escapeHtml(href)}" />`,
  ).join('\n');
}

function renderOgLocaleAlternates(currentLocale) {
  return MARKETING_LOCALES.filter(({ ogLocale }) => ogLocale !== currentLocale)
    .map(
      ({ ogLocale }) =>
        `    <meta property="og:locale:alternate" content="${escapeHtml(ogLocale)}" />`,
    )
    .join('\n');
}

function renderStructuredWebPage(locale, canonical) {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: locale.title,
    url: canonical,
    description: locale.description,
    inLanguage: locale.code,
    isPartOf: {
      '@type': 'WebSite',
      name: 'OrdenAI',
      url: `${PUBLIC_ORIGIN}/`,
    },
    primaryImageOfPage: {
      '@type': 'ImageObject',
      url: `${PUBLIC_ORIGIN}/og-ordenai-1200x630.png`,
      width: 1200,
      height: 630,
    },
  };

  return `<!-- Structured Data - WebPage -->
    <script id="ordenai-localized-webpage" type="application/ld+json">
${JSON.stringify(schema, null, 2)
  .split('\n')
  .map((line) => `    ${line}`)
  .join('\n')}
    </script>`;
}

function renderStructuredFaq(locale, faqEntries) {
  if (!faqEntries || faqEntries.length === 0) return '';
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    '@id': `${PUBLIC_ORIGIN}${locale.path}#faq`,
    inLanguage: locale.code,
    mainEntity: faqEntries.map(([question, answer]) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: { '@type': 'Answer', text: answer },
    })),
  };

  return `<!-- Structured Data - FAQPage -->
    <script id="ordenai-landing-faq" type="application/ld+json">
${JSON.stringify(schema, null, 2)
  .split('\n')
  .map((line) => `    ${line}`)
  .join('\n')}
    </script>`;
}

function renderStaticMarketingContent(locale) {
  const featureItems = locale.features
    .map((feature) => `            <li>${escapeHtml(feature)}</li>`)
    .join('\n');

  const businessLinks = BUSINESS_ROUTES.filter(route => route.language === (locale.code === 'es' ? 'es' : 'en'))
    .map(route => `<a lang="${route.language}" href="${route.path}">${escapeHtml(route.label)}</a>`).join(' · ');
  return `<!-- ordenai-prerender:start -->
    <div id="root">
      <div data-prerendered-marketing data-locale="${escapeHtml(locale.code)}">
        <header class="prerender-header">
          <a class="prerender-brand" href="${escapeHtml(locale.path)}" aria-label="OrdenAI">Orden<span>AI</span></a>
          <a class="prerender-signin" href="/login">${escapeHtml(locale.secondaryCta)}</a>
        </header>
        <main id="main-content" class="prerender-main">
          <section class="prerender-hero" aria-labelledby="prerender-title">
            <p class="prerender-eyebrow">${escapeHtml(locale.eyebrow)}</p>
            <h1 id="prerender-title">${escapeHtml(locale.heading)}</h1>
            <p class="prerender-intro">${escapeHtml(locale.intro)}</p>
            <div class="prerender-actions">
              <a class="prerender-primary" href="/signup">${escapeHtml(locale.primaryCta)}</a>
              <a class="prerender-secondary" href="/login">${escapeHtml(locale.secondaryCta)}</a>
            </div>
          </section>
          <section class="prerender-features" aria-labelledby="prerender-features-title">
            <h2 id="prerender-features-title">${escapeHtml(locale.featureHeading)}</h2>
            <ul>
${featureItems}
            </ul>
            <nav aria-label="OrdenAI">${businessLinks}</nav>
          </section>
        </main>
        <footer class="prerender-footer">
          <span>© OrdenAI</span>
          <nav aria-label="OrdenAI">
            <a href="/privacy">Privacy</a>
            <a href="/terms">Terms</a>
            <a href="/accessibility">Accessibility</a>
            <a href="/security">Security</a>
          </nav>
        </footer>
      </div>
    </div>
    <!-- ordenai-prerender:end -->`;
}

function renderStaticPublicDocumentContent(documentRoute) {
  const sections = documentRoute.sections
    .map(
      ({ heading, body }) => `          <section>
            <h2>${escapeHtml(heading)}</h2>
            <p>${escapeHtml(body)}</p>
          </section>`,
    )
    .join('\n');

  return `<!-- ordenai-prerender:start -->
    <div id="root">
      <div data-prerendered-public-document data-route="${escapeHtml(documentRoute.path)}">
        <header class="prerender-header">
          <a class="prerender-brand" href="/" aria-label="OrdenAI">Orden<span>AI</span></a>
          <a class="prerender-signin" href="/login">Iniciar sesión</a>
        </header>
        <main id="main-content" class="prerender-document-main">
          <a class="prerender-document-back" href="/">Volver al inicio</a>
          <p class="prerender-eyebrow">${escapeHtml(documentRoute.eyebrow)}</p>
          <h1>${escapeHtml(documentRoute.heading)}</h1>
          <p class="prerender-intro">${escapeHtml(documentRoute.intro)}</p>
          <div class="prerender-document-sections">
${sections}
          </div>
          <aside class="prerender-document-contact">
            <strong>¿Necesitas ayuda?</strong>
            <a href="mailto:support@ordenai.cloud">support@ordenai.cloud</a>
          </aside>
        </main>
        <footer class="prerender-footer">
          <span>© OrdenAI</span>
          <nav aria-label="OrdenAI">
            <a href="/privacy">Privacidad</a>
            <a href="/terms">Términos</a>
            <a href="/accessibility">Accesibilidad</a>
            <a href="/security">Seguridad</a>
            <a href="/status">Estado</a>
          </nav>
        </footer>
      </div>
    </div>
    <!-- ordenai-prerender:end -->`;
}

const PRERENDER_STYLES = `    <style id="ordenai-prerender-style">
      [data-prerendered-marketing] { min-height: 100vh; color: #10243e; background: radial-gradient(circle at 80% 0%, #fff0e6 0, transparent 34rem), #fffaf6; font-family: Outfit, system-ui, -apple-system, sans-serif; }
      [data-prerendered-public-document] { min-height: 100vh; color: #10243e; background: #fffaf6; font-family: Outfit, ui-sans-serif, system-ui, sans-serif; }
      [data-prerendered-public-document][data-business-page] { --text-primary:#0f172a; --text-secondary:#475569; --text-muted:#9a3412; --accent-color:#c2410c; --accent-hover:#9a3412; color:var(--text-primary); }
      [data-prerendered-public-document][data-business-page] :is(h1,h2,h3) { color:var(--text-primary); }
      [data-prerendered-public-document][data-business-page] .prerender-intro { color:var(--text-secondary); }
      [data-prerendered-public-document][data-business-page] a.prerender-primary,
      [data-prerendered-public-document][data-business-page] a.prerender-primary:hover { color:#fff; background:#c2410c; border-color:#c2410c; }
      [data-prerendered-marketing] *, [data-prerendered-marketing] *::before, [data-prerendered-marketing] *::after { box-sizing: border-box; }
      [data-prerendered-public-document] *, [data-prerendered-public-document] *::before, [data-prerendered-public-document] *::after { box-sizing: border-box; }
      .prerender-header, .prerender-main, .prerender-footer { width: min(72rem, calc(100% - 2rem)); margin-inline: auto; }
      .prerender-document-main { width: min(52rem, calc(100% - 2rem)); margin-inline: auto; padding-block: clamp(2.5rem, 8vw, 6rem); }
      .prerender-header { min-height: 4.75rem; display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
      .prerender-brand { color: #10243e; font-size: 1.5rem; font-weight: 800; text-decoration: none; }
      .prerender-brand span, .prerender-eyebrow { color: #ea580c; }
      .prerender-signin, .prerender-primary, .prerender-secondary { min-height: 2.75rem; display: inline-flex; align-items: center; justify-content: center; border-radius: .75rem; padding: .65rem 1rem; font-weight: 700; text-decoration: none; }
      .prerender-signin, .prerender-secondary { color: #10243e; border: 1px solid #d8dee7; background: #fff; }
      .prerender-main { width: min(72rem, calc(100% - 3rem)); display: grid; gap: clamp(2rem, 6vw, 5rem); padding-block: clamp(3.5rem, 10vw, 8rem); }
      .prerender-hero { max-width: 52rem; }
      .prerender-eyebrow { margin: 0 0 1rem; font-size: .85rem; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; }
      .prerender-hero h1 { max-width: 64rem; margin: 0; font-size: clamp(2.5rem, 6vw, 4.75rem); font-weight: 800; line-height: 1.05; letter-spacing: -.025em; }
      .prerender-intro { max-width: 44rem; margin: 1.5rem 0 0; color: #43546a; font-size: clamp(1.05rem, 2vw, 1.25rem); line-height: 1.65; }
      [data-prerendered-marketing] .prerender-intro { max-width: 42rem; font-size: 1.125rem; line-height: 1.625; }
      .prerender-actions { display: flex; flex-wrap: wrap; gap: .75rem; margin-top: 2rem; }
      .prerender-primary { color: #fff; background: #ea580c; border: 1px solid #ea580c; }
      .prerender-features { padding: clamp(1.5rem, 5vw, 3rem); border: 1px solid #e7e9ee; border-radius: 1.5rem; background: rgba(255,255,255,.88); box-shadow: 0 1.25rem 4rem rgba(16,36,62,.08); }
      .prerender-features h2 { margin-top: 0; font-size: clamp(1.5rem, 4vw, 2.25rem); }
      .prerender-features ul { display: grid; gap: 1rem; margin: 1.5rem 0 0; padding-inline-start: 1.25rem; color: #43546a; line-height: 1.6; }
      .prerender-footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 1rem; padding-block: 2rem; border-top: 1px solid #e7e9ee; color: #53657b; }
      .prerender-footer nav { display: flex; flex-wrap: wrap; gap: 1rem; }
      .prerender-footer a { color: inherit; }
      .prerender-document-back { display: inline-flex; margin-bottom: 2rem; color: #43546a; font-weight: 700; }
      .prerender-document-main h1 { margin: 0; font-size: clamp(2.2rem, 7vw, 4.25rem); line-height: 1.05; letter-spacing: -.035em; }
      .prerender-document-sections { display: grid; gap: 1rem; margin-top: 2.5rem; }
      .prerender-document-sections section, .prerender-document-contact { padding: clamp(1.25rem, 4vw, 2rem); border: 1px solid #e7e9ee; border-radius: 1rem; background: #fff; }
      .prerender-document-sections h2 { margin: 0 0 .75rem; font-size: 1.35rem; }
      .prerender-document-sections p { margin: 0; color: #43546a; line-height: 1.7; }
      .prerender-document-contact { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .75rem; margin-top: 1rem; }
      .prerender-document-contact a { color: #c2410c; font-weight: 700; }
      @media (min-width: 48rem) { .prerender-main { grid-template-columns: minmax(0, 1.35fr) minmax(18rem, .65fr); align-items: center; } }
      @media (min-width: 48rem) { [data-prerendered-marketing] .prerender-intro { font-size: 1.25rem; } }
    </style>`;

export function renderMarketingHtml(template, locale, landingFaqEntries = []) {
  const canonical = canonicalForLocale(locale);
  let html = stripDeferredStyleFallbacks(template);

  html = html.replace(
    /\s*<style\b(?=[^>]*\bid="ordenai-prerender-style")[^>]*>[\s\S]*?<\/style>/i,
    '',
  );
  html = replaceRequired(
    html,
    /<html\b[^>]*>/i,
    (tag) => setAttribute(setAttribute(tag, 'lang', locale.code), 'dir', locale.dir),
    'html element',
  );
  html = replaceRequired(
    html,
    /<title\b[^>]*>[\s\S]*?<\/title>/i,
    `<title id="meta-title">${escapeHtml(locale.title)}</title>`,
    'document title',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'id',
    'meta-title-tag',
    'content',
    locale.title,
    'title metadata',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'id',
    'meta-desc',
    'content',
    locale.description,
    'description metadata',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'name',
    'language',
    'content',
    locale.code,
    'language metadata',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'name',
    'robots',
    'content',
    'index, follow',
    'robots metadata',
  );
  html = replaceTagAttribute(
    html,
    'link',
    'rel',
    'canonical',
    'href',
    canonical,
    'canonical link',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'property',
    'og:url',
    'content',
    canonical,
    'Open Graph URL',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'id',
    'og-title',
    'content',
    locale.title,
    'Open Graph title',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'id',
    'og-desc',
    'content',
    locale.description,
    'Open Graph description',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'property',
    'og:locale',
    'content',
    locale.ogLocale,
    'Open Graph locale',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'name',
    'twitter:url',
    'content',
    canonical,
    'Twitter URL',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'id',
    'tw-title',
    'content',
    locale.title,
    'Twitter title',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'id',
    'tw-desc',
    'content',
    locale.description,
    'Twitter description',
  );

  html = html.replace(
    /\s*<link\b(?=[^>]*\bdata-ordenai-hreflang\b)[^>]*\/?>/gi,
    '',
  );
  html = replaceRequired(
    html,
    /<!-- Alternate Language Tags -->/,
    `<!-- Alternate Language Tags -->\n${renderHreflangLinks()}`,
    'alternate language marker',
  );

  html = html.replace(
    /\s*<meta\b(?=[^>]*\bproperty="og:locale:alternate")[^>]*\/?>/gi,
    '',
  );
  html = replaceRequired(
    html,
    /<meta\b(?=[^>]*\bproperty="og:locale")[^>]*\/?>/i,
    (tag) => `${tag}\n${renderOgLocaleAlternates(locale.ogLocale)}`,
    'Open Graph locale tag',
  );

  html = replaceRequired(
    html,
    /<!-- Structured Data - WebPage -->\s*<script\b[^>]*type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>/i,
    `${renderStructuredWebPage(locale, canonical)}\n${renderStructuredFaq(locale, landingFaqEntries)}`.trim(),
    'WebPage structured data',
  );
  html = html.replace(/(<script\b[^>]*id="ordenai-software"[^>]*>)([\s\S]*?)(<\/script>)/i, (_match, opening, data, closing) => {
    const schema = JSON.parse(data); schema.description = locale.description; schema.inLanguage = locale.code;
    schema.featureList = locale.features;
    return `${opening}${JSON.stringify(schema).replaceAll('<', '\\u003c')}${closing}`;
  });
  html = html.replace(/\s*<noscript>[\s\S]*?<\/noscript>/i, '');
  const staticContent = renderStaticMarketingContent(locale);
  if (/<!-- ordenai-prerender:start -->/i.test(html)) {
    html = replaceRequired(
      html,
      /<!-- ordenai-prerender:start -->[\s\S]*?<!-- ordenai-prerender:end -->/i,
      staticContent,
      'existing prerendered React root',
    );
  } else {
    html = replaceRequired(
      html,
      /<div id="root"><\/div>/i,
      staticContent,
      'React root',
    );
  }
  html = deferViteStylesheets(html);
  html = replaceRequired(
    html,
    /<\/head>/i,
    `${PRERENDER_STYLES}\n  </head>`,
    'head closing tag',
  );

  return `${html.trimEnd()}\n`;
}

export function renderBusinessHtml(template, page) {
  const locale = MARKETING_LOCALES.find(row => row.code === page.language);
  let html = renderMarketingHtml(template, { ...locale, ...page, code: page.language,
    features: page.sections.map(section => section.heading) });
  const alternatives = businessAlternates(page.key);
  const alternateLinks = [...alternatives.map(route => ({ code: route.language, path: route.path })),
    { code: 'x-default', path: alternatives.find(route => route.language === 'es').path }];
  html = html.replace(/\s*<link\b(?=[^>]*\bdata-ordenai-hreflang\b)[^>]*\/?>/gi, '');
  html = html.replace('</head>', `${alternateLinks.map(route => `<link data-ordenai-hreflang rel="alternate" hreflang="${route.code}" href="${PUBLIC_ORIGIN}${route.path}" />`).join('\n')}
    <script id="ordenai-business-schema" type="application/ld+json">${JSON.stringify(businessPageSchema(page)).replaceAll('<', '\\u003c')}</script></head>`);
  const spanish = page.language === 'es';
  const content = `<!-- ordenai-prerender:start --><div id="root"><div data-prerendered-public-document data-business-page="${page.key}">
    <header class="prerender-header"><a class="prerender-brand" href="${locale.path}">Orden<span>AI</span></a><nav>${alternatives.filter(route => route.language !== page.language).map(route => `<a href="${route.path}" lang="${route.language}" hreflang="${route.language}">${route.language === 'es' ? 'Español' : 'English'}</a>`).join(' ')} <a class="prerender-signin" href="/login">${escapeHtml(locale.secondaryCta)}</a></nav></header>
    <main id="main-content" class="prerender-document-main"><nav><a href="${locale.path}">OrdenAI</a> / ${escapeHtml(page.label)}</nav>
    <h1>${escapeHtml(page.heading)}</h1><p class="prerender-intro">${escapeHtml(page.intro)}</p><p><a class="prerender-primary" href="/signup">${escapeHtml(locale.primaryCta)}</a></p>
    <div class="prerender-document-sections">${page.sections.map(section => `<section><h2>${escapeHtml(section.heading)}</h2><p>${escapeHtml(section.body)}</p><ul>${section.bullets.map(bullet => `<li>${escapeHtml(bullet)}</li>`).join('')}</ul></section>`).join('')}</div>
    <section id="questions"><h2>${spanish ? 'Preguntas frecuentes' : 'Common questions'}</h2>${page.faqs.map(([question, answer]) => `<details><summary>${escapeHtml(question)}</summary><p>${escapeHtml(answer)}</p></details>`).join('')}</section>
    <section><h2>${spanish ? 'Más formas de usar OrdenAI' : 'More ways to use OrdenAI'}</h2>${BUSINESS_ROUTES.filter(route => route.language === page.language && route.key !== page.key).map(route => `<p><a href="${route.path}">${escapeHtml(route.label)}</a></p>`).join('')}</section></main>
    <footer class="prerender-footer"><span>© OrdenAI</span><nav><a href="/privacy">${spanish ? 'Privacidad' : 'Privacy'}</a><a href="/terms">${spanish ? 'Términos' : 'Terms'}</a><a href="/security">${spanish ? 'Seguridad' : 'Security'}</a><a href="mailto:support@ordenai.cloud">support@ordenai.cloud</a></nav></footer>
    </div></div><!-- ordenai-prerender:end -->`;
  return html.replace(/<!-- ordenai-prerender:start -->[\s\S]*?<!-- ordenai-prerender:end -->/i, content);
}

export function renderPublicDocumentHtml(template, documentRoute) {
  const canonical = canonicalForPublicDocument(documentRoute, PUBLIC_ORIGIN);
  const pageSchema = {
    ...documentRoute,
    code: 'es',
  };
  let html = stripDeferredStyleFallbacks(template);

  html = html.replace(
    /\s*<style\b(?=[^>]*\bid="ordenai-prerender-style")[^>]*>[\s\S]*?<\/style>/i,
    '',
  );
  html = replaceRequired(
    html,
    /<html\b[^>]*>/i,
    (tag) => setAttribute(setAttribute(tag, 'lang', 'es'), 'dir', 'ltr'),
    'html element',
  );
  html = replaceRequired(
    html,
    /<title\b[^>]*>[\s\S]*?<\/title>/i,
    `<title id="meta-title">${escapeHtml(documentRoute.title)}</title>`,
    'document title',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'id',
    'meta-title-tag',
    'content',
    documentRoute.title,
    'title metadata',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'id',
    'meta-desc',
    'content',
    documentRoute.description,
    'description metadata',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'name',
    'language',
    'content',
    'es',
    'language metadata',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'name',
    'robots',
    'content',
    'index, follow',
    'robots metadata',
  );
  html = replaceTagAttribute(
    html,
    'link',
    'rel',
    'canonical',
    'href',
    canonical,
    'canonical link',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'property',
    'og:url',
    'content',
    canonical,
    'Open Graph URL',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'id',
    'og-title',
    'content',
    documentRoute.title,
    'Open Graph title',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'id',
    'og-desc',
    'content',
    documentRoute.description,
    'Open Graph description',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'property',
    'og:locale',
    'content',
    'es_MX',
    'Open Graph locale',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'name',
    'twitter:url',
    'content',
    canonical,
    'Twitter URL',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'id',
    'tw-title',
    'content',
    documentRoute.title,
    'Twitter title',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'id',
    'tw-desc',
    'content',
    documentRoute.description,
    'Twitter description',
  );
  html = html.replace(
    /\s*<link\b(?=[^>]*\bdata-ordenai-hreflang\b)[^>]*\/?>/gi,
    '',
  );
  html = html.replace(
    /\s*<meta\b(?=[^>]*\bproperty="og:locale:alternate")[^>]*\/?>/gi,
    '',
  );
  html = replaceRequired(
    html,
    /<!-- Structured Data - WebPage -->\s*<script\b[^>]*type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>/i,
    renderStructuredWebPage(pageSchema, canonical),
    'WebPage structured data',
  );
  html = html.replace(/\s*<noscript>[\s\S]*?<\/noscript>/i, '');
  const staticContent = renderStaticPublicDocumentContent(documentRoute);
  if (/<!-- ordenai-prerender:start -->/i.test(html)) {
    html = replaceRequired(
      html,
      /<!-- ordenai-prerender:start -->[\s\S]*?<!-- ordenai-prerender:end -->/i,
      staticContent,
      'existing prerendered React root',
    );
  } else {
    html = replaceRequired(
      html,
      /<div id="root"><\/div>/i,
      staticContent,
      'React root',
    );
  }
  html = deferViteStylesheets(html);
  html = replaceRequired(
    html,
    /<\/head>/i,
    `${PRERENDER_STYLES}\n  </head>`,
    'head closing tag',
  );

  return `${html.trimEnd()}\n`;
}

export function renderPrivateAppShell(template) {
  let html = template.replace(
    /\s*<meta\b(?=[^>]*\bname="ordenai-app-shell")[^>]*\/?>/gi,
    '',
  );
  html = replaceTagAttribute(
    html,
    'meta',
    'name',
    'robots',
    'content',
    'noindex, nofollow, noarchive',
    'robots metadata',
  );
  html = replaceRequired(
    html,
    /<\/head>/i,
    '    <meta name="ordenai-app-shell" content="private" />\n  </head>',
    'head closing tag',
  );
  return `${html.trimEnd()}\n`;
}

export async function prerenderMarketing({
  distDir = DIST_DIR,
} = {}) {
  const resolvedDist = path.resolve(distDir);
  if (path.basename(resolvedDist).toLowerCase() !== 'dist') {
    throw new Error(`Refusing to prerender outside a dist directory: ${resolvedDist}`);
  }

  const templatePath = path.join(resolvedDist, 'index.html');
  const privateShellRelativePath = 'app/index.html';
  const privateShellPath = path.join(resolvedDist, privateShellRelativePath);
  let template = await readFile(templatePath, 'utf8');
  try {
    const existingPrivateShell = await readFile(privateShellPath, 'utf8');
    if (existingPrivateShell.includes('name="ordenai-app-shell"')) {
      template = existingPrivateShell;
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  const written = [];

  await mkdir(path.dirname(privateShellPath), { recursive: true });
  await writeFile(privateShellPath, renderPrivateAppShell(template), 'utf8');
  written.push(privateShellRelativePath);

  for (const locale of MARKETING_LOCALES) {
    const relativeOutputPath = outputPathForLocale(locale);
    const outputPath = path.resolve(resolvedDist, relativeOutputPath);
    if (
      outputPath !== resolvedDist &&
      !outputPath.startsWith(`${resolvedDist}${path.sep}`)
    ) {
      throw new Error(`Unsafe prerender output path: ${outputPath}`);
    }
    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, renderMarketingHtml(template, locale, loadLandingFaqs(locale.code)), 'utf8');
    written.push(relativeOutputPath);
  }

  for (const page of BUSINESS_PAGES) {
    const relativeOutputPath = `${page.path.slice(1)}/index.html`;
    const outputPath = path.resolve(resolvedDist, relativeOutputPath);
    if (!outputPath.startsWith(`${resolvedDist}${path.sep}`)) throw new Error('Unsafe business page path');
    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, renderBusinessHtml(template, page), 'utf8');
    written.push(relativeOutputPath);
  }

  for (const documentRoute of PUBLIC_DOCUMENT_ROUTES) {
    const relativeOutputPath = documentRoute.outputPath;
    const outputPath = path.resolve(resolvedDist, relativeOutputPath);
    if (!outputPath.startsWith(`${resolvedDist}${path.sep}`)) {
      throw new Error(`Unsafe prerender output path: ${outputPath}`);
    }
    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(
      outputPath,
      renderPublicDocumentHtml(template, documentRoute),
      'utf8',
    );
    written.push(relativeOutputPath);
  }

  const sitemapRows = [
    ...MARKETING_LOCALES.map(locale => ({ path: locale.path, alternates: HREFLANG_LINKS })),
    ...BUSINESS_PAGES.map(page => ({ path: page.path, alternates: [
      ...businessAlternates(page.key).map(route => ({ hreflang: route.language, href: `${PUBLIC_ORIGIN}${route.path}` })),
      { hreflang: 'x-default', href: `${PUBLIC_ORIGIN}${businessAlternates(page.key).find(route => route.language === 'es').path}` },
    ] })),
    ...PUBLIC_DOCUMENT_ROUTES.map(route => ({ path: route.path, alternates: [] })),
  ];
  await writeFile(path.join(resolvedDist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${sitemapRows.map(row => `<url><loc>${PUBLIC_ORIGIN}${row.path}</loc>${row.alternates.map(link => `<xhtml:link rel="alternate" hreflang="${link.hreflang}" href="${link.href}"/>`).join('')}</url>`).join('\n')}\n</urlset>\n`, 'utf8');
  return written;
}

const invokedDirectly =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  const written = await prerenderMarketing();
  process.stdout.write(
    `Prerendered ${MARKETING_LOCALES.length} localized marketing pages and ${PUBLIC_DOCUMENT_ROUTES.length} public documents: ${written.join(', ')}\n`,
  );
}
