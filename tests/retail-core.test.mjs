import assert from 'node:assert/strict';
import test from 'node:test';
import { executeRetailOperation, createPublicServiceRequest, listRetailWorkspace } from '../api/_retailCore.js';
import { TransactionStore } from './helpers/transaction-store.mjs';
import { directStockDocumentId } from '../api/_commercePrimitives.js';

const scope = { orgId: 'org-one', locationId: 'shop-one', currency: 'MXN' };
const actor = { uid: 'manager-one', role: 'location_manager' };
const instant = new Date('2026-09-05T17:00:00Z');
function fixture(businessType = 'retail_packaged') {
    return new TransactionStore({
        'organizations/org-one': { status: 'active', currency: 'MXN' },
        'locations/shop-one': { orgId: 'org-one', currency: 'MXN', businessType, slug: 'shop-one', publishState: 'published' },
        'publicCatalogs/shop-one': { orgId: 'org-one', locationId: 'shop-one', published: true },
        'customers/person-one': { ...scope, name: 'Ana', phone: '+525500000000' },
        'orders/order-one': { ...scope, status: 'completed', totalMinor: 11600, subtotalMinor: 10000, taxMinor: 1600, totalCostMinor: 4500,
            createdAt: instant, items: [{ productId: 'milk', quantity: 2, quantityScaled: 2, quantityScale: 1, saleUnit: 'each' }] },
    });
}
let sequence = 0;
function operate(db, action, input = {}, who = actor) {
    return executeRetailOperation({ ...scope, action, idempotencyKey: `operation-${++sequence}`, ...input }, who, { db, now: instant });
}
const code = expected => error => error.code === expected;

test('cash receipts, partial payments, refunds, and counted cash reconcile independently', async () => {
    const db = fixture();
    await operate(db, 'cash_open', { amountMinor: 20000 });
    const sale = await operate(db, 'collect', { orderId: 'order-one', amountMinor: 6000, tenderedMinor: 10000, method: 'cash' });
    assert.equal(sale.event.changeMinor, 4000);
    assert.equal(sale.orderAccount.balanceMinor, 5600);
    await operate(db, 'collect', { orderId: 'order-one', amountMinor: 5600, method: 'transfer', reference: 'BANK-123', confirmed: true });
    const returned = await operate(db, 'refund', { orderId: 'order-one', amountMinor: 1600, method: 'cash', note: 'Customer return; damaged goods not restocked' });
    assert.equal(returned.orderAccount.balanceMinor, 0);
    assert.equal(returned.orderAccount.refundedMinor, 1600);
    await operate(db, 'cash_out', { amountMinor: 500, note: 'Courier expense' });
    const closed = await operate(db, 'cash_close', { amountMinor: 23900 });
    assert.equal(closed.session.expectedMinor, 23900);
    assert.equal(closed.session.differenceMinor, 0);
    await assert.rejects(operate(db, 'cash_in', { amountMinor: 100, note: 'After close' }), code('cash_session_required'));
});

test('concurrent retries collect once and conflicting reuse cannot change the amount', async () => {
    const db = fixture(); await operate(db, 'cash_open', { amountMinor: 0 });
    const command = { ...scope, action: 'collect', orderId: 'order-one', method: 'cash', amountMinor: 11600, idempotencyKey: 'repeat-payment-123' };
    const results = await Promise.all([1, 2, 3].map(() => executeRetailOperation(command, actor, { db, now: instant })));
    assert.equal(results.filter(result => !result.replayed).length, 1);
    const workspace = await listRetailWorkspace({ ...scope, view: 'ledger' }, actor, { db });
    assert.equal(workspace.session.expectedMinor, 11600);
    assert.equal(workspace.rows.filter(row => row.action === 'collect').length, 1);
    await assert.rejects(executeRetailOperation({ ...command, amountMinor: 100 }, actor, { db }), code('idempotency_conflict'));
    await assert.rejects(operate(db, 'collect', { orderId: 'order-one', amountMinor: 1, method: 'cash' }), code('overpayment'));
});

