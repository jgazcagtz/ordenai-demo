import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
    readLocationPaymentHandoffs,
    saveLocationPaymentHandoffs,
} from '../api/_locationSettingsCore.js';

class Snapshot {
    constructor(ref, data) {
        this.id = ref.id;
        this.exists = data !== undefined;
        this.ref = ref;
        this.value = data;
    }

    data() {
        return this.value;
    }
}

class DocumentRef {
    constructor(db, path) {
        this.db = db;
        this.path = path;
        this.id = path.split('/').at(-1);
    }

    get() {
        return Promise.resolve(new Snapshot(this, this.db.read(this.path)));
    }
}

class CollectionRef {
    constructor(db, path) {
        this.db = db;
        this.path = path;
    }

    doc(id = this.db.nextId(this.path)) {
        return new DocumentRef(this.db, `${this.path}/${id}`);
    }
}

class MockFirestore {
    constructor() {
        this.store = new Map();
        this.counter = 0;
    }

    collection(name) {
        return new CollectionRef(this, name);
    }

    nextId(prefix) {
        this.counter += 1;
        return `${prefix.split('/').at(-1)}-${this.counter}`;
    }

    read(path) {
        return this.store.get(path);
    }

    write(path, value, merge = false) {
        const current = this.store.get(path) || {};
        this.store.set(path, merge ? { ...current, ...value } : { ...value });
    }

    runTransaction(callback) {
        return callback({
            get: (ref) => ref.get(),
            set: (ref, data, options = {}) =>
                this.write(ref.path, data, Boolean(options.merge)),
            update: (ref, data) => this.write(ref.path, data, true),
        });
    }
}

function seed(db) {
    db.write('organizations/org-1', {
        name: 'Scoped Group',
        status: 'active',
    });
    db.write('locations/location-1', {
        orgId: 'org-1',
        slug: 'scoped-menu',
    });
    db.write('publicCatalogs/scoped-menu', {
        orgId: 'org-1',
        locationId: 'location-1',
        published: true,
        revision: 'v1',
        paymentHandoffs: [{
            provider: 'forged',
            label: 'Forged',
            enabled: true,
        }],
    });
}

test('canonical payment writer keeps URLs private, syncs metadata, and audits', async () => {
    const db = new MockFirestore();
    seed(db);
    const result = await saveLocationPaymentHandoffs({
        orgId: 'org-1',
        locationId: 'location-1',
        paymentHandoffs: [{
            provider: 'paypal',
            label: 'PayPal',
            url: 'https://payments.example/pay/restaurant',
            enabled: true,
        }],
    }, {
        uid: 'manager-1',
        role: 'location_manager',
    }, { db });

    assert.equal(result.saved, true);
    assert.equal(result.publicMetadataSynchronized, true);
    assert.equal(
        db.read('locationPrivateSettings/location-1').paymentHandoffs[0].url,
        'https://payments.example/pay/restaurant'
    );
    assert.deepEqual(
        db.read('publicCatalogs/scoped-menu').paymentHandoffs,
        [{ provider: 'paypal', label: 'PayPal', enabled: true }]
    );
    const audit = [...db.store.entries()]
        .find(([path]) => path.startsWith('auditEvents/'))?.[1];
    assert.equal(audit.type, 'location.payment_handoffs_updated');
    assert.doesNotMatch(JSON.stringify(audit), /payments\.example/);

    const settings = await readLocationPaymentHandoffs({
        orgId: 'org-1',
        locationId: 'location-1',
    }, { db });
    assert.equal(settings.paymentHandoffs[0].provider, 'paypal');
});

test('payment writer rejects insecure URLs, duplicate providers, and weak roles', async () => {
    for (const paymentHandoffs of [
        [{
            provider: 'paypal',
            label: 'PayPal',
            url: 'http://payments.example/insecure',
            enabled: true,
        }],
        [{
            provider: 'paypal',
            label: 'PayPal',
            url: 'https://payments.example/one',
            enabled: true,
        }, {
            provider: 'paypal',
            label: 'Duplicate',
            url: 'https://payments.example/two',
            enabled: true,
        }],
    ]) {
        const db = new MockFirestore();
        seed(db);
        await assert.rejects(
            saveLocationPaymentHandoffs({
                orgId: 'org-1',
                locationId: 'location-1',
                paymentHandoffs,
            }, {
                uid: 'manager-1',
                role: 'location_manager',
            }, { db }),
            (error) =>
                error.code === 'invalid_location_settings' &&
                error.statusCode === 400
        );
        assert.equal(
            db.read('locationPrivateSettings/location-1'),
            undefined
        );
    }

    const db = new MockFirestore();
    seed(db);
    await assert.rejects(
        saveLocationPaymentHandoffs({
            orgId: 'org-1',
            locationId: 'location-1',
            paymentHandoffs: [],
        }, {
            uid: 'cashier-1',
            role: 'cashier',
        }, { db }),
        (error) =>
            error.code === 'access_forbidden' &&
            error.statusCode === 403
    );
});

test('payment writer fails closed on cross-tenant private or public records', async () => {
    for (const [path, value] of [
        ['locationPrivateSettings/location-1', {
            orgId: 'other-org',
            locationId: 'location-1',
            paymentHandoffs: [],
        }],
        ['publicCatalogs/scoped-menu', {
            orgId: 'other-org',
            locationId: 'location-1',
            published: true,
        }],
    ]) {
        const db = new MockFirestore();
        seed(db);
        db.write(path, value);
        await assert.rejects(
            saveLocationPaymentHandoffs({
                orgId: 'org-1',
                locationId: 'location-1',
                paymentHandoffs: [],
            }, {
                uid: 'admin-1',
                role: 'org_admin',
            }, { db }),
            (error) =>
                error.code === 'location_settings_conflict' &&
                error.statusCode === 409
        );
    }
});

test('payment settings endpoint is authenticated, scoped, and server-owned', async () => {
    const endpoint = await readFile(
        new URL(
            '../api/v1/location-settings/payment-handoffs.js',
            import.meta.url
        ),
        'utf8'
    );
    assert.match(endpoint, /methods: \['GET', 'PUT'\]/);
    assert.match(endpoint, /requireEnterpriseActor\(req/);
    assert.match(endpoint, /roles: PAYMENT_SETTINGS_ROLES/);
    assert.match(endpoint, /saveLocationPaymentHandoffs/);
    assert.doesNotMatch(endpoint, /locationPrivateSettings.*(?:setDoc|updateDoc)/);
});
