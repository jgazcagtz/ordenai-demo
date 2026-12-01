import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { CommerceDb, actor, command, now, scope, seedCommerce } from './helpers/commerce-db.mjs';
import { publishLocationCatalog, upsertOrganizationCatalogItem } from '../api/_catalogCore.js';
import { createCanonicalOrder, transitionCanonicalOrder } from '../api/_orderCore.js';
import { decideOrderAmendment, getOrderAmendment, proposeOrderAmendment } from '../api/_orderAmendmentCore.js';
class SerialCommerceDb extends CommerceDb {
    tail = Promise.resolve();
    async runTransaction(fn) { const previous = this.tail; let release; this.tail = new Promise(resolve => { release = resolve; }); await previous; try { return await super.runTransaction(fn); } finally { release(); } }
}
async function fixture() {
    const db = new SerialCommerceDb(); seedCommerce(db, { businessType: 'retail_weighted' });
    await upsertOrganizationCatalogItem({ ...scope, itemId: 'rice', name: 'Arroz', saleUnit: 'kg', priceMinor: 10000, inventoryMode: 'untracked' }, actor, { db });
    await publishLocationCatalog(scope, actor, { db });
    const created = await createCanonicalOrder(command(db, { source: 'web', items: [{ productId: 'rice', quantityScaled: 500, saleUnit: 'kg' }], customer: { name: 'Ana', phone: '+525512345678' } }), { db, now });
    return { db, ...created };
}
function proposal(orderId, overrides = {}) { return { ...scope, orderId, expectedVersion: 0, idempotencyKey: 'proposal-test-1', reason: 'Peso final revisado', items: [{ productId: 'rice', quantityScaled: 550, saleUnit: 'kg' }], ...overrides }; }
function decision(f, amendmentId, overrides = {}) { return { orderId: f.orderId, trackingToken: f.trackingToken, amendmentId, decision: 'accept', idempotencyKey: 'decision-test-1', ...overrides }; }
const code = expected => error => error.code === expected;

test('customer-approved final weight uses the same quote and remains pending until normal acceptance', async () => {
    const f = await fixture(); const original = f.db.read('orders/' + f.orderId);
    const result = await proposeOrderAmendment(proposal(f.orderId), actor, { db: f.db, now });
    assert.equal(result.amendment.before.totalMinor, 5800); assert.equal(result.amendment.after.totalMinor, 6380);
    assert.equal(f.db.read('orders/' + f.orderId).totalMinor, 5800);
    assert.equal(result.orderVersion, 1);
    const state = await getOrderAmendment({ orderId: f.orderId, trackingToken: f.trackingToken }, { db: f.db });
    assert.equal(state.amendment.id, result.amendment.id);
    assert.equal(JSON.stringify(state).includes(f.trackingToken), false);
    assert.equal(JSON.stringify(state).includes('quoteToken'), false);
    assert.equal(JSON.stringify(state).includes('paymentLink'), false);
    await assert.rejects(transitionCanonicalOrder({ ...scope, orderId: f.orderId, status: 'accepted' }, { db: f.db, actor, now }), code('amendment_requires_review'));
    const accepted = await decideOrderAmendment(decision(f, result.amendment.id), { db: f.db, now });
    assert.equal(accepted.orderVersion, 2); assert.equal(accepted.amendment.status, 'accepted');
    const order = f.db.read('orders/' + f.orderId);
    assert.equal(order.totalMinor, 6380); assert.equal(order.items[0].quantityScaled, 550); assert.equal(order.status, 'pending');
    assert.equal(order.pendingAmendment, null); assert.deepEqual(order.customer, original.customer); assert.equal(order.trackingTokenHash, original.trackingTokenHash);
    assert.equal((await decideOrderAmendment(decision(f, result.amendment.id), { db: f.db, now })).replayed, true);
    await transitionCanonicalOrder({ ...scope, orderId: f.orderId, status: 'accepted' }, { db: f.db, actor, now });
    assert.equal(f.db.read('orders/' + f.orderId).status, 'accepted');
});

test('proposal and decision retries converge and changed keys cannot overwrite receipts', async () => {
    const f = await fixture(); const input = proposal(f.orderId);
    const results = await Promise.all([1, 2, 3].map(() => proposeOrderAmendment(input, actor, { db: f.db, now })));
    assert.equal(results.filter(result => !result.replayed).length, 1); assert.equal(f.db.rows('orderAmendments').length, 1);
    await assert.rejects(proposeOrderAmendment({ ...input, reason: 'Other reason' }, actor, { db: f.db, now }), code('idempotency_conflict'));
    const decisions = await Promise.all([1, 2].map(() => decideOrderAmendment(decision(f, results[0].amendment.id), { db: f.db, now })));
    assert.equal(decisions.filter(result => !result.replayed).length, 1);
    await assert.rejects(decideOrderAmendment(decision(f, results[0].amendment.id, { decision: 'reject' }), { db: f.db, now }), code('idempotency_conflict'));
});

