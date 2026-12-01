import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
    __test__ as privacyTest,
    eraseCustomerData,
    exportCustomerData,
    exportOrganizationData,
    getRetentionPolicy,
    setRetentionPolicy,
    validateRetentionPolicy,
} from '../api/_privacyOperations.js';
import {
    __clearTestAdmin,
    __setTestAdminAuth,
    __setTestAdminDb,
} from '../api/_firebaseAdmin.js';
import {
    cleanupExpiredRecords,
    __test__ as ttlTest,
} from '../api/cron-ttl-cleanup.js';
import organizationExportHandler from '../api/v1/organizations/[orgId]/export.js';
import customerExportHandler from '../api/v1/organizations/[orgId]/customers/[customerId]/export.js';
import ttlCleanupHandler from '../api/cron-ttl-cleanup.js';

class MockSnapshot {
    constructor(ref, data) {
        this.id = ref.id;
        this.ref = ref;
        this.exists = data !== undefined;
        this._data = data;
    }

    data() {
        return this._data;
    }
}

class MockDocumentRef {
    constructor(db, path) {
        this.db = db;
        this.path = path;
        this.id = path.split('/').at(-1);
    }

    async get() {
        return new MockSnapshot(this, this.db.read(this.path));
    }

    async set(data, options = {}) {
        this.db.write(this.path, data, Boolean(options.merge));
    }

    async update(data) {
        this.db.write(this.path, data, true);
    }

    async delete() {
        this.db.delete(this.path);
    }

    collection(name) {
        return new MockCollectionRef(this.db, `${this.path}/${name}`);
    }
}

function fieldValue(data, field) {
    return field.split('.').reduce((value, key) => value?.[key], data);
}

function comparable(value) {
    return value?.toDate?.() || value;
}

class MockQuery {
    constructor(db, rows, filters = [], limitCount = null) {
        this.db = db;
        this.rows = rows;
        this.filters = filters;
        this.limitCount = limitCount;
    }

    where(field, operator, value) {
        return new MockQuery(
            this.db,
            this.rows,
            [...this.filters, { field, operator, value }],
            this.limitCount
        );
    }

    limit(count) {
        return new MockQuery(this.db, this.rows, this.filters, count);
    }

    async get() {
        let rows = this.rows();
        rows = rows.filter(({ data }) =>
            this.filters.every(({ field, operator, value }) => {
                const actual = comparable(fieldValue(data, field));
                const expected = comparable(value);
                if (operator === '==') return actual === expected;
                if (operator === '<=') return actual <= expected;
                if (operator === 'in') return expected.includes(actual);
                throw new Error(`Unsupported mock operator: ${operator}`);
            })
        );
        if (this.limitCount !== null) rows = rows.slice(0, this.limitCount);
        return {
            empty: rows.length === 0,
            docs: rows.map(({ path, data }) =>
                new MockSnapshot(new MockDocumentRef(this.db, path), data)
            ),
        };
    }
}

class MockCollectionRef extends MockQuery {
    constructor(db, path) {
        super(db, () => db.collectionRows(path));
        this.path = path;
    }

    doc(id = this.db.nextId(this.path)) {
        return new MockDocumentRef(this.db, `${this.path}/${id}`);
    }

    collection(name) {
        return new MockCollectionRef(this.db, `${this.path}/${name}`);
    }
}

class MockFirestore {
    constructor() {
        this.store = new Map();
        this.counters = new Map();
    }

    collection(name) {
        return new MockCollectionRef(this, name);
    }

    collectionGroup(name) {
        return new MockQuery(this, () =>
            [...this.store.entries()]
                .filter(([path]) => {
                    const parts = path.split('/');
                    return parts.length >= 2 && parts.at(-2) === name;
                })
                .map(([path, data]) => ({ path, data }))
        );
    }

    nextId(collectionPath) {
        const next = (this.counters.get(collectionPath) || 0) + 1;
        this.counters.set(collectionPath, next);
        return `${collectionPath.split('/').at(-1)}-${next}`;
    }

    read(path) {
        return this.store.get(path);
    }

