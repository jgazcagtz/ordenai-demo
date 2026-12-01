import assert from 'node:assert/strict';
import test from 'node:test';
import {
    __test__ as orderCoreTest,
    createCanonicalOrder,
    createCanonicalOrderFromChannel,
    getOrderStatusByToken,
    hashTrackingToken,
    sanitizePublicCatalog,
    transitionCanonicalOrder,
} from '../api/_orderCore.js';
import {
    prepareLegacyCompatibleOrderInput,
    resolveOrBootstrapPublicCatalog,
} from '../api/_legacyPublicCatalog.js';
import {
    createPublicReservation,
    createReservation,
} from '../api/_reservationCore.js';
import { requireEnterpriseActor } from '../api/_enterpriseApi.js';
import {
    acceptOrganizationInvitation,
    authorizeOrganization,
    bootstrapPilotOrganization,
    createOrganizationLocation,
    createOrganizationInvitation,
    listOrganizationLocations,
    listOrganizationMemberships,
    setOrganizationPilotStatus,
    updateOrganizationMembership,
} from '../api/_enterpriseTenancy.js';
import {
    __clearTestAdmin,
    __setTestAdminAuth,
    __setTestAdminDb,
} from '../api/_firebaseAdmin.js';
import {
    __test__ as outboxTest,
    processOrderOutbox,
} from '../api/cron-order-outbox.js';
import publicReservationsHandler from '../api/v1/public/reservations.js';
import organizationLocationsHandler
    from '../api/v1/organizations/[orgId]/locations.js';
import organizationMembershipHandler
    from '../api/v1/organizations/[orgId]/memberships/[userId].js';
import platformOrganizationStatusHandler
    from '../api/v1/platform/organizations/[orgId]/status.js';
import menuPageHandler from '../api/menu/[slug].js';

const TEST_BUSINESS_HOURS = Object.freeze({
    sunday: [{ start: '00:00', end: '23:59' }],
    monday: [{ start: '00:00', end: '23:59' }],
    tuesday: [{ start: '00:00', end: '23:59' }],
    wednesday: [{ start: '00:00', end: '23:59' }],
    thursday: [{ start: '00:00', end: '23:59' }],
    friday: [{ start: '00:00', end: '23:59' }],
    saturday: [{ start: '00:00', end: '23:59' }],
});
const TEST_FULFILLMENT_METHODS = Object.freeze([
    'delivery',
    'dine_in',
    'pickup',
]);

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

class MockQuery {
    constructor(collectionRef, filters = [], limitCount = null, orders = []) {
        this.collectionRef = collectionRef;
        this.filters = filters;
        this.limitCount = limitCount;
        this.orders = orders;
    }

    where(field, operator, value) {
        return new MockQuery(
            this.collectionRef,
            [...this.filters, { field, operator, value }],
            this.limitCount,
            this.orders
        );
    }

    orderBy(field, direction = 'asc') {
        return new MockQuery(
            this.collectionRef,
            this.filters,
            this.limitCount,
            [...this.orders, { field, direction }]
        );
    }

    limit(count) {
        return new MockQuery(
            this.collectionRef,
            this.filters,
            count,
            this.orders
        );
    }

    async get() {
        let rows = this.collectionRef.db.collectionRows(this.collectionRef.path);
        rows = rows.filter(({ data }) => this.filters.every(({ field, operator, value }) => {
            if (operator === '==') return data?.[field] === value;
            if (operator === 'in') return value.includes(data?.[field]);
            if (operator === '<=') {
                return new Date(data?.[field] || 0).getTime() <=
                    new Date(value).getTime();
            }
            throw new Error(`Unsupported mock operator: ${operator}`);
        }));
        rows.sort((left, right) => {
            for (const { field, direction } of this.orders) {
                const leftValue = left.data?.[field];
                const rightValue = right.data?.[field];
                const leftComparable = leftValue instanceof Date
                    ? leftValue.getTime()
                    : leftValue;
                const rightComparable = rightValue instanceof Date
                    ? rightValue.getTime()
                    : rightValue;
                if (leftComparable === rightComparable) continue;
                const comparison = leftComparable < rightComparable ? -1 : 1;
                return direction === 'desc' ? -comparison : comparison;
            }
            return left.path.localeCompare(right.path);
        });
        if (this.limitCount !== null) rows = rows.slice(0, this.limitCount);
        return {
            empty: rows.length === 0,
            docs: rows.map((row) =>
                new MockSnapshot(new MockDocumentRef(this.collectionRef.db, row.path), row.data)
            ),
        };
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

    where(field, operator, value) {
        return new MockQuery(this, [{ field, operator, value }]);
    }

    limit(count) {
        return new MockQuery(this, [], count);
    }

    async get() {
        return new MockQuery(this).get();
    }
}

class MockFirestore {
    constructor() {
        this.store = new Map();
        this.counters = new Map();
        this.failNotificationWrites = 0;
    }

    collection(name) {
        return new MockCollectionRef(this, name);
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
        if (path.startsWith('notifications/') && this.failNotificationWrites > 0) {
            this.failNotificationWrites -= 1;
            throw new Error('Injected notification write failure');
        }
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
        const transaction = {
            get: async (target) => target instanceof MockQuery
                ? target.get()
                : new MockSnapshot(target, this.read(target.path)),
            set: (ref, data, options = {}) =>
                this.write(ref.path, data, Boolean(options.merge)),
            update: (ref, data) => this.write(ref.path, data, true),
        };
        return callback(transaction);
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

function seedEnterpriseLocation(db) {
    db.write('organizations/org-1', {
        name: 'Tacos Group',
        status: 'active',
        pilotStatus: 'active',
        schemaVersion: 1,
    }, false);
    db.write('locations/location-1', {
        orgId: 'org-1',
        name: 'Tacos Centro',
        slug: 'tacos-centro',
        publishState: 'published',
        currency: 'MXN',
        timezone: 'America/Mexico_City',
        locale: 'es',
        taxMode: 'exclusive',
        taxRateBps: 1600,
        legacyRestaurantId: 'legacy-owner-1',
        currentCatalogRevision: 'menu-v1',
        businessHours: TEST_BUSINESS_HOURS,
        fulfillmentMethods: TEST_FULFILLMENT_METHODS,
    }, false);
    db.write('publicCatalogs/tacos-centro', {
        orgId: 'org-1',
        locationId: 'location-1',
        published: true,
        revision: 'menu-v1',
        currency: 'MXN',
        timezone: 'America/Mexico_City',
        locale: 'es',
        taxMode: 'exclusive',
        taxRateBps: 1600,
        businessHours: TEST_BUSINESS_HOURS,
        fulfillmentMethods: TEST_FULFILLMENT_METHODS,
        location: {
            name: 'Tacos Centro',
            privateInstructions: 'never expose this',
        },
        paymentHandoffs: [{
            provider: 'paypal',
            label: 'PayPal',
            enabled: true,
            privateToken: 'secret',
        }],
        items: [{
            id: 'taco',
            name: 'Taco',
            description: 'Taco al pastor',
            priceMinor: 2500,
            available: true,
            internalCostMinor: 300,
            modifiers: [{
                id: 'cheese',
                name: 'Cheese',
                priceMinor: 500,
                available: true,
            }],
        }],
    }, false);
    db.write('locationPrivateSettings/location-1', {
        orgId: 'org-1',
        locationId: 'location-1',
        paymentHandoffs: [{
            provider: 'paypal',
            label: 'PayPal',
            url: 'https://paypal.me/ordenai-test',
            enabled: true,
        }],
    }, false);
}

function orderCommand(overrides = {}) {
    return {
        orgId: 'org-1',
        locationId: 'location-1',
        catalogSlug: 'tacos-centro',
        catalogRevision: 'menu-v1',
        source: 'web',
        idempotencyKey: 'browser-session-1',
        locale: 'es',
        items: [{
            productId: 'taco',
            quantity: 2,
            modifierIds: ['cheese'],
            priceMinor: 1,
        }],
        customer: {
            name: 'Ada',
            phone: '+52 55 1234 5678',
            marketingConsent: false,
        },
        fulfillment: {
            type: 'pickup',
        },
        payment: {
            method: 'cash',
        },
        ...overrides,
    };
}

function seedBomInventory(db, {
    stockQuantityScaled = 1_000_000,
    recipeOrgId = 'org-1',
    stockCurrency = 'MXN',
    includeRecipe = true,
} = {}) {
    db.write('products/taco', {
        orgId: 'org-1',
        locationId: 'location-1',
        restaurantId: 'location-1',
        name: 'Taco',
        trackInventory: true,
        stockQuantity: 10,
    }, false);
    const ingredientId = 'ingredient-tortilla';
    const recipeId = orderCoreTest.inventoryRecipeDocumentId(
        'org-1',
        'location-1',
        'taco'
    );
    const stockId = orderCoreTest.ingredientStockDocumentId(
        'org-1',
        'location-1',
        ingredientId
    );
    if (includeRecipe) {
        db.write(`inventoryRecipes/${recipeId}`, {
            orgId: recipeOrgId,
            locationId: 'location-1',
            productId: 'taco',
            yieldQuantityScaled: 1_000,
            yieldScale: 1_000,
            revision: 1,
            items: [{
                ingredientId,
                quantityScaled: 150_000,
                canonicalUnit: 'g',
                quantityScale: 1_000,
            }],
            schemaVersion: 1,
        }, false);
    }
    db.write(`inventoryStocks/${stockId}`, {
        orgId: 'org-1',
        locationId: 'location-1',
        ingredientId,
        canonicalUnit: 'g',
        quantityScale: 1_000,
        currency: stockCurrency,
        quantityScaled: stockQuantityScaled,
        schemaVersion: 1,
    }, false);
    return { ingredientId, recipeId, stockId };
}

test.afterEach(() => {
    __clearTestAdmin();
});

test('canonical creation prices on the server and atomically writes CRM, audit, receipt, and outbox', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);

    const result = await createCanonicalOrder(orderCommand(), {
        db,
        requestId: 'request-create-1',
    });
    const orders = db.collectionRows('orders');
    const stored = orders[0].data;

    assert.equal(result.created, true);
    assert.equal(result.replayed, false);
    assert.equal(result.order.totalMinor, 6960);
    assert.equal(stored.subtotalMinor, 6000);
    assert.equal(stored.taxMinor, 960);
    assert.equal(stored.totalMinor, 6960);
    assert.equal(stored.total, 69.6);
    assert.equal(stored.items[0].price, 30);
    assert.equal(stored.restaurantId, 'legacy-owner-1');
    assert.equal(stored.trackingTokenHash, hashTrackingToken(result.trackingToken));
    assert.equal(JSON.stringify(stored).includes(result.trackingToken), false);
    assert.equal(db.collectionRows('orderIdempotency').length, 1);
    assert.equal(db.collectionRows('orderEvents').length, 1);
    assert.equal(db.collectionRows('notificationOutbox').length, 1);
    assert.equal(db.collectionRows('customers').length, 1);
    assert.equal(db.collectionRows('customers')[0].data.totalSpentMinor, 6960);
});

test('orders enforce published fulfillment methods and location-local business hours', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    const catalog = db.read('publicCatalogs/tacos-centro');
    const mondayMorning = new Date('2026-07-27T15:30:00Z');

    db.write('publicCatalogs/tacos-centro', {
        ...catalog,
        fulfillmentMethods: ['pickup'],
    }, false);
    await assert.rejects(
        createCanonicalOrder(orderCommand({
            idempotencyKey: 'disabled-fulfillment-order',
            fulfillment: {
                type: 'delivery',
                address: 'Avenida Uno',
            },
        }), { db, now: mondayMorning }),
        (error) =>
            error.code === 'fulfillment_unavailable' &&
            error.statusCode === 409
    );

    db.write('publicCatalogs/tacos-centro', {
        ...catalog,
        fulfillmentMethods: ['pickup'],
        businessHours: {
            sunday: [],
            monday: [],
            tuesday: [],
            wednesday: [],
            thursday: [],
            friday: [],
            saturday: [],
        },
    }, false);
    await assert.rejects(
        createCanonicalOrder(orderCommand({
            idempotencyKey: 'closed-location-order',
        }), { db, now: mondayMorning }),
        (error) =>
            error.code === 'location_closed' &&
            error.statusCode === 409
    );

    db.write('publicCatalogs/tacos-centro', {
        ...catalog,
        fulfillmentMethods: ['pickup'],
        businessHours: {
            sunday: [],
            monday: [{ start: '09:00', end: '10:00' }],
            tuesday: [],
            wednesday: [],
            thursday: [],
            friday: [],
            saturday: [],
        },
    }, false);
    const created = await createCanonicalOrder(orderCommand({
        idempotencyKey: 'open-location-order',
    }), { db, now: mondayMorning });
    assert.equal(created.created, true);
});

