import { createHash } from 'node:crypto';
import { getAdminDb } from './_firebaseAdmin.js';
import { createCanonicalQuote, OrderCoreError, pendingOrderQuoteUpdate, prepareQuotedOrderSnapshot, trackingHashEquals } from './_orderCore.js';
import { assertLocationCapability } from '../shared/businessProfiles.js';

const OPERATORS = new Set(['org_owner', 'org_admin', 'location_manager', 'cashier']);
const PENDING = new Set(['pending', 'pending_confirmation']);
function fail(code, message, status = 409) { throw new OrderCoreError(status, code, message); }
function identifier(value, label) {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value)) fail('invalid_amendment', 'Invalid ' + label, 400);
    return value;
}
function key(value) { const result = identifier(value, 'request key'); if (result.length < 8) fail('invalid_amendment', 'Use a request key of at least eight characters', 400); return result; }
function hash(...parts) { return createHash('sha256').update(parts.join('|')).digest('hex'); }
function stable(value) {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
    return value;
}
function version(order) { return Number.isSafeInteger(order.amendmentVersion) ? order.amendmentVersion : 0; }
function authorizeActor(actor) { if (!actor?.uid || !OPERATORS.has(actor.role)) fail('access_forbidden', 'This role cannot propose order changes', 403); }
function authorizeTracking(order, token) {
    if (typeof token !== 'string' || token.trim().length < 32 || token.length > 256 || !trackingHashEquals(order?.trackingTokenHash, token)) fail('order_not_found', 'Order not found', 404);
}
function basket(order) {
    return {
        items: (order.items || []).map(item => ({ productId: item.productId, name: item.name || '', quantity: item.quantity,
            quantityScaled: item.quantityScaled ?? item.quantity, quantityScale: item.quantityScale || 1, saleUnit: item.saleUnit || 'each',
            unitPriceMinor: item.unitPriceMinor || 0, modifiersMinor: item.modifiersMinor || 0, lineTotalMinor: item.lineTotalMinor || 0,
            modifierIds: item.modifierIds || [], modifiers: (item.modifiers || []).map(modifier => ({ id: modifier.id, name: modifier.name || '', priceMinor: modifier.priceMinor || 0 })), notes: item.notes || '' })),
        subtotalMinor: order.subtotalMinor || 0, taxMinor: order.taxMinor || 0, deliveryFeeMinor: order.deliveryFeeMinor || 0,
        totalMinor: order.totalMinor || 0, currency: order.currency, fulfillmentWindow: order.fulfillmentWindow || null,
    };
}
function publicProposal(record) {
    if (!record) return null;
    return { id: record.id, status: record.status, reason: record.reason, expiresAt: record.expiresAt,
        before: record.before, after: record.after, orderVersion: record.orderVersion };
}
function signature(order) { return hash(JSON.stringify(stable({ basket: basket(order), customer: order.customer || {}, fulfillment: order.fulfillment || {}, paymentMethod: order.paymentMethod, paymentHandoffProvider: order.paymentHandoffProvider || null }))); }
async function readScope(transaction, db, orgId, locationId) {
    const [orgSnapshot, locationSnapshot] = await Promise.all([
        transaction.get(db.collection('organizations').doc(orgId)), transaction.get(db.collection('locations').doc(locationId)),
    ]);
    const org = orgSnapshot.data(); const location = locationSnapshot.data();
    if (!org || org.status !== 'active' || !location || location.orgId !== orgId || location.status === 'inactive') fail('order_not_found', 'Order location is unavailable', 404);
    assertLocationCapability(location, 'orders', org);
    return location;
}
async function requireAmendable(transaction, db, order, now) {
    if (!PENDING.has(order.status) || order.acceptedAt || order.inventoryCommittedAt || !order.trackingTokenHash || order.source !== 'web') fail('order_not_amendable', 'Only unaccepted web orders with a customer tracking receipt can be changed');
    if (!['not_required', 'link_available', 'unpaid', 'pending', undefined, null].includes(order.paymentStatus)) fail('order_not_amendable', 'Paid orders cannot be changed');
    const accountId = hash(order.orgId, order.locationId, order.id);
    const account = (await transaction.get(db.collection('retailOrderAccounts').doc(accountId))).data();
    if (account && (account.paidMinor || account.refundedMinor || account.creditNotesMinor || account.customerId || Object.keys(account.returnedQuantities || {}).length)) fail('order_not_amendable', 'An order with payment or credit history cannot be changed');
    if (order.fulfillment?.requestedAt && Date.parse(order.fulfillment.requestedAt) < now.getTime()) fail('order_not_amendable', 'The requested fulfillment time has already passed');
}
function quoteCommand(order, items, catalogRevision, requestKey) {
    return { orgId: order.orgId, locationId: order.locationId, catalogSlug: order.catalogSlug, catalogRevision,
        source: order.source || order.sourceChannel || 'web', locale: order.locale || 'es', idempotencyKey: requestKey,
        items, customer: order.customer || { name: order.customerName || '', phone: order.customerPhone || '' },
        fulfillment: order.fulfillment || { type: order.orderType === 'dine-in' ? 'dine_in' : order.orderType || 'pickup', address: order.deliveryAddress || '', notes: order.notes || '' },
        payment: order.paymentHandoffProvider ? { method: 'payment_link', handoffProvider: order.paymentHandoffProvider } : { method: 'cash' },
    };
}