    write(path, data, merge) {
        const existing = this.store.get(path) || {};
        this.store.set(path, merge ? { ...existing, ...data } : { ...data });
    }

    delete(path) {
        this.store.delete(path);
    }

    collectionRows(collectionPath) {
        const prefix = `${collectionPath}/`;
        return [...this.store.entries()]
            .filter(([path]) =>
                path.startsWith(prefix) &&
                path.slice(prefix.length).split('/').length === 1
            )
            .map(([path, data]) => ({ path, data }));
    }

    batch() {
        const operations = [];
        return {
            set: (ref, data, options = {}) =>
                operations.push(() => this.write(ref.path, data, Boolean(options.merge))),
            update: (ref, data) =>
                operations.push(() => this.write(ref.path, data, true)),
            delete: (ref) => operations.push(() => this.delete(ref.path)),
            commit: async () => {
                for (const operation of operations) operation();
            },
        };
    }

    async runTransaction(callback) {
        const operations = [];
        const transaction = {
            get: async (ref) => new MockSnapshot(ref, this.read(ref.path)),
            set: (ref, data, options = {}) =>
                operations.push(() => this.write(ref.path, data, Boolean(options.merge))),
            update: (ref, data) =>
                operations.push(() => this.write(ref.path, data, true)),
            delete: (ref) => operations.push(() => this.delete(ref.path)),
        };
        const result = await callback(transaction);
        for (const operation of operations) operation();
        return result;
    }
}

function mockResponse() {
    return {
        statusCode: 200,
        headers: {},
        body: '',
        status(code) {
            this.statusCode = code;
            return this;
        },
        setHeader(name, value) {
            this.headers[name] = value;
        },
        end(body = '') {
            this.body = String(body);
            return this;
        },
    };
}

function seedPrivacyTenant(db) {
    db.write('organizations/org-a', {
        name: 'Organization A',
        status: 'active',
        legacyOwnerUid: 'owner-a',
    }, false);
    db.write('organizations/org-a/members/admin-a', {
        orgId: 'org-a',
        userId: 'admin-a',
        role: 'org_admin',
        status: 'active',
        locationIds: ['*'],
    }, false);
    db.write('locations/location-a', {
        orgId: 'org-a',
        name: 'Location A',
        slug: 'location-a',
    }, false);
    db.write('customers/customer-a', {
        orgId: 'org-a',
        locationId: 'location-a',
        restaurantId: 'org-a',
        name: 'Ada Customer',
        phone: '+52 55 1234 5678',
        email: 'ada@example.com',
        marketingConsent: true,
        totalOrders: 3,
        totalSpentMinor: 12500,
        totalSpent: 125,
        currency: 'MXN',
        favoriteItems: ['Taco'],
        tags: ['VIP'],
        createdAt: new Date('2026-01-01T00:00:00Z'),
    }, false);
    db.write('orders/order-a', {
        orgId: 'org-a',
        locationId: 'location-a',
        customer: {
            name: 'Ada Customer',
            phone: '+525512345678',
            email: 'ada@example.com',
            marketingConsent: true,
        },
        customerName: 'Ada Customer',
        customerPhone: '+525512345678',
        deliveryAddress: 'Private address 123',
        notes: 'Call Ada',
        fulfillment: {
            type: 'delivery',
            address: 'Private address 123',
            notes: 'Gate code 42',
        },
        items: [{
            productId: 'taco',
            name: 'Taco',
            quantity: 2,
            unitPriceMinor: 5000,
            lineTotalMinor: 10000,
            notes: 'Ada allergy detail',
        }],
        subtotalMinor: 10000,
        taxMinor: 1600,
        totalMinor: 11600,
        currency: 'MXN',
        status: 'completed',
        trackingTokenHash: 'secret-tracking-hash',
        conversationTranscript: [{ content: 'My address is private' }],
    }, false);
    db.write('reservations/reservation-a', {
        orgId: 'org-a',
        locationId: 'location-a',
        customer: {
            name: 'Ada Customer',
            phone: '+525512345678',
            email: 'ada@example.com',
        },
        customerName: 'Ada Customer',
        customerPhone: '+525512345678',
        customerEmail: 'ada@example.com',
        date: '2026-08-01',
        time: '18:00',
        guests: 3,
        tableId: 'table-1',
        status: 'confirmed',
        notes: 'Birthday for Ada',
        confirmationTokenHash: 'secret-confirmation-hash',
    }, false);
    db.write('channelConversations/conversation-a', {
        orgId: 'org-a',
        locationId: 'location-a',
        externalConversationId: '+525512345678',
        customer: { phone: '+525512345678', name: 'Ada Customer' },
        orderDetails: {
            customerPhone: '+525512345678',
            deliveryAddress: 'Private address 123',
        },
        cart: [{ name: 'Taco' }],
    }, false);
    db.write('channelConversations/conversation-a/messages/message-1', {
        role: 'customer',
        content: 'I am Ada and live at Private address 123',
        metadata: { providerId: '+525512345678' },
    }, false);
    db.write('channelWebhookEvents/event-a', {
        orgId: 'org-a',
        locationId: 'location-a',
        externalConversationId: '+525512345678',
        providerMessageId: 'provider-message-private',
        replyText: 'Thanks Ada',
        status: 'complete',
    }, false);
    db.write('notifications/notification-a', {
        orgId: 'org-a',
        locationId: 'location-a',
        title: 'Ada order',
        message: 'Ada ordered delivery',
        metadata: { orderId: 'order-a', customerName: 'Ada Customer' },
    }, false);

    db.write('organizations/org-b', {
        name: 'Organization B',
        status: 'active',
        legacyOwnerUid: 'owner-b',
    }, false);
    db.write('locations/location-b', {
        orgId: 'org-b',
        name: 'Location B',
        slug: 'location-b',
    }, false);
    db.write('customers/customer-b', {
        orgId: 'org-b',
        locationId: 'location-b',
        name: 'Other Customer',
        phone: '+525500000000',
        email: 'other@example.com',
    }, false);
    db.write('orders/order-b', {
        orgId: 'org-b',
        locationId: 'location-b',
        customer: { phone: '+525500000000', email: 'other@example.com' },
        totalMinor: 9999,
    }, false);
}

