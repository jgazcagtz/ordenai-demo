import assert from 'node:assert/strict';
import test from 'node:test';
import {
    listCatalogWorkspace,
    publishLocationCatalog,
    saveLocationCatalogOverride,
    unpublishLocationCatalog,
    upsertOrganizationCatalogItem,
} from '../api/_catalogCore.js';
import { __test__ as orderCoreTest } from '../api/_orderCore.js';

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

    get() {
        return Promise.resolve(new MockSnapshot(this, this.db.read(this.path)));
    }

    collection(name) {
        return new MockCollectionRef(this.db, `${this.path}/${name}`);
    }
}

class MockQuery {
    constructor(collectionRef, filters = []) {
        this.collectionRef = collectionRef;
        this.filters = filters;
    }

    where(field, operator, value) {
        return new MockQuery(this.collectionRef, [
            ...this.filters,
            { field, operator, value },
        ]);
    }

    get() {
        const rows = this.collectionRef.db
            .collectionRows(this.collectionRef.path)
            .filter(({ data }) => this.filters.every((filter) => {
                if (filter.operator === '==') {
                    return data?.[filter.field] === filter.value;
                }
                throw new Error(`Unsupported operator ${filter.operator}`);
            }));
        return Promise.resolve({
            empty: rows.length === 0,
            docs: rows.map(({ path, data }) =>
                new MockSnapshot(
                    new MockDocumentRef(this.collectionRef.db, path),
                    data
                )
            ),
        });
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

    get() {
        return new MockQuery(this).get();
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
        const current = this.store.get(path) || {};
        this.store.set(path, merge ? { ...current, ...data } : { ...data });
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

    runTransaction(callback) {
        return callback({
            get: (target) => target instanceof MockQuery ||
                target instanceof MockCollectionRef
                ? target.get()
                : target.get(),
            set: (ref, data, options = {}) =>
                this.write(ref.path, data, Boolean(options.merge)),
            update: (ref, data) => this.write(ref.path, data, true),
            delete: (ref) => this.store.delete(ref.path),
        });
    }
}

function seed(db) {
    db.write('organizations/org-1', {
        name: 'Orden Group',
        status: 'active',
        defaultCurrency: 'MXN',
        defaultLocale: 'es',
    });
    db.write('organizations/org-2', {
        name: 'Other Group',
        status: 'active',
        defaultCurrency: 'USD',
        defaultLocale: 'en',
    });
    db.write('locations/location-1', {
        orgId: 'org-1',
        name: 'Centro',
        slug: 'centro-menu',
        publishState: 'draft',
        currency: 'MXN',
        locale: 'es',
        timezone: 'America/Mexico_City',
        taxMode: 'exclusive',
        taxRateBps: 1600,
        publicPhone: '+52 55 5555 5555',
        legacyRestaurantId: 'legacy-1',
        fulfillmentMethods: ['dine_in', 'pickup'],
        businessHours: {
            sunday: [],
            monday: [{ start: '09:00', end: '22:00' }],
            tuesday: [{ start: '09:00', end: '22:00' }],
            wednesday: [{ start: '09:00', end: '22:00' }],
            thursday: [{ start: '09:00', end: '22:00' }],
            friday: [{ start: '09:00', end: '23:00' }],
            saturday: [{ start: '10:00', end: '23:00' }],
        },
    });
    db.write('locations/location-2', {
        orgId: 'org-2',
        name: 'Other',
        slug: 'other-menu',
        publishState: 'draft',
        currency: 'USD',
        locale: 'en',
        timezone: 'UTC',
        publicPhone: '+1 555 555 0100',
        legacyRestaurantId: 'legacy-2',
        fulfillmentMethods: ['pickup'],
        businessHours: {
            sunday: [],
            monday: [{ start: '09:00', end: '17:00' }],
            tuesday: [{ start: '09:00', end: '17:00' }],
            wednesday: [{ start: '09:00', end: '17:00' }],
            thursday: [{ start: '09:00', end: '17:00' }],
            friday: [{ start: '09:00', end: '17:00' }],
            saturday: [],
        },
    });
    db.write('products/taco', {
        restaurantId: 'legacy-1',
        name: 'Taco',
        description: 'Al pastor',
        category: 'Tacos',
        price: 25,
        available: true,
        modifiers: [{
            id: 'cheese',
            name: 'Cheese',
            price: 5,
            available: true,
        }],
    });
    db.write('products/other-item', {
        restaurantId: 'legacy-2',
        name: 'Other',
        category: 'Other',
        price: 10,
        available: true,
    });
}

const actor = { uid: 'manager-1', role: 'location_manager' };
const adminActor = { uid: 'admin-1', role: 'org_admin' };

test('catalog workspace is tenant scoped and keeps legacy products compatible', async () => {
    const db = new MockFirestore();
    seed(db);
    const workspace = await listCatalogWorkspace({
        orgId: 'org-1',
        locationId: 'location-1',
    }, { db });
    assert.equal(workspace.items.length, 1);
    assert.equal(workspace.items[0].id, 'taco');
    assert.equal(workspace.items[0].source, 'legacy');
    assert.equal(workspace.items[0].effective.priceMinor, 2500);

    await assert.rejects(
        listCatalogWorkspace({
            orgId: 'org-2',
            locationId: 'location-1',
        }, { db }),
        (error) => error.code === 'catalog_scope_forbidden'
    );
    await assert.rejects(
        saveLocationCatalogOverride({
            orgId: 'org-1',
            locationId: 'location-1',
            itemId: 'other-item',
            priceMinor: 100,
        }, actor, { db }),
        (error) => error.code === 'catalog_item_not_found'
    );
});

test('location price, availability, schedule, and modifier overrides are effective', async () => {
    const db = new MockFirestore();
    seed(db);
    await saveLocationCatalogOverride({
        orgId: 'org-1',
        locationId: 'location-1',
        itemId: 'taco',
        priceMinor: 3000,
        available: true,
        schedule: [{
            days: [1, 2, 3, 4, 5],
            start: '09:00',
            end: '17:00',
        }],
        modifiers: [{
            id: 'cheese',
            priceMinor: 700,
            available: true,
        }],
    }, actor, { db });
    const workspace = await listCatalogWorkspace({
        orgId: 'org-1',
        locationId: 'location-1',
    }, { db });
    const taco = workspace.items[0].effective;
    assert.equal(taco.priceMinor, 3000);
    assert.equal(taco.modifiers[0].priceMinor, 700);
    assert.deepEqual(taco.schedule?.[0].days, [1, 2, 3, 4, 5]);
});

test('organization items override matching legacy IDs without changing tenants', async () => {
    const db = new MockFirestore();
    seed(db);
    await upsertOrganizationCatalogItem({
        orgId: 'org-1',
        locationId: 'location-1',
        itemId: 'taco',
        name: 'Taco premium',
        description: 'Organization recipe',
        categoryId: 'tacos',
        priceMinor: 4000,
        available: true,
        modifiers: [],
    }, adminActor, { db });
    const workspace = await listCatalogWorkspace({
        orgId: 'org-1',
        locationId: 'location-1',
    }, { db });
    assert.equal(workspace.items.length, 1);
    assert.equal(workspace.items[0].source, 'organization');
    assert.equal(workspace.items[0].name, 'Taco premium');
    assert.equal(workspace.items[0].currency, 'MXN');
    assert.equal(
        db.read('organizations/org-1/catalogItems/taco').currency,
        'MXN'
    );
});

test('only owners and admins can write org-wide base items', async () => {
    const db = new MockFirestore();
    seed(db);
    const input = {
        orgId: 'org-1',
        locationId: 'location-1',
        itemId: 'new-item',
        name: 'New item',
        priceMinor: 1500,
        available: true,
        modifiers: [],
    };
    await assert.rejects(
        upsertOrganizationCatalogItem(input, actor, { db }),
        (error) =>
            error.code === 'access_forbidden' &&
            error.statusCode === 403
    );
    assert.equal(
        db.read('organizations/org-1/catalogItems/new-item'),
        undefined
    );
    const created = await upsertOrganizationCatalogItem(
        input,
        adminActor,
        { db }
    );
    assert.equal(created.created, true);
    assert.equal(created.item.currency, 'MXN');
});

test('cross-currency workspaces load but publication requires every price override', async () => {
    const db = new MockFirestore();
    seed(db);
    await upsertOrganizationCatalogItem({
        orgId: 'org-1',
        locationId: 'location-1',
        itemId: 'taco',
        name: 'Taco canonical',
        priceMinor: 4000,
        available: true,
        modifiers: [{
            id: 'cheese',
            name: 'Cheese',
            priceMinor: 600,
            available: true,
        }],
    }, adminActor, { db });
    db.write('locations/location-1', {
        ...db.read('locations/location-1'),
        currency: 'USD',
    });

    const workspace = await listCatalogWorkspace({
        orgId: 'org-1',
        locationId: 'location-1',
    }, { db });
    assert.equal(workspace.currency, 'USD');
    assert.equal(workspace.items[0].currency, 'MXN');
    assert.equal(workspace.items[0].currencyOverride.required, true);
    assert.equal(workspace.items[0].currencyOverride.complete, false);
    assert.deepEqual(
        workspace.items[0].currencyOverride.missingModifierIds,
        ['cheese']
    );

    await saveLocationCatalogOverride({
        orgId: 'org-1',
        locationId: 'location-1',
        itemId: 'taco',
        priceMinor: 500,
    }, actor, { db });
    await assert.rejects(
        publishLocationCatalog({
            orgId: 'org-1',
            locationId: 'location-1',
        }, actor, { db }),
        (error) =>
            error.code === 'catalog_currency_override_required' &&
            error.statusCode === 409
    );
    assert.equal(db.read('publicCatalogs/centro-menu'), undefined);

    await saveLocationCatalogOverride({
        orgId: 'org-1',
        locationId: 'location-1',
        itemId: 'taco',
        priceMinor: 500,
        modifiers: [{ id: 'cheese', priceMinor: 75 }],
    }, actor, { db });
    const published = await publishLocationCatalog({
        orgId: 'org-1',
        locationId: 'location-1',
    }, actor, { db });
    assert.equal(published.catalog.currency, 'USD');
    assert.equal(published.catalog.items[0].priceMinor, 500);
    assert.equal(published.catalog.items[0].modifiers[0].priceMinor, 75);
});

test('publishing preserves immutable revisions and stale orders are rejected', async () => {
    const db = new MockFirestore();
    seed(db);
    db.write('locationPrivateSettings/location-1', {
        orgId: 'org-1',
        locationId: 'location-1',
        paymentHandoffs: [{
            provider: 'paypal',
            label: 'PayPal',
            url: 'https://payments.example/private',
            enabled: true,
        }],
    });
    const first = await publishLocationCatalog({
        orgId: 'org-1',
        locationId: 'location-1',
    }, actor, { db });
    assert.deepEqual(first.catalog.fulfillmentMethods, ['dine_in', 'pickup']);
    assert.equal(first.catalog.businessHours.monday[0].start, '09:00');
    assert.deepEqual(first.catalog.paymentHandoffs, [{
        provider: 'paypal',
        label: 'PayPal',
        enabled: true,
    }]);
    assert.doesNotMatch(
        JSON.stringify(db.read('publicCatalogs/centro-menu')),
        /payments\.example/
    );
    const firstRevisionPath =
        `locations/location-1/catalogRevisions/${first.revision}`;
    const firstRevision = db.read(firstRevisionPath);
    const firstRevisionHash = firstRevision.contentHash;
    const firstRevisionItems = structuredClone(firstRevision.items);

    await saveLocationCatalogOverride({
        orgId: 'org-1',
        locationId: 'location-1',
        itemId: 'taco',
        priceMinor: 3200,
        modifiers: [{ id: 'cheese', priceMinor: 800 }],
    }, actor, { db });
    const second = await publishLocationCatalog({
        orgId: 'org-1',
        locationId: 'location-1',
    }, actor, { db });
    assert.notEqual(second.revision, first.revision);
    assert.equal(db.read(firstRevisionPath), firstRevision);
    assert.equal(db.read(firstRevisionPath).contentHash, firstRevisionHash);
    assert.deepEqual(db.read(firstRevisionPath).items, firstRevisionItems);
    assert.equal(
        db.read(`locations/location-1/catalogRevisions/${second.revision}`)
            .items[0].priceMinor,
        3200
    );
    assert.equal(db.read('publicCatalogs/centro-menu').revision, second.revision);

    const command = {
        orgId: 'org-1',
        locationId: 'location-1',
        catalogRevision: first.revision,
        locale: 'es',
        items: [{ productId: 'taco', quantity: 1, modifierIds: [] }],
        fulfillment: { type: 'pickup', requestedAt: '' },
        payment: { method: 'cash', handoffProvider: '' },
    };
    assert.throws(
        () => orderCoreTest.buildOrderSnapshot(
            command,
            db.read('publicCatalogs/centro-menu'),
            db.read('locations/location-1')
        ),
        (error) => error.code === 'catalog_revision_changed'
    );
});

test('order creation applies the item schedule in the location timezone', async () => {
    const db = new MockFirestore();
    seed(db);
    await saveLocationCatalogOverride({
        orgId: 'org-1',
        locationId: 'location-1',
        itemId: 'taco',
        schedule: [{
            days: [1, 2, 3, 4, 5],
            start: '09:00',
            end: '17:00',
        }],
    }, actor, { db });
    const published = await publishLocationCatalog({
        orgId: 'org-1',
        locationId: 'location-1',
    }, actor, { db });
    const catalog = db.read('publicCatalogs/centro-menu');
    const location = db.read('locations/location-1');
    const command = {
        orgId: 'org-1',
        locationId: 'location-1',
        catalogRevision: published.revision,
        locale: 'es',
        items: [{
            productId: 'taco',
            quantity: 1,
            modifierIds: ['cheese'],
        }],
        fulfillment: { type: 'pickup', requestedAt: '' },
        payment: { method: 'cash', handoffProvider: '' },
    };

    const mondayAtTen = new Date('2026-07-27T16:00:00.000Z');
    const snapshot = orderCoreTest.buildOrderSnapshot(
        command,
        catalog,
        location,
        mondayAtTen
    );
    assert.equal(snapshot.items[0].unitPriceMinor, 2500);
    assert.equal(snapshot.items[0].modifiersMinor, 500);

    const saturdayAtTen = new Date('2026-08-01T16:00:00.000Z');
    assert.throws(
        () => orderCoreTest.buildOrderSnapshot(
            command,
            catalog,
            location,
            saturdayAtTen
        ),
        (error) => error.code === 'item_outside_schedule'
    );
});

test('unpublishing removes only the public projection and preserves revisions', async () => {
    const db = new MockFirestore();
    seed(db);
    const published = await publishLocationCatalog({
        orgId: 'org-1',
        locationId: 'location-1',
    }, actor, { db });
    const revisionPath =
        `locations/location-1/catalogRevisions/${published.revision}`;
    assert.ok(db.read(revisionPath));
    await unpublishLocationCatalog({
        orgId: 'org-1',
        locationId: 'location-1',
    }, actor, { db });
    assert.equal(db.read('publicCatalogs/centro-menu'), undefined);
    assert.ok(db.read(revisionPath));
    assert.equal(db.read('locations/location-1').publishState, 'draft');
});
