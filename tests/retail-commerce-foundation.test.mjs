import assert from 'node:assert/strict';
import test from 'node:test';
import { CommerceDb, actor, command, now, scope, seedCommerce } from './helpers/commerce-db.mjs';
import { listCatalogWorkspace, publishLocationCatalog, upsertOrganizationCatalogItem } from '../api/_catalogCore.js';
import { createCanonicalOrder, createCanonicalQuote, transitionCanonicalOrder, sanitizePublicCatalog, __test__ as orderTest } from '../api/_orderCore.js';
import { readPublicCatalogPage } from '../api/v1/public/locations/[slug]/catalog.js';
import { adjustDirectInventory, prepareReturnedDirectStock, listInventoryWorkspace } from '../api/_inventoryCore.js';
import { directStockDocumentId, loadPublishedCatalogItems } from '../api/_commercePrimitives.js';
import { availableDirectQuantityScaled, readDirectStockLots } from '../api/_inventoryLots.js';

async function item(db, overrides = {}) {
    return upsertOrganizationCatalogItem({ ...scope, itemId: 'milk', name: 'Leche 1 L', priceMinor: 2800, inventoryMode: 'untracked', ...overrides }, actor, { db });
}
async function publish(db) { return publishLocationCatalog(scope, actor, { db }); }
async function transition(db, orderId, status, role = 'org_owner') { return transitionCanonicalOrder({ ...scope, orderId, status }, { db, actor: { ...actor, role }, now }); }

test('quotes bind reviewed options, scaled quantity, fees and tax; changed or expired review cannot commit', async () => {
    const db = new CommerceDb(); seedCommerce(db, { businessType: 'retail_weighted' });
    await item(db, { itemId: 'rice', name: 'Arroz', saleUnit: 'kg', priceMinor: 10000, modifiers: [{ id: 'bag', name: 'Bolsa', priceMinor: 200, available: true }] });
    db.write('locations/location-1', { deliveryPolicy: { feeMinor: 250, minimumOrderMinor: 1000 } }, true);
    await publish(db);
    const input = command(db, { items: [{ productId: 'rice', quantityScaled: 500, saleUnit: 'kg', modifierIds: ['bag'] }], fulfillment: { type: 'delivery', address: 'Calle Uno 3' } });
    const quote = await createCanonicalQuote(input, { db, now });
    assert.deepEqual([quote.subtotalMinor, quote.taxMinor, quote.deliveryFeeMinor, quote.totalMinor], [5100, 816, 250, 6166]);
    await assert.rejects(createCanonicalOrder({ ...input, quoteId: quote.quoteId, quoteToken: quote.quoteToken, items: [{ productId: 'rice', quantityScaled: 600, saleUnit: 'kg', modifierIds: ['bag'] }] }, { db, now }), error => error.code === 'quote_changed');
    await assert.rejects(createCanonicalOrder({ ...input, quoteId: quote.quoteId, quoteToken: quote.quoteToken }, { db, now: new Date(now.getTime() + 360000) }), error => error.code === 'quote_expired');
    const created = await createCanonicalOrder({ ...input, quoteId: quote.quoteId, quoteToken: quote.quoteToken }, { db, now });
    assert.equal(created.order.totalMinor, quote.totalMinor);
    assert.equal(created.order.items[0].quantity, 0.5);
    const replay = await createCanonicalOrder({ ...input, quoteId: quote.quoteId, quoteToken: quote.quoteToken }, { db, now: new Date(now.getTime() + 360000) });
    assert.equal(replay.orderId, created.orderId);
    assert.equal(db.rows('orders').length, 1);
});

test('a draft edit cannot alter a reviewed published price and a policy change requires new review', async () => {
    const db = new CommerceDb(); seedCommerce(db); await item(db); await publish(db);
    await item(db, { priceMinor: 3000 });
    const input = command(db);
    const quote = await createCanonicalQuote(input, { db, now });
    assert.equal(quote.items[0].unitPriceMinor, 2800);
    assert.equal((await listCatalogWorkspace(scope, { db })).items[0].effective.priceMinor, 3000);
    db.write('locations/location-1', { taxRateBps: 800 }, true);
    await assert.rejects(createCanonicalOrder({ ...input, quoteId: quote.quoteId, quoteToken: quote.quoteToken }, { db, now }), error => error.code === 'quote_changed');
});

