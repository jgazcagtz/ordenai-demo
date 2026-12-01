import inventoryAdjustmentHandler from '../api/v1/inventory/adjustments.js';
import publicAmendmentHandler from '../api/v1/public/orders/[orderId]/amendment.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/v1/retail.js';
import inquiryHandler from '../api/v1/public/service-requests.js';
import { __setTestAdminAuth, __setTestAdminDb, __clearTestAdmin } from '../api/_firebaseAdmin.js';
import { TransactionStore } from './helpers/transaction-store.mjs';

function response() { return { statusCode: 200, headers: {}, body: '', setHeader(key, value) { this.headers[key] = value; }, status(code) { this.statusCode = code; return this; }, json(value) { this.body = JSON.stringify(value); return this; }, end(value = '') { this.body = value; } }; }
function fixture(role = 'location_manager', verified = true) {
    const db = new TransactionStore({
        'organizations/org-a': { status: 'active' },
        'organizations/org-a/members/actor-a': { role, status: 'active', locationIds: ['loc-a'] },
        'locations/loc-a': { orgId: 'org-a', businessType: 'retail_packaged', currency: 'MXN' },
    });
    __setTestAdminDb(db);
    __setTestAdminAuth({ async verifyIdToken() { return { uid: 'actor-a', email: 'actor@example.com', email_verified: verified }; } });
    return db;
}
const command = { orgId: 'org-a', locationId: 'loc-a', action: 'cash_open', currency: 'MXN', amountMinor: 1000, idempotencyKey: 'http-cash-open-1' };
const request = (body = command) => ({ method: 'POST', url: '/api/v1/retail', headers: { authorization: 'Bearer local-test-token' }, body });

test('financial API applies verified identity and scoped membership before writes', async () => {
    try {
        for (const [role, verified] of [['analyst', true], ['location_manager', false]]) {
            const db = fixture(role, verified); const result = response();
            await handler(request(), result);
            assert.equal(result.statusCode, 403);
            assert.equal([...db.rows.keys()].filter(key => key.startsWith('retail')).length, 0);
        }
        fixture(); const foreign = response();
        await handler(request({ ...command, locationId: 'loc-other' }), foreign);
        assert.equal(foreign.statusCode, 403);
        const db = fixture(); const accepted = response();
        await handler(request(), accepted);
        assert.equal(accepted.statusCode, 200, accepted.body);
        assert.equal(JSON.parse(accepted.body).event.amountMinor, 1000);
        assert.equal([...db.rows.keys()].filter(key => key.startsWith('retailCashSessions/')).length, 1);
    } finally { __clearTestAdmin(); }
});

test('public service intake requires production App Check before accepting contacts', async () => {
    const previous = process.env.ORDENAI_REQUIRE_APP_CHECK;
    process.env.ORDENAI_REQUIRE_APP_CHECK = 'true';
    try {
        const db = fixture(); const result = response();
        await inquiryHandler({ method: 'POST', url: '/api/v1/public/service-requests', headers: {}, body: { slug: 'shop', name: 'Ana', contact: '5550000000', message: 'Repair', idempotencyKey: 'service-request-123' } }, result);
        assert.equal(result.statusCode, 401);
        assert.equal([...db.rows.keys()].filter(key => key.startsWith('retailServiceRequests/')).length, 0);
    } finally {
        if (previous === undefined) delete process.env.ORDENAI_REQUIRE_APP_CHECK;
        else process.env.ORDENAI_REQUIRE_APP_CHECK = previous;
        __clearTestAdmin();
    }
});


test('services locations cannot adjust retained inventory through the authenticated API', async () => {
    try {
        const db = fixture();
        db.rows.set('locations/loc-a', { orgId: 'org-a', businessType: 'services', currency: 'MXN' });
        const result = response();
        await inventoryAdjustmentHandler({ method: 'POST', url: '/api/v1/inventory/adjustments', headers: { authorization: 'Bearer local-test-token' }, body: { orgId: 'org-a', locationId: 'loc-a', productId: 'historical-item', quantityDeltaScaled: 1, inventoryValueDeltaMinor: 100, idempotencyKey: 'blocked-services-stock', reason: 'receiving' } }, result);
        assert.equal(result.statusCode, 403, result.body);
        assert.equal(JSON.parse(result.body).code, 'business_capability_disabled');
        assert.equal([...db.rows.keys()].some(key => key.startsWith('inventory')), false);
    } finally { __clearTestAdmin(); }
});

test('public amendment decisions require production App Check before token or quote processing', async () => {
    const previous = process.env.ORDENAI_REQUIRE_APP_CHECK; process.env.ORDENAI_REQUIRE_APP_CHECK = 'true';
    try {
        const db = fixture(); const result = response();
        await publicAmendmentHandler({ method: 'POST', url: '/api/v1/public/orders/order-one/amendment', headers: {}, body: { trackingToken: 'x'.repeat(40), amendmentId: 'proposal-one', decision: 'accept', idempotencyKey: 'test-decision-001' } }, result);
        assert.equal(result.statusCode, 401);
        assert.equal([...db.rows.keys()].some(key => key.startsWith('orderAmendment')), false);
    } finally { if (previous === undefined) delete process.env.ORDENAI_REQUIRE_APP_CHECK; else process.env.ORDENAI_REQUIRE_APP_CHECK = previous; __clearTestAdmin(); }
});