test('idempotent replay cannot create a second order or retrieve the one-time tracking token', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    const first = await createCanonicalOrder(orderCommand(), { db });
    const replay = await createCanonicalOrder(orderCommand(), { db });

    assert.equal(replay.created, false);
    assert.equal(replay.replayed, true);
    assert.equal(replay.orderId, first.orderId);
    assert.equal(replay.trackingToken, null);
    assert.equal(db.collectionRows('orders').length, 1);
    assert.equal(db.collectionRows('customers')[0].data.totalOrders, 1);
});

test('channel compatibility adapter opts in only with complete routing and reuses the canonical writer', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    const legacy = await createCanonicalOrderFromChannel({
        integration: {
            id: 'telegram-legacy',
            restaurantId: 'legacy-owner-1',
        },
        channel: 'telegram',
    }, { db });
    assert.equal(legacy.handled, false);
    await assert.rejects(
        createCanonicalOrderFromChannel({
            integration: {
                id: 'telegram-partial',
                restaurantId: 'legacy-owner-1',
                orgId: 'org-1',
            },
            channel: 'telegram',
        }, { db }),
        (error) =>
            error.code === 'enterprise_routing_incomplete' &&
            error.statusCode === 409
    );
    await assert.rejects(
        createCanonicalOrderFromChannel({
            integration: {
                id: 'telegram-enterprise-missing-route',
                restaurantId: 'legacy-owner-1',
                routingMode: 'enterprise',
            },
            channel: 'telegram',
        }, { db }),
        (error) =>
            error.code === 'enterprise_routing_incomplete' &&
            error.statusCode === 409
    );

    const canonical = await createCanonicalOrderFromChannel({
        integration: {
            id: 'telegram-enterprise',
            restaurantId: 'legacy-owner-1',
            provider: 'telegram',
            orgId: 'org-1',
            locationId: 'location-1',
            catalogSlug: 'tacos-centro',
            catalogRevision: 'menu-v1',
        },
        channel: 'telegram',
        cart: [{ productId: 'taco', quantity: 1, modifierIds: [] }],
        details: {
            customerName: 'Ada',
            customerPhone: '+525512345678',
            orderType: 'pickup',
            paymentMethod: 'cash',
        },
        conversationId: 'conversation-1',
        externalConversationId: 'telegram-user-1',
        providerMetadata: {
            provider: 'telegram',
            secret: 'must-not-be-copied',
        },
        transcript: [{ role: 'customer', content: 'Un taco' }],
        idempotencyKey: 'telegram-webhook-event-1',
    }, { db });
    const stored = db.read(`orders/${canonical.orderId}`);

    assert.equal(canonical.handled, true);
    assert.equal(stored.source, 'telegram');
    assert.equal(stored.channelIntegrationId, 'telegram-enterprise');
    assert.equal(stored.channelConversationId, 'conversation-1');
    assert.deepEqual(stored.providerMetadata, { provider: 'telegram' });
    assert.equal(JSON.stringify(stored.providerMetadata).includes('must-not-be-copied'), false);

    const replay = await createCanonicalOrderFromChannel({
        integration: {
            id: 'telegram-enterprise',
            restaurantId: 'legacy-owner-1',
            provider: 'telegram',
            orgId: 'org-1',
            locationId: 'location-1',
            catalogSlug: 'tacos-centro',
            catalogRevision: 'menu-v1',
        },
        channel: 'telegram',
        cart: [{ productId: 'taco', quantity: 1 }],
        details: {
            customerName: 'Ada',
            customerPhone: '+525512345678',
            orderType: 'pickup',
            paymentMethod: 'cash',
        },
        idempotencyKey: 'telegram-webhook-event-1',
    }, { db });
    assert.equal(replay.orderId, canonical.orderId);
    assert.equal(replay.replayed, true);
    assert.equal(db.collectionRows('orders').length, 1);
});

test('public status requires the opaque token and returns no customer PII', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    const created = await createCanonicalOrder(orderCommand(), { db });

    const status = await getOrderStatusByToken(
        created.orderId,
        created.trackingToken,
        { db }
    );
    assert.equal(status.id, created.orderId);
    assert.equal(status.totalMinor, 6960);
    assert.equal(JSON.stringify(status).includes('Ada'), false);
    assert.equal(JSON.stringify(status).includes('5512345678'), false);

    await assert.rejects(
        getOrderStatusByToken(created.orderId, 'x'.repeat(43), { db }),
        (error) => error.code === 'order_not_found' && error.statusCode === 404
    );
});

test('payment link is read from private settings and returned only with the creation receipt', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    const created = await createCanonicalOrder(orderCommand({
        idempotencyKey: 'payment-link-order-1',
        payment: {
            method: 'payment_link',
            handoffProvider: 'paypal',
        },
    }), { db });
    const status = await getOrderStatusByToken(
        created.orderId,
        created.trackingToken,
        { db }
    );

    assert.equal(created.paymentLink, 'https://paypal.me/ordenai-test');
    assert.equal(created.order.paymentStatus, 'link_available');
    assert.equal(JSON.stringify(status).includes('paypal.me'), false);
    assert.equal(
        JSON.stringify(db.read(`orders/${created.orderId}`)).includes('paypal.me'),
        false
    );
});

test('status machine rejects invalid transitions and records reversible inventory ledger entries', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    db.write('products/taco', { orgId: 'org-1', locationId: 'location-1', restaurantId: 'location-1', trackInventory: true, stockQuantity: 10 }, false);
    const created = await createCanonicalOrder(orderCommand(), { db });
    const actor = { uid: 'manager-1', role: 'location_manager', kind: 'user' };

    const accepted = await transitionCanonicalOrder({
        orderId: created.orderId,
        orgId: 'org-1',
        locationId: 'location-1',
        status: 'accepted',
    }, { db, actor, requestId: 'status-1' });
    assert.equal(accepted.order.status, 'accepted');
    assert.deepEqual(
        db.collectionRows('inventoryLedger').map((row) => row.data.quantityDelta),
        [-2]
    );

    await assert.rejects(
        transitionCanonicalOrder({
            orderId: created.orderId,
            orgId: 'org-1',
            locationId: 'location-1',
            status: 'ready',
        }, { db, actor }),
        (error) => error.code === 'invalid_status_transition'
    );

    await transitionCanonicalOrder({
        orderId: created.orderId,
        orgId: 'org-1',
        locationId: 'location-1',
        status: 'cancelled',
    }, { db, actor, requestId: 'status-2' });
    assert.deepEqual(
        db.collectionRows('inventoryLedger')
            .map((row) => row.data.quantityDelta)
            .sort((left, right) => left - right),
        [-2, 2]
    );
});