const AUTHORITATIVE_ORGANIZATION_COLLECTIONS = [
    'inventoryIngredients',
    'inventorySuppliers',
    'inventoryRecipes',
    'inventoryReceivings',
    'inventoryStocks',
    'inventoryLedger',
    'inventoryTransfers',
    'inventoryPurchaseOrders',
    'inventoryStockCounts',
    'kitchenStations',
    'kdsEvents',
    'dailyReportAggregates',
];

function seedOrganizationExportSurfaces(db) {
    db.write('organizations/org-a/invitations/invite-a', {
        orgId: 'org-a',
        email: 'staff@example.com',
        tokenHash: 'raw-invitation-secret',
        status: 'pending',
    }, false);
    db.write('products/legacy-product', {
        restaurantId: 'org-a',
        name: 'Legacy Taco',
        price: 25,
    }, false);
    for (const collection of AUTHORITATIVE_ORGANIZATION_COLLECTIONS) {
        db.write(`${collection}/${collection}-a`, {
            orgId: 'org-a',
            locationId: 'location-a',
            label: `${collection} A`,
        }, false);
        db.write(`${collection}/${collection}-b`, {
            orgId: 'org-b',
            locationId: 'location-b',
            label: `${collection} B private`,
        }, false);
    }
    db.write('organizations/org-a/catalogItems/item-a', {
        orgId: 'org-a',
        name: 'Canonical Taco',
        priceMinor: 2500,
    }, false);
    db.write('organizations/org-b/catalogItems/item-b', {
        orgId: 'org-b',
        name: 'Other tenant item',
        priceMinor: 9900,
    }, false);
    db.write('locations/location-a/catalogOverrides/item-a', {
        orgId: 'org-a',
        locationId: 'location-a',
        itemId: 'item-a',
        available: false,
    }, false);
    db.write('locations/location-a/catalogRevisions/revision-a', {
        orgId: 'org-a',
        locationId: 'location-a',
        revision: 'revision-a',
        items: [{ id: 'item-a' }],
    }, false);
    db.write('locations/location-b/catalogOverrides/item-b', {
        orgId: 'org-b',
        locationId: 'location-b',
        itemId: 'item-b',
        internalNote: 'other tenant override',
    }, false);
    db.write('locations/location-b/catalogRevisions/revision-b', {
        orgId: 'org-b',
        locationId: 'location-b',
        revision: 'revision-b',
        internalNote: 'other tenant revision',
    }, false);
}