test('wrong tenant, role, and tracking token cannot read or approve a proposal', async () => {
    const f = await fixture();
    await assert.rejects(proposeOrderAmendment(proposal(f.orderId, { orgId: 'other-org' }), actor, { db: f.db, now }), code('order_not_found'));
    await assert.rejects(proposeOrderAmendment(proposal(f.orderId), { ...actor, role: 'analyst' }, { db: f.db, now }), code('access_forbidden'));
    const result = await proposeOrderAmendment(proposal(f.orderId), actor, { db: f.db, now });
    for (const token of ['x'.repeat(40), '', 'short']) {
        await assert.rejects(getOrderAmendment({ orderId: f.orderId, trackingToken: token }, { db: f.db }), code('order_not_found'));
        await assert.rejects(decideOrderAmendment(decision(f, result.amendment.id, { trackingToken: token }), { db: f.db, now }), code('order_not_found'));
    }
    assert.equal(f.db.read('orders/' + f.orderId).totalMinor, 5800);
});

test('expiry and changed pricing require a new proposal; rejection keeps the original basket', async () => {
    const f = await fixture(); const result = await proposeOrderAmendment(proposal(f.orderId), actor, { db: f.db, now });
    await assert.rejects(decideOrderAmendment(decision(f, result.amendment.id), { db: f.db, now: new Date(now.getTime() + 360000) }), code('quote_expired'));
    f.db.write('locations/location-1', { taxRateBps: 800 }, true);
    await assert.rejects(decideOrderAmendment(decision(f, result.amendment.id), { db: f.db, now }), code('quote_changed'));
    const rejected = await decideOrderAmendment(decision(f, result.amendment.id, { decision: 'reject' }), { db: f.db, now });
    assert.equal(rejected.amendment.status, 'rejected'); assert.equal(f.db.read('orders/' + f.orderId).totalMinor, 5800);
    assert.equal(f.db.read('orders/' + f.orderId).pendingAmendment, null);
});

test('accepted orders and any recorded payment history prevent proposal; stale versions cannot replace one', async () => {
    const f = await fixture();
    const accountId = createHash('sha256').update([scope.orgId, scope.locationId, f.orderId].join('|')).digest('hex');
    f.db.write('retailOrderAccounts/' + accountId, { ...scope, paidMinor: 1, refundedMinor: 1 });
    await assert.rejects(proposeOrderAmendment(proposal(f.orderId), actor, { db: f.db, now }), code('order_not_amendable'));
    f.db.store.delete('retailOrderAccounts/' + accountId);
    const first = await proposeOrderAmendment(proposal(f.orderId), actor, { db: f.db, now });
    await assert.rejects(proposeOrderAmendment(proposal(f.orderId, { idempotencyKey: 'another-key' }), actor, { db: f.db, now }), code('amendment_changed'));
    const second = await proposeOrderAmendment(proposal(f.orderId, { expectedVersion: 1, idempotencyKey: 'replacement-key', items: [{ productId: 'rice', quantityScaled: 600, saleUnit: 'kg' }] }), actor, { db: f.db, now });
    await assert.rejects(decideOrderAmendment(decision(f, first.amendment.id), { db: f.db, now }), code('amendment_changed'));
    await decideOrderAmendment(decision(f, second.amendment.id), { db: f.db, now });
    await transitionCanonicalOrder({ ...scope, orderId: f.orderId, status: 'accepted' }, { db: f.db, actor, now });
    await assert.rejects(proposeOrderAmendment(proposal(f.orderId, { expectedVersion: 3, idempotencyKey: 'accepted-key' }), actor, { db: f.db, now }), code('order_not_amendable'));
});


test('channel and dashboard orders without a delivered customer receipt cannot be frozen by a proposal', async () => {
    for (const source of ['whatsapp', 'telegram', 'dashboard']) {
        const f = await fixture(); f.db.write('orders/' + f.orderId, { source }, true);
        const state = await getOrderAmendment({ ...scope, orderId: f.orderId }, { db: f.db, actor, now });
        assert.equal(state.canPropose, false);
        await assert.rejects(proposeOrderAmendment(proposal(f.orderId), actor, { db: f.db, now }), code('order_not_amendable'));
        assert.equal(f.db.rows('orderAmendments').length, 0);
    }
});


test('cancelling an order hides its pending proposal from customer and owner review while retaining audit history', async () => {
    const f = await fixture(); const proposed = await proposeOrderAmendment(proposal(f.orderId), actor, { db: f.db, now });
    await transitionCanonicalOrder({ ...scope, orderId: f.orderId, status: 'cancelled' }, { db: f.db, actor, now });
    const customerState = await getOrderAmendment({ orderId: f.orderId, trackingToken: f.trackingToken }, { db: f.db, now });
    assert.equal(customerState.amendment, null);
    const ownerState = await getOrderAmendment({ ...scope, orderId: f.orderId }, { db: f.db, actor, now });
    assert.equal(ownerState.amendment, null); assert.equal(ownerState.canPropose, false);
    assert.equal(f.db.read('orderAmendments/' + proposed.amendment.id).status, 'proposed');
    await assert.rejects(decideOrderAmendment(decision(f, proposed.amendment.id), { db: f.db, now }), code('order_not_amendable'));
});