test('order workflow transitions are constrained by operational role', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    const created = await createCanonicalOrder(orderCommand({
        idempotencyKey: 'role-transition-order',
    }), { db });
    const input = (status) => ({
        orderId: created.orderId,
        orgId: 'org-1',
        locationId: 'location-1',
        status,
    });
    const actor = (role) => ({
        uid: `${role}-1`,
        role,
        kind: 'user',
    });

    await assert.rejects(
        transitionCanonicalOrder(input('accepted'), {
            db,
            actor: actor('kitchen'),
            requestId: 'role-kitchen-accept',
        }),
        (error) =>
            error.code === 'access_forbidden' &&
            error.statusCode === 403
    );
    await transitionCanonicalOrder(input('accepted'), {
        db,
        actor: actor('cashier'),
        requestId: 'role-cashier-accept',
    });
    const cashierReplay = await transitionCanonicalOrder(input('accepted'), {
        db,
        actor: actor('cashier'),
        requestId: 'role-cashier-accept-retry',
    });
    assert.equal(cashierReplay.replayed, true);
    await assert.rejects(
        transitionCanonicalOrder(input('accepted'), {
            db,
            actor: actor('analyst'),
            requestId: 'role-analyst-accept-retry',
        }),
        (error) => error.code === 'access_forbidden'
    );
    await assert.rejects(
        transitionCanonicalOrder(input('preparing'), {
            db,
            actor: actor('cashier'),
            requestId: 'role-cashier-prepare',
        }),
        (error) => error.code === 'access_forbidden'
    );
    await transitionCanonicalOrder(input('preparing'), {
        db,
        actor: actor('kitchen'),
        requestId: 'role-kitchen-prepare',
    });
    await transitionCanonicalOrder(input('ready'), {
        db,
        actor: actor('kitchen'),
        requestId: 'role-kitchen-ready',
    });
    await assert.rejects(
        transitionCanonicalOrder(input('completed'), {
            db,
            actor: actor('kitchen'),
            requestId: 'role-kitchen-complete',
        }),
        (error) => error.code === 'access_forbidden'
    );
    const completed = await transitionCanonicalOrder(input('completed'), {
        db,
        actor: actor('server'),
        requestId: 'role-server-complete',
    });
    assert.equal(completed.order.status, 'completed');
    const serverReplay = await transitionCanonicalOrder(input('completed'), {
        db,
        actor: actor('server'),
        requestId: 'role-server-complete-retry',
    });
    assert.equal(serverReplay.replayed, true);
});

test('BOM acceptance debits ingredients once and cancellation restores the frozen movement once', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    const { recipeId, stockId } = seedBomInventory(db);
    const created = await createCanonicalOrder(orderCommand(), { db });
    const actor = { uid: 'manager-1', role: 'location_manager', kind: 'user' };

    await transitionCanonicalOrder({
        orderId: created.orderId,
        orgId: 'org-1',
        locationId: 'location-1',
        status: 'accepted',
    }, { db, actor, requestId: 'bom-accept-1' });
    assert.equal(db.read(`inventoryStocks/${stockId}`).quantityScaled, 700_000);
    assert.equal(db.read('products/taco').stockQuantity, 8);

    const acceptanceReplay = await transitionCanonicalOrder({
        orderId: created.orderId,
        orgId: 'org-1',
        locationId: 'location-1',
        status: 'accepted',
    }, { db, actor, requestId: 'bom-accept-retry' });
    assert.equal(acceptanceReplay.replayed, true);
    assert.equal(db.read(`inventoryStocks/${stockId}`).quantityScaled, 700_000);

    db.write(`inventoryRecipes/${recipeId}`, {
        ...db.read(`inventoryRecipes/${recipeId}`),
        revision: 2,
        items: [{
            ...db.read(`inventoryRecipes/${recipeId}`).items[0],
            quantityScaled: 900_000,
        }],
    }, false);
    await transitionCanonicalOrder({
        orderId: created.orderId,
        orgId: 'org-1',
        locationId: 'location-1',
        status: 'cancelled',
    }, { db, actor, requestId: 'bom-cancel-1' });
    const cancellationReplay = await transitionCanonicalOrder({
        orderId: created.orderId,
        orgId: 'org-1',
        locationId: 'location-1',
        status: 'cancelled',
    }, { db, actor, requestId: 'bom-cancel-retry' });
    assert.equal(cancellationReplay.replayed, true);
    assert.equal(db.read(`inventoryStocks/${stockId}`).quantityScaled, 1_000_000);
    assert.equal(db.read('products/taco').stockQuantity, 10);

    const ingredientLedgers = db.collectionRows('inventoryLedger')
        .filter((row) =>
            row.data.orderId === created.orderId &&
            row.data.entityType === 'ingredient'
        );
    assert.equal(ingredientLedgers.length, 2);
    assert.deepEqual(
        ingredientLedgers
            .map((row) => row.data.quantityDeltaScaled)
            .sort((left, right) => left - right),
        [-300_000, 300_000]
    );
    const acceptance = ingredientLedgers.find(
        (row) => row.data.quantityDeltaScaled < 0
    );
    const compensation = ingredientLedgers.find(
        (row) => row.data.quantityDeltaScaled > 0
    );
    assert.equal(compensation.data.compensatesLedgerId, acceptance.path.split('/').at(-1));
    assert.equal(
        db.read(`orders/${created.orderId}`).ingredientInventoryStatus,
        'reversed'
    );
});

test('BOM acceptance fails atomically when ingredient stock is insufficient', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    const { stockId } = seedBomInventory(db, {
        stockQuantityScaled: 250_000,
    });
    const created = await createCanonicalOrder(orderCommand(), { db });

    await assert.rejects(
        transitionCanonicalOrder({
            orderId: created.orderId,
            orgId: 'org-1',
            locationId: 'location-1',
            status: 'accepted',
        }, {
            db,
            actor: {
                uid: 'manager-1',
                role: 'location_manager',
                kind: 'user',
            },
        }),
        (error) => error.code === 'insufficient_ingredient_inventory'
    );
    assert.equal(db.read(`orders/${created.orderId}`).status, 'pending');
    assert.equal(db.read(`inventoryStocks/${stockId}`).quantityScaled, 250_000);
    assert.equal(db.read('products/taco').stockQuantity, 10);
    assert.equal(
        db.collectionRows('inventoryLedger')
            .filter((row) => row.data.orderId === created.orderId)
            .length,
        0
    );
});

test('missing recipes preserve legacy product stock while scoped recipe corruption fails closed', async () => {
    const legacyDb = new MockFirestore();
    seedEnterpriseLocation(legacyDb);
    seedBomInventory(legacyDb, { includeRecipe: false });
    const legacyOrder = await createCanonicalOrder(orderCommand(), {
        db: legacyDb,
    });
    await transitionCanonicalOrder({
        orderId: legacyOrder.orderId,
        orgId: 'org-1',
        locationId: 'location-1',
        status: 'accepted',
    }, {
        db: legacyDb,
        actor: { uid: 'manager-1', role: 'location_manager', kind: 'user' },
    });
    assert.equal(legacyDb.read('products/taco').stockQuantity, 8);
    assert.deepEqual(
        legacyDb.read(`orders/${legacyOrder.orderId}`)
            .ingredientInventoryUnmappedProductIds,
        ['taco']
    );
    assert.equal(
        legacyDb.collectionRows('inventoryLedger')
            .filter((row) => row.data.entityType === 'ingredient')
            .length,
        0
    );

    const corruptDb = new MockFirestore();
    seedEnterpriseLocation(corruptDb);
    seedBomInventory(corruptDb, { recipeOrgId: 'org-other' });
    const corruptOrder = await createCanonicalOrder(orderCommand(), {
        db: corruptDb,
    });
    await assert.rejects(
        transitionCanonicalOrder({
            orderId: corruptOrder.orderId,
            orgId: 'org-1',
            locationId: 'location-1',
            status: 'accepted',
        }, {
            db: corruptDb,
            actor: {
                uid: 'manager-1',
                role: 'location_manager',
                kind: 'user',
            },
        }),
        (error) => error.code === 'inventory_recipe_scope_mismatch'
    );
    assert.equal(corruptDb.read(`orders/${corruptOrder.orderId}`).status, 'pending');
});

test('public catalog is a strict projection without payment URLs or private fields', () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    const sanitized = sanitizePublicCatalog(
        'tacos-centro',
        db.read('publicCatalogs/tacos-centro')
    );
    const serialized = JSON.stringify(sanitized);

    assert.equal(sanitized.items[0].priceMinor, 2500);
    assert.equal(sanitized.paymentHandoffs[0].provider, 'paypal');
    assert.equal(serialized.includes('paypal.me'), false);
    assert.equal(serialized.includes('privateInstructions'), false);
    assert.equal(serialized.includes('privateToken'), false);
    assert.equal(serialized.includes('internalCostMinor'), false);
});

test('published menu HTML is server rendered with canonical metadata and structured data', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    __setTestAdminDb(db);
    const response = mockResponse();

    await menuPageHandler({
        method: 'GET',
        query: { slug: 'tacos-centro' },
        url: '/api/menu/tacos-centro',
    }, response);

    assert.equal(response.statusCode, 200);
    assert.match(response.headers['Content-Type'], /text\/html/);
    assert.match(response.body, /<h1>Tacos Centro<\/h1>/);
    assert.match(
        response.body,
        /rel="canonical" href="https:\/\/ordenai\.cloud\/menu\/tacos-centro"/
    );
    assert.match(response.body, /application\/ld\+json/);
    assert.match(response.body, /"@type":"Restaurant"/);
    assert.match(response.body, /"@type":"Menu"/);
    assert.match(response.body, /\/assets\/public-menu\.js/);
    assert.equal(response.body.includes('never expose this'), false);
    __clearTestAdmin();
});

