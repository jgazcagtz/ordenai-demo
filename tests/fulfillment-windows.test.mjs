import assert from 'node:assert/strict';
import test from 'node:test';
import { availableFulfillmentWindows, localDateAt, normalizeFulfillmentWindows } from '../shared/fulfillmentWindows.js';
import { normalizeDeliveryPolicy, directStockDocumentId } from '../api/_commercePrimitives.js';
import { CommerceDb, actor, command, now, scope, seedCommerce } from './helpers/commerce-db.mjs';
import { publishLocationCatalog, upsertOrganizationCatalogItem } from '../api/_catalogCore.js';
import { createCanonicalOrder, createCanonicalQuote, serializePublicOrderStatus, transitionCanonicalOrder } from '../api/_orderCore.js';
import { adjustDirectInventory } from '../api/_inventoryCore.js';
import { proposeOrderAmendment, decideOrderAmendment } from '../api/_orderAmendmentCore.js';
import deliveryPolicyHandler from '../api/v1/locations/delivery-policy.js';
import { __setTestAdminAuth, __setTestAdminDb, __clearTestAdmin } from '../api/_firebaseAdmin.js';
import { TransactionStore } from './helpers/transaction-store.mjs';

const window = { id: 'afternoon', label: 'Tarde', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: '15:00', endTime: '17:00' };
const settings = { pickup: { allowAsap: false, windows: [window] }, delivery: { allowAsap: true, windows: [window] } };
const policy = () => normalizeDeliveryPolicy({ maxAdvanceDays: 7, fulfillmentWindows: settings });
const code = expected => error => error.code === expected;
async function fixture(overrides = {}) {
    const db = new CommerceDb(); seedCommerce(db);
    db.write('locations/location-1', { deliveryPolicy: policy(), ...overrides }, true);
    await upsertOrganizationCatalogItem({ ...scope, itemId: 'milk', name: 'Leche', priceMinor: 2800, inventoryMode: 'untracked' }, actor, { db });
    await publishLocationCatalog(scope, actor, { db });
    return db;
}
const fulfillment = { type: 'pickup', requestedDate: '2026-09-05', windowId: 'afternoon' };

test('window definitions require valid same-day times, weekdays and a usable ASAP or scheduled path', () => {
    assert.deepEqual(normalizeFulfillmentWindows(), { pickup: { allowAsap: true, windows: [] }, delivery: { allowAsap: true, windows: [] } });
    for (const changed of [{ startTime: '25:00' }, { endTime: '14:00' }, { daysOfWeek: [] }, { daysOfWeek: [6, 6] }, { id: '' }]) {
        assert.throws(() => normalizeDeliveryPolicy({ fulfillmentWindows: { pickup: { windows: [{ ...window, ...changed }] } } }), code('invalid_delivery_policy'));
    }
    assert.throws(() => normalizeDeliveryPolicy({ fulfillmentWindows: { pickup: { allowAsap: false, windows: [] } } }), code('invalid_delivery_policy'));
});

test('dates and the booking horizon use the merchant timezone, including same-day maxAdvanceDays zero', () => {
    const instant = new Date('2026-09-06T01:00:00Z');
    assert.equal(localDateAt(instant, 'America/Mexico_City'), '2026-09-05');
    assert.deepEqual(availableFulfillmentWindows(policy(), 'pickup', '', 'America/Mexico_City', now), []);
    assert.deepEqual(availableFulfillmentWindows(policy(), 'pickup', '2026-02-30', 'America/Mexico_City', now), []);
    const sameDay = { ...policy(), maxAdvanceDays: 0 };
    assert.equal(availableFulfillmentWindows(sameDay, 'pickup', '2026-09-05', 'America/Mexico_City', now)[0].startsAt, '2026-09-05T21:00:00.000Z');
    assert.equal(availableFulfillmentWindows(sameDay, 'pickup', '2026-09-06', 'America/Mexico_City', now).length, 0);
    assert.equal(availableFulfillmentWindows(policy(), 'pickup', '2026-09-05', 'America/Mexico_City', new Date('2026-09-05T22:00:00Z')).length, 0);
});

test('nonexistent and ambiguous daylight-saving endpoints are unavailable instead of silently shifted', () => {
    const forClock = startTime => normalizeDeliveryPolicy({ maxAdvanceDays: 365, fulfillmentWindows: { pickup: { allowAsap: false, windows: [{ ...window, startTime, endTime: '04:00' }] } } });
    assert.equal(availableFulfillmentWindows(forClock('02:30'), 'pickup', '2026-03-08', 'America/New_York', new Date('2026-03-01T12:00:00Z')).length, 0);
    assert.equal(availableFulfillmentWindows(forClock('01:30'), 'pickup', '2026-11-01', 'America/New_York', new Date('2026-10-01T12:00:00Z')).length, 0);
    assert.equal(availableFulfillmentWindows(forClock('03:00'), 'pickup', '2026-03-08', 'America/New_York', new Date('2026-03-01T12:00:00Z'))[0].startsAt, '2026-03-08T07:00:00.000Z');
});

