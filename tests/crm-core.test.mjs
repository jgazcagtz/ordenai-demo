import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
    __test__ as crmTest,
    listScopedCustomers,
    suppressScopedCustomer,
    updateScopedCustomer,
    upsertScopedCustomer,
} from '../api/_crmCore.js';
import {
    __clearTestAdmin,
    __setTestAdminAuth,
    __setTestAdminDb,
} from '../api/_firebaseAdmin.js';
import customerCollectionHandler from '../api/v1/customers.js';
import customerDetailHandler from '../api/v1/customers/[customerId].js';
import customerSuppressHandler
    from '../api/v1/customers/[customerId]/suppress.js';
import { createCanonicalOrder } from '../api/_orderCore.js';

const TEST_BUSINESS_HOURS = {
    sunday: [{ start: '00:00', end: '23:59' }],
    monday: [{ start: '00:00', end: '23:59' }],
    tuesday: [{ start: '00:00', end: '23:59' }],
    wednesday: [{ start: '00:00', end: '23:59' }],
    thursday: [{ start: '00:00', end: '23:59' }],
    friday: [{ start: '00:00', end: '23:59' }],
    saturday: [{ start: '00:00', end: '23:59' }],
};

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

    collection(name) {
        return new MockCollectionRef(this.db, `${this.path}/${name}`);
    }
}

function fieldValue(data, field) {
    return field.split('.').reduce((value, key) => value?.[key], data);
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
                if (operator !== '==') throw new Error(`Unsupported operator: ${operator}`);
                return fieldValue(data, field) === value;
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
}

class MockFirestore {
    constructor() {
        this.store = new Map();
        this.counters = new Map();
    }

    collection(name) {
        return new MockCollectionRef(this, name);
    }

    nextId(collectionPath) {
        const value = (this.counters.get(collectionPath) || 0) + 1;
        this.counters.set(collectionPath, value);
        return `${collectionPath.split('/').at(-1)}-${value}`;
    }

    read(path) {
        return this.store.get(path);
    }

    write(path, data, merge = false) {
        const existing = this.store.get(path) || {};
        this.store.set(path, merge ? { ...existing, ...data } : { ...data });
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
            delete: (ref) => operations.push(() => this.store.delete(ref.path)),
        };
        const result = await callback(transaction);
        operations.forEach((operation) => operation());
        return result;
    }
}