test('direct weighted stock consumes value atomically and reverses original cost after a later receipt', async () => {
    const db = new CommerceDb(); seedCommerce(db, { businessType: 'retail_weighted' });
    await item(db, { saleUnit: 'kg', inventoryMode: 'direct' });
    await adjustDirectInventory({ ...scope, productId: 'milk', quantityDeltaScaled: 10000, inventoryValueDeltaMinor: 50000, reason: 'receiving', idempotencyKey: 'receipt-first' }, actor, { db });
    await publish(db);
    const created = await createCanonicalOrder(command(db, { items: [{ productId: 'milk', saleUnit: 'kg', quantityScaled: 500 }] }), { db, now });
    await item(db, { saleUnit: 'kg', inventoryMode: 'untracked' });
    await transition(db, created.orderId, 'accepted');
    const path = `inventoryStocks/${directStockDocumentId(scope.orgId, scope.locationId, 'milk')}`;
    assert.deepEqual([db.read(path).quantityScaled, db.read(path).inventoryValueMinor], [9500, 47500]);
    assert.equal(db.read(`orders/${created.orderId}`).totalCostMinor, 2500);
    await item(db, { saleUnit: 'kg', inventoryMode: 'direct' });
    await adjustDirectInventory({ ...scope, productId: 'milk', quantityDeltaScaled: 2000, inventoryValueDeltaMinor: 8000, reason: 'receiving', idempotencyKey: 'receipt-second' }, actor, { db });
    await transition(db, created.orderId, 'cancelled');
    await transition(db, created.orderId, 'cancelled');
    assert.deepEqual([db.read(path).quantityScaled, db.read(path).inventoryValueMinor], [12000, 58000]);
    assert.equal((await listInventoryWorkspace(scope, { db })).directStocks[0].productId, 'milk');
});

test('ingredient acceptance reduces valuation and cancellation restores frozen quantity and value', async () => {
    const db = new CommerceDb(); seedCommerce(db, { businessType: 'restaurant' });
    await item(db, { inventoryMode: 'recipe' }); await publish(db);
    const recipeId = orderTest.inventoryRecipeDocumentId(scope.orgId, scope.locationId, 'milk');
    const stockId = orderTest.ingredientStockDocumentId(scope.orgId, scope.locationId, 'ingredient-1');
    db.write(`inventoryRecipes/${recipeId}`, { ...scope, productId: 'milk', yieldQuantityScaled: 1000, yieldScale: 1000, revision: 1, items: [{ ingredientId: 'ingredient-1', canonicalUnit: 'each', quantityScale: 1, quantityScaled: 1 }] });
    db.write(`inventoryStocks/${stockId}`, { ...scope, ingredientId: 'ingredient-1', canonicalUnit: 'each', quantityScale: 1, currency: 'MXN', quantityScaled: 10, inventoryValueMinor: 10000 });
    const created = await createCanonicalOrder(command(db), { db, now });
    await transition(db, created.orderId, 'accepted');
    assert.deepEqual([db.read(`inventoryStocks/${stockId}`).quantityScaled, db.read(`inventoryStocks/${stockId}`).inventoryValueMinor], [8, 8000]);
    db.write(`inventoryStocks/${stockId}`, { quantityScaled: 10, inventoryValueMinor: 12000 }, true);
    db.write(`inventoryRecipes/${recipeId}`, { revision: 2, items: [{ ingredientId: 'ingredient-1', canonicalUnit: 'each', quantityScale: 1, quantityScaled: 3 }] }, true);
    await transition(db, created.orderId, 'cancelled');
    assert.deepEqual([db.read(`inventoryStocks/${stockId}`).quantityScaled, db.read(`inventoryStocks/${stockId}`).inventoryValueMinor], [12, 14000]);
});

test('tracking changes cannot create or suppress cancellation stock', async () => {
    for (const tracked of [false, true]) {
        const db = new CommerceDb(); seedCommerce(db); await item(db); await publish(db);
        db.write('products/milk', { ...scope, restaurantId: 'location-1', trackInventory: tracked, stockQuantity: 10 });
        const created = await createCanonicalOrder(command(db), { db, now });
        await transition(db, created.orderId, 'accepted');
        db.write('products/milk', { trackInventory: !tracked, ...(tracked ? {} : { stockQuantity: 11 }) }, true);
        await transition(db, created.orderId, 'cancelled');
        assert.equal(db.read('products/milk').stockQuantity, tracked ? 10 : 11);
    }
});

