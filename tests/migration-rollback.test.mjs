import assert from 'node:assert/strict';
import test from 'node:test';
import {
    buildEnterpriseTenancyDryRun,
    parseEnterpriseTenancyDryRunArguments,
} from '../scripts/migrate-enterprise-tenancy-dry-run.mjs';
import {
    applyEnterpriseTenancyMigration,
    parseEnterpriseTenancyApplyArguments,
} from '../scripts/migrate-enterprise-tenancy-apply.mjs';
import {
    parseTenantOrderRoutingArguments,
    setTenantOrderRouting,
} from '../scripts/set-tenant-order-routing.mjs';
import {
    getTenantOrderRouting,
    ORDER_ROUTING_MODES,
    resolveTenantOrderRouting,
} from '../api/_tenantOrderRouting.js';
import { createCanonicalOrderFromChannel } from '../api/_orderCore.js';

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

function fieldValue(data, field) {
    return field.split('.').reduce((result, segment) => result?.[segment], data);
}

class Query {
    constructor(db, path, filters = [], limitCount = null) {
        this.db = db;
        this.path = path;
        this.filters = filters;
        this.limitCount = limitCount;
    }

    where(field, operator, value) {
        assert.equal(operator, '==');
        return new Query(
            this.db,
            this.path,
            [...this.filters, { field, value }],
            this.limitCount
        );
    }

    limit(count) {
        return new Query(this.db, this.path, this.filters, count);
    }