export async function getOrderAmendment(input, options = {}) {
    const db = options.db || getAdminDb(); const orderId = identifier(input.orderId, 'order');
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(db.collection('orders').doc(orderId));
        const order = snapshot.exists ? { ...snapshot.data(), id: snapshot.id } : null;
        if (options.actor) {
            authorizeActor(options.actor);
            if (!order || order.orgId !== input.orgId || order.locationId !== input.locationId) fail('order_not_found', 'Order not found', 404);
        } else authorizeTracking(order, input.trackingToken);
        await readScope(transaction, db, order.orgId, order.locationId);
        const proposalId = order.pendingAmendment?.id;
        const proposal = proposalId ? (await transaction.get(db.collection('orderAmendments').doc(proposalId))).data() : null;
        let canPropose = false;
        if (options.actor) {
            try { await requireAmendable(transaction, db, order, options.now || new Date()); canPropose = true; }
            catch (error) { if (error.code !== 'order_not_amendable') throw error; }
        }
        return { amendment: PENDING.has(order.status) ? publicProposal(proposal) : null, orderVersion: version(order), ...(options.actor ? { canPropose } : {}) };
    });
}

export async function proposeOrderAmendment(input, actor, options = {}) {
    const db = options.db || getAdminDb(); const now = options.now || new Date(); authorizeActor(actor);
    const orderId = identifier(input.orderId, 'order'); const orgId = identifier(input.orgId, 'organization'); const locationId = identifier(input.locationId, 'location');
    const requestKey = key(input.idempotencyKey);
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) fail('invalid_amendment', 'Review the current order version', 400);
    if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 500 || /[\u0000-\u001f\u007f]/.test(input.reason)) fail('invalid_amendment', 'Explain the proposed change', 400);
    const reason = input.reason.trim();
    const receiptId = hash('proposal', orgId, locationId, actor.uid, requestKey);
    const requestHash = hash(JSON.stringify(stable({ orderId, orgId, locationId, expectedVersion: input.expectedVersion, items: input.items, reason })));
    const receiptRef = db.collection('orderAmendmentReceipts').doc(receiptId);
    const orderRef = db.collection('orders').doc(orderId);
    const initial = await db.runTransaction(async transaction => {
        const snapshot = await transaction.get(orderRef); const order = snapshot.exists ? { ...snapshot.data(), id: snapshot.id } : null;
        if (!order || order.orgId !== orgId || order.locationId !== locationId) fail('order_not_found', 'Order not found', 404);
        await readScope(transaction, db, orgId, locationId);
        const receipt = (await transaction.get(receiptRef)).data();
        if (receipt) { if (receipt.requestHash !== requestHash) fail('idempotency_conflict', 'This request key was already used'); return { replay: receipt.result }; }
        await requireAmendable(transaction, db, order, now);
        if (version(order) !== input.expectedVersion) fail('amendment_changed', 'Refresh this order before proposing changes');
        const catalog = (await transaction.get(db.collection('publicCatalogs').doc(order.catalogSlug))).data();
        if (!catalog || !catalog.published || catalog.orgId !== orgId || catalog.locationId !== locationId) fail('catalog_unavailable', 'Publish the current catalog before proposing changes');
        return { order, catalogRevision: catalog.revision };
    });
    if (initial.replay) return { ...initial.replay, replayed: true };
    const command = quoteCommand(initial.order, input.items, initial.catalogRevision, receiptId);
    const quoted = await createCanonicalQuote(command, { db, now });
    const boundCommand = { ...command, quoteId: quoted.quoteId, quoteToken: quoted.quoteToken };
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(orderRef); const order = snapshot.exists ? { ...snapshot.data(), id: snapshot.id } : null;
        if (!order || order.orgId !== orgId || order.locationId !== locationId) fail('order_not_found', 'Order not found', 404);
        await readScope(transaction, db, orgId, locationId);
        const receipt = (await transaction.get(receiptRef)).data();
        if (receipt) { if (receipt.requestHash !== requestHash) fail('idempotency_conflict', 'This request key was already used'); return { ...receipt.result, replayed: true }; }
        await requireAmendable(transaction, db, order, now);
        if (version(order) !== input.expectedVersion || signature(order) !== signature(initial.order)) fail('amendment_changed', 'Refresh this order before proposing changes');
        const prepared = await prepareQuotedOrderSnapshot(transaction, { db, input: boundCommand, now });
        const orderVersion = version(order) + 1;
        const record = { id: receiptId, orgId, locationId, orderId, status: 'proposed', reason, before: basket(order), after: basket(prepared.snapshot),
            command: boundCommand, baseSignature: signature(order), orderVersion, expiresAt: quoted.expiresAt, createdAt: now, createdBy: actor.uid };
        const amendment = publicProposal(record); const result = { amendment, orderVersion, replayed: false };
        if (order.pendingAmendment?.id) transaction.update(db.collection('orderAmendments').doc(order.pendingAmendment.id), { status: 'superseded', updatedAt: now });
        transaction.create(db.collection('orderAmendments').doc(receiptId), record);
        transaction.update(orderRef, { pendingAmendment: amendment, amendmentVersion: orderVersion, updatedAt: now });
        transaction.create(receiptRef, { orgId, locationId, orderId, requestHash, result, createdAt: now });
        transaction.create(db.collection('auditLogs').doc(), { orgId, locationId, actorUid: actor.uid, action: 'order.amendment.proposed', entityType: 'order', entityId: orderId, amendmentId: receiptId, createdAt: now });
        return result;
    });
}