test('pre-upgrade accepted orders without frozen product movements require reconciliation without guessing stock', async () => {
    const db = new CommerceDb(); seedCommerce(db); await item(db); await publish(db);
    db.write('products/milk', { ...scope, restaurantId: 'location-1', trackInventory: true, stockQuantity: 8 });
    const created = await createCanonicalOrder(command(db), { db, now });
    db.write(`orders/${created.orderId}`, { status: 'accepted' }, true);
    await assert.rejects(transition(db, created.orderId, 'cancelled'), error => error.code === 'legacy_inventory_reconciliation_required');
    assert.equal(db.read(`orders/${created.orderId}`).status, 'accepted');
    assert.equal(db.read('products/milk').stockQuantity, 8);
});

test('direct count detects concurrent stock changes and partial returns recover exact original rounding', async () => {
    const db = new CommerceDb(); seedCommerce(db); await item(db, { inventoryMode: 'direct' });
    await adjustDirectInventory({ ...scope, productId: 'milk', quantityDeltaScaled: 3, inventoryValueDeltaMinor: 5, reason: 'receiving', idempotencyKey: 'stock-open-1' }, actor, { db }); await publish(db);
    const sale = await createCanonicalOrder(command(db, { items: [{ productId: 'milk', quantity: 3 }] }), { db, now });
    await transition(db, sale.orderId, 'completed', 'cashier');
    await assert.rejects(adjustDirectInventory({ ...scope, productId: 'milk', countedQuantityScaled: 3, expectedQuantityScaled: 3, reason: 'count', idempotencyKey: 'count-stale-1' }, actor, { db }), error => error.code === 'inventory_changed');
    const order = db.read(`orders/${sale.orderId}`), costs = [];
    for (let previous = 0; previous < 3; previous++) await db.runTransaction(async transaction => {
        const prepared = await prepareReturnedDirectStock(transaction, { db, order, items: [{ productId: 'milk', quantityScaled: 1, previousReturnedQuantityScaled: previous }], operationId: `return-${previous}`, actor });
        costs.push(prepared.totalCostMinor); prepared.apply();
    });
    assert.deepEqual(costs, [2, 1, 2]);
    const stock = db.read(`inventoryStocks/${directStockDocumentId(scope.orgId, scope.locationId, 'milk')}`);
    assert.deepEqual([stock.quantityScaled, stock.inventoryValueMinor], [3, 5]);
});

test('lot tracked stock uses FEFO, rejects expired supply, and cancellation restores exact original lots and value', async () => {
    const db = new CommerceDb(); seedCommerce(db); await item(db, { inventoryMode: 'direct' });
    const receive = async (id, expiresOn, amount) => adjustDirectInventory({ ...scope, productId: 'milk', lotTracking: true, lot: { id, label: id, expiresOn }, quantityDeltaScaled: amount, inventoryValueDeltaMinor: amount * 100, reason: 'receiving', idempotencyKey: `receive-lot-${id}` }, actor, { db });
    await receive('expired', '2026-09-04', 2); await receive('next', '2026-09-06', 3); await receive('later', '2026-09-10', 4);
    await publish(db);
    const path = `inventoryStocks/${directStockDocumentId(scope.orgId, scope.locationId, 'milk')}`;
    assert.equal(availableDirectQuantityScaled(db.read(path), now), 7);
    await assert.rejects(createCanonicalQuote(command(db, { items: [{ productId: 'milk', quantity: 8 }] }), { db, now }), error => error.code === 'insufficient_inventory');
    const sale = await createCanonicalOrder(command(db, { items: [{ productId: 'milk', quantity: 5 }] }), { db, now });
    await transition(db, sale.orderId, 'accepted');
    assert.deepEqual(db.read(`orders/${sale.orderId}`).inventoryMovements[0].lotAllocations.map(lot => [lot.id, lot.quantityScaled]), [['next', 3], ['later', 2]]);
    assert.equal(db.read(path).quantityScaled, 4);
    assert.equal(db.read(path).inventoryValueMinor, 400);
    await transitionCanonicalOrder({ ...scope, orderId: sale.orderId, status: 'cancelled' }, { db, actor, now: new Date('2026-09-08T18:00Z') });
    assert.equal(db.read(path).quantityScaled, 9);
    assert.equal(db.read(path).inventoryValueMinor, 900);
    assert.equal(availableDirectQuantityScaled(db.read(path), new Date('2026-09-08T18:00Z')), 4);
    readDirectStockLots(db.read(path));
    await assert.rejects(adjustDirectInventory({ ...scope, productId: 'milk', countedQuantityScaled: 2, expectedQuantityScaled: 99, lotId: 'next', reason: 'count', idempotencyKey: 'lot-stale-count' }, actor, { db }), error => error.code === 'inventory_changed');
    await adjustDirectInventory({ ...scope, productId: 'milk', countedQuantityScaled: 1, expectedQuantityScaled: 3, lotId: 'next', reason: 'count', idempotencyKey: 'lot-valid-count' }, actor, { db });
    assert.equal(db.read(path).quantityScaled, 7);
    assert.equal(db.read(path).inventoryValueMinor, 700);
    readDirectStockLots(db.read(path));
});

