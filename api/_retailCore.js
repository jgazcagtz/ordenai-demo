import { createHash } from 'node:crypto';
import { getAdminDb } from './_firebaseAdmin.js';
import { normalizeCurrencyCode } from './_currency.js';
import { assertLocationCapability } from '../shared/businessProfiles.js';
import { prepareReturnedDirectStock } from './_inventoryCore.js';

const MANAGERS = new Set(['org_owner', 'org_admin', 'location_manager']);
const OPERATORS = new Set([...MANAGERS, 'cashier']);
const ACTIONS = new Set(['cash_open', 'cash_in', 'cash_out', 'cash_close', 'collect', 'refund',
    'credit_limit', 'credit_sale', 'deposit_in', 'deposit_return', 'service_create', 'service_update']);
const MAX_MONEY = 999_999_999_999;
const SERVICE_STATUSES = new Set(['new', 'quoted', 'in_progress', 'ready', 'completed', 'cancelled']);
export class RetailCoreError extends Error {
    constructor(statusCode, code, message) {
        super(message); this.name = 'RetailCoreError'; this.statusCode = statusCode; this.code = code;
    }
}
function fail(code, message, status = 422) { throw new RetailCoreError(status, code, message); }
function id(value, field) {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value)) fail('invalid_retail_identifier', `Invalid ${field}`);
    return value;
}
function text(value, field, max = 500, required = true) {
    if (value == null && !required) return '';
    if (typeof value !== 'string' || value.trim().length > max || /[\u0000-\u001f\u007f]/.test(value) || (required && !value.trim())) fail('invalid_retail_text', `Invalid ${field}`);
    return value.trim().normalize('NFC');
}
function money(value, allowZero = false) {
    if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1) || value > MAX_MONEY) fail('invalid_retail_amount', 'Use a valid amount in integer minor currency units');
    return value;
}
function digest(...parts) { return createHash('sha256').update(parts.join('|')).digest('hex'); }
function stable(value) {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
    return value;
}
function scoped(data, orgId, locationId) { return data?.orgId === orgId && data?.locationId === locationId; }
function balance(account) { return account.chargedMinor - account.creditNotesMinor - account.paidMinor + account.refundedMinor; }
function proportion(total, part, whole) { return whole ? Number((BigInt(total) * BigInt(part) + BigInt(whole) / 2n) / BigInt(whole)) : 0; }
function dateValue(value) { return value?.toDate?.() || value || null; }
function serialized(doc) {
    const row = doc.data();
    return { ...row, id: doc.id, createdAt: dateValue(row.createdAt), updatedAt: dateValue(row.updatedAt) };
}

