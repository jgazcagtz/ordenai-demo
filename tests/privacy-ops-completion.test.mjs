import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
    customerIdentityDocumentId,
    mergeScopedCustomers,
} from '../api/_crmCore.js';
import {
    requestOrganizationDeletion,
    reviewOrganizationDeletion,
} from '../api/_privacyOperations.js';
import { replayDeadLetterEvents } from '../api/_outboxOperations.js';
import {
    __clearTestAdmin,
    __setTestAdminAuth,
    __setTestAdminDb,
} from '../api/_firebaseAdmin.js';
import outboxReplayHandler from '../api/v1/outbox/dead-letters/replay.js';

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

    collection(name) {
        return new MockCollectionRef(this.db, `${this.path}/${name}`);
    }
}

class MockCollectionRef {
    constructor(db, path) {
        this.db = db;
        this.path = path;
    }

    doc(id = this.db.nextId(this.path)) {
        return new MockDocumentRef(this.db, `${this.path}/${id}`);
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

    nextId(path) {
        const next = (this.counters.get(path) || 0) + 1;
        this.counters.set(path, next);
        return `${path.split('/').at(-1)}-${next}`;
    }

    read(path) {
        return this.store.get(path);
    }

    write(path, data, merge = false) {
        const existing = this.store.get(path) || {};
        this.store.set(path, merge ? { ...existing, ...data } : { ...data });
    }

    collectionRows(path) {
        const prefix = `${path}/`;
        return [...this.store.entries()]
            .filter(([key]) =>
                key.startsWith(prefix) &&
                key.slice(prefix.length).split('/').length === 1
            )
            .map(([key, data]) => ({ path: key, data }));
    }

    batch() {
        const operations = [];
        return {
            set: (ref, data, options = {}) => operations.push(() =>
                this.write(ref.path, data, Boolean(options.merge))
            ),
            update: (ref, data) => operations.push(() =>
                this.write(ref.path, data, true)
            ),
            commit: async () => operations.forEach((operation) => operation()),
        };
    }

    async runTransaction(callback) {
        const operations = [];
        const transaction = {
            get: async (ref) => new MockSnapshot(ref, this.read(ref.path)),
            set: (ref, data, options = {}) => operations.push(() =>
                this.write(ref.path, data, Boolean(options.merge))
            ),
            update: (ref, data) => operations.push(() =>
                this.write(ref.path, data, true)
            ),
        };
        const result = await callback(transaction);
        operations.forEach((operation) => operation());
        return result;
    }
}

function seedTenant(db) {
    db.write('organizations/org-a', {
        name: 'Organization A',
        status: 'active',
    });
    db.write('locations/location-a', {
        orgId: 'org-a',
        legacyRestaurantId: 'legacy-a',
        currency: 'MXN',
    });
    db.write('organizations/org-a/members/manager-a', {
        orgId: 'org-a',
        role: 'location_manager',
        status: 'active',
        locationIds: ['location-a'],
    });
    db.write('organizations/org-a/members/cashier-a', {
        orgId: 'org-a',
        role: 'cashier',
        status: 'active',
        locationIds: ['location-a'],
    });
}

function seedMergeCustomers(db) {
    db.write('customers/source-a', {
        orgId: 'org-a',
        locationId: 'location-a',
        restaurantId: 'legacy-a',
        name: 'Source name',
        phone: '+525500000001',
        email: '',
        tags: ['source'],
        totalOrders: 2,
        totalSpentMinor: 2_000,
        currency: 'MXN',
        consentStatus: 'opted_out',
        consentSource: 'customer_request',
        marketingConsent: false,
        marketingOptOut: true,
        suppressed: true,
        suppressionReason: 'customer_request',
    });
    db.write('customers/target-a', {
        orgId: 'org-a',
        locationId: 'location-a',
        restaurantId: 'legacy-a',
        name: 'Target name',
        phone: '',
        email: 'target@example.com',
        tags: ['target'],
        totalOrders: 3,
        totalSpentMinor: 4_500,
        currency: 'MXN',
        consentStatus: 'opted_in',
        consentSource: 'written',
        marketingConsent: true,
        marketingOptOut: false,
        suppressed: false,
    });
    const phoneIdentity = customerIdentityDocumentId(
        'org-a',
        'location-a',
        'phone',
        '525500000001'
    );
    const emailIdentity = customerIdentityDocumentId(
        'org-a',
        'location-a',
        'email',
        'target@example.com'
    );
    db.write(`customerIdentities/${phoneIdentity}`, {
        orgId: 'org-a',
        locationId: 'location-a',
        customerId: 'source-a',
        type: 'phone',
    });
    db.write(`customerIdentities/${emailIdentity}`, {
        orgId: 'org-a',
        locationId: 'location-a',
        customerId: 'target-a',
        type: 'email',
    });
    return { phoneIdentity, emailIdentity };
}

function response() {
    return {
        statusCode: 200,
        headers: {},
        body: '',
        status(code) {
            this.statusCode = code;
            return this;
        },
        setHeader(name, value) {
            this.headers[name.toLowerCase()] = value;
        },
        end(body = '') {
            this.body = String(body);
            return this;
        },
    };
}

test('customer merge is idempotent, suppression-safe, and leaves a PII-free alias tombstone', async () => {
    const db = new MockFirestore();
    seedTenant(db);
    const identities = seedMergeCustomers(db);
    const options = {
        db,
        actor: { uid: 'manager-a', role: 'location_manager', kind: 'user' },
        requestId: 'customer-merge-request',
        idempotencyKey: 'customer-merge-0001',
    };
    const input = {
        orgId: 'org-a',
        locationId: 'location-a',
        targetCustomerId: 'target-a',
    };
    const merged = await mergeScopedCustomers('source-a', input, options);
    const replay = await mergeScopedCustomers('source-a', input, options);

    assert.equal(merged.replayed, false);
    assert.equal(replay.replayed, true);
    assert.equal(merged.customer.totalOrders, 5);
    assert.equal(merged.customer.totalSpentMinor, 6_500);
    assert.equal(merged.customer.consentStatus, 'opted_out');
    assert.equal(merged.customer.marketingConsent, false);
    assert.equal(merged.customer.suppressed, true);
    assert.deepEqual(merged.customer.tags, ['target', 'source']);
    const source = db.read('customers/source-a');
    assert.equal(source.privacyStatus, 'merged');
    assert.equal(source.aliasToCustomerId, 'target-a');
    assert.equal(source.phone, '');
    assert.equal(source.email, '');
    assert.equal(source.notes, '');
    assert.equal(
        db.read(`customerIdentities/${identities.phoneIdentity}`).customerId,
        'target-a'
    );
    assert.equal(
        db.read(`customerIdentities/${identities.emailIdentity}`).customerId,
        'target-a'
    );
    assert.equal(db.collectionRows('customerAliases').length, 1);
    assert.equal(db.collectionRows('auditEvents').length, 1);
    assert.equal(
        JSON.stringify(db.collectionRows('auditEvents')).includes(
            'target@example.com'
        ),
        false
    );
});

test('organization deletion requires export and retention review, but never deletes tenant data', async () => {
    const db = new MockFirestore();
    seedTenant(db);
    db.write('customers/keep-me', {
        orgId: 'org-a',
        locationId: 'location-a',
        name: 'Private customer',
    });
    const owner = { uid: 'owner-a', role: 'org_owner' };
    await assert.rejects(
        requestOrganizationDeletion('org-a', { reason: 'Close pilot' }, {
            db,
            actor: owner,
            idempotencyKey: 'delete-org-0001',
        }),
        (error) => error.code === 'organization_export_required'
    );

    db.write('organizations/org-a/settings/latestOrganizationExport', {
        orgId: 'org-a',
        exportDigest: 'a'.repeat(64),
        exportedAt: new Date('2026-07-26T12:00:00Z'),
    });
    db.write('organizations/org-a/settings/privacyRetention', {
        orgId: 'org-a',
        enabled: true,
        customerInactivityDays: 730,
        completedReservationDays: 365,
        channelConversationDays: 180,
        legalHold: false,
    });
    const created = await requestOrganizationDeletion(
        'org-a',
        { reason: 'Close pilot' },
        {
            db,
            actor: owner,
            idempotencyKey: 'delete-org-0001',
        }
    );
    const replay = await requestOrganizationDeletion(
        'org-a',
        { reason: 'Close pilot' },
        {
            db,
            actor: owner,
            idempotencyKey: 'delete-org-0001',
        }
    );
    assert.equal(created.request.status, 'pending_review');
    assert.equal(created.request.executionState, 'not_authorized');
    assert.equal(replay.replayed, true);

    const platformActor = {
        uid: 'platform-a',
        role: 'platform_admin',
        platformAdmin: true,
    };
    await assert.rejects(
        reviewOrganizationDeletion('org-a', {
            action: 'approve',
            retentionConfirmed: false,
        }, { db, actor: platformActor }),
        (error) => error.code === 'retention_review_required'
    );
    const approved = await reviewOrganizationDeletion('org-a', {
        action: 'approve',
        retentionConfirmed: true,
    }, { db, actor: platformActor });
    assert.equal(approved.request.status, 'approved');
    assert.equal(approved.request.executionState, 'manual_execution_required');
    assert.equal(db.read('organizations/org-a').status, 'active');
    assert.equal(db.read('customers/keep-me').name, 'Private customer');
    assert.equal(db.collectionRows('organizations/org-a/deletionRequests').length, 1);
});

test('dead-letter replay validates tenant, event, and order before resetting atomically', async () => {
    const db = new MockFirestore();
    seedTenant(db);
    db.write('orders/order-a', {
        orgId: 'org-a',
        locationId: 'location-a',
        status: 'pending',
    });
    db.write('notificationOutbox/event-a', {
        eventId: 'event-a',
        orderId: 'order-a',
        orgId: 'org-a',
        locationId: 'location-a',
        type: 'order.created',
        status: 'dead_letter',
        attempts: 8,
        lastErrorCode: 'delivery_failed',
    });
    db.write('orders/order-b', {
        orgId: 'org-b',
        locationId: 'location-b',
        status: 'pending',
    });
    db.write('notificationOutbox/event-b', {
        eventId: 'event-b',
        orderId: 'order-b',
        orgId: 'org-b',
        locationId: 'location-b',
        type: 'order.created',
        status: 'dead_letter',
        attempts: 8,
    });
    const options = {
        db,
        actor: { uid: 'manager-a', role: 'location_manager' },
        idempotencyKey: 'outbox-replay-0001',
        requestId: 'outbox-replay-request',
    };
    const input = {
        orgId: 'org-a',
        locationId: 'location-a',
        eventIds: ['event-a'],
    };
    const reset = await replayDeadLetterEvents(input, options);
    const replay = await replayDeadLetterEvents(input, options);
    assert.equal(reset.reset, true);
    assert.equal(replay.replayed, true);
    assert.equal(db.read('notificationOutbox/event-a').status, 'pending');
    assert.equal(db.read('notificationOutbox/event-a').attempts, 0);
    assert.equal(db.read('notificationOutbox/event-a').lastErrorCode, null);
    assert.equal(db.read('notificationOutbox/event-a').replayCount, 1);
    assert.equal(db.collectionRows('auditEvents').length, 1);

    await assert.rejects(
        replayDeadLetterEvents({
            orgId: 'org-a',
            locationId: 'location-a',
            eventIds: ['event-b'],
        }, {
            ...options,
            idempotencyKey: 'outbox-replay-0002',
        }),
        (error) => error.code === 'outbox_event_not_replayable'
    );
    assert.equal(db.read('notificationOutbox/event-b').status, 'dead_letter');
});

test('dead-letter replay API permits managers and rejects cashier role escalation', async () => {
    const db = new MockFirestore();
    seedTenant(db);
    db.write('orders/order-api', {
        orgId: 'org-a',
        locationId: 'location-a',
    });
    db.write('notificationOutbox/event-api', {
        eventId: 'event-api',
        orderId: 'order-api',
        orgId: 'org-a',
        locationId: 'location-a',
        type: 'order.created',
        status: 'dead_letter',
        attempts: 8,
    });
    __setTestAdminDb(db);
    try {
        __setTestAdminAuth({
            verifyIdToken: async () => ({
                uid: 'cashier-a',
                email_verified: true,
            }),
        });
        const denied = response();
        await outboxReplayHandler({
            method: 'POST',
            url: '/api/v1/outbox/dead-letters/replay',
            headers: {
                authorization: 'Bearer valid-token',
                origin: 'https://ordenai.cloud',
                'x-idempotency-key': 'api-replay-0001',
            },
            body: {
                orgId: 'org-a',
                locationId: 'location-a',
                eventIds: ['event-api'],
            },
        }, denied);
        assert.equal(denied.statusCode, 403);
        assert.equal(JSON.parse(denied.body).code, 'access_forbidden');

        __setTestAdminAuth({
            verifyIdToken: async () => ({
                uid: 'manager-a',
                email_verified: true,
            }),
        });
        const allowed = response();
        await outboxReplayHandler({
            method: 'POST',
            url: '/api/v1/outbox/dead-letters/replay',
            headers: {
                authorization: 'Bearer valid-token',
                origin: 'https://ordenai.cloud',
                'x-idempotency-key': 'api-replay-0001',
            },
            body: {
                orgId: 'org-a',
                locationId: 'location-a',
                eventIds: ['event-api'],
            },
        }, allowed);
        assert.equal(allowed.statusCode, 200);
        assert.equal(JSON.parse(allowed.body).reset, true);
    } finally {
        __clearTestAdmin();
    }
});

test('new privacy and replay state remains server-write-only in Firestore rules', async () => {
    const rules = await readFile(
        new URL('../firestore.rules', import.meta.url),
        'utf8'
    );
    for (const collectionName of [
        'customerAliases',
        'customerIdentities',
        'crmIdempotency',
        'outboxReplayReceipts',
        'auditEvents',
        'deletionRequests',
    ]) {
        assert.match(rules, new RegExp(`match /${collectionName}`));
    }
    assert.match(
        rules,
        /match \/customerAliases\/\{aliasId\}[\s\S]*?allow read, write: if false;/
    );
    assert.match(
        rules,
        /match \/outboxReplayReceipts\/\{receiptId\}[\s\S]*?allow read, write: if false;/
    );
});