test('customer export is tenant-scoped and redacts operational secrets', async () => {
    const db = new MockFirestore();
    seedPrivacyTenant(db);
    const result = await exportCustomerData({
        orgId: 'org-a',
        customerId: 'customer-a',
    }, {
        db,
        actor: { uid: 'admin-a', role: 'org_admin' },
        requestId: 'privacy-export-1',
    });
    const serialized = JSON.stringify(result);

    assert.equal(result.orders.length, 1);
    assert.equal(result.reservations.length, 1);
    assert.equal(result.channelMessages.length, 1);
    assert.equal(result.channelEvents.length, 1);
    assert.match(serialized, /ada@example\.com/);
    assert.doesNotMatch(serialized, /other@example\.com/);
    assert.doesNotMatch(serialized, /secret-tracking-hash/);
    assert.match(serialized, /REDACTED/);
    assert.equal(
        db.collectionRows('auditEvents')[0].data.type,
        'privacy.customer_exported'
    );

    await assert.rejects(
        exportCustomerData({
            orgId: 'org-a',
            customerId: 'customer-b',
        }, { db }),
        (error) => error.code === 'customer_not_found' && error.statusCode === 404
    );
});

test('customer erasure atomically removes PII but preserves financial evidence and audit history', async () => {
    const db = new MockFirestore();
    seedPrivacyTenant(db);
    db.write('auditEvents/original-audit', {
        orgId: 'org-a',
        type: 'order.completed',
        orderId: 'order-a',
        createdAt: new Date('2026-01-02T00:00:00Z'),
    }, false);

    const result = await eraseCustomerData({
        orgId: 'org-a',
        customerId: 'customer-a',
    }, {
        db,
        actor: { uid: 'admin-a', role: 'org_admin' },
        requestId: 'privacy-erase-1',
    });
    assert.equal(result.erased, true);
    assert.equal(result.replayed, false);
    assert.equal(result.counts.messages, 1);

    const customer = db.read('customers/customer-a');
    const order = db.read('orders/order-a');
    const reservation = db.read('reservations/reservation-a');
    const conversation = db.read('channelConversations/conversation-a');
    const message = db.read(
        'channelConversations/conversation-a/messages/message-1'
    );
    const channelEvent = db.read('channelWebhookEvents/event-a');
    const tenantState = JSON.stringify({
        customer,
        order,
        reservation,
        conversation,
        message,
        channelEvent,
    });
    for (const pii of [
        'Ada Customer',
        'ada@example.com',
        '5512345678',
        'Private address 123',
        'Gate code 42',
        'Ada allergy detail',
    ]) {
        assert.equal(tenantState.includes(pii), false, pii);
    }
    assert.equal(order.totalMinor, 11600);
    assert.equal(order.taxMinor, 1600);
    assert.equal(order.status, 'completed');
    assert.equal(order.items[0].unitPriceMinor, 5000);
    assert.equal(order.items[0].notes, '');
    assert.equal(reservation.date, '2026-08-01');
    assert.equal(reservation.guests, 3);
    assert.equal(db.read('auditEvents/original-audit').type, 'order.completed');
    assert.equal(db.read('customers/customer-b').email, 'other@example.com');
    assert.equal(db.read('orders/order-b').totalMinor, 9999);
    assert.equal(
        db.collectionRows('customerPrivacyRequests')[0].data.status,
        'completed'
    );

    const replay = await eraseCustomerData({
        orgId: 'org-a',
        customerId: 'customer-a',
    }, { db });
    assert.equal(replay.replayed, true);
});