test('quote, committed order and private tracking preserve the exact selected local window', async () => {
    const db = await fixture(); const input = command(db, { fulfillment });
    const quote = await createCanonicalQuote(input, { db, now });
    assert.equal(quote.fulfillmentWindow.startsAt, '2026-09-05T21:00:00.000Z');
    assert.equal(quote.fulfillmentWindow.endsAt, '2026-09-05T23:00:00.000Z');
    const created = await createCanonicalOrder({ ...input, quoteId: quote.quoteId, quoteToken: quote.quoteToken }, { db, now });
    assert.deepEqual(created.order.fulfillmentWindow, quote.fulfillmentWindow);
    assert.equal(created.order.fulfillment.requestedAt, quote.fulfillmentWindow.startsAt);
    assert.deepEqual(serializePublicOrderStatus(created.orderId, db.read(`orders/${created.orderId}`)).fulfillmentWindow, quote.fulfillmentWindow);
    const retry = await createCanonicalOrder({ ...input, quoteId: quote.quoteId, quoteToken: quote.quoteToken }, { db, now });
    assert.equal(retry.orderId, created.orderId);
});

test('missing, forged, wrong-day and outside-hours selections cannot create orders', async () => {
    const db = await fixture();
    for (const changed of [{ type: 'pickup' }, { ...fulfillment, requestedDate: '' }, { ...fulfillment, windowId: 'forged' }, { ...fulfillment, requestedDate: '2026-09-20' }, { ...fulfillment, requestedAt: '2026-09-05T22:00:00Z' }]) {
        await assert.rejects(createCanonicalQuote(command(db, { fulfillment: changed }), { db, now }), error => error.code.startsWith('fulfillment_window_'));
    }
    const hours = db.read('locations/location-1').businessHours;
    db.write('locations/location-1', { businessHours: { ...hours, saturday: [{ start: '15:00', end: '16:00' }] } }, true);
    await assert.rejects(createCanonicalQuote(command(db, { fulfillment }), { db, now }), code('location_closed'));
    assert.equal(db.rows('orders').length, 0);
});

test('current policy changes invalidate reviewed quotes even when the published catalog has not changed', async () => {
    const db = await fixture(); const input = command(db, { fulfillment });
    const quote = await createCanonicalQuote(input, { db, now });
    const changed = policy(); changed.fulfillmentWindows.pickup.windows[0].label = 'Horario actualizado';
    db.write('locations/location-1', { deliveryPolicy: changed }, true);
    await assert.rejects(createCanonicalOrder({ ...input, quoteId: quote.quoteId, quoteToken: quote.quoteToken }, { db, now }), code('quote_changed'));
    const refreshed = await createCanonicalQuote(input, { db, now });
    assert.equal(refreshed.fulfillmentWindow.label, 'Horario actualizado');
    assert.equal(db.rows('orders').length, 0);
});

test('scheduled windows must fit both published and current opening hours', async () => {
    const db = await fixture();
    const catalogPath = 'publicCatalogs/' + command(db).catalogSlug;
    const catalog = db.read(catalogPath);
    db.write(catalogPath, { businessHours: { ...catalog.businessHours, saturday: [{ start: '15:00', end: '16:00' }] } }, true);
    await assert.rejects(createCanonicalQuote(command(db, { fulfillment }), { db, now }), code('location_closed'));
    db.write(catalogPath, { businessHours: catalog.businessHours }, true);
    const hours = db.read('locations/location-1').businessHours;
    db.write('locations/location-1', { businessHours: { ...hours, saturday: [{ start: '15:00', end: '16:00' }] } }, true);
    await assert.rejects(createCanonicalQuote(command(db, { fulfillment }), { db, now }), code('location_closed'));
    db.write('locations/location-1', { businessHours: hours }, true);
    assert.equal((await createCanonicalQuote(command(db, { fulfillment }), { db, now })).fulfillmentWindow.id, 'afternoon');
});

test('old policies retain ASAP and configured channels must select a window when ASAP is disabled', async () => {
    const legacy = await fixture({ deliveryPolicy: {} });
    assert.equal((await createCanonicalQuote(command(legacy), { db: legacy, now })).fulfillmentWindow, null);
    const db = await fixture();
    await assert.rejects(createCanonicalQuote(command(db, { source: 'whatsapp', customer: { name: 'Ana', phone: '+525512345678' } }), { db, now }), code('fulfillment_window_required'));
    const delivery = await createCanonicalQuote(command(db, { fulfillment: { type: 'delivery', address: 'Calle Uno 123' } }), { db, now });
    assert.equal(delivery.fulfillmentWindow, null);
});

