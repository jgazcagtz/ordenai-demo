import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BUSINESS_PAGES } from '../shared/business-pages.js';
import { businessAlternates } from '../shared/businessRoutes.js';
import { MARKETING_CONTENT } from '../shared/marketing-content.js';
import { buildCatalogMetadata, buildCatalogStructuredData } from '../shared/catalogSeo.js';
import { renderBusinessHtml } from '../scripts/prerender-marketing.mjs';
import { renderCatalog } from '../api/menu/[slug].js';

test('business pages render shared answers and reciprocal canonical translations', async () => {
  const template = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  for (const page of BUSINESS_PAGES) {
    const html = renderBusinessHtml(template, page);
    assert.equal((html.match(/<h1\b/g) || []).length, 1);
    assert.ok(html.includes(`<h1>${page.heading}</h1>`));
    assert.ok(html.includes(`href="https://ordenai.cloud${page.path}"`));
    assert.ok(html.includes(`lang="${page.language}"`));
    const data = JSON.parse(html.match(/id="ordenai-business-schema"[^>]*>([\s\S]*?)<\/script>/)[1]);
    const questions = data['@graph'].find(node => node['@type'] === 'FAQPage').mainEntity;
    assert.equal(questions.length, page.faqs.length);
    assert.ok(questions.every(question => html.includes(question.acceptedAnswer.text.replaceAll('&', '&amp;'))));
    for (const route of businessAlternates(page.key)) assert.ok(html.includes(`hreflang="${route.language}" href="https://ordenai.cloud${route.path}"`));
    assert.equal((html.match(/data-ordenai-hreflang/g) || []).length, 3);
    assert.ok(!html.includes('noindex'));
  }
  assert.equal(new Set(MARKETING_CONTENT.map(locale => locale.title)).size, 11);
});

const catalog = {
  businessType: 'retail_packaged', locale: 'es', currency: 'MXN', taxMode: 'exclusive',
  location: { name: 'Abarrotes La Esquina', address: 'Calle Uno 23', phone: '+525500000000' },
  items: [{ id: 'milk-1', name: 'Leche 1 L', priceMinor: 2590, available: true, sku: 'MILK-1', barcode: '4006381333931', brand: 'Marca', packLabel: '1 L', saleUnit: 'each' }],
};
test('retail catalog schema uses actual products and identifiers without asserting unknown stock', () => {
  const data = buildCatalogStructuredData(catalog, 'https://ordenai.cloud/menu/esquina');
  assert.equal(data['@graph'][0]['@type'], 'Store');
  const product = data['@graph'].find(node => node['@type'] === 'ItemList').itemListElement[0].item;
  assert.equal(product.sku, 'MILK-1'); assert.equal(product.gtin13, '4006381333931');
  assert.equal(product.offers.price, '25.90'); assert.equal(product.offers.availability, undefined);
  assert.equal(product.offers.priceSpecification.valueAddedTaxIncluded, false);
  const invalid = buildCatalogStructuredData({ ...catalog, items: [{ ...catalog.items[0], barcode: '1234567890123', stockAvailability: 'out_of_stock' }] }, 'https://ordenai.cloud/menu/esquina');
  const unavailable = invalid['@graph'][2].itemListElement[0].item;
  assert.equal(unavailable.gtin13, undefined);
  assert.equal(unavailable.offers.availability, 'https://schema.org/OutOfStock');
});

test('merchant HTML localizes metadata, escapes content, and exposes crawlable catalog pages', () => {
  const malicious = { ...catalog, location: { ...catalog.location, description: '</script><script>alert(1)</script>' } };
  const html = renderCatalog(malicious, 'esquina', { page: 2, pageCount: 3 });
  assert.ok(html.includes('Abarrotes La Esquina | Catálogo'));
  assert.ok(html.includes('href="https://ordenai.cloud/menu/esquina?page=2"'));
  assert.ok(html.includes('rel="next" href="https://ordenai.cloud/menu/esquina?page=3"'));
  assert.ok(html.includes('rel="prev" href="https://ordenai.cloud/menu/esquina"'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('Precio antes de impuestos'));
  assert.equal(buildCatalogMetadata({ ...catalog, locale: 'ar' }, '').direction, 'rtl');
  const serviceSchema = buildCatalogStructuredData({ ...catalog, businessType: 'services', items: [] }, 'https://ordenai.cloud/menu/esquina');
  assert.equal(serviceSchema['@graph'][0]['@type'], 'LocalBusiness');
  assert.ok(!JSON.stringify(serviceSchema).includes('MenuItem'));
  const foodSchema = buildCatalogStructuredData({ ...catalog, businessType: 'restaurant' }, 'https://ordenai.cloud/menu/esquina');
  assert.equal(foodSchema['@graph'][0]['@type'], 'Restaurant');
});