test('legal hold blocks erasure and retention policy validation is strict and audited', async () => {
    const db = new MockFirestore();
    seedPrivacyTenant(db);
    const actor = { uid: 'admin-a', role: 'org_admin' };
    const policy = await setRetentionPolicy('org-a', {
        enabled: true,
        customerInactivityDays: 730,
        completedReservationDays: 365,
        channelConversationDays: 90,
        legalHold: true,
    }, { db, actor, requestId: 'retention-1' });
    assert.equal(policy.mode, 'pseudonymize');
    assert.equal((await getRetentionPolicy('org-a', { db })).legalHold, true);
    await assert.rejects(
        eraseCustomerData({
            orgId: 'org-a',
            customerId: 'customer-a',
        }, { db, actor }),
        (error) => error.code === 'legal_hold_active' && error.statusCode === 409
    );
    assert.equal(db.read('customers/customer-a').email, 'ada@example.com');

    assert.throws(
        () => validateRetentionPolicy({
            enabled: true,
            customerInactivityDays: 29,
            completedReservationDays: 365,
            channelConversationDays: 90,
            legalHold: false,
        }),
        (error) => error.code === 'invalid_retention_policy'
    );
    assert.throws(
        () => validateRetentionPolicy({
            enabled: true,
            customerInactivityDays: 730,
            completedReservationDays: 365,
            channelConversationDays: 90,
            legalHold: false,
            deleteFinancialRecords: true,
        }),
        (error) => error.code === 'invalid_retention_policy'
    );
    assert.equal(
        db.collectionRows('auditEvents').at(-1).data.type,
        'privacy.retention_updated'
    );
});

test('oversized synchronous erasure fails before changing any customer data', async () => {
    const db = new MockFirestore();
    seedPrivacyTenant(db);
    for (let index = 0; index < 450; index += 1) {
        db.write(`notifications/bulk-${index}`, {
            orgId: 'org-a',
            locationId: 'location-a',
            title: `Ada notification ${index}`,
            message: 'Ada Customer',
            metadata: { orderId: 'order-a', customerName: 'Ada Customer' },
        }, false);
    }

    await assert.rejects(
        eraseCustomerData({
            orgId: 'org-a',
            customerId: 'customer-a',
        }, { db }),
        (error) =>
            error.code === 'privacy_scope_too_large' &&
            error.statusCode === 413
    );
    assert.equal(db.read('customers/customer-a').email, 'ada@example.com');
    assert.equal(db.read('orders/order-a').deliveryAddress, 'Private address 123');
    assert.equal(db.collectionRows('customerPrivacyRequests').length, 0);
});

test('duplicate tenant identities fail closed before export or erasure', async () => {
    const db = new MockFirestore();
    seedPrivacyTenant(db);
    db.write('customers/customer-a-duplicate', {
        orgId: 'org-a',
        locationId: 'location-a',
        name: 'Duplicate Ada',
        phone: '+52 (55) 1234-5678',
        email: 'duplicate@example.com',
    }, false);

    await assert.rejects(
        exportCustomerData({
            orgId: 'org-a',
            customerId: 'customer-a',
        }, { db }),
        (error) =>
            error.code === 'customer_identity_ambiguous' &&
            error.statusCode === 409
    );
    await assert.rejects(
        eraseCustomerData({
            orgId: 'org-a',
            customerId: 'customer-a',
        }, { db }),
        (error) => error.code === 'customer_identity_ambiguous'
    );
    assert.equal(db.read('customers/customer-a').email, 'ada@example.com');
});

