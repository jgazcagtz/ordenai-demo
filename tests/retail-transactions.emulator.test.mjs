import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { executeRetailOperation } from '../api/_retailCore.js';

test('Firestore retries commit a cash collection and its permanent receipt exactly once', { skip: !process.env.FIRESTORE_EMULATOR_HOST, timeout: 60_000 }, async () => {
    assert.match(process.env.FIRESTORE_EMULATOR_HOST, /^(127\.0\.0\.1|localhost):\d+$/);
    const app = initializeApp({ projectId: 'demo-ordenai-rules' }, `retail-${randomUUID()}`);
    const db = getFirestore(app); const suffix = randomUUID(); const orgId = `org-${suffix}`; const locationId = `loc-${suffix}`; const orderId = `order-${suffix}`;
    const actor = { uid: `cashier-${suffix}`, role: 'cashier' };
    const scope = { orgId, locationId, currency: 'MXN' };
    try {
        const batch = db.batch();
        batch.set(db.collection('organizations').doc(orgId), { status: 'active' });
        batch.set(db.collection('locations').doc(locationId), { orgId, businessType: 'retail_packaged', currency: 'MXN' });
        batch.set(db.collection('orders').doc(orderId), { orgId, locationId, status: 'accepted', currency: 'MXN', totalMinor: 1000, taxMinor: 0, items: [] });
        await batch.commit();
        await executeRetailOperation({ ...scope, action: 'cash_open', amountMinor: 1000, idempotencyKey: `open-${suffix}` }, actor, { db });
        const command = { ...scope, action: 'collect', orderId, amountMinor: 500, tenderedMinor: 1000, method: 'cash', idempotencyKey: `collect-${suffix}` };
        const results = await Promise.all(Array.from({ length: 5 }, () => executeRetailOperation(command, actor, { db })));
        assert.equal(new Set(results.map(result => result.event.id)).size, 1);
        const ledger = await db.collection('retailLedger').where('orgId', '==', orgId).get();
        assert.equal(ledger.docs.filter(doc => doc.data().action === 'collect').length, 1);
        const accounts = await db.collection('retailOrderAccounts').where('orgId', '==', orgId).get();
        assert.equal(accounts.size, 1); assert.equal(accounts.docs[0].data().paidMinor, 500); assert.equal(accounts.docs[0].data().balanceMinor, 500);
        const sessions = await db.collection('retailCashSessions').where('orgId', '==', orgId).get();
        assert.equal(sessions.docs[0].data().expectedMinor, 1500);
        await assert.rejects(executeRetailOperation({ ...command, amountMinor: 501 }, actor, { db }), error => error.code === 'idempotency_conflict');
    } finally { await db.terminate(); await deleteApp(app); }
});