/** Every financial action is a scoped transaction with a permanent idempotency receipt. */
export async function executeRetailOperation(command, actor, { db = getAdminDb(), now = new Date() } = {}) {
    const orgId = id(command.orgId, 'organization');
    const locationId = id(command.locationId, 'location');
    const uid = id(actor?.uid, 'actor');
    if (!OPERATORS.has(actor.role)) fail('retail_role_required', 'An operator role is required', 403);
    const action = command.action;
    if (!ACTIONS.has(action)) fail('invalid_retail_action', 'Unknown retail operation');
    if (['refund', 'credit_limit', 'cash_out'].includes(action) && !MANAGERS.has(actor.role)) fail('retail_manager_required', 'A manager role is required', 403);
    const key = id(command.idempotencyKey, 'idempotency key');
    if (key.length < 8) fail('idempotency_key_required', 'Use an idempotency key of at least eight characters');
    const operationId = digest(orgId, locationId, uid, key);
    const request = { ...command }; delete request.requestId;
    const requestHash = digest(JSON.stringify(stable(request)));
    const receiptRef = db.collection('retailOperationReceipts').doc(operationId);
    return db.runTransaction(async transaction => {
        // All writes are staged so helpers and conditional reads obey Firestore transaction ordering.
        const writes = [];
        const set = (collection, recordId, data) => writes.push(() => transaction.set(db.collection(collection).doc(recordId), data));
        const get = async (collection, recordId) => {
            const snapshot = await transaction.get(db.collection(collection).doc(recordId));
            return snapshot.exists ? { ...snapshot.data(), id: snapshot.id } : null;
        };
        const org = await get('organizations', orgId);
        const location = await get('locations', locationId);
        if (!org || org.status !== 'active' || !location || location.orgId !== orgId || location.status === 'inactive') fail('retail_scope_unavailable', 'Business location is unavailable', 403);
        assertLocationCapability(location, action.startsWith('service_') ? 'serviceRequests' : 'retailPayments', org);
        const currency = normalizeCurrencyCode(location.currency || org.currency || 'MXN');
        if (command.currency && command.currency !== currency) fail('retail_currency_changed', 'The location currency changed; review this operation', 409);
        const receipt = await transaction.get(receiptRef);
        if (receipt.exists) {
            if (receipt.data().requestHash !== requestHash) fail('idempotency_conflict', 'This operation key has already been used', 409);
            return { ...receipt.data().result, replayed: true };
        }
        const base = { orgId, locationId, currency, updatedAt: now };
        const event = { ...base, id: operationId, action, actorUid: uid, actorRole: actor.role, createdAt: now,
            amountMinor: 0, cashDeltaMinor: 0, collectionMinor: 0, refundMinor: 0, creditNoteMinor: 0, creditNoteTaxMinor: 0, refundedTaxMinor: 0,
            restoredCostMinor: 0, note: text(command.note, 'note', 500, false), schemaVersion: 1 };
        let result = {};
        const registerId = digest(orgId, locationId, uid);
        let register;
        let session;
        async function cashSession() {
            if (session) return session;
            register = await get('retailCashRegisters', registerId);
            session = register?.sessionId ? await get('retailCashSessions', register.sessionId) : null;
            if (!session || session.status !== 'open' || session.actorUid !== uid || !scoped(session, orgId, locationId) || session.currency !== currency) fail('cash_session_required', 'Open your cash register before recording cash', 409);
            return session;
        }
        async function moveCash(delta) {
            const open = await cashSession();
            const expectedMinor = open.expectedMinor + delta;
            money(expectedMinor, true);
            session = { ...open, expectedMinor, updatedAt: now };
            event.cashDeltaMinor += delta;
            event.sessionId = open.id;
            set('retailCashSessions', open.id, session);
        }
        async function customerRecord(customerId) {
            const customer = await get('customers', id(customerId, 'customer'));
            if (!customer || !(scoped(customer, orgId, locationId) || (!customer.orgId && customer.restaurantId === locationId))) fail('retail_customer_not_found', 'Customer was not found in this location', 404);
            return customer;
        }
        async function creditAccount(customerId) {
            await customerRecord(customerId);
            const accountId = digest(orgId, locationId, customerId, currency);
            const existing = await get('retailCreditAccounts', accountId);
            return existing || { ...base, id: accountId, customerId, limitMinor: 0, balanceMinor: 0, createdAt: now };
        }
        async function orderAccount() {
            const orderId = id(command.orderId, 'order');
            const order = await get('orders', orderId);
            if (!order || !scoped(order, orgId, locationId)) fail('retail_order_not_found', 'Order was not found in this location', 404);
            if (order.pendingAmendment?.status === 'proposed') fail('amendment_requires_review', 'The customer must review the proposed basket before payments can change', 409);
            if (order.currency !== currency) fail('retail_currency_changed', 'Order and register currencies must match', 409);
            money(order.totalMinor, true);
            const accountId = digest(orgId, locationId, orderId);
            const existing = await get('retailOrderAccounts', accountId);
            const account = existing || { ...base, id: accountId, orderId, chargedMinor: order.totalMinor, paidMinor: 0,
                creditNotesMinor: 0, refundedMinor: 0, returnedQuantities: {}, createdAt: now };
            if (account.chargedMinor !== order.totalMinor) fail('retail_order_changed', 'Order amount changed after a payment was recorded', 409);
            event.orderId = orderId;
            return { order, account };
        }

        if (action === 'cash_open') {
            register = await get('retailCashRegisters', registerId);
            if (register?.sessionId) {
                const open = await get('retailCashSessions', register.sessionId);
                if (open?.status === 'open') fail('cash_already_open', 'Your register is already open', 409);
            }
            const openingMinor = money(command.amountMinor, true);
            const record = { ...base, id: operationId, actorUid: uid, status: 'open', openingMinor, expectedMinor: openingMinor, createdAt: now };
            set('retailCashSessions', operationId, record);
            set('retailCashRegisters', registerId, { ...base, actorUid: uid, sessionId: operationId });
            event.sessionId = operationId; event.amountMinor = openingMinor; result.session = record;
        } else if (action === 'cash_close') {
            const open = await cashSession();
            const countedMinor = money(command.amountMinor, true);
            const record = { ...open, status: 'closed', countedMinor, differenceMinor: countedMinor - open.expectedMinor, closedAt: now, updatedAt: now };
            set('retailCashSessions', open.id, record);
            set('retailCashRegisters', registerId, { ...base, actorUid: uid, sessionId: null });
            event.sessionId = open.id; event.amountMinor = countedMinor; result.session = record;
        } else if (action === 'cash_in' || action === 'cash_out') {
            event.note = text(command.note, 'reason');
            event.amountMinor = money(command.amountMinor);
            await moveCash(action === 'cash_in' ? event.amountMinor : -event.amountMinor);
        } else if (action === 'credit_limit') {
            const account = await creditAccount(command.customerId);
            const limitMinor = money(command.amountMinor, true);
            if (limitMinor < account.balanceMinor) fail('credit_limit_below_balance', 'The credit limit cannot be lower than the outstanding balance', 409);
            const updated = { ...account, limitMinor, updatedAt: now };
            set('retailCreditAccounts', account.id, updated); result.creditAccount = updated;
            event.customerId = account.customerId; event.amountMinor = limitMinor;
        } else if (['collect', 'refund', 'credit_sale'].includes(action)) {
            const { order, account } = await orderAccount();
            let customerAccount = account.customerId ? await creditAccount(account.customerId) : null;
            if (action === 'credit_sale') {
                if (['cancelled', 'rejected', 'pending', 'pending_confirmation'].includes(order.status)) fail('credit_order_not_accepted', 'Accept the order before extending credit', 409);
                if (account.customerId) fail('credit_already_assigned', 'This order is already assigned to customer credit', 409);
                customerAccount = await creditAccount(command.customerId);
                const due = balance(account);
                if (due <= 0 || customerAccount.balanceMinor + due > customerAccount.limitMinor) fail('credit_limit_exceeded', 'The outstanding order exceeds available customer credit', 409);
                account.customerId = customerAccount.customerId;
                customerAccount.balanceMinor += due;
                event.amountMinor = due;
            } else if (action === 'collect') {
                if (['cancelled', 'rejected'].includes(order.status)) fail('retail_order_cancelled', 'A cancelled order cannot be collected', 409);
                const amount = money(command.amountMinor);
                if (amount > balance(account)) fail('overpayment', 'Payment exceeds the outstanding order balance', 409);
                if (!['cash', 'transfer', 'card'].includes(command.method)) fail('invalid_payment_method', 'Select cash, transfer, or a confirmed card payment');
                event.method = command.method;
                if (command.method === 'cash') {
                    const tendered = money(command.tenderedMinor ?? amount);
                    if (tendered < amount) fail('insufficient_tender', 'Cash received is less than the payment');
                    event.tenderedMinor = tendered; event.changeMinor = tendered - amount;
                    await moveCash(amount);
                } else {
                    event.reference = text(command.reference, 'confirmed payment reference', 160);
                    if (command.confirmed !== true) fail('payment_confirmation_required', 'Confirm receipt in your bank or card terminal before recording this payment');
                }
                account.paidMinor += amount; event.amountMinor = amount; event.collectionMinor = amount;
                if (customerAccount) customerAccount.balanceMinor -= amount;
            } else {
                const amount = money(command.amountMinor);
                event.note = text(command.note, 'refund reason');
                if (amount > account.chargedMinor - account.creditNotesMinor) fail('refund_exceeds_sale', 'Refund exceeds the remaining sale value', 409);
                const saleTaxMinor = money(order.taxMinor || 0, true);
                if (saleTaxMinor > account.chargedMinor) fail('invalid_order_tax', 'The original order tax is inconsistent', 409);
                event.creditNoteTaxMinor = proportion(saleTaxMinor, account.creditNotesMinor + amount, account.chargedMinor) - proportion(saleTaxMinor, account.creditNotesMinor, account.chargedMinor);
                const debtReduction = Math.min(amount, balance(account));
                const returnedMoney = amount - debtReduction;
                event.refundedTaxMinor = proportion(saleTaxMinor, account.refundedMinor + returnedMoney, account.chargedMinor) - proportion(saleTaxMinor, account.refundedMinor, account.chargedMinor);
                if (returnedMoney > 0) {
                    if (!['cash', 'transfer', 'card'].includes(command.method)) fail('invalid_payment_method', 'Select a refund method');
                    event.method = command.method;
                    if (command.method === 'cash') await moveCash(-returnedMoney);
                    else {
                        event.reference = text(command.reference, 'confirmed refund reference', 160);
                        if (command.confirmed !== true) fail('payment_confirmation_required', 'Confirm the refund with the payment provider first');
                    }
                }
                const items = command.items ?? [];
                if (!Array.isArray(items) || items.length > 50) fail('invalid_return_items', 'Return at most 50 product lines');
                if (items.length) {
                    if (!['completed', 'delivered', 'ready', 'accepted', 'preparing'].includes(order.status)) fail('return_stock_unavailable', 'This order has no eligible accepted stock to return', 409);
                    const seen = new Set();
                    const disposition = command.returnDisposition || 'restock';
                    if (!['restock', 'waste'].includes(disposition)) fail('invalid_return_disposition', 'Select whether returned goods can be restocked');
                    const preparedItems = items.map(item => {
                        const productId = id(item.productId, 'return product');
                        if (seen.has(productId)) fail('duplicate_return_product', 'Combine duplicate product returns');
                        seen.add(productId);
                        const quantityScaled = money(item.quantityScaled);
                        const previousReturnedQuantityScaled = Object.hasOwn(account.returnedQuantities, productId) ? account.returnedQuantities[productId] : 0;
                        const sold = (order.items || []).filter(line => line.productId === productId)
                            .reduce((total, line) => total + (line.quantityScaled ?? line.quantity * (line.quantityScale || 1)), 0);
                        if (!Number.isSafeInteger(sold) || previousReturnedQuantityScaled + quantityScaled > sold) fail('invalid_return', 'Returned quantity exceeds the original sale');
                        account.returnedQuantities[productId] = previousReturnedQuantityScaled + quantityScaled;
                        return { productId, quantityScaled, previousReturnedQuantityScaled };
                    });
                    event.returnDisposition = disposition; event.returnedItems = preparedItems.map(({ productId, quantityScaled }) => ({ productId, quantityScaled }));
                    if (disposition === 'restock') {
                        const prepared = await prepareReturnedDirectStock(transaction, { db, order, items: preparedItems, operationId, actor });
                        writes.push(prepared.apply); event.restoredCostMinor = prepared.totalCostMinor; event.inventoryMovements = prepared.movements;
                    }
                }
                account.creditNotesMinor += amount; account.refundedMinor += returnedMoney;
                event.amountMinor = amount; event.creditNoteMinor = amount; event.refundMinor = returnedMoney;
                if (customerAccount) customerAccount.balanceMinor -= debtReduction;
            }
            account.updatedAt = now; account.balanceMinor = balance(account);
            money(account.balanceMinor, true);
            set('retailOrderAccounts', account.id, account); result.orderAccount = account;
            if (customerAccount) {
                money(customerAccount.balanceMinor, true); customerAccount.updatedAt = now;
                set('retailCreditAccounts', customerAccount.id, customerAccount);
                event.customerId = customerAccount.customerId;
            }
        } else if (action === 'deposit_in') {
            const amount = money(command.amountMinor);
            const customer = await customerRecord(command.customerId);
            const label = text(command.label, 'returnable item', 160);
            await moveCash(amount);
            const deposit = { ...base, id: operationId, customerId: customer.id, label, heldMinor: amount, returnedMinor: 0, createdAt: now };
            set('retailDeposits', operationId, deposit); result.deposit = deposit;
            event.customerId = customer.id; event.amountMinor = amount;
        } else if (action === 'deposit_return') {
            const deposit = await get('retailDeposits', id(command.depositId, 'deposit'));
            if (!deposit || !scoped(deposit, orgId, locationId) || deposit.currency !== currency) fail('deposit_not_found', 'Deposit was not found', 404);
            const amount = money(command.amountMinor);
            if (amount > deposit.heldMinor - deposit.returnedMinor) fail('deposit_return_exceeded', 'Return exceeds the outstanding deposit', 409);
            await moveCash(-amount);
            deposit.returnedMinor += amount; deposit.updatedAt = now;
            set('retailDeposits', deposit.id, deposit); result.deposit = deposit;
            event.customerId = deposit.customerId; event.depositId = deposit.id; event.amountMinor = amount;
        } else if (action === 'service_create') {
            const requestedAt = text(command.requestedAt, 'requested date', 40, false);
            if (requestedAt && !Number.isFinite(Date.parse(requestedAt))) fail('invalid_service_date', 'Use a valid requested date');
            const record = { ...base, id: operationId, title: text(command.title, 'service request', 160),
                contact: text(command.contact, 'contact', 160), note: event.note, requestedAt: requestedAt || null,
                status: 'new', quoteMinor: null, version: 1, createdAt: now, createdBy: uid };
            set('retailServiceRequests', operationId, record); result.serviceRequest = record;
        } else if (action === 'service_update') {
            const record = await get('retailServiceRequests', id(command.serviceRequestId, 'service request'));
            if (!record || !scoped(record, orgId, locationId)) fail('service_request_not_found', 'Service request was not found', 404);
            if (record.currency !== currency) fail('retail_currency_changed', 'The request currency differs from the current location currency', 409);
            if (command.expectedVersion !== record.version) fail('service_request_changed', 'Refresh the request before updating it', 409);
            if (!SERVICE_STATUSES.has(command.status)) fail('invalid_service_status', 'Select a valid service status');
            if (['completed', 'cancelled'].includes(record.status)) fail('service_request_closed', 'This service request is closed', 409);
            const quoteMinor = command.quoteMinor == null ? record.quoteMinor : money(command.quoteMinor, true);
            if (command.status === 'quoted' && quoteMinor == null) fail('service_quote_required', 'Enter a quote amount before marking this request as quoted');
            const updated = { ...record, quoteMinor, status: command.status, version: record.version + 1, updatedAt: now };
            set('retailServiceRequests', record.id, updated); result.serviceRequest = updated;
            event.serviceRequestId = record.id;
        }
        result = { operationId, replayed: false, ...result, event };
        for (const apply of writes) apply();
        transaction.create(db.collection('retailLedger').doc(operationId), event);
        transaction.create(receiptRef, { ...base, actorUid: uid, requestHash, result, createdAt: now, schemaVersion: 1 });
        return result;
    });
}