test('suspended organizations cannot expose catalogs or accept new canonical orders', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    const activeCatalog = await resolveOrBootstrapPublicCatalog('tacos-centro', { db });
    assert.equal(activeCatalog.publicCatalog.orgId, 'org-1');

    db.write('organizations/org-1', {
        status: 'suspended',
        pilotStatus: 'suspended',
        statusReason: 'Compliance review',
    }, true);

    await assert.rejects(
        resolveOrBootstrapPublicCatalog('tacos-centro', { db }),
        (error) => error.code === 'catalog_not_found' && error.statusCode === 404
    );
    await assert.rejects(
        createCanonicalOrder(orderCommand({
            idempotencyKey: 'suspended-order-attempt',
        }), { db }),
        (error) => error.code === 'catalog_unavailable' && error.statusCode === 409
    );
    assert.equal(db.collectionRows('orders').length, 0);
});

test('legacy-active pilot organizations cannot expose catalogs or accept orders', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    db.write('organizations/org-1', {
        status: 'pilot_pending',
        pilotStatus: 'legacy_active',
    }, true);

    await assert.rejects(
        resolveOrBootstrapPublicCatalog('tacos-centro', { db }),
        (error) =>
            error.code === 'catalog_not_found' &&
            error.statusCode === 404
    );
    await assert.rejects(
        createCanonicalOrder(orderCommand({
            idempotencyKey: 'legacy-active-pilot-denied',
        }), { db }),
        (error) =>
            error.code === 'catalog_unavailable' &&
            error.statusCode === 409
    );
    assert.equal(db.collectionRows('orders').length, 0);
});

test('legacy configuration alone cannot create public tenancy or order scope', async () => {
    const db = new MockFirestore();
    db.write('chatbotConfigs/legacy-owner', {
        restaurantId: 'legacy-owner',
        userId: 'legacy-owner',
        publicSlug: 'tacos-legacy',
        isActive: true,
        restaurantName: 'Tacos Legacy',
        restaurantAddress: 'Avenida Uno',
        restaurantPhone: '+525500000000',
        restaurantEmail: 'private@example.com',
        customInstructions: 'private prompt',
        trainingData: ['secret training'],
        currencyCode: 'MXN',
        paymentMethods: {
            cash: true,
            paypal: {
                enabled: true,
                link: 'https://paypal.me/private-handoff',
            },
        },
        businessHours: TEST_BUSINESS_HOURS,
        orderTypes: { dineIn: true, pickup: true, delivery: true },
    }, false);
    db.write('products/taco-legacy', {
        restaurantId: 'legacy-owner',
        name: 'Taco',
        description: 'Al pastor',
        price: 25,
        available: true,
        stock: 99,
        cost: 4,
    }, false);

    await assert.rejects(
        resolveOrBootstrapPublicCatalog('tacos-legacy', { db }),
        (error) =>
            error.code === 'catalog_not_found' &&
            error.statusCode === 404
    );
    await assert.rejects(
        prepareLegacyCompatibleOrderInput({
            catalogSlug: 'legacy-owner-1720000000000',
            idempotencyKey: 'legacy-order-denied',
        }, { db }),
        (error) =>
            error.code === 'catalog_not_found' &&
            error.statusCode === 404
    );
    assert.equal(db.read('organizations/legacy-owner'), undefined);
    assert.equal(db.read('locations/legacy-owner'), undefined);
    assert.equal(
        db.read('organizations/legacy-owner/members/legacy-owner'),
        undefined
    );
    assert.equal(db.read('publicCatalogs/tacos-legacy'), undefined);
    assert.equal(db.read('locationPrivateSettings/legacy-owner'), undefined);
    assert.equal(db.collectionRows('orders').length, 0);
});

test('legacy aliases resolve only an existing authoritative catalog tenancy', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    const input = await prepareLegacyCompatibleOrderInput({
        catalogSlug: 'legacy-owner-1-1720000000000',
        orgId: 'attacker-org',
        locationId: 'attacker-location',
        catalogRevision: 'forged',
    }, { db });

    assert.equal(input.orgId, 'org-1');
    assert.equal(input.locationId, 'location-1');
    assert.equal(input.catalogSlug, 'tacos-centro');
    assert.equal(input.catalogRevision, 'menu-v1');

    db.write('locations/conflict-owner', {
        orgId: 'other-org',
        legacyOwnerUid: 'other-owner',
    }, false);
    db.write('chatbotConfigs/conflict-owner', {
        restaurantId: 'conflict-owner',
        userId: 'conflict-owner',
        isActive: true,
        restaurantName: 'Conflict',
    }, false);
    await assert.rejects(
        resolveOrBootstrapPublicCatalog('conflict-owner', { db }),
        (error) => error.code === 'catalog_not_found' && error.statusCode === 404
    );
    assert.equal(db.read('locations/conflict-owner').orgId, 'other-org');
});

test('public reservation is idempotent and table slot locks prevent concurrent overlap', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    const resolved = await resolveOrBootstrapPublicCatalog(
        'tacos-centro',
        { db }
    );
    db.write('tables/table-1', {
        orgId: 'org-1',
        locationId: 'location-1',
        restaurantId: 'legacy-owner-1',
        name: 'Mesa 1',
        seats: 4,
        status: 'available',
    }, false);
    const base = {
        orgId: resolved.publicCatalog.orgId,
        locationId: resolved.publicCatalog.locationId,
        catalogSlug: resolved.slug,
        catalogRevision: resolved.publicCatalog.revision,
        idempotencyKey: 'reservation-request-1',
        date: '2026-08-01',
        time: '12:00',
        guests: 3,
        customer: {
            name: 'Ada',
            phone: '+525512345678',
            email: 'ada@example.com',
        },
        notes: 'Window if possible',
        locale: 'es',
    };
    const now = new Date('2026-07-26T12:00:00Z');

    const created = await createPublicReservation(base, { db, now });
    const replay = await createPublicReservation(base, { db, now });
    assert.equal(created.created, true);
    assert.equal(created.reservation.tableId, 'table-1');
    assert.equal(replay.replayed, true);
    assert.equal(replay.reservation.id, created.reservation.id);
    assert.equal(replay.confirmationToken, null);
    assert.equal(db.collectionRows('reservations').length, 1);

    const originalLocation = db.read('locations/location-1');
    const originalCatalog = db.read('publicCatalogs/tacos-centro');
    db.write('locations/location-1', {
        ...originalLocation,
        publishState: 'draft',
        fulfillmentMethods: ['pickup'],
        businessHours: {
            ...TEST_BUSINESS_HOURS,
            saturday: [],
        },
    }, false);
    db.write('publicCatalogs/tacos-centro', {
        ...originalCatalog,
        published: false,
        revision: 'menu-v2',
        fulfillmentMethods: ['pickup'],
        businessHours: {
            ...TEST_BUSINESS_HOURS,
            saturday: [],
        },
    }, false);
    const replayAfterAvailabilityChanged = await createPublicReservation(
        base,
        {
            db,
            now: new Date('2026-08-02T12:00:00Z'),
        }
    );
    assert.equal(replayAfterAvailabilityChanged.replayed, true);
    assert.equal(
        replayAfterAvailabilityChanged.reservation.id,
        created.reservation.id
    );
    db.write('locations/location-1', originalLocation, false);
    db.write('publicCatalogs/tacos-centro', originalCatalog, false);

    await assert.rejects(
        createPublicReservation({
            ...base,
            idempotencyKey: 'reservation-request-2',
            time: '12:30',
        }, { db, now }),
        (error) =>
            error.code === 'reservation_unavailable' &&
            error.statusCode === 409
    );
    const later = await createPublicReservation({
        ...base,
        idempotencyKey: 'reservation-request-3',
        time: '14:00',
    }, { db, now });
    assert.equal(later.created, true);
    assert.equal(db.collectionRows('reservations').length, 2);

    const publicReceipt = JSON.stringify(created);
    assert.equal(publicReceipt.includes('ada@example.com'), false);
    assert.equal(publicReceipt.includes('+525512345678'), false);
});

test('public reservation rejects unsupported fields and past local times', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    db.write('tables/table-1', {
        orgId: 'org-1',
        locationId: 'location-1',
        name: 'Table 1',
        seats: 4,
        status: 'available',
    }, false);
    const base = {
        orgId: 'org-1',
        locationId: 'location-1',
        catalogSlug: 'tacos-centro',
        catalogRevision: 'menu-v1',
        idempotencyKey: ['reservation', 'fixture', '1'].join('-'),
        date: '2026-07-25',
        time: '12:00',
        guests: 2,
        customer: { name: 'Ada', phone: '+525512345678' },
    };
    await assert.rejects(
        createPublicReservation(base, {
            db,
            now: new Date('2026-07-26T12:00:00Z'),
        }),
        (error) => error.code === 'reservation_time_unavailable'
    );
    await assert.rejects(
        createPublicReservation({
            ...base,
            date: '2026-08-01',
            role: 'org_owner',
        }, {
            db,
            now: new Date('2026-07-26T12:00:00Z'),
        }),
        (error) => error.code === 'invalid_reservation'
    );
});

