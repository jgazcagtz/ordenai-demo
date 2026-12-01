import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
    __test__,
    adjustIngredientInventory,
    createInventoryIngredient,
    createInventoryPurchaseOrder,
    createInventorySupplier,
    finalizeInventoryStockCount,
    listInventoryWorkspace,
    receiveInventoryPurchaseOrder,
    receiveInventory,
    saveInventoryRecipe,
    startInventoryStockCount,
    transitionInventoryPurchaseOrder,
    transferInventory,
} from '../api/_inventoryCore.js';
import {
    __clearTestAdmin,
    __setTestAdminAuth,
    __setTestAdminDb,
} from '../api/_firebaseAdmin.js';
import adjustmentHandler from '../api/v1/inventory/adjustments.js';
import purchaseOrderHandler from '../api/v1/inventory/purchase-orders.js';
import stockCountHandler from '../api/v1/inventory/stock-counts.js';
import transferHandler from '../api/v1/inventory/transfers.js';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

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

    collection(name) {
        return new MockCollectionRef(this.db, `${this.path}/${name}`);
    }
}

class MockQuery {
    constructor(collectionRef, filters = [], limitCount = null) {
        this.collectionRef = collectionRef;
        this.filters = filters;
        this.limitCount = limitCount;
    }

    where(field, operator, value) {
        return new MockQuery(
            this.collectionRef,
            [...this.filters, { field, operator, value }],
            this.limitCount
        );
    }

    limit(count) {
        return new MockQuery(this.collectionRef, this.filters, count);
    }