    async get() {
        let rows = this.db.collectionRows(this.path)
            .filter(({ data }) => this.filters.every(
                (filter) => fieldValue(data, filter.field) === filter.value
            ));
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
    doc(id) {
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

    collection(name) {
        return new CollectionRef(this.db, `${this.path}/${name}`);
    }
}

class Transaction {
    constructor(db) {
        this.db = db;
        this.writes = [];
    }

    async get(reference) {
        return reference.get();
    }

    set(reference, data, options = {}) {
        this.writes.push({
            path: reference.path,
            data,
            merge: options.merge === true,
        });
    }

    commit() {
        for (const write of this.writes) {
            const existing = this.db.read(write.path) || {};
            this.db.store.set(
                write.path,
                write.merge ? { ...existing, ...write.data } : { ...write.data }
            );
        }
    }
}

class FakeFirestore {
    constructor() {
        this.store = new Map();
    }

    collection(path) {
        return new CollectionRef(this, path);
    }

    read(path) {
        return this.store.get(path);
    }

    seed(path, data) {
        this.store.set(path, structuredClone(data));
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
        const transaction = new Transaction(this);
        const result = await callback(transaction);
        transaction.commit();
        return result;
    }
}

function migrationInput(overrides = {}) {
    return {
        ownerUid: 'legacy-owner',
        limit: 100,
        organizationName: 'Legacy Bistro Group',
        locationName: 'Legacy Bistro Centro',
        slug: 'legacy-bistro-centro',
        homeRegion: 'nam5',
        country: 'MX',
        timezone: 'America/Mexico_City',
        currency: 'MXN',
        locale: 'es-MX',
        ...overrides,
    };
}

test('enterprise tenancy dry-run is PII-free, additive, and emits a review checksum', async () => {
    const db = new FakeFirestore();
    db.seed('orders/order-1', {
        restaurantId: 'legacy-owner',
        customerName: 'Do Not Print',
        customerPhone: '+525500000000',
        total: 125,
        status: 'pending',
    });
    db.seed('products/product-1', {
        restaurantId: 'legacy-owner',
        name: 'Private recipe',
        price: 125,
    });

    const report = await buildEnterpriseTenancyDryRun(
        migrationInput(),
        { db }
    );
    const owner = report.owners[0];
    const serialized = JSON.stringify(report);

    assert.equal(owner.applyReady, true);
    assert.match(owner.planChecksum, /^[a-f0-9]{64}$/);
    assert.equal(
        owner.confirmation,
        `APPLY_ENTERPRISE_TENANCY:legacy-owner:${owner.planChecksum.slice(0, 12)}`
    );
    assert.equal(owner.collections.orders.backfillCount, 1);
    assert.equal(owner.writesPerformed, 0);
    assert.equal(serialized.includes('Do Not Print'), false);
    assert.equal(serialized.includes('+525500000000'), false);
    assert.equal(db.read('orders/order-1').orgId, undefined);
});

test('confirmed enterprise tenancy apply is resumable, additive, and idempotent', async () => {
    const db = new FakeFirestore();
    db.seed('orders/order-1', {
        restaurantId: 'legacy-owner',
        customerName: 'Preserve Me',
        total: 125,
        status: 'pending',
    });
    db.seed('customers/customer-1', {
        restaurantId: 'legacy-owner',
        phone: '+525500000000',
        totalOrders: 3,
    });
    const beforePaths = [...db.store.keys()].sort();
    const dryRun = await buildEnterpriseTenancyDryRun(
        migrationInput(),
        { db }
    );
    const plan = dryRun.owners[0];
    const applyInput = {
        ...migrationInput(),
        planChecksum: plan.planChecksum,
        confirmation: plan.confirmation,
    };
    const result = await applyEnterpriseTenancyMigration(applyInput, { db });

    assert.equal(result.status, 'completed');
    assert.equal(result.replayed, false);
    assert.equal(db.read('organizations/legacy-owner').status, 'active');
    assert.equal(db.read('locations/legacy-owner').orgId, 'legacy-owner');
    assert.equal(
        db.read('organizations/legacy-owner/members/legacy-owner').role,
        'org_owner'
    );
    assert.equal(
        db.read('locationSlugs/legacy-bistro-centro').locationId,
        'legacy-owner'
    );
    assert.deepEqual(
        {
            orgId: db.read('orders/order-1').orgId,
            locationId: db.read('orders/order-1').locationId,
            schemaVersion: db.read('orders/order-1').schemaVersion,
            customerName: db.read('orders/order-1').customerName,
        },
        {
            orgId: 'legacy-owner',
            locationId: 'legacy-owner',
            schemaVersion: 1,
            customerName: 'Preserve Me',
        }
    );
    assert.ok(beforePaths.every((path) => db.store.has(path)));

    const afterDryRun = await buildEnterpriseTenancyDryRun(
        migrationInput(),
        { db }
    );
    assert.equal(afterDryRun.owners[0].planChecksum, plan.planChecksum);
    const replay = await applyEnterpriseTenancyMigration(applyInput, { db });
    assert.equal(replay.replayed, true);
    assert.equal(replay.writesPerformed, 0);
});

test('migration apply rejects changed plans, conflicts, and missing confirmation', async () => {
    const db = new FakeFirestore();
    db.seed('orders/conflict', {
        restaurantId: 'legacy-owner',
        orgId: 'another-org',
        locationId: 'another-location',
    });
    const dryRun = await buildEnterpriseTenancyDryRun(
        migrationInput(),
        { db }
    );
    assert.equal(dryRun.owners[0].applyReady, false);
    assert.ok(dryRun.owners[0].conflicts.includes('orders_org_scope_conflict'));

    assert.throws(
        () => parseEnterpriseTenancyApplyArguments([
            '--owner=legacy-owner',
            `--plan-checksum=${'a'.repeat(64)}`,
            '--confirm=wrong',
        ]),
        /Explicit confirmation/
    );
    assert.throws(
        () => parseEnterpriseTenancyDryRunArguments(['--apply']),
        /dry-run only/
    );
});

test('tenant order-routing policy defaults canonical and expires fail closed', () => {
    const now = new Date('2026-07-27T12:00:00.000Z');
    assert.equal(
        resolveTenantOrderRouting({}, now).mode,
        ORDER_ROUTING_MODES.CANONICAL
    );
    assert.equal(
        resolveTenantOrderRouting({
            orderRouting: {
                mode: ORDER_ROUTING_MODES.LEGACY_CHANNEL_COMPATIBILITY,
                expiresAt: new Date('2026-07-27T13:00:00.000Z'),
            },
        }, now).mode,
        ORDER_ROUTING_MODES.LEGACY_CHANNEL_COMPATIBILITY
    );
    const expired = resolveTenantOrderRouting({
        orderRouting: {
            mode: ORDER_ROUTING_MODES.LEGACY_CHANNEL_COMPATIBILITY,
            expiresAt: new Date('2026-07-27T11:59:00.000Z'),
        },
    }, now);
    assert.equal(expired.mode, ORDER_ROUTING_MODES.PAUSED);
    assert.equal(expired.expired, true);
    assert.equal(
        resolveTenantOrderRouting({ orderRouting: { mode: 'forged' } }, now).mode,
        ORDER_ROUTING_MODES.PAUSED
    );
});

test('tenant routing changes use optimistic mode checks and immutable audit IDs', async () => {
    const db = new FakeFirestore();
    const now = new Date('2026-07-27T12:00:00.000Z');
    const expiresAt = new Date('2026-07-27T13:00:00.000Z');
    db.seed('organizations/org-a', {
        status: 'active',
        schemaVersion: 1,
    });
    const input = {
        orgId: 'org-a',
        mode: ORDER_ROUTING_MODES.LEGACY_CHANNEL_COMPATIBILITY,
        expectedMode: ORDER_ROUTING_MODES.CANONICAL,
        reason: 'incident-order-core',
        changeId: 'change-20260727-001',
        actorUid: 'platform-admin-1',
        expiresAt,
    };
    const changed = await setTenantOrderRouting(input, { db, now });
    assert.equal(changed.changed, true);
    const policy = await getTenantOrderRouting(db, 'org-a', { now });
    assert.equal(
        policy.mode,
        ORDER_ROUTING_MODES.LEGACY_CHANNEL_COMPATIBILITY
    );
    const auditRows = db.collectionRows('auditEvents');
    assert.equal(auditRows.length, 1);
    assert.equal(auditRows[0].data.type, 'order.routing_changed');

    const replay = await setTenantOrderRouting(input, { db, now });
    assert.equal(replay.replayed, true);
    await assert.rejects(
        setTenantOrderRouting({
            ...input,
            changeId: 'change-20260727-002',
        }, { db, now }),
        /expected canonical/
    );
});

test('channel canonical bridge delegates only a live tenant rollback to compatibility', async () => {
    const db = new FakeFirestore();
    const now = new Date('2026-07-27T12:00:00.000Z');
    db.seed('organizations/org-a', {
        status: 'active',
        orderRouting: {
            mode: ORDER_ROUTING_MODES.LEGACY_CHANNEL_COMPATIBILITY,
            expiresAt: new Date('2026-07-27T13:00:00.000Z'),
        },
    });
    const result = await createCanonicalOrderFromChannel({
        integration: {
            id: 'channel-a',
            routingMode: 'enterprise',
            enterpriseRouting: {
                orgId: 'org-a',
                locationId: 'location-a',
                catalogSlug: 'catalog-a',
                catalogRevision: 'revision-a',
            },
        },
        channel: 'whatsapp',
        idempotencyKey: 'provider-event-a',
    }, { db, now });
    assert.equal(result.handled, false);
    assert.equal(
        result.rollbackMode,
        ORDER_ROUTING_MODES.LEGACY_CHANNEL_COMPATIBILITY
    );

    db.seed('organizations/org-a', {
        status: 'active',
        orderRouting: { mode: ORDER_ROUTING_MODES.PAUSED },
    });
    await assert.rejects(
        createCanonicalOrderFromChannel({
            integration: {
                routingMode: 'enterprise',
                enterpriseRouting: {
                    orgId: 'org-a',
                    locationId: 'location-a',
                    catalogSlug: 'catalog-a',
                    catalogRevision: 'revision-a',
                },
            },
        }, { db, now }),
        (error) =>
            error.code === 'order_routing_paused' &&
            error.statusCode === 503
    );
});

test('routing CLI requires bounded expiry and an exact destructive-looking confirmation', () => {
    const previousNow = Date.now;
    Date.now = () => new Date('2026-07-27T12:00:00.000Z').getTime();
    try {
        const args = parseTenantOrderRoutingArguments([
            '--org=org-a',
            '--mode=legacy_channel_compatibility',
            '--expected-mode=canonical',
            '--reason=incident-order-core',
            '--change-id=change-20260727-001',
            '--actor=platform-admin-1',
            '--expires-at=2026-07-27T13:00:00.000Z',
            '--confirm=SET_ORDER_ROUTING:org-a:legacy_channel_compatibility',
        ]);
        assert.equal(
            args.mode,
            ORDER_ROUTING_MODES.LEGACY_CHANNEL_COMPATIBILITY
        );
        assert.throws(
            () => parseTenantOrderRoutingArguments([
                '--org=org-a',
                '--mode=legacy_channel_compatibility',
                '--expected-mode=canonical',
                '--reason=incident-order-core',
                '--change-id=change-20260727-002',
                '--actor=platform-admin-1',
                '--expires-at=2026-07-29T13:00:00.000Z',
                '--confirm=SET_ORDER_ROUTING:org-a:legacy_channel_compatibility',
            ]),
            /no more than 24 hours/
        );
    } finally {
        Date.now = previousNow;
    }
});