const LIST_COLLECTIONS = {
    ledger: 'retailLedger', sessions: 'retailCashSessions', accounts: 'retailOrderAccounts',
    credit: 'retailCreditAccounts', deposits: 'retailDeposits', services: 'retailServiceRequests', orders: 'orders', customers: 'customers',
};
export async function listRetailWorkspace(command, actor, { db = getAdminDb() } = {}) {
    if (!OPERATORS.has(actor?.role) && !(actor?.role === 'analyst' && !['orders', 'customers', 'services'].includes(command.view))) fail('retail_role_required', 'This role cannot access these records', 403);
    const orgId = id(command.orgId, 'organization'); const locationId = id(command.locationId, 'location');
    const view = command.view || 'ledger';
    if (!Object.hasOwn(LIST_COLLECTIONS, view)) fail('invalid_retail_view', 'Unknown workspace view');
    const collection = LIST_COLLECTIONS[view];
    const limit = command.limit == null || command.limit === '' ? 30 : Number(command.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) fail('invalid_retail_limit', 'Page size must be between 1 and 100');
    const location = (await db.collection('locations').doc(locationId).get()).data();
    const org = (await db.collection('organizations').doc(orgId).get()).data();
    if (!location || location.orgId !== orgId || location.status === 'inactive' || !org || org.status !== 'active') fail('retail_scope_unavailable', 'Business location is unavailable', 403);
    assertLocationCapability(location, command.view === 'services' ? 'serviceRequests' : 'retailPayments', org);
    let query = db.collection(collection).where('orgId', '==', orgId).where('locationId', '==', locationId)
        .orderBy('createdAt', 'desc').orderBy('__name__', 'desc');
    if (command.cursor) {
        const cursor = await db.collection(collection).doc(id(command.cursor, 'cursor')).get();
        if (!cursor.exists || !scoped(cursor.data(), orgId, locationId)) fail('invalid_retail_cursor', 'Invalid page cursor');
        query = query.startAfter(cursor);
    }
    const snapshot = await query.limit(limit + 1).get();
    const rows = snapshot.docs.slice(0, limit);
    const register = (await db.collection('retailCashRegisters').doc(digest(orgId, locationId, actor.uid)).get()).data();
    let session = null;
    if (register?.sessionId) {
        const current = await db.collection('retailCashSessions').doc(register.sessionId).get();
        if (current.exists && scoped(current.data(), orgId, locationId) && current.data().actorUid === actor.uid) session = serialized(current);
    }
    return { rows: rows.map(document => command.view === 'customers'
        ? { id: document.id, name: document.data().name || '', phone: document.data().phone || '', createdAt: dateValue(document.data().createdAt) }
        : serialized(document)), nextCursor: snapshot.docs.length > limit ? rows.at(-1).id : null, session };
}