test('public reservations require dine-in fulfillment and must fit inside published hours', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    db.write('tables/table-availability', {
        orgId: 'org-1',
        locationId: 'location-1',
        name: 'Table Availability',
        seats: 4,
        status: 'available',
    }, false);
    const catalog = db.read('publicCatalogs/tacos-centro');
    const base = {
        orgId: 'org-1',
        locationId: 'location-1',
        catalogSlug: 'tacos-centro',
        catalogRevision: 'menu-v1',
        idempotencyKey: 'reservation-fulfillment-disabled',
        date: '2026-08-01',
        time: '12:00',
        guests: 2,
        customer: { name: 'Ada', phone: '+525512345678' },
    };
    const now = new Date('2026-07-26T12:00:00Z');

    db.write('publicCatalogs/tacos-centro', {
        ...catalog,
        fulfillmentMethods: ['pickup'],
    }, false);
    await assert.rejects(
        createPublicReservation(base, { db, now }),
        (error) =>
            error.code === 'fulfillment_unavailable' &&
            error.statusCode === 409
    );

    db.write('publicCatalogs/tacos-centro', {
        ...catalog,
        fulfillmentMethods: ['dine_in'],
        businessHours: {
            ...TEST_BUSINESS_HOURS,
            saturday: [],
        },
    }, false);
    await assert.rejects(
        createPublicReservation({
            ...base,
            idempotencyKey: 'reservation-location-closed',
        }, { db, now }),
        (error) =>
            error.code === 'reservation_time_unavailable' &&
            error.statusCode === 409
    );

    db.write('publicCatalogs/tacos-centro', {
        ...catalog,
        fulfillmentMethods: ['dine_in'],
        businessHours: {
            ...TEST_BUSINESS_HOURS,
            saturday: [{ start: '11:00', end: '14:00' }],
        },
    }, false);
    const created = await createPublicReservation({
        ...base,
        idempotencyKey: 'reservation-location-open',
    }, { db, now });
    assert.equal(created.created, true);
});

test('conflicting legacy restaurant IDs cannot piggyback full tenant scope', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    db.write('tables/forged-table', {
        orgId: 'org-1',
        locationId: 'location-1',
        restaurantId: 'foreign-restaurant',
        name: 'Forged Table',
        seats: 4,
        status: 'available',
    }, false);

    await assert.rejects(
        createCanonicalOrder(orderCommand({
            idempotencyKey: 'forged-table-order',
            fulfillment: {
                type: 'dine_in',
                tableId: 'forged-table',
            },
        }), {
            db,
            now: new Date('2026-07-27T15:30:00Z'),
        }),
        (error) =>
            error.code === 'table_unavailable' &&
            error.statusCode === 409
    );

    await assert.rejects(
        createPublicReservation({
            orgId: 'org-1',
            locationId: 'location-1',
            catalogSlug: 'tacos-centro',
            catalogRevision: 'menu-v1',
            idempotencyKey: 'forged-table-reservation',
            date: '2026-08-01',
            time: '12:00',
            guests: 2,
            customer: { name: 'Ada', phone: '+525512345678' },
        }, {
            db,
            now: new Date('2026-07-26T12:00:00Z'),
        }),
        (error) =>
            error.code === 'reservation_unavailable' &&
            error.statusCode === 409
    );

    const created = await createCanonicalOrder(orderCommand({
        idempotencyKey: 'forged-product-order',
    }), {
        db,
        now: new Date('2026-07-27T15:30:00Z'),
    });
    db.write('products/taco', {
        orgId: 'org-1',
        locationId: 'location-1',
        restaurantId: 'foreign-restaurant',
        name: 'Taco',
        trackInventory: true,
        stockQuantity: 10,
    }, false);
    await assert.rejects(
        transitionCanonicalOrder({
            orderId: created.orderId,
            orgId: 'org-1',
            locationId: 'location-1',
            status: 'accepted',
        }, {
            db,
            actor: {
                uid: 'manager-1',
                role: 'location_manager',
                kind: 'user',
            },
        }),
        (error) =>
            error.code === 'inventory_scope_invalid' &&
            error.statusCode === 409
    );
    assert.equal(db.read('products/taco').stockQuantity, 10);
    assert.equal(db.read(`orders/${created.orderId}`).status, 'pending');
});

test('authenticated dashboard reservations can use a draft location but remain audited', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    db.write('locations/location-1', {
        ...db.read('locations/location-1'),
        publishState: 'draft',
    }, false);
    db.write('tables/table-dashboard', {
        orgId: 'org-1',
        locationId: 'location-1',
        name: 'Table Dashboard',
        seats: 4,
        status: 'available',
    }, false);

    const created = await createReservation({
        orgId: 'org-1',
        locationId: 'location-1',
        idempotencyKey: 'dashboard-reservation-1',
        date: '2026-08-01',
        time: '13:00',
        guests: 2,
        customer: { name: 'Ada', phone: '+525512345678' },
    }, {
        db,
        now: new Date('2026-07-26T12:00:00Z'),
        requirePublished: false,
        source: 'dashboard',
        actor: { uid: 'manager-1' },
    });

    assert.equal(created.created, true);
    const reservation = db.collectionRows('reservations')[0].data;
    assert.equal(reservation.source, 'dashboard');
    assert.equal(reservation.createdBy, 'manager-1');
    assert.equal(reservation.catalogSlug, 'tacos-centro');
    assert.equal(reservation.catalogRevision, 'menu-v1');
    assert.equal(db.collectionRows('reservationEvents')[0].data.actorUid, 'manager-1');
});

test('dashboard reservations share location fulfillment and hours controls', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    const input = {
        orgId: 'org-1',
        locationId: 'location-1',
        idempotencyKey: 'dashboard-availability-1',
        date: '2026-08-01',
        time: '13:00',
        guests: 2,
        customer: { name: 'Ada', phone: '+525512345678' },
    };
    const options = {
        db,
        now: new Date('2026-07-26T12:00:00Z'),
        requirePublished: false,
        source: 'dashboard',
        actor: { uid: 'manager-1' },
    };

    db.write('locations/location-1', {
        ...db.read('locations/location-1'),
        fulfillmentMethods: ['pickup'],
    }, false);
    await assert.rejects(
        createReservation(input, options),
        (error) => error.code === 'fulfillment_unavailable'
    );

    db.write('locations/location-1', {
        ...db.read('locations/location-1'),
        fulfillmentMethods: ['dine_in'],
        businessHours: {
            ...TEST_BUSINESS_HOURS,
            saturday: [{ start: '09:00', end: '10:00' }],
        },
    }, false);
    await assert.rejects(
        createReservation({
            ...input,
            idempotencyKey: 'dashboard-availability-2',
        }, options),
        (error) => error.code === 'reservation_time_unavailable'
    );
    assert.equal(db.collectionRows('reservations').length, 0);
});

test('public reservation endpoint applies origin, body, rate, and compatibility controls', async () => {
    const forbiddenResponse = mockResponse();
    await publicReservationsHandler({
        method: 'POST',
        url: '/api/v1/public/reservations',
        headers: { origin: 'https://ordenai.cloud.attacker.example' },
        body: {},
    }, forbiddenResponse);
    assert.equal(forbiddenResponse.statusCode, 403);
    assert.equal(JSON.parse(forbiddenResponse.body).code, 'origin_forbidden');

    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    db.write('tables/api-table', {
        orgId: 'org-1',
        locationId: 'location-1',
        restaurantId: 'legacy-owner-1',
        name: 'API Table',
        seats: 4,
        status: 'available',
    }, false);
    __setTestAdminDb(db);
    const previousAppCheck = process.env.ORDENAI_REQUIRE_APP_CHECK;
    process.env.ORDENAI_REQUIRE_APP_CHECK = 'false';
    try {
        const response = mockResponse();
        const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
            .toISOString()
            .slice(0, 10);
        await publicReservationsHandler({
            method: 'POST',
            url: '/api/v1/public/reservations',
            headers: {
                origin: 'https://ordenai.cloud',
                'x-forwarded-for': '203.0.113.20',
                'x-idempotency-key': 'api-reservation-key',
            },
            body: {
                catalogSlug: 'tacos-centro',
                date: futureDate,
                time: '18:00',
                guests: 2,
                customer: {
                    name: 'API Customer',
                    phone: '+525512345678',
                },
            },
        }, response);
        assert.equal(response.statusCode, 201);
        const body = JSON.parse(response.body);
        assert.equal(body.ok, true);
        assert.equal(body.reservation.tableId, 'api-table');
        assert.equal(JSON.stringify(body).includes('+525512345678'), false);
        assert.equal(db.collectionRows('apiRateLimits').length, 2);
    } finally {
        if (previousAppCheck === undefined) {
            delete process.env.ORDENAI_REQUIRE_APP_CHECK;
        } else {
            process.env.ORDENAI_REQUIRE_APP_CHECK = previousAppCheck;
        }
        __clearTestAdmin();
    }
});

test('durable outbox writes idempotent, PII-free in-app notifications', async () => {
    const db = new MockFirestore();
    seedEnterpriseLocation(db);
    const created = await createCanonicalOrder(orderCommand(), { db });
    const summary = await processOrderOutbox({ db });

    assert.equal(summary.delivered, 1);
    assert.equal(db.collectionRows('notifications').length, 1);
    const notification = db.collectionRows('notifications')[0].data;
    assert.equal(notification.metadata.orderId, created.orderId);
    assert.equal(JSON.stringify(notification).includes('Ada'), false);
    assert.equal(JSON.stringify(notification).includes('5512345678'), false);
    assert.equal(db.collectionRows('notificationOutbox')[0].data.status, 'delivered');
});

test('outbox processes the oldest due retry without future work starving it', async () => {
    const db = new MockFirestore();
    const now = new Date('2026-07-26T12:00:00.000Z');
    const seed = (id, nextAttemptAt) => db.write(`notificationOutbox/${id}`, {
        eventId: id,
        orderId: `order-${id}`,
        orgId: 'org-1',
        locationId: 'location-1',
        type: 'order.created',
        status: 'retry',
        attempts: 1,
        nextAttemptAt,
        leaseUntil: null,
    }, false);
    seed('future-first', new Date(now.getTime() + 60_000));
    seed('due-newer', new Date(now.getTime() - 1_000));
    seed('due-oldest', new Date(now.getTime() - 5_000));

    const summary = await processOrderOutbox({ db, now, batchSize: 1 });

    assert.equal(summary.delivered, 1);
    assert.equal(db.read('notificationOutbox/due-oldest').status, 'delivered');
    assert.equal(db.read('notificationOutbox/due-newer').status, 'retry');
    assert.equal(db.read('notificationOutbox/future-first').status, 'retry');
});