test('partial lot returns restore the frozen batch segment and physical expired quantities stay unsellable', async () => {
    const db = new CommerceDb(); seedCommerce(db); await item(db, { inventoryMode: 'direct' });
    for (const [id, amount, expiry] of [['a', 2, '2026-09-06'], ['b', 2, '2026-09-10']]) await adjustDirectInventory({ ...scope, productId: 'milk', lotTracking: true, lot: { id, label: id, expiresOn: expiry }, quantityDeltaScaled: amount, inventoryValueDeltaMinor: amount * 100, reason: 'receiving', idempotencyKey: `lot-return-${id}` }, actor, { db });
    await publish(db);
    const sale = await createCanonicalOrder(command(db, { items: [{ productId: 'milk', quantity: 4 }] }), { db, now });
    await transition(db, sale.orderId, 'completed');
    const order = db.read(`orders/${sale.orderId}`);
    const allocated = [];
    for (let previous = 0; previous < 4; previous++) await db.runTransaction(async transaction => {
        const prepared = await prepareReturnedDirectStock(transaction, { db, order, items: [{ productId: 'milk', quantityScaled: 1, previousReturnedQuantityScaled: previous }], operationId: `lot-return-${previous}`, actor });
        allocated.push(prepared.movements[0].lotAllocations[0].id); prepared.apply();
    });
    assert.deepEqual(allocated, ['a', 'a', 'b', 'b']);
    const stock = db.read(`inventoryStocks/${directStockDocumentId(scope.orgId, scope.locationId, 'milk')}`);
    assert.equal(stock.quantityScaled, 4); assert.equal(stock.inventoryValueMinor, 400);
    assert.equal(availableDirectQuantityScaled(stock, new Date('2026-09-08T18:00Z')), 2);
});

test('lot capacity and enabling lots reject before any quantity or valuation mutation', async () => {
    const db = new CommerceDb(); seedCommerce(db); await item(db, { inventoryMode: 'direct' });
    const path = `inventoryStocks/${directStockDocumentId(scope.orgId, scope.locationId, 'milk')}`;
    await adjustDirectInventory({ ...scope, productId: 'milk', quantityDeltaScaled: 100, inventoryValueDeltaMinor: 1000, reason: 'receiving', idempotencyKey: 'untracked-opening' }, actor, { db });
    await assert.rejects(adjustDirectInventory({ ...scope, productId: 'milk', quantityDeltaScaled: 1, inventoryValueDeltaMinor: 10, lotTracking: true, lot: { id: 'new', expiresOn: '2026-09-10' }, reason: 'receiving', idempotencyKey: 'invalid-enable-lots' }, actor, { db }), error => error.code === 'inventory_lot_tracking_requires_empty_stock');
    assert.equal(db.read(path).quantityScaled, 100);
    db.write(path, { lotTracking: true, lots: Array.from({ length: 100 }, (_, i) => ({ id: `batch-${i}`, label: `batch-${i}`, expiresOn: '2026-09-10', quantityScaled: 1 })) }, true);
    await assert.rejects(adjustDirectInventory({ ...scope, productId: 'milk', quantityDeltaScaled: 1, inventoryValueDeltaMinor: 10, lot: { id: 'new', expiresOn: '2026-09-10' }, reason: 'receiving', idempotencyKey: 'too-many-lots' }, actor, { db }), error => error.code === 'inventory_lot_capacity');
    assert.equal(db.read(path).quantityScaled, 100); assert.equal(db.read(path).inventoryValueMinor, 1000);
});

