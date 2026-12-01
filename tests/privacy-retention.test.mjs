import assert from 'node:assert/strict';
import test from 'node:test';
import { applyConfiguredRetentionPolicies } from '../api/_privacyRetention.js';

class Snapshot {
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

function comparable(value) {
    return value?.toDate?.() || value;
}

function queryField(row, field) {
    if (String(field) === '__name__') return row.path.split('/').at(-1);
    return String(field).split('.').reduce(
        (value, segment) => value?.[segment],
        row.data
    );
}

class Query {
    constructor(db, rows, filters = [], order = null, cursor = null, limit = null) {
        this.db = db;
        this.rows = rows;
        this.filters = filters;
        this.order = order;
        this.cursor = cursor;
        this.limitCount = limit;
    }

    where(field, operator, value) {
        return new Query(
            this.db,
            this.rows,
            [...this.filters, { field, operator, value }],
            this.order,
            this.cursor,
            this.limitCount
        );
    }

    orderBy(field, direction = 'asc') {
        return new Query(
            this.db,
            this.rows,
            this.filters,
            { field, direction },
            this.cursor,
            this.limitCount
        );
    }

    startAfter(cursor) {
        return new Query(
            this.db,
            this.rows,
            this.filters,
            this.order,
            cursor,
            this.limitCount
        );
    }

    limit(limit) {
        return new Query(
            this.db,
            this.rows,
            this.filters,
            this.order,
            this.cursor,
            limit
        );
    }

    async get() {
        let rows = this.rows().filter((row) =>
            this.filters.every(({ field, operator, value }) => {
                const actual = comparable(queryField(row, field));
                const expected = comparable(value);
                if (operator === '==') return actual === expected;
                if (operator === '<=') return actual <= expected;
                throw new Error(`Unsupported operator ${operator}`);
            })
        );
        if (this.order) {
            rows = [...rows].sort((left, right) => {
                const leftValue = queryField(left, this.order.field);
                const rightValue = queryField(right, this.order.field);
                const compared = String(leftValue).localeCompare(String(rightValue));
                return this.order.direction === 'desc' ? -compared : compared;
            });
            if (this.cursor !== null && this.cursor !== '') {
                rows = rows.filter((row) => {
                    const value = queryField(row, this.order.field);
                    return this.order.direction === 'desc'
                        ? value < this.cursor
                        : value > this.cursor;
                });
            }
        }
        if (this.limitCount !== null) rows = rows.slice(0, this.limitCount);
        return {
            empty: rows.length === 0,
            docs: rows.map(({ path, data }) =>
                new Snapshot(new DocumentRef(this.db, path), data)
            ),
        };
    }
}

class CollectionRef extends Query {
    constructor(db, path) {
        super(db, () => db.collectionRows(path));
        this.path = path;
    }

    doc(id = this.db.nextId(this.path)) {
        return new DocumentRef(this.db, `${this.path}/${id}`);
    }
}

class DocumentRef {
    constructor(db, path) {
        this.db = db;
        this.path = path;
        this.id = path.split('/').at(-1);
    }

    async get() {
        return new Snapshot(this, this.db.read(this.path));
    }

    async set(data, options = {}) {
        this.db.write(this.path, data, options.merge === true);
    }

    async update(data) {
        if (this.db.read(this.path) === undefined) {
            throw new Error('missing document');
        }
        this.db.write(this.path, data, true);
    }

    collection(name) {
        return new CollectionRef(this.db, `${this.path}/${name}`);
    }
}

class WriteCollector {
    constructor(db) {
        this.db = db;
        this.operations = [];
    }

    async get(ref) {
        return ref.get();
    }

    set(ref, data, options = {}) {
        this.operations.push({
            kind: 'set',
            ref,
            data,
            merge: options.merge === true,
        });
    }

    update(ref, data) {
        this.operations.push({ kind: 'set', ref, data, merge: true });
    }

    delete(ref) {
        this.operations.push({ kind: 'delete', ref });
    }

    commit() {
        for (const operation of this.operations) {
            if (operation.kind === 'delete') {
                this.db.store.delete(operation.ref.path);
            } else {
                this.db.write(
                    operation.ref.path,
                    operation.data,
                    operation.merge
                );
            }
        }
    }
}

class FakeFirestore {
    constructor() {
        this.store = new Map();
        this.counters = new Map();
    }

    collection(path) {
        return new CollectionRef(this, path);
    }

    collectionGroup(name) {
        return new Query(this, () =>
            [...this.store.entries()]
                .filter(([path]) => path.split('/').at(-2) === name)
                .map(([path, data]) => ({ path, data }))
        );
    }

    nextId(path) {
        const next = (this.counters.get(path) || 0) + 1;
        this.counters.set(path, next);
        return `auto-${next}`;
    }

    read(path) {
        return this.store.get(path);
    }

    write(path, data, merge = false) {
        const existing = this.store.get(path) || {};
        this.store.set(path, merge ? { ...existing, ...data } : { ...data });
    }

    seed(path, data) {
        this.write(path, data, false);
    }

    collectionRows(path) {
        const prefix = `${path}/`;
        return [...this.store.entries()]
            .filter(([entryPath]) =>
                entryPath.startsWith(prefix) &&
                entryPath.slice(prefix.length).split('/').length === 1
            )
            .map(([entryPath, data]) => ({ path: entryPath, data }));
    }

    batch() {
        const collector = new WriteCollector(this);
        return {
            set: (...args) => collector.set(...args),
            update: (...args) => collector.update(...args),
            delete: (...args) => collector.delete(...args),
            commit: async () => collector.commit(),
        };
    }