test('expired processing leases are reclaimed while active leases remain owned', async () => {
    const db = new MockFirestore();
    const now = new Date('2026-07-26T12:00:00.000Z');
    const seed = (id, leaseUntil) => db.write(`notificationOutbox/${id}`, {
        eventId: id,
        orderId: `order-${id}`,
        orgId: 'org-1',
        locationId: 'location-1',
        type: 'order.created',
        status: 'processing',
        attempts: 1,
        nextAttemptAt: new Date(now.getTime() - 60_000),
        leaseOwner: 'previous-worker',
        leaseUntil,
    }, false);
    seed('stale', new Date(now.getTime() - 1));
    seed('active', new Date(now.getTime() + 30_000));

    const summary = await processOrderOutbox({ db, now, batchSize: 4 });

    assert.equal(summary.reclaimed, 1);
    assert.equal(summary.delivered, 1);
    assert.equal(db.read('notificationOutbox/stale').status, 'delivered');
    assert.equal(db.read('notificationOutbox/active').status, 'processing');
    assert.equal(db.read('notificationOutbox/active').leaseOwner, 'previous-worker');
});

test('a crash after claim replays once after lease expiry', async () => {
    const db = new MockFirestore();
    const now = new Date('2026-07-26T12:00:00.000Z');
    const ref = db.collection('notificationOutbox').doc('crash-replay');
    db.write(ref.path, {
        eventId: 'crash-replay',
        orderId: 'order-crash-replay',
        orgId: 'org-1',
        locationId: 'location-1',
        type: 'order.created',
        status: 'pending',
        attempts: 0,
        nextAttemptAt: now,
        leaseUntil: null,
    }, false);

    const claimed = await outboxTest.claimEvent(db, ref, 'crashed-worker', now);
    assert.equal(claimed.reclaimed, false);
    assert.equal(db.read(ref.path).status, 'processing');

    const replayAt = new Date(now.getTime() + 55_001);
    const replay = await processOrderOutbox({ db, now: replayAt });
    const secondRun = await processOrderOutbox({
        db,
        now: new Date(replayAt.getTime() + 60_000),
    });

    assert.equal(replay.reclaimed, 1);
    assert.equal(replay.delivered, 1);
    assert.equal(secondRun.delivered, 0);
    assert.equal(db.collectionRows('notifications').length, 1);
});

test('reservation outbox delivers a correlated PII-free notification', async () => {
    const db = new MockFirestore();
    const now = new Date('2026-07-26T12:00:00.000Z');
    db.write('reservationOutbox/reservation-event-1', {
        eventId: 'reservation-event-1',
        reservationId: 'reservation-1',
        orgId: 'org-1',
        locationId: 'location-1',
        type: 'reservation.created',
        customerName: 'Private Guest',
        customerPhone: '+525500000000',
        status: 'pending',
        attempts: 0,
        nextAttemptAt: now,
        leaseUntil: null,
    }, false);

    const summary = await processOrderOutbox({ db, now });
    const notification = db.read(
        'notifications/reservation-reservation-event-1'
    );

    assert.equal(summary.collections.reservationOutbox.delivered, 1);
    assert.equal(db.read('reservationOutbox/reservation-event-1').status, 'delivered');
    assert.equal(notification.type, 'reservation_created');
    assert.equal(notification.correlationId, 'reservation-event-1');
    assert.equal(notification.metadata.reservationId, 'reservation-1');
    assert.equal(JSON.stringify(notification).includes('Private Guest'), false);
    assert.equal(JSON.stringify(notification).includes('+525500000000'), false);
});

test('outbox failures retry and dead-letter without clearing another lease', async () => {
    const now = new Date('2026-07-26T12:00:00.000Z');
    const retryDb = new MockFirestore();
    retryDb.failNotificationWrites = 1;
    retryDb.write('notificationOutbox/retry-event', {
        eventId: 'retry-event',
        orderId: 'order-retry',
        orgId: 'org-1',
        locationId: 'location-1',
        type: 'order.created',
        status: 'pending',
        attempts: 0,
        nextAttemptAt: now,
        leaseUntil: null,
    }, false);

    const retrySummary = await processOrderOutbox({ db: retryDb, now });
    const retried = retryDb.read('notificationOutbox/retry-event');
    assert.equal(retrySummary.retried, 1);
    assert.equal(retried.status, 'retry');
    assert.ok(retried.nextAttemptAt.getTime() > now.getTime());
    assert.equal(retried.leaseOwner, null);

    const deadDb = new MockFirestore();
    deadDb.failNotificationWrites = 1;
    deadDb.write('reservationOutbox/dead-event', {
        eventId: 'dead-event',
        reservationId: 'reservation-dead',
        orgId: 'org-1',
        locationId: 'location-1',
        type: 'reservation.cancelled',
        status: 'retry',
        attempts: 7,
        nextAttemptAt: now,
        leaseUntil: null,
    }, false);

    const deadSummary = await processOrderOutbox({ db: deadDb, now });
    const dead = deadDb.read('reservationOutbox/dead-event');
    assert.equal(deadSummary.deadLettered, 1);
    assert.equal(dead.status, 'dead_letter');
    assert.equal(dead.nextAttemptAt, null);
    assert.equal(dead.leaseOwner, null);
});

test('enterprise authorization enforces active membership, role, and location scope', async () => {
    const db = new MockFirestore();
    db.write('organizations/org-1', {
        name: 'Organization 1',
        status: 'active',
    }, false);
    db.write('organizations/org-1/members/manager-1', {
        orgId: 'org-1',
        userId: 'manager-1',
        role: 'location_manager',
        status: 'active',
        locationIds: ['location-1'],
    }, false);
    __setTestAdminAuth({
        verifyIdToken: async () => ({
            uid: 'manager-1',
            email_verified: true,
        }),
    });
    const req = {
        headers: { authorization: 'Bearer valid-test-token' },
    };

    const actor = await requireEnterpriseActor(req, {
        db,
        orgId: 'org-1',
        locationId: 'location-1',
        roles: ['location_manager'],
    });
    assert.equal(actor.uid, 'manager-1');
    assert.equal(actor.role, 'location_manager');

    await assert.rejects(
        requireEnterpriseActor(req, {
            db,
            orgId: 'org-1',
            locationId: 'location-2',
            roles: ['location_manager'],
        }),
        (error) => error.code === 'access_forbidden' && error.statusCode === 403
    );
    await assert.rejects(
        requireEnterpriseActor(req, {
            db,
            orgId: 'org-1',
            locationId: 'location-1',
            roles: ['org_owner'],
        }),
        (error) => error.code === 'access_forbidden' && error.statusCode === 403
    );
    db.write('organizations/org-1', {
        name: 'Organization 1',
        status: 'suspended',
    }, false);
    await assert.rejects(
        requireEnterpriseActor(req, {
            db,
            orgId: 'org-1',
            locationId: 'location-1',
            roles: ['location_manager'],
        }),
        (error) =>
            error.code === 'organization_suspended' &&
            error.statusCode === 403
    );
    db.write('organizations/org-1', {
        name: 'Organization 1',
        status: 'closed',
    }, false);
    await assert.rejects(
        requireEnterpriseActor(req, {
            db,
            orgId: 'org-1',
            locationId: 'location-1',
            roles: ['location_manager'],
        }),
        (error) =>
            error.code === 'organization_inactive' &&
            error.statusCode === 403
    );
});

test('legacy owner markers cannot replace an active organization membership', async () => {
    const db = new MockFirestore();
    db.write('organizations/org-1', {
        name: 'Legacy-marked organization',
        status: 'active',
        legacyOwnerUid: 'owner-1',
    }, false);
    const actor = {
        uid: 'owner-1',
        email: 'owner@example.com',
        emailVerified: true,
        decodedToken: {
            uid: 'owner-1',
            email_verified: true,
        },
    };

    await assert.rejects(
        authorizeOrganization(actor, 'org-1', {
            db,
            roles: ['org_owner'],
        }),
        (error) =>
            error.code === 'access_forbidden' &&
            error.statusCode === 403
    );

    db.write('organizations/org-1/members/owner-1', {
        orgId: 'org-1',
        userId: 'owner-1',
        role: 'org_owner',
        status: 'revoked',
        locationIds: ['*'],
    }, false);
    await assert.rejects(
        authorizeOrganization(actor, 'org-1', {
            db,
            roles: ['org_owner'],
        }),
        (error) =>
            error.code === 'access_forbidden' &&
            error.statusCode === 403
    );
});

test('enterprise authorization rejects unverified email tokens', async () => {
    const db = new MockFirestore();
    db.write('organizations/org-1/members/manager-1', {
        orgId: 'org-1',
        userId: 'manager-1',
        role: 'location_manager',
        status: 'active',
        locationIds: ['location-1'],
    }, false);
    __setTestAdminAuth({
        verifyIdToken: async () => ({
            uid: 'manager-1',
            email_verified: false,
        }),
    });

    await assert.rejects(
        requireEnterpriseActor({
            headers: { authorization: 'Bearer unverified-token' },
        }, {
            db,
            orgId: 'org-1',
            locationId: 'location-1',
            roles: ['location_manager'],
        }),
        (error) =>
            error.code === 'email_verification_required' &&
            error.statusCode === 403
    );
});

test('organization administration endpoints load as server handlers', () => {
    assert.equal(typeof organizationLocationsHandler, 'function');
    assert.equal(typeof organizationMembershipHandler, 'function');
    assert.equal(typeof platformOrganizationStatusHandler, 'function');
});