test('fiado limits, partial collection and unpaid returns reconcile customer debt', async () => {
    const db = fixture();
    await assert.rejects(operate(db, 'credit_sale', { customerId: 'person-one', orderId: 'order-one' }), code('credit_limit_exceeded'));
    await operate(db, 'credit_limit', { customerId: 'person-one', amountMinor: 15000 });
    await operate(db, 'credit_sale', { customerId: 'person-one', orderId: 'order-one' });
    await operate(db, 'cash_open', { amountMinor: 0 });
    await operate(db, 'collect', { orderId: 'order-one', amountMinor: 5000, method: 'cash' });
    const credit = await operate(db, 'refund', { orderId: 'order-one', amountMinor: 7000, method: 'cash', note: 'Partial return' });
    assert.equal(credit.event.refundMinor, 400);
    assert.equal(credit.orderAccount.balanceMinor, 0);
    assert.equal((await listRetailWorkspace({ ...scope, view: 'credit' }, actor, { db })).rows[0].balanceMinor, 0);
    assert.equal((await listRetailWorkspace(scope, actor, { db })).session.expectedMinor, 4600);
});

test('partial product returns restore original cost exactly and preserve cumulative tax rounding', async () => {
    const db = fixture();
    const stockId = directStockDocumentId(scope.orgId, scope.locationId, 'milk');
    db.rows.set(`inventoryStocks/${stockId}`, { ...scope, entityType: 'product', productId: 'milk', saleUnit: 'each', quantityScale: 1, quantityScaled: 7, inventoryValueMinor: 233 });
    db.rows.set('orders/order-one', { ...db.read('orders/order-one'), items: [{ productId: 'milk', quantity: 3, quantityScaled: 3, saleUnit: 'each', quantityScale: 1 }],
        inventoryMovements: [{ kind: 'direct', productId: 'milk', resourceId: stockId, saleUnit: 'each', quantityScale: 1, quantityScaled: 3, valueMinor: 100, acceptanceLedgerId: 'accepted-stock-milk' }] });
    await operate(db, 'cash_open', { amountMinor: 10000 });
    await operate(db, 'collect', { orderId: 'order-one', amountMinor: 11600, method: 'cash' });
    const returns = [];
    for (const amountMinor of [3867, 3867, 3866]) returns.push(await operate(db, 'refund', { orderId: 'order-one', amountMinor, method: 'cash', note: 'One unopened carton', items: [{ productId: 'milk', quantityScaled: 1 }] }));
    assert.equal(returns.reduce((total, result) => total + result.event.restoredCostMinor, 0), 100);
    assert.equal(returns.reduce((total, result) => total + result.event.creditNoteTaxMinor, 0), 1600);
    assert.equal(returns.reduce((total, result) => total + result.event.refundedTaxMinor, 0), 1600);
    assert.equal(db.read(`inventoryStocks/${stockId}`).quantityScaled, 10);
    assert.equal(db.read(`inventoryStocks/${stockId}`).inventoryValueMinor, 333);
    assert.equal((await listRetailWorkspace(scope, actor, { db })).session.expectedMinor, 10000);
});

test('returnable deposits affect cash, never collections, and cannot be returned twice', async () => {
    const db = fixture(); await operate(db, 'cash_open', { amountMinor: 1000 });
    const held = await operate(db, 'deposit_in', { amountMinor: 2500, customerId: 'person-one', label: 'Water bottle' });
    assert.equal(held.event.collectionMinor, 0);
    await operate(db, 'deposit_return', { amountMinor: 2500, depositId: held.deposit.id });
    await assert.rejects(operate(db, 'deposit_return', { amountMinor: 1, depositId: held.deposit.id }), code('deposit_return_exceeded'));
    assert.equal((await listRetailWorkspace(scope, actor, { db })).session.expectedMinor, 1000);
});