for (const count of [1000, 5000]) test(`${count}-item publication uses bounded immutable pages and indexed owner cursors`, async () => {
    const db = new CommerceDb(); seedCommerce(db);
    for (let i = 0; i < count; i++) { const id = `sku-${String(i).padStart(5, '0')}`; db.write(`organizations/org-1/catalogItems/${id}`, { ...scope, id, name: `Item ${i}`, priceMinor: 100 + i, currency: 'MXN', available: true }); }
    const published = await publish(db);
    const stored = db.read('publicCatalogs/tiendita');
    if (count === 5000) {
        const resolved = { slug: 'tiendita', catalog: stored, publicCatalog: sanitizePublicCatalog('tiendita', stored) };
        const found = await readPublicCatalogPage({ url: '/?search=Item%204999&pageSize=2' }, resolved, { db });
        assert.deepEqual(found.items.map(item => item.id), ['sku-04999']);
        const first = await readPublicCatalogPage({ url: '/?search=Item&pageSize=2' }, resolved, { db });
        assert.equal(first.pagination.totalItems, 5000);
        assert.equal(first.items.length, 2);
        const second = await readPublicCatalogPage({ url: `/?search=Item&pageSize=2&cursor=${first.pagination.nextCursor}` }, resolved, { db });
        assert.equal(second.items.length, 2);
        assert.equal(new Set([...first.items, ...second.items].map(item => item.id)).size, 4);
        await assert.rejects(readPublicCatalogPage({ url: `/?search=other&cursor=${first.pagination.nextCursor}` }, resolved, { db }), error => error.code === 'catalog_revision_changed');
        const normalSecondPage = await readPublicCatalogPage({ url: '/?page=2' }, resolved, { db });
        assert.equal(normalSecondPage.items.length, db.rows('publicCatalogPages')[1].data.items.length);
        await assert.rejects(readPublicCatalogPage({ url: '/?pageSize=NaN' }, resolved, { db }), error => error.code === 'invalid_page_size');
    }
    assert.ok(stored.pageCount >= count / 100);
    assert.ok(Buffer.byteLength(JSON.stringify(stored)) < 900000);
    assert.equal(db.rows('publicCatalogPages').reduce((sum, page) => sum + page.data.items.length, 0), count);
    assert.ok(db.rows('publicCatalogPages').every(page => Buffer.byteLength(JSON.stringify(page.data)) < 210000));
    const lastId = `sku-${String(count - 1).padStart(5, '0')}`;
    const hydrated = await loadPublishedCatalogItems(stored, { db, productIds: [lastId] });
    assert.ok(hydrated.items.some(item => item.id === lastId));
    const quote = await createCanonicalQuote(command(db, { items: [{ productId: lastId, quantity: 1 }] }), { db, now });
    assert.equal(quote.items[0].unitPriceMinor, count + 99);
    let cursor, ids = [];
    do { const page = await listCatalogWorkspace({ ...scope, pageSize: 200, cursor }, { db }); ids.push(...page.items.map(item => item.id)); cursor = page.pagination.nextCursor; } while (cursor);
    assert.equal(new Set(ids).size, count);
    assert.equal(ids.length, count);
    if (count === 5000) {
        await assert.rejects(item(db), error => error.code === 'catalog_capacity_reached');
        assert.equal((await listCatalogWorkspace(scope, { db })).items.length, count);
        assert.equal(db.read('locations/location-1').currentCatalogRevision, published.revision);
    }
});

test('SKU/barcode identities reject duplicates, support indexed lookup, and remain immutable in scale', async () => {
    const db = new CommerceDb(); seedCommerce(db);
    await item(db, { sku: 'milk-1l', barcode: '750000000001' });
    await assert.rejects(item(db, { itemId: 'duplicate', sku: 'MILK-1L' }), error => error.code === 'catalog_identity_conflict');
    const result = await listCatalogWorkspace({ ...scope, lookup: '750000000001' }, { db });
    assert.equal(result.items[0].id, 'milk');
    db.write('locations/location-1', { businessType: 'retail_weighted' }, true);
    await assert.rejects(item(db, { saleUnit: 'kg' }), error => error.code === 'sale_unit_immutable');
});

test('service profiles publish a contact-only catalog and cannot create commodity orders', async () => {
    const db = new CommerceDb(); seedCommerce(db, { businessType: 'services' });
    db.write('locations/location-1', { fulfillmentMethods: [] }, true);
    const result = await publish(db);
    assert.equal(result.catalog.items.length, 0);
    assert.equal(result.catalog.capabilities.serviceRequests, true);
    await assert.rejects(createCanonicalQuote(command(db), { db, now }), error => error.code === 'orders_disabled');
});