    async runTransaction(callback) {
        const collector = new WriteCollector(this);
        const result = await callback(collector);
        collector.commit();
        return result;
    }
}

function seedPolicy(db, overrides = {}) {
    db.seed('organizations/org-a/settings/privacyRetention', {
        orgId: 'org-a',
        enabled: true,
        customerInactivityDays: 30,
        completedReservationDays: 30,
        channelConversationDays: 7,
        legalHold: false,
        mode: 'pseudonymize',
        schemaVersion: 1,
        ...overrides,
    });
}

test('configured retention pseudonymizes bounded records and resumes messages', async () => {
    const db = new FakeFirestore();
    const now = new Date('2026-07-27T12:00:00.000Z');
    const old = new Date('2026-01-01T12:00:00.000Z');
    const recent = new Date('2026-07-26T12:00:00.000Z');
    seedPolicy(db);
    db.seed('customers/customer-old', {
        orgId: 'org-a',
        locationId: 'location-a',
        restaurantId: 'location-a',
        name: 'Private Customer',
        phone: '+525500000000',
        email: 'private@example.com',
        totalOrders: 4,
        totalSpentMinor: 12_500,
        totalSpent: 125,
        currency: 'MXN',
        lastOrderDate: old,
        createdAt: old,
    });
    db.seed('customers/customer-recent', {
        orgId: 'org-a',
        locationId: 'location-a',
        restaurantId: 'location-a',
        name: 'Recent Customer',
        phone: '+525511111111',
        totalOrders: 1,
        totalSpentMinor: 5_000,
        totalSpent: 50,
        currency: 'MXN',
        lastOrderDate: recent,
        createdAt: recent,
    });
    db.seed('reservations/reservation-old', {
        orgId: 'org-a',
        locationId: 'location-a',
        status: 'completed',
        completedAt: old,
        date: '2026-01-01',
        time: '12:00',
        guests: 4,
        customerName: 'Private Reservation',
        customerPhone: '+525522222222',
        notes: 'Allergy note',
    });
    db.seed('channelConversations/conversation-old', {
        orgId: 'org-a',
        locationId: 'location-a',
        status: 'complete',
        completedAt: old,
        lastMessageAt: old,
        customer: { name: 'Private Channel User' },
        orderDetails: { customerPhone: '+525533333333' },
        externalConversationId: '+525533333333',
    });
    for (let index = 1; index <= 3; index += 1) {
        db.seed(
            `channelConversations/conversation-old/messages/message-${index}`,
            {
                content: `private message ${index}`,
                metadata: { phone: '+525533333333' },
            }
        );
    }

    const first = await applyConfiguredRetentionPolicies({
        db,
        now,
        policyLimit: 5,
        scanLimit: 5,
        messageLimit: 2,
        documentIdField: '__name__',
    });
    assert.equal(first.failures, 0);
    assert.equal(first.customers.pseudonymized, 1);
    assert.equal(first.reservations.pseudonymized, 1);
    assert.equal(first.conversations.pseudonymized, 1);
    assert.equal(first.conversations.messagesPseudonymized, 2);

    const customer = db.read('customers/customer-old');
    assert.equal(customer.name, 'Erased customer');
    assert.equal(customer.phone, '');
    assert.equal(customer.email, '');
    assert.equal(customer.totalOrders, 4);
    assert.equal(customer.totalSpentMinor, 12_500);
    assert.equal(customer.currency, 'MXN');
    assert.equal(
        db.read('customers/customer-recent').name,
        'Recent Customer'
    );
    const reservation = db.read('reservations/reservation-old');
    assert.equal(reservation.customerName, 'Retained customer');
    assert.equal(reservation.customerPhone, '');
    assert.equal(reservation.notes, '');
    assert.equal(reservation.guests, 4);
    assert.equal(reservation.date, '2026-01-01');
    assert.equal(
        db.read(
            'channelConversations/conversation-old/messages/message-3'
        ).content,
        'private message 3'
    );

    const second = await applyConfiguredRetentionPolicies({
        db,
        now,
        policyLimit: 5,
        scanLimit: 5,
        messageLimit: 2,
        documentIdField: '__name__',
    });
    assert.equal(second.failures, 0);
    assert.equal(second.conversations.messagesPseudonymized, 1);
    assert.equal(
        db.read(
            'channelConversations/conversation-old/messages/message-3'
        ).content,
        '[retained]'
    );
    assert.equal(
        db.read('channelConversations/conversation-old').externalConversationId,
        'retained'
    );
    assert.equal(
        JSON.stringify(db.collectionRows('auditEvents')).includes(
            '+525533333333'
        ),
        false
    );
});

test('legal holds and disabled policies prevent automatic retention mutations', async () => {
    const db = new FakeFirestore();
    const old = new Date('2026-01-01T12:00:00.000Z');
    seedPolicy(db, { legalHold: true });
    db.seed('customers/customer-held', {
        orgId: 'org-a',
        locationId: 'location-a',
        restaurantId: 'location-a',
        name: 'Held Customer',
        phone: '+525500000000',
        currency: 'MXN',
        totalSpentMinor: 0,
        lastOrderDate: old,
    });
    const held = await applyConfiguredRetentionPolicies({
        db,
        now: new Date('2026-07-27T12:00:00.000Z'),
        documentIdField: '__name__',
    });
    assert.equal(held.legalHoldsSkipped, 1);
    assert.equal(db.read('customers/customer-held').name, 'Held Customer');

    db.seed('organizations/org-a/settings/privacyRetention', {
        ...db.read('organizations/org-a/settings/privacyRetention'),
        enabled: false,
        legalHold: false,
    });
    const disabled = await applyConfiguredRetentionPolicies({
        db,
        now: new Date('2026-07-27T12:00:00.000Z'),
        documentIdField: '__name__',
    });
    assert.equal(disabled.policiesScanned, 0);
    assert.equal(db.read('customers/customer-held').name, 'Held Customer');
});
