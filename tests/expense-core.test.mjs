import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
    createExpense,
    listExpenses,
    updateExpenseRecord,
    voidExpenseRecord,
} from '../api/_expenseCore.js';
import {
    __clearTestAdmin,
    __setTestAdminAuth,
    __setTestAdminDb,
} from '../api/_firebaseAdmin.js';
import expenseHandler from '../api/v1/expenses.js';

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

class MockQuery {
    constructor(collectionRef, filters = [], order = null, limitCount = null) {
        this.collectionRef = collectionRef;
        this.filters = filters;
        this.order = order;
        this.limitCount = limitCount;
    }

    where(field, operator, value) {
        return new MockQuery(
            this.collectionRef,
            [...this.filters, { field, operator, value }],
            this.order,
            this.limitCount
        );
    }

    orderBy(field, direction = 'asc') {
        return new MockQuery(
            this.collectionRef,
            this.filters,
            { field, direction },
            this.limitCount
        );
    }

    limit(count) {
        return new MockQuery(
            this.collectionRef,
            this.filters,
            this.order,
            count
        );
    }

    async get() {
        let rows = this.collectionRef.db.collectionRows(this.collectionRef.path);
        rows = rows.filter(({ data }) => this.filters.every(
            ({ field, operator, value }) => {
                if (operator === '==') return data?.[field] === value;
                if (operator === '>=') return data?.[field] >= value;
                if (operator === '<=') return data?.[field] <= value;
                throw new Error(`Unsupported mock operator: ${operator}`);
            }
        ));
        if (this.order) {
            const multiplier = this.order.direction === 'desc' ? -1 : 1;
            rows.sort((left, right) =>
                String(left.data?.[this.order.field] || '').localeCompare(
                    String(right.data?.[this.order.field] || '')
                ) * multiplier
            );
        }
        if (this.limitCount !== null) rows = rows.slice(0, this.limitCount);
        return {
            size: rows.length,
            empty: rows.length === 0,
            docs: rows.map((row) => new MockSnapshot(
                new MockDocumentRef(this.collectionRef.db, row.path),
                row.data
            )),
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
        const next = (this.counters.get(collectionPath) || 0) + 1;
        this.counters.set(collectionPath, next);
        return `${collectionPath.split('/').at(-1)}-${next}`;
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
        const writes = [];
        const transaction = {
            get: async (target) => target instanceof MockQuery
                ? target.get()
                : new MockSnapshot(target, this.read(target.path)),
            create: (ref, data) => {
                if (
                    this.read(ref.path) !== undefined ||
                    writes.some((write) => write.path === ref.path)
                ) {
                    throw new Error(`Document already exists: ${ref.path}`);
                }
                writes.push({ path: ref.path, data, merge: false });
            },
            set: (ref, data, options = {}) => {
                writes.push({
                    path: ref.path,
                    data,
                    merge: Boolean(options.merge),
                });
            },
            update: (ref, data) => {
                writes.push({ path: ref.path, data, merge: true });
            },
        };
        const result = await callback(transaction);
        for (const write of writes) {
            this.write(write.path, write.data, write.merge);
        }
        return result;
    }
}

function seedTenant(db, role = 'location_manager') {
    db.write('organizations/org-a', {
        pilotStatus: 'active',
    });
    db.write('locations/loc-a', {
        orgId: 'org-a',
        currency: 'MXN',
        timezone: 'America/Mexico_City',
    });
    db.write('locations/loc-b', {
        orgId: 'org-b',
        currency: 'USD',
        timezone: 'America/New_York',
    });
    db.write('organizations/org-a/members/manager-a', {
        orgId: 'org-a',
        role,
        status: 'active',
        locationIds: ['loc-a'],
    });
}

function createCommand(overrides = {}) {
    return {
        orgId: 'org-a',
        locationId: 'loc-a',
        category: 'ingredients',
        amountMinor: 12_345,
        currency: 'MXN',
        description: 'Weekly produce',
        date: '2026-07-26',
        recurring: false,
        idempotencyKey: 'expense-create-0001',
        ...overrides,
    };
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

test('expense creation is scoped, minor-unit-only, and idempotent', async () => {
    const db = new MockFirestore();
    seedTenant(db);
    const actor = { uid: 'manager-a', role: 'location_manager' };
    const first = await createExpense(createCommand(), actor, { db });
    const replay = await createExpense(createCommand(), actor, { db });

    assert.equal(first.created, true);
    assert.equal(replay.created, false);
    assert.equal(replay.replayed, true);
    assert.equal(first.expense.amountMinor, 12_345);
    assert.equal(first.expense.amount, 123.45);
    assert.equal(first.expense.currency, 'MXN');
    assert.equal(db.collectionRows('expenses').length, 1);
    assert.equal(db.collectionRows('expenseIdempotency').length, 1);
    assert.equal(db.collectionRows('auditEvents').length, 1);

    await assert.rejects(
        createExpense(createCommand({ amountMinor: 12_346 }), actor, { db }),
        (error) => error.code === 'idempotency_conflict'
    );
    await assert.rejects(
        createExpense(createCommand({
            idempotencyKey: 'expense-create-0002',
            amountMinor: 12.34,
        }), actor, { db }),
        (error) => error.code === 'invalid_expense_amount'
    );
    await assert.rejects(
        createExpense(createCommand({
            idempotencyKey: 'expense-create-0003',
            currency: 'USD',
        }), actor, { db }),
        (error) => error.code === 'expense_currency_mismatch'
    );
});

test('expense serialization respects zero- and three-decimal currencies', async () => {
    const db = new MockFirestore();
    seedTenant(db);
    db.write('locations/loc-jp', {
        orgId: 'org-a',
        currency: 'JPY',
        timezone: 'Asia/Tokyo',
    });
    db.write('locations/loc-kw', {
        orgId: 'org-a',
        currency: 'KWD',
        timezone: 'Asia/Kuwait',
    });
    const actor = { uid: 'manager-a', role: 'location_manager' };
    const yen = await createExpense(createCommand({
        locationId: 'loc-jp',
        amountMinor: 1_234,
        currency: 'JPY',
        idempotencyKey: 'expense-create-jpy',
    }), actor, { db });
    const dinar = await createExpense(createCommand({
        locationId: 'loc-kw',
        amountMinor: 1_234,
        currency: 'KWD',
        idempotencyKey: 'expense-create-kwd',
    }), actor, { db });
    assert.equal(yen.expense.amount, 1_234);
    assert.equal(dinar.expense.amount, 1.234);
});

test('expense updates preserve tenant/currency and delete is an audited soft void', async () => {
    const db = new MockFirestore();
    seedTenant(db);
    const actor = { uid: 'manager-a', role: 'location_manager' };
    const created = await createExpense(createCommand(), actor, { db });
    const expenseId = created.expense.id;
    const updated = await updateExpenseRecord({
        expenseId,
        orgId: 'org-a',
        locationId: 'loc-a',
        amountMinor: 20_000,
        description: 'Produce and dairy',
    }, actor, { db });
    assert.equal(updated.expense.amountMinor, 20_000);
    assert.equal(updated.expense.orgId, 'org-a');
    assert.equal(updated.expense.locationId, 'loc-a');
    assert.equal(updated.expense.currency, 'MXN');

    await assert.rejects(
        updateExpenseRecord({
            expenseId,
            orgId: 'org-b',
            locationId: 'loc-b',
            amountMinor: 1,
        }, actor, { db }),
        (error) => error.code === 'expense_not_found'
    );
    await assert.rejects(
        updateExpenseRecord({
            expenseId,
            orgId: 'org-a',
            locationId: 'loc-a',
            currency: 'USD',
        }, actor, { db }),
        (error) => error.code === 'expense_currency_immutable'
    );

    const voided = await voidExpenseRecord({
        expenseId,
        orgId: 'org-a',
        locationId: 'loc-a',
        reason: 'Duplicate receipt',
    }, actor, { db });
    const replay = await voidExpenseRecord({
        expenseId,
        orgId: 'org-a',
        locationId: 'loc-a',
    }, actor, { db });
    assert.equal(voided.expense.status, 'voided');
    assert.equal(replay.replayed, true);
    assert.equal(db.collectionRows('expenses').length, 1);
    assert.deepEqual(
        db.collectionRows('auditEvents').map(({ data }) => data.type),
        ['expense.created', 'expense.updated', 'expense.voided']
    );
    await assert.rejects(
        updateExpenseRecord({
            expenseId,
            orgId: 'org-a',
            locationId: 'loc-a',
            amountMinor: 1,
        }, actor, { db }),
        (error) => error.code === 'expense_voided'
    );
});

test('expense listing is bounded to one tenant/location and excludes voids', async () => {
    const db = new MockFirestore();
    seedTenant(db);
    const actor = { uid: 'manager-a', role: 'location_manager' };
    const active = await createExpense(createCommand(), actor, { db });
    const removed = await createExpense(createCommand({
        idempotencyKey: 'expense-create-0004',
        date: '2026-07-25',
    }), actor, { db });
    await voidExpenseRecord({
        expenseId: removed.expense.id,
        orgId: 'org-a',
        locationId: 'loc-a',
    }, actor, { db });
    db.write('expenses/forged-cross-tenant', {
        orgId: 'org-b',
        locationId: 'loc-b',
        amountMinor: 9_999,
        currency: 'USD',
        category: 'other',
        description: 'Other tenant',
        date: '2026-07-26',
        status: 'active',
    });

    const listed = await listExpenses({
        orgId: 'org-a',
        locationId: 'loc-a',
        startDate: '2026-07-01',
        endDate: '2026-07-31',
    }, { db });
    assert.deepEqual(listed.map((expense) => expense.id), [active.expense.id]);
});

test('expense HTTP API denies analysts from mutation before any write', async () => {
    const db = new MockFirestore();
    seedTenant(db, 'analyst');
    __setTestAdminDb(db);
    __setTestAdminAuth({
        async verifyIdToken() {
            return {
                uid: 'manager-a',
                email: 'analyst@example.com',
                email_verified: true,
            };
        },
    });
    const response = mockResponse();
    try {
        await expenseHandler({
            method: 'POST',
            url: '/api/v1/expenses',
            headers: {
                authorization: 'Bearer test-token',
                'x-idempotency-key': 'expense-api-0001',
            },
            body: createCommand({ idempotencyKey: undefined }),
        }, response);
        assert.equal(response.statusCode, 403);
        assert.equal(JSON.parse(response.body).code, 'access_forbidden');
        assert.equal(db.collectionRows('expenses').length, 0);
    } finally {
        __clearTestAdmin();
    }
});

test('expense UI and storage upload clients use authenticated scoped boundaries', async () => {
    const [expenseService, imageService, rules] = await Promise.all([
        readFile(new URL('../src/services/expenses.ts', import.meta.url), 'utf8'),
        readFile(new URL('../src/services/productImages.ts', import.meta.url), 'utf8'),
        readFile(new URL('../storage.rules', import.meta.url), 'utf8'),
    ]);
    assert.doesNotMatch(expenseService, /firebase\/firestore|addDoc|deleteDoc/);
    assert.match(expenseService, /Authorization: `Bearer \$\{token\}`/);
    assert.match(imageService, /organizations\/\$\{orgId\}\/locations\/\$\{locationId\}/);
    assert.match(imageService, /customMetadata/);
    assert.doesNotMatch(rules, /allow read: if true/);
    assert.match(rules, /allow create: if canManageProductImages/);
    assert.match(rules, /allow update: if false/);
});
