import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
    KdsCoreError,
    listKdsWorkspace,
    mutateKdsTicket,
    upsertKitchenStation,
} from '../api/_kdsCore.js';
import { handleEnterpriseError } from '../api/_enterpriseApi.js';

class Snapshot {
    constructor(ref, data) {
        this.id = ref.id;
        this.ref = ref;
        this.exists = data !== undefined;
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

class Query {
    constructor(collection, filters = [], maximum = Infinity) {
        this.collection = collection;
        this.filters = filters;
        this.maximum = maximum;
    }
    where(field, operator, value) {
        return new Query(
            this.collection,
            [...this.filters, { field, operator, value }],
            this.maximum
        );
    }
    limit(maximum) {
        return new Query(this.collection, this.filters, maximum);
    }
    async get() {
        const rows = this.collection.db.rows(this.collection.path)
            .filter(({ data }) => this.filters.every(
                ({ field, operator, value }) =>
                    operator === '==' && data?.[field] === value
            ))
            .slice(0, this.maximum);
        return {
            docs: rows.map(({ path, data }) =>
                new Snapshot(new DocumentRef(this.collection.db, path), data)
            ),
        };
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
    where(field, operator, value) {
        return new Query(this, [{ field, operator, value }]);
    }
    limit(maximum) {
        return new Query(this, [], maximum);
    }
}

class MockDb {
    constructor() {
        this.store = new Map();
        this.counter = 0;
    }
    collection(path) {
        return new CollectionRef(this, path);
    }
    nextId(prefix) {
        this.counter += 1;
        return `${prefix.split('/').at(-1)}-${this.counter}`;
    }
    read(path) {
        return this.store.get(path);
    }
    write(path, data, merge = false) {
        this.store.set(path, merge
            ? { ...(this.store.get(path) || {}), ...data }
            : { ...data });
    }
    rows(collection) {
        const prefix = `${collection}/`;
        return [...this.store.entries()]
            .filter(([path]) =>
                path.startsWith(prefix) &&
                path.slice(prefix.length).split('/').length === 1
            )
            .map(([path, data]) => ({ path, data }));
    }
    async runTransaction(run) {
        const writes = [];
        const transaction = {
            get: (target) => target instanceof Query
                ? target.get()
                : Promise.resolve(new Snapshot(target, this.read(target.path))),
            set: (ref, data, options = {}) =>
                writes.push({ ref, data, merge: Boolean(options.merge) }),
            update: (ref, data) => writes.push({ ref, data, merge: true }),
            create: (ref, data) => {
                if (this.read(ref.path) || writes.some((write) => write.ref.path === ref.path)) {
                    throw new Error(`duplicate ${ref.path}`);
                }
                writes.push({ ref, data, merge: false });
            },
        };
        const result = await run(transaction);
        writes.forEach(({ ref, data, merge }) => this.write(ref.path, data, merge));
        return result;
    }
}

function seed() {
    const db = new MockDb();
    db.write('locations/location-1', {
        orgId: 'org-1',
        timezone: 'America/Mexico_City',
    });
    db.write('products/grill-product', {
        orgId: 'org-1',
        locationId: 'location-1',
        categoryId: 'mains',
    });
    db.write('orders/order-1', {
        orgId: 'org-1',
        locationId: 'location-1',
        status: 'accepted',
        createdAt: new Date('2026-07-26T10:00:00.000Z'),
        items: [
            { productId: 'grill-product', name: 'Burger', quantity: 1 },
            { productId: 'unknown-product', name: 'Water', quantity: 1 },
        ],
    });
    return db;
}

const manager = { uid: 'manager-1', role: 'location_manager' };
const kitchen = { uid: 'cook-1', role: 'kitchen' };
const now = new Date('2026-07-26T10:25:00.000Z');

test('station routing is tenant scoped and SLA state is deterministic', async () => {
    const db = seed();
    await upsertKitchenStation({
        orgId: 'org-1',
        locationId: 'location-1',
        name: 'Expo',
        code: 'expo',
        isDefault: true,
        routing: { productIds: [], categoryIds: [] },
        sla: { warningMinutes: 10, criticalMinutes: 20 },
        idempotencyKey: 'station-expo-0001',
    }, manager, { db, now });
    const grill = await upsertKitchenStation({
        orgId: 'org-1',
        locationId: 'location-1',
        name: 'Grill',
        code: 'grill',
        routing: { productIds: ['grill-product'], categoryIds: [] },
        sla: { warningMinutes: 8, criticalMinutes: 15 },
        idempotencyKey: 'station-grill-0001',
    }, manager, { db, now });
    const workspace = await listKdsWorkspace({
        orgId: 'org-1',
        locationId: 'location-1',
    }, { db, now });
    assert.equal(workspace.tickets[0].items[0].stationId, grill.station.id);
    assert.equal(
        workspace.tickets[0].items[1].stationId,
        workspace.stations.find((station) => station.isDefault).id
    );
    assert.equal(workspace.tickets[0].sla.state, 'breached');
    await assert.rejects(
        listKdsWorkspace({ orgId: 'org-2', locationId: 'location-1' }, { db, now }),
        (error) => error.code === 'location_not_found'
    );
    await assert.rejects(
        upsertKitchenStation({
            orgId: 'org-1',
            locationId: 'location-1',
            name: 'Unauthorized',
            code: 'unauthorized',
            routing: { productIds: [], categoryIds: [] },
            sla: { warningMinutes: 10, criticalMinutes: 20 },
            idempotencyKey: 'station-denied-0001',
        }, kitchen, { db, now }),
        (error) => error.code === 'manager_override_required'
    );
});

test('item transitions and offline replay are exactly-once', async () => {
    const db = seed();
    const workspace = await listKdsWorkspace({
        orgId: 'org-1',
        locationId: 'location-1',
    }, { db, now });
    const itemId = workspace.tickets[0].items[0].id;
    const command = {
        orgId: 'org-1',
        locationId: 'location-1',
        orderId: 'order-1',
        action: 'item_transition',
        itemId,
        status: 'preparing',
        idempotencyKey: 'offline-replay-0001',
    };
    const first = await mutateKdsTicket(command, kitchen, { db, now });
    const replay = await mutateKdsTicket(command, kitchen, { db, now });
    assert.equal(first.replayed, false);
    assert.equal(replay.replayed, true);
    assert.equal(replay.ticket.items[0].status, 'preparing');
    assert.equal(db.rows('kdsEvents').length, 1);
    assert.equal(db.rows('kdsMutationReceipts').length, 1);
});

test('ticket recall and manager override are audited and role protected', async () => {
    const db = seed();
    db.write('orders/order-1', {
        ...db.read('orders/order-1'),
        status: 'ready',
    });
    const workspace = await listKdsWorkspace({
        orgId: 'org-1',
        locationId: 'location-1',
    }, { db, now });
    const itemId = workspace.tickets[0].items[0].id;
    const recalled = await mutateKdsTicket({
        orgId: 'org-1',
        locationId: 'location-1',
        orderId: 'order-1',
        action: 'ticket_recall',
        reason: 'Quality recheck',
        idempotencyKey: 'ticket-recall-0001',
    }, manager, { db, now });
    assert.equal(recalled.ticket.items[0].status, 'recalled');
    await assert.rejects(
        mutateKdsTicket({
            orgId: 'org-1',
            locationId: 'location-1',
            orderId: 'order-1',
            action: 'manager_override',
            itemId,
            status: 'ready',
            reason: 'Cook cannot override',
            idempotencyKey: 'override-denied-0001',
        }, kitchen, { db, now }),
        (error) => error.code === 'manager_override_required'
    );
    const overridden = await mutateKdsTicket({
        orgId: 'org-1',
        locationId: 'location-1',
        orderId: 'order-1',
        action: 'manager_override',
        itemId,
        status: 'ready',
        reason: 'Manager quality approval',
        idempotencyKey: 'override-manager-0001',
    }, manager, { db, now });
    assert.equal(overridden.ticket.items[0].status, 'ready');
    assert.equal(db.rows('kdsEvents').length, 2);
});

test('KDS errors use safe API error mapping and UI never writes Firestore directly', async () => {
    const response = {
        statusCode: 0,
        headers: {},
        status(value) {
            this.statusCode = value;
            return this;
        },
        setHeader(name, value) {
            this.headers[name] = value;
        },
        end(body) {
            this.body = body;
        },
    };
    handleEnterpriseError(
        response,
        new KdsCoreError(409, 'invalid_kds_item_transition', 'Safe conflict'),
        'request-kds-1'
    );
    assert.equal(response.statusCode, 409);
    assert.equal(JSON.parse(response.body).code, 'invalid_kds_item_transition');

    const [page, client, queue, rules, endpoint] = await Promise.all([
        readFile(new URL('../src/pages/KitchenDisplayPage.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../src/services/enterpriseApi.ts', import.meta.url), 'utf8'),
        readFile(new URL('../src/services/kdsOfflineQueue.ts', import.meta.url), 'utf8'),
        readFile(new URL('../firestore.rules', import.meta.url), 'utf8'),
        readFile(new URL('../api/v1/kds/mutations.js', import.meta.url), 'utf8'),
    ]);
    assert.doesNotMatch(page, /firebase\/firestore|updateDoc|setDoc/);
    assert.match(client, /export async function getKdsWorkspace/);
    assert.match(client, /export async function mutateKdsTicket/);
    assert.match(queue, /idempotencyKey/);
    assert.match(queue, /window\.addEventListener|localStorage/);
    assert.match(endpoint, /'kitchen'/);
    for (const collection of [
        'kitchenStations',
        'kdsMutationReceipts',
        'kdsEvents',
    ]) {
        assert.match(
            rules,
            new RegExp(`match /${collection}/\\{[^}]+\\} \\{[\\s\\S]*?allow read, write: if false;`)
        );
    }
});