export async function decideOrderAmendment(input, options = {}) {
    const db = options.db || getAdminDb(); const now = options.now || new Date();
    const orderId = identifier(input.orderId, 'order'); const amendmentId = identifier(input.amendmentId, 'amendment'); const requestKey = key(input.idempotencyKey);
    if (!['accept', 'reject'].includes(input.decision)) fail('invalid_amendment', 'Accept or reject the proposed change', 400);
    const receiptId = hash('decision', orderId, requestKey); const requestHash = hash(amendmentId, input.decision);
    return db.runTransaction(async transaction => {
        const orderRef = db.collection('orders').doc(orderId); const snapshot = await transaction.get(orderRef);
        const order = snapshot.exists ? { ...snapshot.data(), id: snapshot.id } : null; authorizeTracking(order, input.trackingToken);
        await readScope(transaction, db, order.orgId, order.locationId);
        const receiptRef = db.collection('orderAmendmentReceipts').doc(receiptId); const receipt = (await transaction.get(receiptRef)).data();
        if (receipt) { if (receipt.requestHash !== requestHash) fail('idempotency_conflict', 'This request key was already used'); return { ...receipt.result, replayed: true }; }
        const amendmentRef = db.collection('orderAmendments').doc(amendmentId); const amendment = (await transaction.get(amendmentRef)).data();
        if (!amendment || amendment.orderId !== orderId || amendment.orgId !== order.orgId || amendment.locationId !== order.locationId || order.pendingAmendment?.id !== amendmentId || amendment.status !== 'proposed' || amendment.orderVersion !== version(order)) fail('amendment_changed', 'This proposal is no longer current');
        await requireAmendable(transaction, db, order, now);
        if (signature(order) !== amendment.baseSignature) fail('amendment_changed', 'This order changed; request a new proposal');
        let update = {};
        if (input.decision === 'accept') {
            const prepared = await prepareQuotedOrderSnapshot(transaction, { db, input: amendment.command, now });
            update = pendingOrderQuoteUpdate(prepared.command, prepared.snapshot);
        }
        const status = input.decision === 'accept' ? 'accepted' : 'rejected'; const orderVersion = version(order) + 1;
        const result = { amendment: { ...publicProposal(amendment), status }, orderVersion, replayed: false };
        transaction.update(orderRef, { ...update, pendingAmendment: null, amendmentVersion: orderVersion, updatedAt: now });
        transaction.update(amendmentRef, { status, decidedAt: now, updatedAt: now });
        transaction.create(receiptRef, { orgId: order.orgId, locationId: order.locationId, orderId, requestHash, result, createdAt: now });
        transaction.create(db.collection('auditLogs').doc(), { orgId: order.orgId, locationId: order.locationId, actorKind: 'customer_tracking_token', action: 'order.amendment.' + status, entityType: 'order', entityId: orderId, amendmentId, createdAt: now });
        return result;
    });
}