test('organization download covers authoritative scoped data with stable checksums', async () => {
    const db = new MockFirestore();
    seedPrivacyTenant(db);
    seedOrganizationExportSurfaces(db);
    const result = await exportOrganizationData('org-a', {
        db,
        actor: { uid: 'admin-a', role: 'org_admin' },
    });
    const serialized = JSON.stringify(result);

    assert.equal(result.organization.id, 'org-a');
    assert.equal(result.collections.orders.length, 1);
    assert.equal(result.collections.products[0].name, 'Legacy Taco');
    for (const collection of AUTHORITATIVE_ORGANIZATION_COLLECTIONS) {
        assert.equal(result.collections[collection].length, 1, collection);
        assert.equal(
            result.collections[collection][0].orgId,
            'org-a',
            collection
        );
    }
    assert.deepEqual(
        result.catalog.items.map(({ id }) => id),
        ['item-a']
    );
    assert.deepEqual(
        result.catalog.locations.map(({ locationId }) => locationId),
        ['location-a']
    );
    assert.deepEqual(
        result.catalog.locations[0].catalogOverrides.map(({ id }) => id),
        ['item-a']
    );
    assert.deepEqual(
        result.catalog.locations[0].catalogRevisions.map(({ id }) => id),
        ['revision-a']
    );
    assert.equal(result.manifest.algorithm, 'sha256');
    assert.equal(result.manifest.serialization, 'canonical-json-v1');
    assert.deepEqual(result.manifest.scope, {
        organizationId: 'org-a',
        locationIds: ['location-a'],
    });
    assert.match(result.manifest.checksum, /^[a-f0-9]{64}$/);
    assert.deepEqual(
        result.manifest.entries.map(({ path }) => path),
        [...result.manifest.entries]
            .map(({ path }) => path)
            .sort((left, right) => left.localeCompare(right))
    );
    for (const entry of result.manifest.entries) {
        assert.match(entry.checksum, /^[a-f0-9]{64}$/, entry.path);
    }
    assert.equal(
        result.manifest.entries.reduce(
            (total, entry) => total + entry.documentCount,
            0
        ),
        result.manifest.documentCount
    );
    const expectedManifestChecksum = createHash('sha256')
        .update(privacyTest.stableStringify({
            format: result.format,
            version: result.version,
            scope: result.manifest.scope,
            entries: result.manifest.entries,
        }))
        .digest('hex');
    assert.equal(result.manifest.checksum, expectedManifestChecksum);
    assert.equal(
        db.read('organizations/org-a/settings/latestOrganizationExport')
            .exportDigest,
        result.manifest.checksum
    );
    assert.match(serialized, /staff@example\.com/);
    assert.doesNotMatch(serialized, /raw-invitation-secret/);
    assert.doesNotMatch(serialized, /other@example\.com/);
    assert.doesNotMatch(serialized, /Other tenant item/);
    assert.doesNotMatch(serialized, /other tenant override/);
    assert.doesNotMatch(serialized, /other tenant revision/);
    assert.doesNotMatch(serialized, /dailyReportAggregates B private/);
    assert.match(serialized, /REDACTED/);

    const secondDb = new MockFirestore();
    seedPrivacyTenant(secondDb);
    seedOrganizationExportSurfaces(secondDb);
    const repeated = await exportOrganizationData('org-a', {
        db: secondDb,
        actor: { uid: 'admin-a', role: 'org_admin' },
    });
    assert.equal(repeated.manifest.checksum, result.manifest.checksum);
    assert.deepEqual(repeated.manifest.entries, result.manifest.entries);
});

test('organization export fails closed on conflicting location scope', async () => {
    const inventoryDb = new MockFirestore();
    seedPrivacyTenant(inventoryDb);
    inventoryDb.write('inventoryStocks/conflicting-stock', {
        orgId: 'org-a',
        locationId: 'location-b',
        quantityMinor: 1,
    }, false);

    await assert.rejects(
        exportOrganizationData('org-a', { db: inventoryDb }),
        (error) =>
            error.code === 'organization_export_scope_invalid' &&
            error.statusCode === 409
    );
    assert.equal(
        inventoryDb.read('organizations/org-a/settings/latestOrganizationExport'),
        undefined
    );

    const orderDb = new MockFirestore();
    seedPrivacyTenant(orderDb);
    orderDb.write('orders/conflicting-order', {
        orgId: 'org-a',
        locationId: 'location-b',
        customer: { name: 'Cross-tenant record' },
    }, false);
    await assert.rejects(
        exportOrganizationData('org-a', { db: orderDb }),
        (error) =>
            error.code === 'organization_export_scope_invalid' &&
            error.statusCode === 409
    );
    assert.equal(
        orderDb.read('organizations/org-a/settings/latestOrganizationExport'),
        undefined
    );
});

