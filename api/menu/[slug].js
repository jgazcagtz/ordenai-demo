import { getAdminDb } from '../_firebaseAdmin.js';
import { resolveOrBootstrapPublicCatalog } from '../_legacyPublicCatalog.js';
import { buildCatalogMetadata, buildCatalogStructuredData, catalogOpeningHours } from '../../shared/catalogSeo.js';
import { loadPublishedCatalogItems } from '../_commercePrimitives.js';
import { sanitizePublicCatalog } from '../_orderCore.js';
import { annotatePublicInventory } from '../_publicInventory.js';
import {
    formatMinorCurrency,
    minorUnitsToDecimalString,
} from '../_currency.js';

const DEFAULT_ORIGIN = 'https://ordenai.cloud';

function escapeHtml(value) {
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

function safeOrigin() {
    try {
        const parsed = new URL(process.env.ORDENAI_PUBLIC_ORIGIN || DEFAULT_ORIGIN);
        if (parsed.protocol !== 'https:') return DEFAULT_ORIGIN;
        return parsed.origin;
    } catch {
        return DEFAULT_ORIGIN;
    }
}

function routeSlug(req) {
    if (typeof req.query?.slug === 'string') return req.query.slug;
    const pathname = new URL(req.url || '/', DEFAULT_ORIGIN).pathname;
    return decodeURIComponent(pathname.split('/').filter(Boolean).at(-1) || '');
}

function priceLabel(amountMinor, currency, locale) {
    try {
        return formatMinorCurrency(
            Number(amountMinor || 0),
            currency,
            locale || 'es'
        );
    } catch {
        return `${currency} ${minorUnitsToDecimalString(
            Number(amountMinor || 0),
            currency
        )}`;
    }
}


export function renderCatalog(catalog, slug, { page = 1, pageCount = 1 } = {}) {
    const origin = safeOrigin();
    const baseUrl = `${origin}/menu/${encodeURIComponent(slug)}`;
    const canonicalUrl = `${baseUrl}${page > 1 ? `?page=${page}` : ''}`;
    const metadata = buildCatalogMetadata(catalog, canonicalUrl);
    const description = (
        catalog.location.description ||
        metadata.description
    ).slice(0, 180);
    const direction = String(catalog.locale || 'es')
        .toLowerCase()
        .split('-')[0] === 'ar'
        ? 'rtl'
        : 'ltr';
    const items = catalog.items
        .map((item) => `
            <article class="menu-item" id="product-${escapeHtml(item.id)}" data-available="${item.available ? 'true' : 'false'}">
              <div>
                <h2>${escapeHtml(item.name)}</h2>
                ${item.description
                    ? `<p>${escapeHtml(item.description)}</p>`
                    : ''}
              </div>
              <strong>${escapeHtml(priceLabel(
                  item.priceMinor,
                  catalog.currency,
                  catalog.locale
              ))}${item.saleUnit && item.saleUnit !== 'each' ? ` / ${escapeHtml(item.saleUnit)}` : ''}</strong>
            </article>`)
        .join('');
    const jsonLd = JSON.stringify(buildCatalogStructuredData(catalog, canonicalUrl)).replaceAll('<', '\\u003c');
    const socialImage = metadata.image;
    const pagination = pageCount > 1 ? `<nav aria-label="${escapeHtml(metadata.label)}">${page > 1 ? `<a rel="prev" href="${baseUrl}${page > 2 ? `?page=${page - 1}` : ''}">${metadata.previous}</a>` : ''} <span>${page} / ${pageCount}</span> ${page < pageCount ? `<a rel="next" href="${baseUrl}?page=${page + 1}">${metadata.next}</a>` : ''}</nav>` : '';

    return `<!doctype html>
<html lang="${escapeHtml(catalog.locale || 'es')}" dir="${direction}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <title>${escapeHtml(metadata.title)}</title>
    <meta name="description" content="${escapeHtml(description)}" />
    <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${escapeHtml(metadata.title)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
    <meta property="og:image" content="${escapeHtml(socialImage)}" />
    ${!catalog.location.logoUrl ? '<meta property="og:image:width" content="1200" /><meta property="og:image:height" content="630" />' : ''}
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:image" content="${escapeHtml(socialImage)}" />
    <link rel="stylesheet" href="/assets/app.css" />
    <script id="ordenai-catalog-schema" type="application/ld+json">${jsonLd}</script>
    <style>
      :root{color-scheme:light;--brand:#f97316;--navy:#0f172a}
      *{box-sizing:border-box}body{margin:0;background:#fffaf5;color:var(--navy);font:16px/1.5 system-ui,sans-serif}
      .ssr-menu{width:min(100% - 2rem,72rem);margin:auto;padding:max(1.5rem,env(safe-area-inset-top)) 0 4rem}
      .ssr-menu header{padding:1.25rem;border-radius:1rem;background:linear-gradient(135deg,#fff,#ffedd5);border:1px solid #fed7aa}
      .ssr-menu h1{font-size:clamp(1.75rem,5vw,3rem);margin:0}.ssr-menu header p{max-width:65ch}
      .menu-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,19rem),1fr));gap:.75rem;margin-top:1rem}
      .menu-item{min-height:7rem;display:flex;justify-content:space-between;gap:1rem;padding:1rem;border-radius:.8rem;background:white;border:1px solid #e2e8f0}
      .menu-item h2{font-size:1rem;margin:0}.menu-item p{color:#475569;margin:.35rem 0 0}.menu-item strong{color:#c2410c;white-space:nowrap}
      .menu-item[data-available=false]{opacity:.55}.noscript{padding:.75rem;margin-top:1rem;background:#fff7ed;border-radius:.5rem}
    </style>
  </head>
  <body>
    <div id="root">
      <main class="ssr-menu" id="main-content">
        <header>
          <p>OrdenAI</p>
          <h1>${escapeHtml(catalog.location.name)}</h1>
          ${catalog.location.description
              ? `<p>${escapeHtml(catalog.location.description)}</p>`
              : ''}
          ${catalog.location.address ? `<p>${escapeHtml(catalog.location.address)}</p>` : ''}
          ${catalog.location.phone ? `<p>${escapeHtml(catalog.location.phone)}</p>` : ''}
          ${catalogOpeningHours(catalog).map(window => `<p>${escapeHtml(window.label)}: ${escapeHtml(window.opens)}–${escapeHtml(window.closes)}</p>`).join('')}
          ${catalog.taxMode === 'exclusive' ? `<p>${escapeHtml(metadata.priceBeforeTax)}</p>` : ''}
        </header>
        <section class="menu-grid" aria-label="${escapeHtml(metadata.label)}">${items}</section>
        ${pagination}
        <noscript><p class="noscript">${escapeHtml(metadata.jsRequired)}</p></noscript>
      </main>
    </div>
    <script type="module" src="/assets/public-menu.js"></script>
  </body>
</html>`;
}

function renderUnavailable(statusCode) {
    const title = statusCode === 404 ? 'Menu not found' : 'Menu unavailable';
    return `<!doctype html><html lang="en"><head><meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width,initial-scale=1" />
      <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
      <meta name="robots" content="noindex,nofollow" />
      <title>${title} | OrdenAI</title></head>
      <body><main><h1>${title}</h1><p>Please verify the menu address or try again later.</p></main></body></html>`;
}

export default async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.statusCode = 405;
        res.setHeader('Allow', 'GET, HEAD');
        res.end();
        return;
    }

    try {
        const requestedSlug = routeSlug(req);
        const resolved = await resolveOrBootstrapPublicCatalog(requestedSlug, {
            db: getAdminDb(),
        });
        if (resolved.slug !== requestedSlug) {
            res.statusCode = 308;
            res.setHeader('Location', `/menu/${encodeURIComponent(resolved.slug)}`);
            res.setHeader('Cache-Control', 'public, max-age=300');
            res.end();
            return;
        }

        const pageInput = new URL(req.url || '/', DEFAULT_ORIGIN).searchParams.get('page') || '1';
        const page = Number(pageInput);
        const pageCount = Math.max(1, Number(resolved.catalog.pageCount || 1));
        if (!/^[1-9][0-9]*$/.test(pageInput) || !Number.isSafeInteger(page) || page > pageCount) {
            const error = new Error('Catalog page not found'); error.statusCode = 404; throw error;
        }
        const hydrated = await loadPublishedCatalogItems(resolved.catalog, { db: getAdminDb(), pageIndex: page - 1 });
        const catalog = await annotatePublicInventory(sanitizePublicCatalog(resolved.slug, hydrated), { db: getAdminDb() });
        const html = renderCatalog(catalog, resolved.slug, { page, pageCount });
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader(
            'Cache-Control',
            'public, max-age=0, s-maxage=300, stale-while-revalidate=600'
        );
        res.setHeader('X-Robots-Tag', 'index, follow');
        res.end(req.method === 'HEAD' ? '' : html);
    } catch (error) {
        const notFound = error?.code === 'catalog_not_found' ||
            error?.statusCode === 404;
        const statusCode = notFound ? 404 : 503;
        res.statusCode = statusCode;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
        res.end(req.method === 'HEAD' ? '' : renderUnavailable(statusCode));
    }
}