test('organization admin routes derive immutable tenant and user scope from the URL', async () => {
    const db = new MockFirestore();
    const owner = {
        uid: 'owner-1',
        email: 'owner@example.com',
        emailVerified: true,
        role: 'org_owner',
        orgId: 'owner-1',
    };
    await bootstrapPilotOrganization({
        organizationName: 'OrdenAI Test Group',
        locationName: 'Centro',
        slug: 'ordenai-test-centro',
        country: 'MX',
        timezone: 'America/Mexico_City',
        currency: 'MXN',
        locale: 'es',
    }, owner, { db });
    db.write('organizations/owner-1/members/staff-1', {
        orgId: 'owner-1',
        userId: 'staff-1',
        role: 'cashier',
        status: 'active',
        locationIds: ['owner-1'],
        schemaVersion: 1,
    }, false);
    __setTestAdminDb(db);
    __setTestAdminAuth({
        verifyIdToken: async () => ({
            uid: 'owner-1',
            email: 'owner@example.com',
            email_verified: true,
        }),
    });

    try {
        const locationResponse = mockResponse();
        await organizationLocationsHandler({
            method: 'POST',
            url: '/api/v1/organizations/owner-1/locations',
            headers: {
                authorization: 'Bearer owner-token',
                origin: 'https://ordenai.cloud',
            },
            body: {
                orgId: 'attempted-other-org',
                name: 'Airport',
                slug: 'ordenai-airport',
                country: 'MX',
                timezone: 'America/Mexico_City',
                currency: 'MXN',
                locale: 'es-MX',
                taxMode: 'exclusive',
                taxRateBps: 1600,
            },
        }, locationResponse);
        assert.equal(locationResponse.statusCode, 201);
        const locationBody = JSON.parse(locationResponse.body);
        assert.equal(locationBody.location.orgId, 'owner-1');
        assert.equal(
            db.read(`locations/${locationBody.location.id}`).orgId,
            'owner-1'
        );

        const membershipResponse = mockResponse();
        await organizationMembershipHandler({
            method: 'PATCH',
            url: '/api/v1/organizations/owner-1/memberships/staff-1',
            headers: {
                authorization: 'Bearer owner-token',
                origin: 'https://ordenai.cloud',
            },
            body: {
                userId: 'attempted-owner-target',
                role: 'kitchen',
                locationIds: [locationBody.location.id],
            },
        }, membershipResponse);
        assert.equal(membershipResponse.statusCode, 200);
        const membershipBody = JSON.parse(membershipResponse.body);
        assert.equal(membershipBody.membership.userId, 'staff-1');
        assert.equal(membershipBody.membership.role, 'kitchen');
        assert.deepEqual(
            db.read('organizations/owner-1/members/staff-1').locationIds,
            [locationBody.location.id]
        );
    } finally {
        __clearTestAdmin();
    }
});

test('verified owner bootstrap creates an idempotent active organization and draft location', async () => {
    const db = new MockFirestore();
    const actor = {
        uid: 'owner-1',
        email: 'owner@example.com',
        emailVerified: true,
    };
    const input = {
        organizationName: 'OrdenAI Test Group',
        locationName: 'Centro',
        slug: 'ordenai-test-centro',
        country: 'MX',
        timezone: 'America/Mexico_City',
        currency: 'MXN',
        locale: 'es',
    };

    const created = await bootstrapPilotOrganization(input, actor, { db });
    const replay = await bootstrapPilotOrganization(input, actor, { db });
    const locations = await listOrganizationLocations('owner-1', { db });
    const memberships = await listOrganizationMemberships('owner-1', { db });

    assert.equal(created.created, true);
    assert.equal(created.organization.status, 'active');
    assert.equal(created.location.publishState, 'draft');
    assert.equal(created.membership.role, 'org_owner');
    assert.equal(replay.created, false);
    assert.equal(replay.replayed, true);
    assert.equal(locations.length, 1);
    assert.equal(memberships.length, 1);
    assert.equal(db.collectionRows('locationSlugs').length, 1);
    assert.equal(db.collectionRows('auditEvents').length, 1);
});

test('activation emergency switch blocks only new and legacy-pending workspaces', async () => {
    const actor = {
        uid: 'owner-paused',
        email: 'owner-paused@example.com',
        emailVerified: true,
    };
    const input = {
        organizationName: 'Paused Group',
        locationName: 'Centro',
        slug: 'paused-group-centro',
        country: 'MX',
        timezone: 'America/Mexico_City',
        currency: 'MXN',
        locale: 'es',
    };
    const newDb = new MockFirestore();
    await assert.rejects(
        bootstrapPilotOrganization(input, actor, {
            db: newDb,
            autoActivationEnabled: false,
        }),
        (error) => error.code === 'automatic_activation_paused' && error.statusCode === 503
    );
    assert.equal(newDb.collectionRows('organizations').length, 0);

    const activeDb = new MockFirestore();
    await bootstrapPilotOrganization(input, actor, { db: activeDb });
    const replay = await bootstrapPilotOrganization(input, actor, {
        db: activeDb,
        autoActivationEnabled: false,
    });
    assert.equal(replay.organization.status, 'active');
    assert.equal(replay.replayed, true);
});

test('organization owners create validated locations with immutable tenancy and unique slugs', async () => {
    const db = new MockFirestore();
    const owner = {
        uid: 'owner-1',
        email: 'owner@example.com',
        emailVerified: true,
        role: 'org_owner',
        orgId: 'owner-1',
    };
    await bootstrapPilotOrganization({
        organizationName: 'OrdenAI Test Group',
        locationName: 'Centro',
        slug: 'ordenai-test-centro',
        country: 'MX',
        timezone: 'America/Mexico_City',
        currency: 'MXN',
        locale: 'es',
    }, owner, { db });

    const branchInput = {
        orgId: 'owner-1',
        name: 'Sucursal Norte',
        slug: 'ordenai-norte',
        country: 'MX',
        timezone: 'America/Monterrey',
        currency: 'MXN',
        locale: 'es-MX',
        taxMode: 'inclusive',
        taxRateBps: 1600,
    };
    const created = await createOrganizationLocation(branchInput, owner, { db });
    const replay = await createOrganizationLocation(branchInput, owner, { db });

    assert.equal(created.created, true);
    assert.equal(created.location.orgId, 'owner-1');
    assert.equal(created.location.publishState, 'draft');
    assert.equal(created.location.taxRateBps, 1600);
    assert.equal(replay.created, false);
    assert.equal(replay.replayed, true);
    assert.equal(replay.location.id, created.location.id);
    assert.deepEqual(db.read('locationSlugs/ordenai-norte'), {
        orgId: 'owner-1',
        locationId: created.location.id,
        slug: 'ordenai-norte',
        createdAt: db.read('locationSlugs/ordenai-norte').createdAt,
        schemaVersion: 1,
    });
    assert.equal(db.collectionRows('locations').length, 2);
    assert.equal(
        db.collectionRows('auditEvents')
            .filter(({ data }) => data.type === 'location.created').length,
        1
    );

    await assert.rejects(
        createOrganizationLocation({
            ...branchInput,
            name: 'Attempted Slug Takeover',
        }, owner, { db }),
        (error) => error.code === 'slug_unavailable' && error.statusCode === 409
    );
    await assert.rejects(
        createOrganizationLocation({
            ...branchInput,
            slug: 'cross-tenant-branch',
        }, {
            ...owner,
            orgId: 'other-org',
        }, { db }),
        (error) => error.code === 'access_forbidden' && error.statusCode === 403
    );

    const invalidRequests = [
        { country: 'MEX' },
        { timezone: 'Private/Metadata' },
        { currency: 'PESO' },
        { locale: 'not a locale' },
        { taxMode: 'variable' },
        { taxMode: 'none', taxRateBps: 1 },
        { taxMode: 'exclusive', taxRateBps: 10_001 },
    ];
    for (const [index, invalid] of invalidRequests.entries()) {
        await assert.rejects(
            createOrganizationLocation({
                ...branchInput,
                slug: `invalid-branch-${index}`,
                ...invalid,
            }, owner, { db }),
            (error) =>
                error.code === 'invalid_tenancy_request' &&
                error.statusCode === 400
        );
    }
});

test('membership updates enforce location scope, self-elevation, and last-owner safety', async () => {
    const db = new MockFirestore();
    const owner = {
        uid: 'owner-1',
        email: 'owner@example.com',
        emailVerified: true,
        role: 'org_owner',
        orgId: 'owner-1',
    };
    await bootstrapPilotOrganization({
        organizationName: 'OrdenAI Test Group',
        locationName: 'Centro',
        slug: 'ordenai-test-centro',
        country: 'MX',
        timezone: 'America/Mexico_City',
        currency: 'MXN',
        locale: 'es',
    }, owner, { db });

    await assert.rejects(
        updateOrganizationMembership({
            orgId: 'owner-1',
            userId: 'owner-1',
            status: 'suspended',
        }, owner, { db }),
        (error) => error.code === 'last_owner_required' && error.statusCode === 409
    );

    db.write('organizations/owner-1/members/owner-2', {
        orgId: 'owner-1',
        userId: 'owner-2',
        role: 'org_owner',
        status: 'active',
        locationIds: ['*'],
        schemaVersion: 1,
    }, false);
    db.write('organizations/owner-1/members/admin-1', {
        orgId: 'owner-1',
        userId: 'admin-1',
        role: 'org_admin',
        status: 'active',
        locationIds: ['*'],
        schemaVersion: 1,
    }, false);
    db.write('organizations/owner-1/members/staff-1', {
        orgId: 'owner-1',
        userId: 'staff-1',
        role: 'cashier',
        status: 'active',
        locationIds: ['owner-1'],
        schemaVersion: 1,
    }, false);
    db.write('locations/branch-2', {
        orgId: 'owner-1',
        name: 'Branch Two',
        slug: 'branch-two',
        publishState: 'draft',
    }, false);
    db.write('locations/foreign-1', {
        orgId: 'other-org',
        name: 'Foreign Branch',
        slug: 'foreign-branch',
        publishState: 'draft',
    }, false);

    await assert.rejects(
        updateOrganizationMembership({
            orgId: 'owner-1',
            userId: 'staff-1',
            role: 'server',
        }, {
            ...owner,
            orgId: 'other-org',
        }, { db }),
        (error) => error.code === 'access_forbidden' && error.statusCode === 403
    );
    await assert.rejects(
        updateOrganizationMembership({
            orgId: 'owner-1',
            userId: 'admin-1',
            role: 'org_owner',
        }, {
            ...owner,
            uid: 'admin-1',
            role: 'org_admin',
        }, { db }),
        (error) =>
            error.code === 'self_elevation_forbidden' &&
            error.statusCode === 403
    );
    await assert.rejects(
        updateOrganizationMembership({
            orgId: 'owner-1',
            userId: 'staff-1',
            locationIds: ['foreign-1'],
        }, owner, { db }),
        (error) => error.code === 'invalid_membership' && error.statusCode === 400
    );

    const staffUpdate = await updateOrganizationMembership({
        orgId: 'owner-1',
        userId: 'staff-1',
        role: 'location_manager',
        locationIds: ['owner-1', 'branch-2', 'branch-2'],
    }, owner, { db });
    assert.equal(staffUpdate.membership.role, 'location_manager');
    assert.deepEqual(staffUpdate.membership.locationIds, ['owner-1', 'branch-2']);

    const demotedOwner = await updateOrganizationMembership({
        orgId: 'owner-1',
        userId: 'owner-1',
        role: 'org_admin',
    }, owner, { db });
    assert.equal(demotedOwner.membership.role, 'org_admin');
    assert.deepEqual(demotedOwner.membership.locationIds, ['*']);

    await assert.rejects(
        updateOrganizationMembership({
            orgId: 'owner-1',
            userId: 'owner-2',
            status: 'revoked',
        }, {
            ...owner,
            uid: 'owner-2',
        }, { db }),
        (error) => error.code === 'last_owner_required' && error.statusCode === 409
    );
    assert.equal(
        db.collectionRows('auditEvents')
            .filter(({ data }) => data.type === 'membership.updated').length,
        2
    );
});