test('organization export refuses oversized synchronous authoritative collections', async () => {
    const db = new MockFirestore();
    seedPrivacyTenant(db);
    for (let index = 0; index <= 2_000; index += 1) {
        db.write(`inventoryStocks/stock-${String(index).padStart(4, '0')}`, {
            orgId: 'org-a',
            locationId: 'location-a',
            quantityMinor: index,
        }, false);
    }

    await assert.rejects(
        exportOrganizationData('org-a', { db }),
        (error) =>
            error.code === 'organization_export_too_large' &&
            error.statusCode === 413
    );
    assert.equal(
        db.read('organizations/org-a/settings/latestOrganizationExport'),
        undefined
    );
});

test('organization export endpoint authorizes the requested tenant before download', async () => {
    const db = new MockFirestore();
    seedPrivacyTenant(db);
    seedOrganizationExportSurfaces(db);
    __setTestAdminDb(db);
    const previousMfaRequirement = process.env.ORDENAI_REQUIRE_PRIVILEGED_MFA;
    process.env.ORDENAI_REQUIRE_PRIVILEGED_MFA = 'true';
    __setTestAdminAuth({
        verifyIdToken: async () => ({
            uid: 'admin-a',
            email: 'admin@example.com',
            email_verified: true,
            firebase: { sign_in_second_factor: 'totp' },
        }),
    });
    try {
        const forbidden = mockResponse();
        await organizationExportHandler({
            method: 'GET',
            url: '/api/v1/organizations/org-b/export',
            query: { orgId: 'org-b' },
            headers: { authorization: 'Bearer valid-token' },
        }, forbidden);
        assert.equal(forbidden.statusCode, 403);
        assert.equal(JSON.parse(forbidden.body).code, 'access_forbidden');
        assert.doesNotMatch(forbidden.body, /Other tenant item/);

        const allowed = mockResponse();
        await organizationExportHandler({
            method: 'GET',
            url: '/api/v1/organizations/org-a/export',
            query: { orgId: 'org-a' },
            headers: { authorization: 'Bearer valid-token' },
        }, allowed);
        assert.equal(allowed.statusCode, 200);
        assert.match(allowed.headers['Content-Disposition'], /attachment/);
        assert.match(allowed.body, /Canonical Taco/);
        assert.doesNotMatch(allowed.body, /Other tenant item/);
    } finally {
        if (previousMfaRequirement === undefined) {
            delete process.env.ORDENAI_REQUIRE_PRIVILEGED_MFA;
        } else {
            process.env.ORDENAI_REQUIRE_PRIVILEGED_MFA = previousMfaRequirement;
        }
        __clearTestAdmin();
    }
});

test('customer export endpoint denies cross-tenant actors before returning PII', async () => {
    const db = new MockFirestore();
    seedPrivacyTenant(db);
    __setTestAdminDb(db);
    const previousMfaRequirement = process.env.ORDENAI_REQUIRE_PRIVILEGED_MFA;
    process.env.ORDENAI_REQUIRE_PRIVILEGED_MFA = 'true';
    __setTestAdminAuth({
        verifyIdToken: async () => ({
            uid: 'admin-a',
            email: 'admin@example.com',
            email_verified: true,
            firebase: { sign_in_second_factor: 'totp' },
        }),
    });
    try {
        const forbidden = mockResponse();
        await customerExportHandler({
            method: 'GET',
            url: '/api/v1/organizations/org-b/customers/customer-b/export',
            query: { orgId: 'org-b', customerId: 'customer-b' },
            headers: { authorization: 'Bearer valid-token' },
        }, forbidden);
        assert.equal(forbidden.statusCode, 403);
        assert.equal(JSON.parse(forbidden.body).code, 'access_forbidden');

        const allowed = mockResponse();
        await customerExportHandler({
            method: 'GET',
            url: '/api/v1/organizations/org-a/customers/customer-a/export',
            query: { orgId: 'org-a', customerId: 'customer-a' },
            headers: { authorization: 'Bearer valid-token' },
        }, allowed);
        assert.equal(allowed.statusCode, 200);
        assert.match(allowed.headers['Content-Disposition'], /attachment/);
        assert.match(allowed.body, /ada@example\.com/);
        assert.doesNotMatch(allowed.body, /other@example\.com/);

        __setTestAdminAuth({
            verifyIdToken: async () => ({
                uid: 'admin-a',
                email: 'admin@example.com',
                email_verified: true,
            }),
        });
        const missingMfa = mockResponse();
        await customerExportHandler({
            method: 'GET',
            url: '/api/v1/organizations/org-a/customers/customer-a/export',
            query: { orgId: 'org-a', customerId: 'customer-a' },
            headers: { authorization: 'Bearer valid-token' },
        }, missingMfa);
        assert.equal(missingMfa.statusCode, 403);
        assert.equal(JSON.parse(missingMfa.body).code, 'mfa_required');
    } finally {
        if (previousMfaRequirement === undefined) {
            delete process.env.ORDENAI_REQUIRE_PRIVILEGED_MFA;
        } else {
            process.env.ORDENAI_REQUIRE_PRIVILEGED_MFA = previousMfaRequirement;
        }
        __clearTestAdmin();
    }
});