    async get() {
        let rows = this.collectionRef.db.collectionRows(this.collectionRef.path);
        rows = rows.filter(({ data }) => this.filters.every(
            ({ field, operator, value }) => {
                if (operator === '==') return data?.[field] === value;
                throw new Error(`Unsupported mock operator: ${operator}`);
            }
        ));
        if (this.limitCount !== null) rows = rows.slice(0, this.limitCount);
        return {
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
        const pendingWrites = [];
        const transaction = {
            get: async (target) => target instanceof MockQuery
                ? target.get()
                : new MockSnapshot(target, this.read(target.path)),
            set: (ref, data, options = {}) => {
                pendingWrites.push({
                    path: ref.path,
                    data,
                    merge: Boolean(options.merge),
                });
            },
            create: (ref, data) => {
                if (
                    this.read(ref.path) !== undefined ||
                    pendingWrites.some((write) => write.path === ref.path)
                ) {
                    throw new Error(`Document already exists: ${ref.path}`);
                }
                pendingWrites.push({
                    path: ref.path,
                    data,
                    merge: false,
                });
            },
            update: (ref, data) => {
                pendingWrites.push({ path: ref.path, data, merge: true });
            },
        };
        const result = await callback(transaction);
        for (const write of pendingWrites) {
            this.write(write.path, write.data, write.merge);
        }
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

function seedInventoryTenancy(db) {
    db.write('organizations/org-1', {
        name: 'Orden Group',
        status: 'active',
    }, false);
    for (const [id, currency] of [
        ['location-a', 'MXN'],
        ['location-b', 'MXN'],
        ['location-c', 'MXN'],
        ['location-us', 'USD'],
    ]) {
        db.write(`locations/${id}`, {
            orgId: 'org-1',
            name: id,
            currency,
            timezone: 'America/Mexico_City',
        }, false);
    }
    db.write('products/dish-1', {
        orgId: 'org-1',
        locationId: 'location-a',
        restaurantId: 'location-a',
        name: 'House salsa',
    }, false);
}

async function seedIngredientAndSupplier(db) {
    const actor = { uid: 'manager-1' };
    const ingredientResult = await createInventoryIngredient({
        orgId: 'org-1',
        locationId: 'location-a',
        name: 'Roma tomato',
        sku: 'TOMATO-ROMA',
        canonicalUnit: 'g',
        reorderPointScaled: 200_000,
        reorderQuantityScaled: 1_000_000,
        idempotencyKey: 'ingredient-create-0001',
    }, actor, { db });
    const supplierResult = await createInventorySupplier({
        orgId: 'org-1',
        locationId: 'location-a',
        name: 'Central Produce',
        currency: 'MXN',
        leadTimeDays: 2,
        idempotencyKey: 'supplier-create-0001',
    }, actor, { db });
    return {
        actor,
        ingredient: ingredientResult.ingredient,
        supplier: supplierResult.supplier,
    };
}

test('canonical ingredients and recipe BOMs retain scaled quantities and unit snapshots', async () => {
    const db = new MockFirestore();
    seedInventoryTenancy(db);
    const { actor, ingredient } = await seedIngredientAndSupplier(db);

    assert.equal(ingredient.canonicalUnit, 'g');
    assert.equal(ingredient.quantityScale, 1_000);
    await assert.rejects(
        createInventoryIngredient({
            orgId: 'org-1',
            locationId: 'location-a',
            name: 'Mystery unit',
            canonicalUnit: 'kg',
            idempotencyKey: 'ingredient-create-0002',
        }, actor, { db }),
        (error) => error.code === 'invalid_inventory_unit'
    );

    const saved = await saveInventoryRecipe({
        orgId: 'org-1',
        locationId: 'location-a',
        productId: 'dish-1',
        yieldQuantityScaled: 1_000,
        items: [{
            ingredientId: ingredient.id,
            quantityScaled: 250_000,
        }],
        idempotencyKey: 'recipe-save-0001',
    }, actor, { db });
    assert.equal(saved.recipe.yieldScale, 1_000);
    assert.deepEqual(saved.recipe.items[0], {
        ingredientId: ingredient.id,
        name: 'Roma tomato',
        quantityScaled: 250_000,
        canonicalUnit: 'g',
        quantityScale: 1_000,
    });

    const workspace = await listInventoryWorkspace({
        orgId: 'org-1',
        locationId: 'location-a',
    }, { db });
    assert.equal(workspace.ingredients.length, 1);
    assert.equal(workspace.suppliers.length, 1);
    assert.equal(workspace.recipes.length, 1);
});

test('supplier receiving and waste are idempotent and every stock mutation has a ledger', async () => {
    const db = new MockFirestore();
    seedInventoryTenancy(db);
    const { actor, ingredient, supplier } = await seedIngredientAndSupplier(db);
    const receivingCommand = {
        orgId: 'org-1',
        locationId: 'location-a',
        supplierId: supplier.id,
        currency: 'MXN',
        reference: 'PO-1001',
        items: [{
            ingredientId: ingredient.id,
            quantityScaled: 1_250_000,
            totalCostMinor: 34_500,
        }],
        idempotencyKey: 'receiving-create-0001',
    };

    const first = await receiveInventory(receivingCommand, actor, { db });
    const replay = await receiveInventory(receivingCommand, actor, { db });
    assert.equal(first.replayed, false);
    assert.equal(replay.replayed, true);
    assert.equal(replay.created, false);
    assert.equal(db.collectionRows('inventoryReceivings').length, 1);
    assert.equal(db.collectionRows('inventoryLedger').length, 1);

    const stockId = __test__.stockDocumentId(
        'org-1',
        'location-a',
        ingredient.id
    );
    assert.equal(
        db.read(`inventoryStocks/${stockId}`).quantityScaled,
        1_250_000
    );

    await assert.rejects(
        receiveInventory({
            ...receivingCommand,
            reference: 'PO-CONFLICT',
        }, actor, { db }),
        (error) => error.code === 'idempotency_conflict'
    );
    await assert.rejects(
        adjustIngredientInventory({
            orgId: 'org-1',
            locationId: 'location-a',
            ingredientId: ingredient.id,
            quantityDeltaScaled: 10_000,
            reason: 'waste',
            idempotencyKey: 'waste-adjustment-0001',
        }, actor, { db }),
        (error) => error.code === 'invalid_inventory_adjustment'
    );

    const waste = await adjustIngredientInventory({
        orgId: 'org-1',
        locationId: 'location-a',
        ingredientId: ingredient.id,
        quantityDeltaScaled: -50_000,
        reason: 'waste',
        note: 'Prep trim',
        idempotencyKey: 'waste-adjustment-0002',
    }, actor, { db });
    const wasteReplay = await adjustIngredientInventory({
        orgId: 'org-1',
        locationId: 'location-a',
        ingredientId: ingredient.id,
        quantityDeltaScaled: -50_000,
        reason: 'waste',
        note: 'Prep trim',
        idempotencyKey: 'waste-adjustment-0002',
    }, actor, { db });
    assert.equal(waste.quantityScaled, 1_200_000);
    assert.equal(wasteReplay.replayed, true);
    assert.equal(db.collectionRows('inventoryLedger').length, 2);
    assert.deepEqual(
        db.collectionRows('inventoryLedger')
            .map(({ data }) => data.quantityDeltaScaled)
            .sort((left, right) => left - right),
        [-50_000, 1_250_000]
    );
});

test('location transfer debits and credits atomically and rejects unsafe mismatches', async () => {
    const db = new MockFirestore();
    seedInventoryTenancy(db);
    const { actor, ingredient, supplier } = await seedIngredientAndSupplier(db);
    await receiveInventory({
        orgId: 'org-1',
        locationId: 'location-a',
        supplierId: supplier.id,
        currency: 'MXN',
        items: [{
            ingredientId: ingredient.id,
            quantityScaled: 1_000_000,
            totalCostMinor: 20_000,
        }],
        idempotencyKey: 'receiving-transfer-seed',
    }, actor, { db });

    const command = {
        orgId: 'org-1',
        sourceLocationId: 'location-a',
        destinationLocationId: 'location-b',
        ingredientId: ingredient.id,
        quantityScaled: 300_000,
        note: 'Rebalance prep inventory',
        idempotencyKey: 'location-transfer-0001',
    };
    const transfer = await transferInventory(command, actor, { db });
    const replay = await transferInventory(command, actor, { db });
    assert.equal(transfer.sourceQuantityScaled, 700_000);
    assert.equal(transfer.destinationQuantityScaled, 300_000);
    assert.equal(replay.replayed, true);
    assert.equal(db.collectionRows('inventoryTransfers').length, 1);
    const transferLedgers = db.collectionRows('inventoryLedger')
        .filter(({ data }) => data.transferId === transfer.transferId);
    assert.equal(transferLedgers.length, 2);
    assert.equal(
        transferLedgers.reduce(
            (sum, { data }) => sum + data.quantityDeltaScaled,
            0
        ),
        0
    );

    const sourceStockId = __test__.stockDocumentId(
        'org-1',
        'location-a',
        ingredient.id
    );
    const sourceBeforeFailure =
        db.read(`inventoryStocks/${sourceStockId}`).quantityScaled;
    await assert.rejects(
        transferInventory({
            ...command,
            quantityScaled: 900_000,
            idempotencyKey: 'location-transfer-0002',
        }, actor, { db }),
        (error) => error.code === 'insufficient_inventory'
    );
    assert.equal(
        db.read(`inventoryStocks/${sourceStockId}`).quantityScaled,
        sourceBeforeFailure
    );
    assert.equal(db.collectionRows('inventoryTransfers').length, 1);

    await assert.rejects(
        transferInventory({
            ...command,
            destinationLocationId: 'location-us',
            quantityScaled: 1_000,
            idempotencyKey: 'location-transfer-0003',
        }, actor, { db }),
        (error) => error.code === 'inventory_currency_mismatch'
    );

    const mismatchedStockId = __test__.stockDocumentId(
        'org-1',
        'location-c',
        ingredient.id
    );
    db.write(`inventoryStocks/${mismatchedStockId}`, {
        orgId: 'org-1',
        locationId: 'location-c',
        ingredientId: ingredient.id,
        canonicalUnit: 'ml',
        quantityScale: 1_000,
        currency: 'MXN',
        quantityScaled: 0,
    }, false);
    await assert.rejects(
        transferInventory({
            ...command,
            destinationLocationId: 'location-c',
            quantityScaled: 1_000,
            idempotencyKey: 'location-transfer-0004',
        }, actor, { db }),
        (error) => error.code === 'inventory_unit_mismatch'
    );
});

test('transfer API denies kitchen role before writing either location', async () => {
    const db = new MockFirestore();
    seedInventoryTenancy(db);
    db.write('organizations/org-1/members/kitchen-1', {
        orgId: 'org-1',
        role: 'kitchen',
        status: 'active',
        locationIds: ['location-a', 'location-b'],
    }, false);
    __setTestAdminDb(db);
    __setTestAdminAuth({
        async verifyIdToken() {
            return {
                uid: 'kitchen-1',
                email: 'kitchen@example.com',
                email_verified: true,
            };
        },
    });
    const response = mockResponse();
    try {
        await transferHandler({
            method: 'POST',
            url: '/api/v1/inventory/transfers',
            headers: {
                authorization: 'Bearer test-token',
                'x-idempotency-key': 'location-transfer-api-1',
            },
            body: {
                orgId: 'org-1',
                sourceLocationId: 'location-a',
                destinationLocationId: 'location-b',
                ingredientId: 'ingredient-1',
                quantityScaled: 1_000,
            },
        }, response);
    } finally {
        __clearTestAdmin();
    }
    assert.equal(response.statusCode, 403);
    assert.equal(JSON.parse(response.body).code, 'access_forbidden');
    assert.equal(db.collectionRows('inventoryTransfers').length, 0);
});

test('ingredient adjustment API does not require a legacy product identifier', async () => {
    const db = new MockFirestore();
    seedInventoryTenancy(db);
    const { actor, ingredient, supplier } = await seedIngredientAndSupplier(db);
    await receiveInventory({
        orgId: 'org-1',
        locationId: 'location-a',
        supplierId: supplier.id,
        currency: 'MXN',
        items: [{
            ingredientId: ingredient.id,
            quantityScaled: 50_000,
            totalCostMinor: 1_000,
        }],
        idempotencyKey: 'receiving-adjustment-api-seed',
    }, actor, { db });
    db.write('organizations/org-1/members/kitchen-1', {
        orgId: 'org-1',
        role: 'kitchen',
        status: 'active',
        locationIds: ['location-a'],
    }, false);
    __setTestAdminDb(db);
    __setTestAdminAuth({
        async verifyIdToken() {
            return {
                uid: 'kitchen-1',
                email: 'kitchen@example.com',
                email_verified: true,
            };
        },
    });

    const response = mockResponse();
    try {
        await adjustmentHandler({
            method: 'POST',
            url: '/api/v1/inventory/adjustments',
            headers: {
                authorization: 'Bearer test-token',
                'x-idempotency-key': 'ingredient-adjustment-api-1',
            },
            body: {
                orgId: 'org-1',
                locationId: 'location-a',
                ingredientId: ingredient.id,
                quantityDeltaScaled: -1_000,
                reason: 'waste',
                note: 'Prep trim',
            },
        }, response);
    } finally {
        __clearTestAdmin();
    }

    assert.equal(response.statusCode, 201);
    const stockId = __test__.stockDocumentId(
        'org-1',
        'location-a',
        ingredient.id
    );
    assert.equal(db.read(`inventoryStocks/${stockId}`).quantityScaled, 49_000);
});

test('inventory workflow APIs return bounded client errors for unsupported actions', async () => {
    const db = new MockFirestore();
    seedInventoryTenancy(db);
    db.write('organizations/org-1/members/manager-1', {
        orgId: 'org-1',
        role: 'location_manager',
        status: 'active',
        locationIds: ['location-a'],
    }, false);
    __setTestAdminDb(db);
    __setTestAdminAuth({
        async verifyIdToken() {
            return {
                uid: 'manager-1',
                email: 'manager@example.com',
                email_verified: true,
            };
        },
    });
    const purchaseOrderResponse = mockResponse();
    const stockCountResponse = mockResponse();
    try {
        await purchaseOrderHandler({
            method: 'POST',
            url: '/api/v1/inventory/purchase-orders',
            headers: { authorization: 'Bearer test-token' },
            body: {
                orgId: 'org-1',
                locationId: 'location-a',
                action: 'erase',
            },
        }, purchaseOrderResponse);
        await stockCountHandler({
            method: 'POST',
            url: '/api/v1/inventory/stock-counts',
            headers: { authorization: 'Bearer test-token' },
            body: {
                orgId: 'org-1',
                locationId: 'location-a',
                action: 'erase',
            },
        }, stockCountResponse);
    } finally {
        __clearTestAdmin();
    }
    assert.equal(purchaseOrderResponse.statusCode, 400);
    assert.equal(
        JSON.parse(purchaseOrderResponse.body).code,
        'invalid_purchase_order_action'
    );
    assert.equal(stockCountResponse.statusCode, 400);
    assert.equal(
        JSON.parse(stockCountResponse.body).code,
        'invalid_stock_count_action'
    );
    assert.equal(db.collectionRows('inventoryPurchaseOrders').length, 0);
    assert.equal(db.collectionRows('inventoryStockCounts').length, 0);
});

test('inventory API and responsive UI contracts keep all mutations server-owned', async () => {
    const [
        rules,
        client,
        panel,
        core,
        adjustmentApi,
        transferApi,
        receivingApi,
    ] = await Promise.all([
        read('firestore.rules'),
        read('src/services/enterpriseApi.ts'),
        read('src/components/inventory/InventoryOperationsPanel.tsx'),
        read('api/_inventoryCore.js'),
        read('api/v1/inventory/adjustments.js'),
        read('api/v1/inventory/transfers.js'),
        read('api/v1/inventory/receivings.js'),
    ]);

    for (const collection of [
        'inventoryIngredients',
        'inventorySuppliers',
        'inventoryStocks',
        'inventoryRecipes',
        'inventoryReceivings',
        'inventoryTransfers',
        'inventoryPurchaseOrders',
        'inventoryStockCounts',
        'inventoryIdempotency',
    ]) {
        assert.match(
            rules,
            new RegExp(
                `match /${collection}/\\{[^}]+\\} \\{[\\s\\S]*?allow read, write: if false;`
            )
        );
    }
    assert.match(client, /export async function getInventoryWorkspace/);
    assert.match(client, /export async function receiveInventory/);
    assert.match(client, /export async function adjustIngredientInventory/);
    assert.match(client, /export async function transferInventory/);
    assert.match(panel, /role="tablist"/);
    assert.match(panel, /min-h-11/);
    assert.match(panel, /Transfer atomically/);
    assert.match(panel, /Save recipe BOM/);
    assert.match(panel, /canonicalUnit/);
    assert.match(core, /transaction\.create\(sourceLedgerRef/);
    assert.match(core, /transaction\.create\(destinationLedgerRef/);
    assert.match(core, /db\.runTransaction/);
    assert.match(adjustmentApi, /adjustIngredientInventory/);
    assert.match(receivingApi, /roles: INVENTORY_OPERATORS/);
    assert.match(
        transferApi,
        /locationId: body\.sourceLocationId[\s\S]*?locationId: body\.destinationLocationId/
    );
    assert.match(
        transferApi,
        /const TRANSFER_MANAGERS = \['org_owner', 'org_admin', 'location_manager'\]/
    );
});

test('bounded unit conversions reject incompatible or inexact quantities', () => {
    assert.equal(
        __test__.convertMeasuredQuantityToCanonicalScaled(
            '1.25',
            'kg',
            'g'
        ).quantityScaled,
        1_250_000
    );
    assert.equal(
        __test__.convertMeasuredQuantityToCanonicalScaled(
            '1',
            'l',
            'ml'
        ).quantityScaled,
        1_000_000
    );
    assert.throws(
        () => __test__.convertMeasuredQuantityToCanonicalScaled(
            '1',
            'kg',
            'ml'
        ),
        (error) => error.code === 'invalid_inventory_unit'
    );
    assert.throws(
        () => __test__.convertMeasuredQuantityToCanonicalScaled(
            '0.0001',
            'kg',
            'g'
        ),
        (error) => error.code === 'invalid_inventory_quantity'
    );
});

test('purchase orders preserve supplier snapshots and receive idempotently in partial deliveries', async () => {
    const db = new MockFirestore();
    seedInventoryTenancy(db);
    const { actor, ingredient, supplier } = await seedIngredientAndSupplier(db);
    const created = await createInventoryPurchaseOrder({
        orgId: 'org-1',
        locationId: 'location-a',
        supplierId: supplier.id,
        currency: 'MXN',
        reference: 'PO-2001',
        items: [{
            ingredientId: ingredient.id,
            quantity: '1',
            unit: 'kg',
            estimatedCostMinor: 10_000,
        }],
        idempotencyKey: 'purchase-order-create-0001',
    }, actor, { db });
    assert.equal(created.purchaseOrder.status, 'draft');
    assert.equal(
        created.purchaseOrder.items[0].orderedQuantityScaled,
        1_000_000
    );
    assert.deepEqual(created.purchaseOrder.supplierSnapshot, {
        id: supplier.id,
        name: 'Central Produce',
        currency: 'MXN',
    });
    db.write(`inventorySuppliers/${supplier.id}`, {
        name: 'Renamed Supplier',
        currency: 'USD',
    }, true);

    const submitted = await transitionInventoryPurchaseOrder({
        orgId: 'org-1',
        locationId: 'location-a',
        purchaseOrderId: created.purchaseOrder.id,
        action: 'submit',
        idempotencyKey: 'purchase-order-submit-0001',
    }, actor, { db });
    assert.equal(submitted.purchaseOrder.status, 'submitted');

    const firstCommand = {
        orgId: 'org-1',
        locationId: 'location-a',
        purchaseOrderId: created.purchaseOrder.id,
        items: [{
            ingredientId: ingredient.id,
            quantity: '0.4',
            unit: 'kg',
            totalCostMinor: 4_000,
        }],
        idempotencyKey: ['purchase', 'order', 'receive', '0001'].join('-'),
    };
    const partial = await receiveInventoryPurchaseOrder(
        firstCommand,
        actor,
        { db }
    );
    const replay = await receiveInventoryPurchaseOrder(
        firstCommand,
        actor,
        { db }
    );
    assert.equal(partial.purchaseOrder.status, 'partially_received');
    assert.equal(partial.purchaseOrder.supplierSnapshot.name, 'Central Produce');
    assert.equal(replay.replayed, true);
    assert.equal(db.collectionRows('inventoryLedger').length, 1);

    const completed = await receiveInventoryPurchaseOrder({
        ...firstCommand,
        items: [{
            ingredientId: ingredient.id,
            quantity: '600',
            unit: 'g',
            totalCostMinor: 6_000,
        }],
        idempotencyKey: ['purchase', 'order', 'receive', '0002'].join('-'),
    }, actor, { db });
    assert.equal(completed.purchaseOrder.status, 'received');
    const stockId = __test__.stockDocumentId(
        'org-1',
        'location-a',
        ingredient.id
    );
    const stock = db.read(`inventoryStocks/${stockId}`);
    assert.equal(stock.quantityScaled, 1_000_000);
    assert.equal(stock.inventoryValueMinor, 10_000);
    assert.equal(db.collectionRows('inventoryLedger').length, 2);
    assert.equal(db.collectionRows('inventoryReceivings').length, 2);
});

test('physical stock counts post one idempotent variance ledger and update reorder signals', async () => {
    const db = new MockFirestore();
    seedInventoryTenancy(db);
    const { actor, ingredient, supplier } = await seedIngredientAndSupplier(db);
    await receiveInventory({
        orgId: 'org-1',
        locationId: 'location-a',
        supplierId: supplier.id,
        currency: 'MXN',
        items: [{
            ingredientId: ingredient.id,
            quantityScaled: 300_000,
            totalCostMinor: 3_000,
        }],
        idempotencyKey: 'stock-count-seed-0001',
    }, actor, { db });
    const started = await startInventoryStockCount({
        orgId: 'org-1',
        locationId: 'location-a',
        ingredientIds: [ingredient.id],
        note: 'End of day count',
        idempotencyKey: 'stock-count-start-0001',
    }, actor, { db });
    assert.equal(started.stockCount.status, 'open');
    assert.equal(
        started.stockCount.items[0].expectedQuantityScaled,
        300_000
    );

    const finalizeCommand = {
        orgId: 'org-1',
        locationId: 'location-a',
        countId: started.stockCount.id,
        items: [{
            ingredientId: ingredient.id,
            quantity: '0.15',
            unit: 'kg',
        }],
        idempotencyKey: ['stock', 'count', 'finalize', '0001'].join('-'),
    };
    const completed = await finalizeInventoryStockCount(
        finalizeCommand,
        actor,
        { db }
    );
    const replay = await finalizeInventoryStockCount(
        finalizeCommand,
        actor,
        { db }
    );
    assert.equal(completed.stockCount.status, 'completed');
    assert.equal(
        completed.stockCount.items[0].varianceQuantityScaled,
        -150_000
    );
    assert.equal(replay.replayed, true);
    const countLedgers = db.collectionRows('inventoryLedger')
        .filter(({ data }) => data.stockCountId === started.stockCount.id);
    assert.equal(countLedgers.length, 1);
    assert.equal(countLedgers[0].data.quantityDeltaScaled, -150_000);
    assert.equal(countLedgers[0].data.inventoryValueMinor, 1_500);

    const workspace = await listInventoryWorkspace({
        orgId: 'org-1',
        locationId: 'location-a',
    }, { db });
    assert.equal(workspace.purchaseOrders.length, 0);
    assert.equal(workspace.stockCounts.length, 1);
    assert.equal(workspace.reorderSignals.length, 1);
    assert.equal(workspace.reorderSignals[0].status, 'low_stock');
    assert.equal(workspace.stocks[0].inventoryValueMinor, 1_500);
    assert.equal(
        workspace.stocks[0].averageCostPerCanonicalUnitMinor,
        10
    );
});