test('organization support status endpoint requires a platform-admin custom claim and audits transitions', async () => {
    const db = new MockFirestore();
    const owner = {
        uid: 'owner-1',
        email: 'owner@example.com',
        emailVerified: true,
        role: 'org_owner',
    };
    await bootstrapPilotOrganization({
        organizationName: 'OrdenAI Test Group',
        locationName: 'Centro',
        slug: 'ordenai-test-centro',
        country: 'MX',
        timezone: 'America/Mexico_City',
        currency: 'MXN',
        locale: 'es',
    }, owner, { db });
    __setTestAdminDb(db);

    try {
        __setTestAdminAuth({
            verifyIdToken: async () => ({
                uid: 'not-platform',
                email: 'operator@example.com',
                email_verified: true,
                platformAdmin: false,
            }),
        });
        const deniedResponse = mockResponse();
        await platformOrganizationStatusHandler({
            method: 'PATCH',
            url: '/api/v1/platform/organizations/owner-1/status',
            headers: {
                authorization: 'Bearer regular-user-token',
                origin: 'https://ordenai.cloud',
            },
            body: { status: 'active' },
        }, deniedResponse);
        assert.equal(deniedResponse.statusCode, 403);
        assert.equal(JSON.parse(deniedResponse.body).code, 'platform_admin_required');
        assert.equal(db.read('organizations/owner-1').status, 'active');

        __setTestAdminAuth({
            verifyIdToken: async () => ({
                uid: 'platform-1',
                email: 'platform@example.com',
                email_verified: true,
                platformAdmin: true,
            }),
        });
        const activatedResponse = mockResponse();
        await platformOrganizationStatusHandler({
            method: 'PATCH',
            url: '/api/v1/platform/organizations/owner-1/status',
            headers: {
                authorization: 'Bearer platform-admin-token',
                origin: 'https://ordenai.cloud',
            },
            body: { status: 'active' },
        }, activatedResponse);
        assert.equal(activatedResponse.statusCode, 200);
        assert.equal(JSON.parse(activatedResponse.body).organization.status, 'active');
        assert.equal(JSON.parse(activatedResponse.body).changed, false);
        assert.equal(db.read('organizations/owner-1').activatedBy, undefined);

        await assert.rejects(
            setOrganizationPilotStatus({
                orgId: 'owner-1',
                status: 'suspended',
            }, {
                uid: 'platform-1',
                role: 'platform_admin',
                platformAdmin: true,
            }, { db }),
            (error) =>
                error.code === 'invalid_organization_status' &&
                error.statusCode === 400
        );
        const suspended = await setOrganizationPilotStatus({
            orgId: 'owner-1',
            status: 'suspended',
            reason: 'Pilot compliance review',
        }, {
            uid: 'platform-1',
            role: 'platform_admin',
            platformAdmin: true,
        }, { db });
        assert.equal(suspended.organization.status, 'suspended');
        assert.equal(db.read('organizations/owner-1').statusReason, 'Pilot compliance review');
        assert.deepEqual(
            db.collectionRows('auditEvents')
                .filter(({ data }) => data.type.startsWith('organization.'))
                .map(({ data }) => data.type)
                .sort(),
            [
                'organization.bootstrap',
                'organization.suspended',
            ]
        );
    } finally {
        __clearTestAdmin();
    }
});

test('organization invitation stores only a token hash and can be accepted exactly once', async () => {
    const db = new MockFirestore();
    const owner = {
        uid: 'owner-1',
        email: 'owner@example.com',
        emailVerified: true,
        role: 'org_owner',
    };
    await bootstrapPilotOrganization({
        organizationName: 'OrdenAI Test Group',
        locationName: 'Centro',
        slug: 'ordenai-test-centro',
        country: 'MX',
        timezone: 'America/Mexico_City',
        currency: 'MXN',
        locale: 'es',
    }, owner, { db });

    const created = await createOrganizationInvitation({
        orgId: 'owner-1',
        email: 'cook@example.com',
        role: 'kitchen',
        locationIds: ['owner-1'],
        expiresInHours: 24,
    }, owner, { db });
    const storedInvitation = db.read(
        `organizations/owner-1/invitations/${created.invitationId}`
    );
    assert.equal(storedInvitation.tokenHash.length, 64);
    assert.equal(JSON.stringify(storedInvitation).includes(created.token), false);

    const accepted = await acceptOrganizationInvitation({
        orgId: 'owner-1',
        invitationId: created.invitationId,
        token: created.token,
    }, {
        uid: 'cook-1',
        email: 'cook@example.com',
        emailVerified: true,
    }, { db });
    assert.equal(accepted.membership.role, 'kitchen');
    assert.equal(accepted.membership.status, 'active');
    assert.equal(
        db.read('organizations/owner-1/members/cook-1').locationIds[0],
        'owner-1'
    );
    assert.equal(
        db.read(`organizations/owner-1/invitations/${created.invitationId}`).tokenHash,
        null
    );

    await assert.rejects(
        acceptOrganizationInvitation({
            orgId: 'owner-1',
            invitationId: created.invitationId,
            token: created.token,
        }, {
            uid: 'cook-1',
            email: 'cook@example.com',
            emailVerified: true,
        }, { db }),
        (error) => error.code === 'invitation_not_found' && error.statusCode === 404
    );
});

test('suspended organizations cannot activate pending invitations', async () => {
    const db = new MockFirestore();
    const owner = {
        uid: 'owner-1',
        email: 'owner@example.com',
        emailVerified: true,
        role: 'org_owner',
    };
    await bootstrapPilotOrganization({
        organizationName: 'Suspended Group',
        locationName: 'Centro',
        slug: 'suspended-group-centro',
        country: 'MX',
        timezone: 'America/Mexico_City',
        currency: 'MXN',
        locale: 'es',
    }, owner, { db });
    const created = await createOrganizationInvitation({
        orgId: 'owner-1',
        email: 'cook@example.com',
        role: 'kitchen',
        locationIds: ['owner-1'],
    }, owner, { db });
    db.write('organizations/owner-1', {
        ...db.read('organizations/owner-1'),
        status: 'suspended',
    }, false);

    await assert.rejects(
        acceptOrganizationInvitation({
            orgId: 'owner-1',
            invitationId: created.invitationId,
            token: created.token,
        }, {
            uid: 'cook-1',
            email: 'cook@example.com',
            emailVerified: true,
        }, { db }),
        (error) =>
            error.code === 'organization_suspended' &&
            error.statusCode === 403
    );
    assert.equal(
        db.read('organizations/owner-1/members/cook-1'),
        undefined
    );
});

test('invitation acceptance rejects a verified user whose email does not match', async () => {
    const db = new MockFirestore();
    const owner = {
        uid: 'owner-1',
        email: 'owner@example.com',
        emailVerified: true,
        role: 'org_owner',
    };
    await bootstrapPilotOrganization({
        organizationName: 'OrdenAI Test Group',
        locationName: 'Centro',
        slug: 'ordenai-test-centro',
        country: 'MX',
        timezone: 'America/Mexico_City',
        currency: 'MXN',
        locale: 'es',
    }, owner, { db });
    const created = await createOrganizationInvitation({
        orgId: 'owner-1',
        email: 'analyst@example.com',
        role: 'analyst',
        locationIds: ['owner-1'],
    }, owner, { db });

    await assert.rejects(
        acceptOrganizationInvitation({
            orgId: 'owner-1',
            invitationId: created.invitationId,
            token: created.token,
        }, {
            uid: 'attacker-1',
            email: 'attacker@example.com',
            emailVerified: true,
        }, { db }),
        (error) => error.code === 'invitation_not_found' && error.statusCode === 404
    );
    assert.equal(
        db.read(`organizations/owner-1/invitations/${created.invitationId}`).status,
        'pending'
    );
    assert.equal(db.read('organizations/owner-1/members/attacker-1'), undefined);
});