test('TTL cleanup removes only expired tenant-neutral temporary records', async () => {
    const db = new MockFirestore();
    const now = new Date('2026-07-26T12:00:00Z');
    const past = new Date('2026-07-26T11:00:00Z');
    const future = new Date('2026-07-26T13:00:00Z');
    for (const collection of [
        'apiRateLimits',
        'aiConcurrencyLeases',
        'orderIdempotency',
        'crmIdempotency',
        'reservationIdempotency',
        'reservationSlotLocks',
    ]) {
        db.write(`${collection}/expired`, { expiresAt: past }, false);
        db.write(`${collection}/future`, { expiresAt: future }, false);
        db.write(`${collection}/no-expiry`, { status: 'active' }, false);
    }
    db.write(
        'organizations/org-a/invitations/expired-invite',
        { expiresAt: past, tokenHash: 'expired' },
        false
    );
    db.write(
        'organizations/org-a/invitations/future-invite',
        { expiresAt: future, tokenHash: 'future' },
        false
    );
    db.write(
        'campaigns/campaign-a/invitations/unrelated-expired',
        { expiresAt: past, type: 'marketing' },
        false
    );

    const summary = await cleanupExpiredRecords({ db, now, batchSize: 20 });
    assert.equal(summary.deleted, 7);
    assert.equal(summary.hasMore, false);
    assert.equal(db.read('orderIdempotency/expired'), undefined);
    assert.equal(db.read('orderIdempotency/future').expiresAt, future);
    assert.equal(db.read('apiRateLimits/no-expiry').status, 'active');
    assert.equal(
        db.read('organizations/org-a/invitations/expired-invite'),
        undefined
    );
    assert.equal(
        db.read('organizations/org-a/invitations/future-invite').tokenHash,
        'future'
    );
    assert.equal(
        db.read('campaigns/campaign-a/invitations/unrelated-expired').type,
        'marketing'
    );
});

test('TTL cron requires an exact CRON_SECRET bearer token', async () => {
    const previousSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = 'correct-secret';
    const db = new MockFirestore();
    __setTestAdminDb(db);
    try {
        assert.equal(
            ttlTest.authorizeCron({ headers: { authorization: 'Bearer wrong' } }),
            false
        );
        assert.equal(
            ttlTest.authorizeCron({
                headers: { authorization: 'Bearer correct-secret' },
            }),
            true
        );
        const response = mockResponse();
        await ttlCleanupHandler({
            method: 'GET',
            url: '/api/cron-ttl-cleanup',
            headers: { authorization: 'Bearer wrong' },
        }, response);
        assert.equal(response.statusCode, 401);
        assert.equal(JSON.parse(response.body).code, 'cron_auth_invalid');
    } finally {
        if (previousSecret === undefined) delete process.env.CRON_SECRET;
        else process.env.CRON_SECRET = previousSecret;
        __clearTestAdmin();
    }
});