test('amendment approval revalidates scheduling policy and preserves the agreed window', async () => {
    const db = await fixture();
    const created = await createCanonicalOrder(command(db, { source: 'web', customer: { name: 'Ana', phone: '+525512345678' }, fulfillment }), { db, now });
    const proposal = await proposeOrderAmendment({ ...scope, orderId: created.orderId, expectedVersion: 0, idempotencyKey: 'test-00000001', reason: 'Cantidad revisada', items: [{ productId: 'milk', quantity: 3 }] }, actor, { db, now });
    assert.deepEqual(proposal.amendment.before.fulfillmentWindow, created.order.fulfillmentWindow);
    assert.deepEqual(proposal.amendment.after.fulfillmentWindow, created.order.fulfillmentWindow);
    const changed = policy(); changed.fulfillmentWindows.pickup.windows[0].endTime = '16:00';
    db.write('locations/location-1', { deliveryPolicy: changed }, true);
    await assert.rejects(decideOrderAmendment({ orderId: created.orderId, trackingToken: created.trackingToken, amendmentId: proposal.amendment.id, decision: 'accept', idempotencyKey: 'test-00000002' }, { db, now }), code('quote_changed'));
    assert.equal(db.read(`orders/${created.orderId}`).items[0].quantity, 2);
});

test('pickup-only managers can configure windows; foreign scope, read-only roles and outside-hours writes fail', async () => {
    const hours = Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map(day => [day, [{ start: '09:00', end: '18:00' }]]));
    const db = new TransactionStore({
        'organizations/org-1': { status: 'active' },
        'organizations/org-1/members/owner-1': { role: 'location_manager', status: 'active', locationIds: ['location-1'] },
        'locations/location-1': { orgId: 'org-1', businessType: 'retail_packaged', capabilityOverrides: { delivery: false }, timezone: 'America/Mexico_City', businessHours: hours },
    });
    const run = async (body, method = 'PUT') => {
        const result = { statusCode: 200, body: null, setHeader() {}, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, end(value) { this.body = value ? JSON.parse(value) : null; } };
        await deliveryPolicyHandler({ method, url: '/api/v1/locations/delivery-policy?orgId=org-1&locationId=location-1', headers: { authorization: 'Bearer local-test-token' }, body }, result);
        return result;
    };
    try {
        __setTestAdminDb(db); __setTestAdminAuth({ async verifyIdToken() { return { uid: 'owner-1', email_verified: true }; } });
        const saved = await run({ ...scope, policy: policy() });
        assert.equal(saved.statusCode, 200, JSON.stringify(saved.body));
        assert.equal((await run({}, 'GET')).body.policy.fulfillmentWindows.pickup.allowAsap, false);
        const outsideHours = policy(); outsideHours.fulfillmentWindows.pickup.windows[0].endTime = '19:00';
        assert.equal((await run({ ...scope, policy: outsideHours })).body.code, 'fulfillment_window_outside_hours');
        assert.equal(db.rows.get('locations/location-1').deliveryPolicy.fulfillmentWindows.pickup.windows[0].endTime, '17:00');
        assert.equal((await run({ ...scope, locationId: 'foreign', policy: policy() })).statusCode, 403);
        db.rows.set('organizations/org-1/members/owner-1', { role: 'analyst', status: 'active', locationIds: ['location-1'] });
        assert.equal((await run({ ...scope, policy: policy() })).statusCode, 403);
    } finally { __clearTestAdmin(); }
});

test('scheduled orders require lots valid through fulfillment, and late acceptance cannot consume already expired lots', async () => {
    const db = await fixture();
    await upsertOrganizationCatalogItem({ ...scope, itemId: 'milk', name: 'Leche', priceMinor: 2800, inventoryMode: 'direct' }, actor, { db });
    const receive = (id, expiresOn) => adjustDirectInventory({ ...scope, productId: 'milk', lotTracking: true, lot: { id, label: id, expiresOn }, quantityDeltaScaled: 2, inventoryValueDeltaMinor: 2000, reason: 'receiving', idempotencyKey: `scheduled-lot-${id}` }, actor, { db });
    await receive('expires-today', '2026-09-05');
    await publishLocationCatalog(scope, actor, { db });
    const input = command(db, { fulfillment: { ...fulfillment, requestedDate: '2026-09-06' } });
    await assert.rejects(createCanonicalQuote(input, { db, now }), code('insufficient_inventory'));
    await receive('expires-on-fulfillment', '2026-09-06');
    const quote = await createCanonicalQuote(input, { db, now });
    const created = await createCanonicalOrder({ ...input, quoteId: quote.quoteId, quoteToken: quote.quoteToken }, { db, now });
    const late = new Date('2026-09-07T18:00:00Z');
    await assert.rejects(transitionCanonicalOrder({ ...scope, orderId: created.orderId, status: 'accepted' }, { db, actor, now: late }), code('insufficient_inventory'));
    const stockPath = `inventoryStocks/${directStockDocumentId(scope.orgId, scope.locationId, 'milk')}`;
    assert.equal(db.read(stockPath).quantityScaled, 4);
    assert.equal(db.read(`orders/${created.orderId}`).status, 'pending');
    await receive('still-fresh', '2026-09-10');
    await transitionCanonicalOrder({ ...scope, orderId: created.orderId, status: 'accepted' }, { db, actor, now: late });
    assert.deepEqual(db.read(`orders/${created.orderId}`).productInventoryMovements[0].lotAllocations.map(lot => lot.id), ['still-fresh']);
    assert.equal(db.read(stockPath).quantityScaled, 4);
    assert.equal(db.read(`orders/${created.orderId}`).fulfillment.requestedAt, '2026-09-06T21:00:00.000Z');
});