export const __test__ = { balance, digest, LIST_COLLECTIONS };

export async function createPublicServiceRequest(command, { db = getAdminDb(), now = new Date() } = {}) {
    const slug = text(command.slug, 'business link', 120);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) fail('invalid_service_business', 'Use a valid business link');
    const key = id(command.idempotencyKey, 'idempotency key');
    if (key.length < 16) fail('idempotency_key_required', 'A request key is required');
    const normalized = { slug, name: text(command.name, 'name', 80), contact: text(command.contact, 'contact', 160),
        message: text(command.message, 'request', 1000), requestedAt: text(command.requestedAt, 'requested date', 40, false) };
    if (normalized.requestedAt && (!Number.isFinite(Date.parse(normalized.requestedAt)) || Date.parse(normalized.requestedAt) < now.getTime())) fail('invalid_service_date', 'Select a future requested date');
    const recordId = digest('public-service', slug, key);
    const requestHash = digest(JSON.stringify(normalized));
    return db.runTransaction(async transaction => {
        const catalog = (await transaction.get(db.collection('publicCatalogs').doc(slug))).data();
        if (!catalog || catalog.published !== true) fail('service_business_unavailable', 'Business is unavailable', 404);
        const location = (await transaction.get(db.collection('locations').doc(id(catalog.locationId, 'location')))).data();
        const org = (await transaction.get(db.collection('organizations').doc(id(catalog.orgId, 'organization')))).data();
        if (!location || location.orgId !== catalog.orgId || location.slug !== slug || location.publishState !== 'published' || location.status === 'inactive' || org?.status !== 'active') fail('service_business_unavailable', 'Business is unavailable', 404);
        assertLocationCapability(location, 'serviceRequests', org);
        const receiptRef = db.collection('retailOperationReceipts').doc(recordId);
        const prior = await transaction.get(receiptRef);
        if (prior.exists) {
            if (prior.data().requestHash !== requestHash) fail('idempotency_conflict', 'This request key has already been used', 409);
            return { requestId: recordId, status: 'new', replayed: true };
        }
        const scope = { orgId: catalog.orgId, locationId: catalog.locationId, currency: normalizeCurrencyCode(location.currency || org.currency || 'MXN') };
        transaction.create(db.collection('retailServiceRequests').doc(recordId), { ...scope,
            title: normalized.message.slice(0, 160), note: normalized.message, customerName: normalized.name, contact: normalized.contact,
            requestedAt: normalized.requestedAt || null, status: 'new', quoteMinor: null, version: 1, source: 'web', createdAt: now, updatedAt: now });
        transaction.create(receiptRef, { ...scope, requestHash, operation: 'public_service_create', createdAt: now });
        return { requestId: recordId, status: 'new', replayed: false };
    });
}