function seedTenants(db) {
    db.write('organizations/org-a', { name: 'Org A', status: 'active' });
    db.write('locations/location-a', {
        orgId: 'org-a',
        legacyRestaurantId: 'legacy-a',
        currency: 'MXN',
        timezone: 'America/Mexico_City',
        locale: 'es',
        taxMode: 'none',
        taxRateBps: 0,
    });
    db.write('locations/location-a-2', {
        orgId: 'org-a',
        legacyRestaurantId: 'legacy-a',
        currency: 'MXN',
    });
    db.write('organizations/org-a/members/cashier-a', {
        orgId: 'org-a',
        userId: 'cashier-a',
        role: 'cashier',
        status: 'active',
        locationIds: ['location-a'],
    });
    db.write('organizations/org-a/members/manager-a', {
        orgId: 'org-a',
        userId: 'manager-a',
        role: 'location_manager',
        status: 'active',
        locationIds: ['location-a'],
    });
    db.write('organizations/org-b', { name: 'Org B', status: 'active' });
    db.write('locations/location-b', {
        orgId: 'org-b',
        legacyRestaurantId: 'legacy-b',
        currency: 'USD',
    });
    db.write('customers/customer-b', {
        orgId: 'org-b',
        locationId: 'location-b',
        restaurantId: 'legacy-b',
        name: 'Foreign Customer',
        phone: '5550000000',
        totalOrders: 99,
        totalSpentMinor: 999_900,
    });
    db.write('publicCatalogs/location-a-menu', {
        orgId: 'org-a',
        locationId: 'location-a',
        published: true,
        revision: 'menu-v1',
        currency: 'MXN',
        timezone: 'America/Mexico_City',
        locale: 'es',
        taxMode: 'none',
        taxRateBps: 0,
        fulfillmentMethods: ['pickup'],
        businessHours: TEST_BUSINESS_HOURS,
        location: { name: 'Location A' },
        items: [{
            id: 'taco',
            name: 'Taco',
            priceMinor: 2_500,
            available: true,
        }],
    });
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

const createInput = {
    orgId: 'org-a',
    locationId: 'location-a',
    name: 'Ada Customer',
    phone: '+52 (55) 1234-5678',
    email: ' ADA@EXAMPLE.COM ',
    notes: 'Prefers a quiet table',
    tags: ['VIP', 'VIP'],
    consentStatus: 'opted_in',
    consentSource: 'written',
};

test('CRM create is idempotent, normalizes identity, and keeps audits free of PII', async () => {
    const db = new MockFirestore();
    seedTenants(db);
    const options = {
        db,
        actor: { uid: 'cashier-a', role: 'cashier', kind: 'user' },
        requestId: 'crm-create-1',
        idempotencyKey: 'crm-create-0001',
    };
    const created = await upsertScopedCustomer(createInput, options);
    const replay = await upsertScopedCustomer(createInput, options);

    assert.equal(created.created, true);
    assert.equal(created.customer.phone, '+525512345678');
    assert.equal(created.customer.email, 'ada@example.com');
    assert.deepEqual(created.customer.tags, ['VIP']);
    assert.equal(replay.replayed, true);
    assert.equal(replay.customer.id, created.customer.id);
    assert.equal(db.collectionRows('customers').length, 2);
    assert.equal(db.collectionRows('customerIdentities').length, 2);
    assert.equal(db.collectionRows('crmIdempotency').length, 1);
    assert.equal(db.collectionRows('auditEvents').length, 1);

    const identityJson = JSON.stringify(db.collectionRows('customerIdentities'));
    const auditJson = JSON.stringify(db.collectionRows('auditEvents'));
    assert.doesNotMatch(identityJson, /ada@example\.com|5512345678/i);
    assert.doesNotMatch(auditJson, /Ada Customer|ada@example\.com|5512345678/i);
});

test('CRM upsert converges formatted identities and never accepts financial aggregates', async () => {
    const db = new MockFirestore();
    seedTenants(db);
    const first = await upsertScopedCustomer(createInput, {
        db,
        idempotencyKey: 'crm-create-0002',
    });
    const customerPath = `customers/${first.customer.id}`;
    db.write(customerPath, {
        totalOrders: 8,
        totalSpentMinor: 45_600,
        totalSpent: 456,
        tags: ['frequent'],
    }, true);
    const updated = await upsertScopedCustomer({
        ...createInput,
        phone: '52 55 1234 5678',
        name: 'Ada Updated',
        notes: undefined,
        tags: undefined,
    }, {
        db,
        idempotencyKey: 'crm-create-0003',
    });

    assert.equal(updated.created, false);
    assert.equal(updated.customer.id, first.customer.id);
    assert.equal(updated.customer.totalOrders, 8);
    assert.equal(updated.customer.totalSpentMinor, 45_600);
    assert.equal(updated.customer.notes, 'Prefers a quiet table');
    assert.deepEqual(updated.customer.tags, ['frequent']);
    assert.equal(db.collectionRows('customers').length, 2);

    await assert.rejects(
        upsertScopedCustomer({
            ...createInput,
            totalSpent: 9_999_999,
        }, {
            db,
            idempotencyKey: 'crm-create-0004',
        }),
        (error) =>
            error.code === 'invalid_crm_request' &&
            error.statusCode === 400
    );
});

test('canonical orders reuse CRM identity reservations and preserve explicit opt-out', async () => {
    const db = new MockFirestore();
    seedTenants(db);
    const created = await upsertScopedCustomer({
        ...createInput,
        consentStatus: 'opted_out',
        consentSource: 'customer_request',
    }, {
        db,
        idempotencyKey: 'crm-order-converge-01',
    });
    await createCanonicalOrder({
        orgId: 'org-a',
        locationId: 'location-a',
        catalogSlug: 'location-a-menu',
        catalogRevision: 'menu-v1',
        source: 'web',
        idempotencyKey: 'crm-order-converge-02',
        locale: 'es',
        items: [{ productId: 'taco', quantity: 1 }],
        customer: {
            name: 'Ada at checkout',
            phone: '52 55 1234 5678',
            email: 'ada@example.com',
            marketingConsent: true,
        },
        fulfillment: { type: 'pickup' },
        payment: { method: 'cash' },
    }, { db });

    const tenantCustomers = db.collectionRows('customers')
        .filter(({ data }) => data.orgId === 'org-a');
    assert.equal(tenantCustomers.length, 1);
    assert.equal(tenantCustomers[0].path, `customers/${created.customer.id}`);
    assert.equal(tenantCustomers[0].data.totalOrders, 1);
    assert.equal(tenantCustomers[0].data.consentStatus, 'opted_out');
    assert.equal(tenantCustomers[0].data.marketingConsent, false);
    assert.equal(tenantCustomers[0].data.marketingOptOut, true);
});

test('CRM identity conflicts and cross-tenant updates fail closed', async () => {
    const db = new MockFirestore();
    seedTenants(db);
    const first = await upsertScopedCustomer(createInput, {
        db,
        idempotencyKey: 'crm-conflict-01',
    });
    await upsertScopedCustomer({
        ...createInput,
        name: 'Grace Customer',
        phone: '+525500001111',
        email: 'grace@example.com',
    }, {
        db,
        idempotencyKey: 'crm-conflict-02',
    });

    await assert.rejects(
        updateScopedCustomer(first.customer.id, {
            orgId: 'org-a',
            locationId: 'location-a',
            email: 'grace@example.com',
        }, {
            db,
            idempotencyKey: 'crm-conflict-03',
        }),
        (error) =>
            error.code === 'customer_identity_conflict' &&
            error.statusCode === 409
    );
    await assert.rejects(
        updateScopedCustomer('customer-b', {
            orgId: 'org-a',
            locationId: 'location-a',
            notes: 'Attempted cross-tenant mutation',
        }, {
            db,
            idempotencyKey: 'crm-conflict-04',
        }),
        (error) =>
            error.code === 'customer_not_found' &&
            error.statusCode === 404
    );
    assert.equal(db.read('customers/customer-b').notes, undefined);
});

test('suppression is a reversible-history-safe opt-out and list hides it by default', async () => {
    const db = new MockFirestore();
    seedTenants(db);
    const created = await upsertScopedCustomer(createInput, {
        db,
        idempotencyKey: 'crm-suppress-01',
    });
    const result = await suppressScopedCustomer(created.customer.id, {
        orgId: 'org-a',
        locationId: 'location-a',
        reason: 'customer_request',
    }, {
        db,
        actor: { uid: 'cashier-a', role: 'cashier' },
        idempotencyKey: 'crm-suppress-02',
    });

    assert.equal(result.customer.suppressed, true);
    assert.equal(result.customer.consentStatus, 'opted_out');
    assert.equal(result.customer.marketingConsent, false);
    assert.equal(result.customer.marketingOptOut, true);
    assert.equal(
        (await listScopedCustomers({
            orgId: 'org-a',
            locationId: 'location-a',
        }, { db })).customers.length,
        0
    );
    assert.equal(
        (await listScopedCustomers({
            orgId: 'org-a',
            locationId: 'location-a',
            includeSuppressed: true,
        }, { db })).customers.length,
        1
    );
    assert.equal(
        db.collectionRows('auditEvents').at(-1).data.type,
        'crm.customer_suppressed'
    );
});

test('customer API enforces membership location scope before returning PII', async () => {
    const db = new MockFirestore();
    seedTenants(db);
    const seeded = await upsertScopedCustomer(createInput, {
        db,
        idempotencyKey: 'crm-route-seed',
    });
    __setTestAdminDb(db);
    __setTestAdminAuth({
        verifyIdToken: async () => ({
            uid: 'manager-a',
            email: 'manager@example.com',
            email_verified: true,
        }),
    });
    try {
        const allowed = response();
        await customerCollectionHandler({
            method: 'GET',
            url: '/api/v1/customers?orgId=org-a&locationId=location-a',
            query: { orgId: 'org-a', locationId: 'location-a' },
            headers: {
                authorization: 'Bearer valid-token',
                origin: 'https://ordenai.cloud',
            },
        }, allowed);
        assert.equal(allowed.statusCode, 200);
        assert.equal(JSON.parse(allowed.body).customers.length, 1);

        const forbidden = response();
        await customerCollectionHandler({
            method: 'GET',
            url: '/api/v1/customers?orgId=org-a&locationId=location-a-2',
            query: { orgId: 'org-a', locationId: 'location-a-2' },
            headers: {
                authorization: 'Bearer valid-token',
                origin: 'https://ordenai.cloud',
            },
        }, forbidden);
        assert.equal(forbidden.statusCode, 403);
        assert.equal(JSON.parse(forbidden.body).code, 'access_forbidden');

        __setTestAdminAuth({
            verifyIdToken: async () => ({
                uid: 'cashier-a',
                email: 'cashier@example.com',
                email_verified: true,
            }),
        });
        const cashier = response();
        await customerCollectionHandler({
            method: 'GET',
            url: '/api/v1/customers?orgId=org-a&locationId=location-a',
            query: { orgId: 'org-a', locationId: 'location-a' },
            headers: {
                authorization: 'Bearer valid-token',
                origin: 'https://ordenai.cloud',
            },
        }, cashier);
        assert.equal(cashier.statusCode, 403);
        assert.equal(JSON.parse(cashier.body).code, 'access_forbidden');

        for (const [handler, method, suffix] of [
            [customerDetailHandler, 'PATCH', ''],
            [customerSuppressHandler, 'POST', '/suppress'],
        ]) {
            const mutation = response();
            await handler({
                method,
                url: `/api/v1/customers/${seeded.customer.id}${suffix}`,
                query: { customerId: seeded.customer.id },
                headers: {
                    authorization: 'Bearer valid-token',
                    origin: 'https://ordenai.cloud',
                    'x-idempotency-key': `cashier-denied-${method.toLowerCase()}`,
                },
                body: {
                    orgId: 'org-a',
                    locationId: 'location-a',
                    notes: 'Attempted cashier mutation',
                },
            }, mutation);
            assert.equal(mutation.statusCode, 403);
            assert.equal(
                JSON.parse(mutation.body).code,
                'access_forbidden'
            );
        }
    } finally {
        __clearTestAdmin();
    }
});

test('CRM validators require explicit consent and stable identifier semantics', () => {
    assert.throws(
        () => crmTest.validateCreateInput({
            ...createInput,
            consentStatus: 'opted_in',
            consentSource: undefined,
        }),
        (error) => error.code === 'invalid_crm_request'
    );
    assert.throws(
        () => crmTest.validateCreateInput({
            ...createInput,
            orgId: '../other-org',
        }),
        (error) => error.code === 'invalid_crm_request'
    );
    assert.equal(
        crmTest.identityValues({
            phone: '+52 (55) 1234-5678',
            email: 'ADA@example.com',
        })[0].normalized,
        '525512345678'
    );
});

test('browser CRM mutations use only the versioned server boundary', async () => {
    const [service, page, legacyHandler] = await Promise.all([
        readFile(new URL('../src/services/customers.ts', import.meta.url), 'utf8'),
        readFile(new URL('../src/pages/CustomersPage.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../api/customer-upsert.js', import.meta.url), 'utf8'),
    ]);
    assert.match(service, /listCrmCustomers/);
    assert.match(service, /upsertCrmCustomer/);
    assert.match(service, /updateCrmCustomer/);
    assert.match(service, /suppressCrmCustomer/);
    assert.doesNotMatch(service, /\b(addDoc|updateDoc|deleteDoc|setDoc)\s*\(/);
    assert.match(page, /listCustomers\(scope\)/);
    assert.match(legacyHandler, /legacy_customer_writer_retired/);
    assert.doesNotMatch(legacyHandler, /totalSpent|totalOrders|orderTotal/);
});
