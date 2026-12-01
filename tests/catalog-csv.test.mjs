import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCatalogCsv } from '../shared/catalogCsv.js';

test('retail CSV preserves quoted commas, newlines and escaped quotes', () => {
    const parsed = parseCatalogCsv('name,price,description,sku\r\n"Rice, premium",25.50,"First line\nA ""quoted"" value",RICE-1\r\n');
    assert.equal(parsed.errors.length, 0);
    assert.deepEqual(parsed.items[0], { name: 'Rice, premium', price: '25.50', description: 'First line\nA "quoted" value', sku: 'RICE-1' });
});
test('CSV rejects negative or malformed prices instead of stripping characters', () => {
    const parsed = parseCatalogCsv('name,price\nRice,-10\nMilk,"2,500"\nWater,abc\nBread,0');
    assert.equal(parsed.errors.length, 3);
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0].price, '0');
});
test('CSV validates retail units, duplicate SKU identities and Spanish headers', () => {
    const parsed = parseCatalogCsv('nombre;precio;sku;unidad;marca\nArroz;20;A;kg;Casa\nArroz;30;a;kg;Casa\nOtro;10;B;invalid;Casa');
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0].saleUnit, 'kg');
    assert.equal(parsed.errors.length, 2);
});
test('CSV rejects incomplete quoted records and missing required headers', () => {
    assert.throws(() => parseCatalogCsv('name,price\n"open,10'), /unclosed_quote/);
    assert.throws(() => parseCatalogCsv('name,cost\nRice,10'), /required_columns/);
});