test('scope, role, currency, and external confirmation are enforced before financial writes', async () => {
    const db = fixture(); const original = db.rows.size;
    await assert.rejects(operate(db, 'refund', { orderId: 'order-one', amountMinor: 100, note: 'Bad role' }, { uid: 'cashier', role: 'cashier' }), code('retail_manager_required'));
    await assert.rejects(operate(db, 'cash_open', { amountMinor: 100, currency: 'USD' }), code('retail_currency_changed'));
    await assert.rejects(operate(db, 'collect', { orderId: 'order-one', amountMinor: 100, method: 'transfer', reference: 'UNCONFIRMED' }), code('payment_confirmation_required'));
    db.rows.set('orders/other-order', { ...db.read('orders/order-one'), orgId: 'other-org' });
    await assert.rejects(operate(db, 'collect', { orderId: 'other-order', amountMinor: 100, method: 'cash' }), code('retail_order_not_found'));
    assert.equal(db.rows.size, original + 1);
    await assert.rejects(operate(fixture('services'), 'cash_open', { amountMinor: 100 }), code('business_capability_disabled'));
});

test('pagination neither duplicates records nor accepts another location cursor', async () => {
    const db = fixture(); await operate(db, 'cash_open', { amountMinor: 0 });
    for (let n = 0; n < 5; n++) await operate(db, 'cash_in', { amountMinor: 100, note: `Top up ${n}` });
    const first = await listRetailWorkspace({ ...scope, limit: 3 }, actor, { db });
    const second = await listRetailWorkspace({ ...scope, limit: 3, cursor: first.nextCursor }, actor, { db });
    assert.equal(new Set([...first.rows, ...second.rows].map(row => row.id)).size, 6);
    assert.equal(second.nextCursor, null);
    db.rows.set('retailLedger/foreign', { orgId: 'other-org', locationId: 'other-location', createdAt: instant });
    await assert.rejects(listRetailWorkspace({ ...scope, cursor: 'foreign' }, actor, { db }), code('invalid_retail_cursor'));
});

test('public service inquiries are deduplicated and never confirm an appointment', async () => {
    const db = fixture('services');
    const command = { slug: 'shop-one', name: 'Ana', contact: '+525500000000', message: 'Repair a bicycle', idempotencyKey: 'public-service-key-123', requestedAt: '2026-09-06T18:00:00Z' };
    const first = await createPublicServiceRequest(command, { db, now: instant });
    assert.equal(first.status, 'new');
    assert.equal((await createPublicServiceRequest(command, { db, now: instant })).replayed, true);
    const record = db.read(`retailServiceRequests/${first.requestId}`);
    assert.equal(record.quoteMinor, null); assert.equal(record.version, 1);
    const updated = await operate(db, 'service_update', { serviceRequestId: first.requestId, expectedVersion: 1, status: 'quoted', quoteMinor: 50000 });
    assert.equal(updated.serviceRequest.version, 2);
    await assert.rejects(operate(db, 'service_update', { serviceRequestId: first.requestId, expectedVersion: 1, status: 'ready' }), code('service_request_changed'));
    await assert.rejects(createPublicServiceRequest(command, { db: fixture(), now: instant }), code('business_capability_disabled'));
});


test('inactive retail locations cannot be listed and old-currency service quotes cannot change', async () => {
    const db = fixture();
    db.rows.set('locations/shop-one', { ...db.read('locations/shop-one'), status: 'inactive' });
    await assert.rejects(listRetailWorkspace({ ...scope, view: 'ledger' }, actor, { db }), code('retail_scope_unavailable'));
    const services = fixture('services');
    const created = await operate(services, 'service_create', { title: 'Repair', contact: 'Ana', note: '' });
    services.rows.set('locations/shop-one', { ...services.read('locations/shop-one'), currency: 'USD' });
    await assert.rejects(operate(services, 'service_update', { currency: 'USD', serviceRequestId: created.serviceRequest.id, expectedVersion: 1, status: 'quoted', quoteMinor: 1000 }), code('retail_currency_changed'));
    assert.equal(services.read('retailServiceRequests/' + created.serviceRequest.id).version, 1);
});

test('an unreviewed basket amendment blocks collection, refunds, and credit assignment', async () => {
    const db = fixture();
    db.rows.set('orders/order-one', { ...db.read('orders/order-one'), pendingAmendment: { status: 'proposed' } });
    for (const action of ['collect', 'refund', 'credit_sale']) {
        await assert.rejects(operate(db, action, { orderId: 'order-one', amountMinor: 100, method: 'cash', note: 'Return', customerId: 'person-one' }), code('amendment_requires_review'));
    }
    assert.equal([...db.rows.keys()].some(path => path.startsWith('retailLedger/')), false);
});
