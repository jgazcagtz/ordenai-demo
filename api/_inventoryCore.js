import { createHash } from 'node:crypto';
import { availableDirectQuantityScaled, readDirectStockLots } from './_inventoryLots.js';
import { FieldValue, getAdminDb } from './_firebaseAdmin.js';
import { EnterpriseApiError } from './_enterpriseApi.js';

const SCHEMA_VERSION = 1;
const MAX_QUANTITY_SCALED = 1_000_000_000_000;
const MAX_MONEY_MINOR = 1_000_000_000_000;
const MAX_WORKSPACE_RECORDS = 500;
const RECIPE_YIELD_SCALE = 1_000;
const CANONICAL_UNIT_SCALES = Object.freeze({
    each: 1,
    g: 1_000,
    ml: 1_000,
});
const INVENTORY_UNIT_CONVERSIONS = Object.freeze({
    each: Object.freeze({
        canonicalUnit: 'each',
        sourceScale: 1,
        numerator: 1,
        denominator: 1,
    }),
    g: Object.freeze({
        canonicalUnit: 'g',
        sourceScale: 1_000,
        numerator: 1,
        denominator: 1,
    }),
    kg: Object.freeze({
        canonicalUnit: 'g',
        sourceScale: 1_000,
        numerator: 1_000,
        denominator: 1,
    }),
    mg: Object.freeze({
        canonicalUnit: 'g',
        sourceScale: 1_000,
        numerator: 1,
        denominator: 1_000,
    }),
    ml: Object.freeze({
        canonicalUnit: 'ml',
        sourceScale: 1_000,
        numerator: 1,
        denominator: 1,
    }),
    l: Object.freeze({
        canonicalUnit: 'ml',
        sourceScale: 1_000,
        numerator: 1_000,
        denominator: 1,
    }),
});
const ADJUSTMENT_REASONS = new Set(['waste', 'adjustment', 'count']);
const PURCHASE_ORDER_STATUSES = new Set([
    'draft',
    'submitted',
    'partially_received',
    'received',
    'cancelled',
]);
const STOCK_COUNT_STATUSES = new Set(['open', 'completed', 'cancelled']);

function inventoryError(statusCode, code, message) {
    throw new EnterpriseApiError(statusCode, code, message);
}

function cleanString(value, maxLength, field, { required = false } = {}) {
    const result = typeof value === 'string' ? value.trim() : '';
    if (required && !result) {
        inventoryError(400, 'invalid_inventory_request', `${field} is required`);
    }
    if (result.length > maxLength) {
        inventoryError(
            400,
            'invalid_inventory_request',
            `${field} must be at most ${maxLength} characters`
        );
    }
    return result;
}

function cleanIdentifier(value, field) {
    const result = cleanString(value, 128, field, { required: true });
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(result)) {
        inventoryError(400, 'invalid_inventory_request', `${field} is invalid`);
    }
    return result;
}

function cleanCurrency(value, field = 'currency') {
    const currency = cleanString(value, 3, field, { required: true }).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
        inventoryError(400, 'invalid_inventory_request', `${field} is invalid`);
    }
    return currency;
}

function cleanCanonicalUnit(value) {
    const unit = cleanString(value, 16, 'canonicalUnit', { required: true })
        .toLowerCase();
    if (!Object.hasOwn(CANONICAL_UNIT_SCALES, unit)) {
        inventoryError(
            400,
            'invalid_inventory_unit',
            'canonicalUnit must be one of: each, g, ml'
        );
    }
    return unit;
}

function cleanIdempotencyKey(value) {
    const key = cleanString(value, 128, 'idempotencyKey', { required: true });
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,127}$/.test(key)) {
        inventoryError(
            400,
            'invalid_inventory_request',
            'idempotencyKey is invalid'
        );
    }
    return key;
}

function cleanPositiveInteger(
    value,
    field,
    maximum = MAX_QUANTITY_SCALED
) {
    const result = Number(value);
    if (!Number.isSafeInteger(result) || result < 1 || result > maximum) {
        inventoryError(
            400,
            'invalid_inventory_quantity',
            `${field} must be a positive safe integer`
        );
    }
    return result;
}

function cleanSignedInteger(value, field) {
    const result = Number(value);
    if (
        !Number.isSafeInteger(result) ||
        result === 0 ||
        Math.abs(result) > MAX_QUANTITY_SCALED
    ) {
        inventoryError(
            400,
            'invalid_inventory_quantity',
            `${field} must be a non-zero safe integer`
        );
    }
    return result;
}

function cleanMoneyMinor(value, field) {
    const result = Number(value);
    if (
        !Number.isSafeInteger(result) ||
        result < 0 ||
        result > MAX_MONEY_MINOR
    ) {
        inventoryError(
            400,
            'invalid_inventory_cost',
            `${field} must be a non-negative safe integer`
        );
    }
    return result;
}

function cleanNonNegativeInteger(
    value,
    field,
    maximum = MAX_QUANTITY_SCALED
) {
    const result = Number(value);
    if (!Number.isSafeInteger(result) || result < 0 || result > maximum) {
        inventoryError(
            400,
            'invalid_inventory_quantity',
            `${field} must be a non-negative safe integer`
        );
    }
    return result;
}

function cleanInventoryUnit(value, canonicalUnit, field = 'unit') {
    const unit = cleanString(value, 8, field, { required: true }).toLowerCase();
    const conversion = INVENTORY_UNIT_CONVERSIONS[unit];
    if (!conversion || conversion.canonicalUnit !== canonicalUnit) {
        inventoryError(
            400,
            'invalid_inventory_unit',
            `${field} is not compatible with ${canonicalUnit}`
        );
    }
    return unit;
}

function convertMeasuredQuantityToCanonicalScaled(
    value,
    unit,
    canonicalUnit,
    field = 'quantity'
) {
    const sourceUnit = cleanInventoryUnit(unit, canonicalUnit, `${field}.unit`);
    const conversion = INVENTORY_UNIT_CONVERSIONS[sourceUnit];
    const raw = typeof value === 'string' ? value.trim() : String(value ?? '');
    const fractionDigits = conversion.sourceScale === 1
        ? 0
        : Math.log10(conversion.sourceScale);
    const pattern = fractionDigits === 0
        ? /^\d+$/
        : new RegExp(`^\\d+(?:\\.\\d{1,${fractionDigits}})?$`);
    if (!pattern.test(raw)) {
        inventoryError(
            400,
            'invalid_inventory_quantity',
            `${field} must use at most ${fractionDigits} decimal places`
        );
    }
    const [whole, fraction = ''] = raw.split('.');
    const sourceScaled = Number(whole) * conversion.sourceScale +
        Number(fraction.padEnd(fractionDigits, '0') || 0);
    if (
        !Number.isSafeInteger(sourceScaled) ||
        sourceScaled < 0 ||
        sourceScaled > MAX_QUANTITY_SCALED
    ) {
        inventoryError(
            400,
            'invalid_inventory_quantity',
            `${field} is outside the supported range`
        );
    }
    const numerator = sourceScaled * conversion.numerator;
    if (
        !Number.isSafeInteger(numerator) ||
        numerator > MAX_QUANTITY_SCALED * conversion.denominator ||
        numerator % conversion.denominator !== 0
    ) {
        inventoryError(
            400,
            'invalid_inventory_quantity',
            `${field} cannot be represented exactly in ${canonicalUnit}`
        );
    }
    const quantityScaled = numerator / conversion.denominator;
    if (quantityScaled > MAX_QUANTITY_SCALED) {
        inventoryError(
            400,
            'invalid_inventory_quantity',
            `${field} is outside the supported range`
        );
    }
    return {
        quantityScaled,
        unit: sourceUnit,
        enteredQuantity: raw,
    };
}

function stockCosting(stock, quantityScaled) {
    const inventoryValueMinor = cleanNonNegativeInteger(
        stock?.inventoryValueMinor || 0,
        'stock.inventoryValueMinor',
        MAX_MONEY_MINOR
    );
    const quantityScale = Number(stock?.quantityScale || 0);
    const averageCostPerCanonicalUnitMinor = quantityScaled > 0 &&
        Number.isSafeInteger(quantityScale) &&
        quantityScale > 0
        ? Math.round((inventoryValueMinor * quantityScale) / quantityScaled)
        : 0;
    return {
        inventoryValueMinor,
        averageCostPerCanonicalUnitMinor,
    };
}

function proportionalInventoryValue(
    previousValueMinor,
    previousQuantityScaled,
    quantityScaled
) {
    if (previousQuantityScaled <= 0 || previousValueMinor <= 0) return 0;
    const next = Math.round(
        (previousValueMinor * quantityScaled) / previousQuantityScaled
    );
    if (!Number.isSafeInteger(next) || next < 0 || next > MAX_MONEY_MINOR) {
        inventoryError(
            409,
            'inventory_cost_overflow',
            'Inventory value exceeds the supported range'
        );
    }
    return next;
}

function sha256(value) {
    return createHash('sha256').update(String(value)).digest('hex');
}

function stableResourceId(prefix, value) {
    return `${prefix}_${sha256(value).slice(0, 28)}`;
}

function stockDocumentId(orgId, locationId, ingredientId) {
    return stableResourceId('stock', `${orgId}:${locationId}:${ingredientId}`);
}

function operationDocumentId(kind, orgId, idempotencyKey) {
    return sha256(`${kind}:${orgId}:${idempotencyKey}`);
}

function timestampToIso(value) {
    const date = value?.toDate?.() || (value instanceof Date ? value : null);
    return date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function actorUid(actor) {
    return cleanIdentifier(actor?.uid, 'actorUid');
}

function assertTenantRecord(snapshot, orgId, code, message) {
    if (!snapshot.exists || snapshot.data()?.orgId !== orgId) {
        inventoryError(404, code, message);
    }
    return snapshot.data();
}

function assertLocation(snapshot, orgId, locationId) {
    const location = assertTenantRecord(
        snapshot,
        orgId,
        'inventory_location_not_found',
        'Location not found'
    );
    if (snapshot.id !== locationId) {
        inventoryError(
            409,
            'inventory_location_mismatch',
            'Location scope does not match'
        );
    }
    return {
        ...location,
        currency: cleanCurrency(location.currency || 'USD', 'location.currency'),
    };
}

function assertIngredient(snapshot, orgId, ingredientId) {
    const ingredient = assertTenantRecord(
        snapshot,
        orgId,
        'ingredient_not_found',
        'Ingredient not found'
    );
    if (snapshot.id !== ingredientId || ingredient.active === false) {
        inventoryError(404, 'ingredient_not_found', 'Ingredient not found');
    }
    const canonicalUnit = cleanCanonicalUnit(ingredient.canonicalUnit);
    const quantityScale = Number(ingredient.quantityScale);
    if (quantityScale !== CANONICAL_UNIT_SCALES[canonicalUnit]) {
        inventoryError(
            409,
            'inventory_unit_mismatch',
            'Ingredient quantity scale is invalid'
        );
    }
    return { ...ingredient, canonicalUnit, quantityScale };
}

function assertStockCompatibility(
    stock,
    { orgId, locationId, ingredientId, canonicalUnit, quantityScale, currency }
) {
    if (
        stock.orgId !== orgId ||
        stock.locationId !== locationId ||
        stock.ingredientId !== ingredientId
    ) {
        inventoryError(
            409,
            'inventory_stock_mismatch',
            'Stock record belongs to another inventory scope'
        );
    }
    if (
        stock.canonicalUnit !== canonicalUnit ||
        Number(stock.quantityScale) !== quantityScale
    ) {
        inventoryError(
            409,
            'inventory_unit_mismatch',
            'Stock record uses a different canonical unit'
        );
    }
    if (stock.currency !== currency) {
        inventoryError(
            409,
            'inventory_currency_mismatch',
            'Stock record uses a different currency'
        );
    }
    const quantityScaled = Number(stock.quantityScaled);
    if (
        !Number.isSafeInteger(quantityScaled) ||
        quantityScaled < 0 ||
        quantityScaled > MAX_QUANTITY_SCALED
    ) {
        inventoryError(
            409,
            'inventory_stock_invalid',
            'Stock quantity is invalid'
        );
    }
    return quantityScaled;
}

function newStockRecord({
    orgId,
    locationId,
    ingredientId,
    canonicalUnit,
    quantityScale,
    currency,
    quantityScaled,
    timestamp,
}) {
    return {
        orgId,
        locationId,
        ingredientId,
        canonicalUnit,
        quantityScale,
        currency,
        quantityScaled,
        createdAt: timestamp,
        updatedAt: timestamp,
        schemaVersion: SCHEMA_VERSION,
    };
}

function serializeIngredient(id, data) {
    return {
        id,
        orgId: data.orgId,
        name: data.name || '',
        sku: data.sku || '',
        canonicalUnit: data.canonicalUnit,
        quantityScale: Number(data.quantityScale || 0),
        reorderPointScaled: Number(data.reorderPointScaled || 0),
        reorderQuantityScaled: Number(data.reorderQuantityScaled || 0),
        active: data.active !== false,
        createdAt: timestampToIso(data.createdAt),
        updatedAt: timestampToIso(data.updatedAt),
        schemaVersion: Number(data.schemaVersion || 0),
    };
}

function serializeSupplier(id, data) {
    return {
        id,
        orgId: data.orgId,
        name: data.name || '',
        currency: data.currency || '',
        active: data.active !== false,
        leadTimeDays: Number(data.leadTimeDays || 0),
        createdAt: timestampToIso(data.createdAt),
        updatedAt: timestampToIso(data.updatedAt),
        schemaVersion: Number(data.schemaVersion || 0),
    };
}

function serializeStock(id, data) {
    const quantityScaled = Number(data.quantityScaled || 0);
    const costing = stockCosting(data, quantityScaled);
    return {
        id,
        orgId: data.orgId,
        locationId: data.locationId,
        ingredientId: data.ingredientId,
        canonicalUnit: data.canonicalUnit,
        quantityScale: Number(data.quantityScale || 0),
        currency: data.currency || '',
        quantityScaled,
        ...costing,
        updatedAt: timestampToIso(data.updatedAt),
        schemaVersion: Number(data.schemaVersion || 0),
    };
}

function serializePurchaseOrder(id, data) {
    return {
        id,
        orgId: data.orgId,
        locationId: data.locationId,
        supplierId: data.supplierId,
        supplierSnapshot: {
            id: data.supplierSnapshot?.id || data.supplierId,
            name: data.supplierSnapshot?.name || '',
            currency: data.supplierSnapshot?.currency || data.currency || '',
        },
        currency: data.currency || '',
        status: PURCHASE_ORDER_STATUSES.has(data.status)
            ? data.status
            : 'draft',
        reference: data.reference || '',
        note: data.note || '',
        estimatedTotalMinor: Number(data.estimatedTotalMinor || 0),
        receivedTotalMinor: Number(data.receivedTotalMinor || 0),
        items: Array.isArray(data.items) ? data.items.map((item) => ({
            ingredientId: item.ingredientId,
            name: item.name || '',
            canonicalUnit: item.canonicalUnit,
            quantityScale: Number(item.quantityScale || 0),
            orderedQuantityScaled: Number(item.orderedQuantityScaled || 0),
            receivedQuantityScaled: Number(item.receivedQuantityScaled || 0),
            estimatedCostMinor: Number(item.estimatedCostMinor || 0),
            enteredQuantity: item.enteredQuantity || '',
            enteredUnit: item.enteredUnit || item.canonicalUnit,
        })) : [],
        createdAt: timestampToIso(data.createdAt),
        submittedAt: timestampToIso(data.submittedAt),
        receivedAt: timestampToIso(data.receivedAt),
        cancelledAt: timestampToIso(data.cancelledAt),
        updatedAt: timestampToIso(data.updatedAt),
        schemaVersion: Number(data.schemaVersion || 0),
    };
}

function serializeStockCount(id, data) {
    return {
        id,
        orgId: data.orgId,
        locationId: data.locationId,
        status: STOCK_COUNT_STATUSES.has(data.status) ? data.status : 'open',
        note: data.note || '',
        items: Array.isArray(data.items) ? data.items.map((item) => ({
            ingredientId: item.ingredientId,
            name: item.name || '',
            canonicalUnit: item.canonicalUnit,
            quantityScale: Number(item.quantityScale || 0),
            expectedQuantityScaled: Number(item.expectedQuantityScaled || 0),
            countedQuantityScaled: item.countedQuantityScaled === null ||
                item.countedQuantityScaled === undefined
                ? null
                : Number(item.countedQuantityScaled),
            varianceQuantityScaled: item.varianceQuantityScaled === null ||
                item.varianceQuantityScaled === undefined
                ? null
                : Number(item.varianceQuantityScaled),
            ledgerId: item.ledgerId || '',
        })) : [],
        startedAt: timestampToIso(data.startedAt),
        completedAt: timestampToIso(data.completedAt),
        cancelledAt: timestampToIso(data.cancelledAt),
        updatedAt: timestampToIso(data.updatedAt),
        schemaVersion: Number(data.schemaVersion || 0),
    };
}

function serializeRecipe(id, data) {
    return {
        id,
        orgId: data.orgId,
        locationId: data.locationId,
        productId: data.productId,
        yieldQuantityScaled: Number(data.yieldQuantityScaled || 0),
        yieldScale: Number(data.yieldScale || RECIPE_YIELD_SCALE),
        revision: Number(data.revision || 0),
        items: Array.isArray(data.items) ? data.items.map((item) => ({
            ingredientId: item.ingredientId,
            name: item.name || '',
            quantityScaled: Number(item.quantityScaled || 0),
            canonicalUnit: item.canonicalUnit,
            quantityScale: Number(item.quantityScale || 0),
        })) : [],
        updatedAt: timestampToIso(data.updatedAt),
        schemaVersion: Number(data.schemaVersion || 0),
    };
}

async function runIdempotentInventoryTransaction({
    db,
    kind,
    orgId,
    idempotencyKey,
    payload,
    execute,
}) {
    const operationId = operationDocumentId(kind, orgId, idempotencyKey);
    const payloadHash = sha256(JSON.stringify(payload));
    const receiptRef = db.collection('inventoryIdempotency').doc(operationId);

    return db.runTransaction(async (transaction) => {
        const receiptSnapshot = await transaction.get(receiptRef);
        if (receiptSnapshot.exists) {
            const receipt = receiptSnapshot.data() || {};
            if (receipt.kind !== kind || receipt.payloadHash !== payloadHash) {
                inventoryError(
                    409,
                    'idempotency_conflict',
                    'The idempotency key was used for another inventory operation'
                );
            }
            return {
                ...(receipt.result || {}),
                created: false,
                replayed: true,
                operationId,
            };
        }

        const timestamp = FieldValue.serverTimestamp();
        const result = await execute(transaction, {
            operationId,
            timestamp,
        });
        const storedResult = {
            ...result,
            operationId,
        };
        transaction.set(receiptRef, {
            orgId,
            kind,
            payloadHash,
            result: storedResult,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        return {
            ...storedResult,
            replayed: false,
        };
    });
}

export function normalizeIngredientInput(input) {
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const name = cleanString(input?.name, 160, 'name', { required: true });
    const sku = cleanString(input?.sku, 64, 'sku').toUpperCase();
    const canonicalUnit = cleanCanonicalUnit(input?.canonicalUnit);
    const quantityScale = CANONICAL_UNIT_SCALES[canonicalUnit];
    const reorderPointScaled = cleanNonNegativeInteger(
        input?.reorderPointScaled || 0,
        'reorderPointScaled'
    );
    const reorderQuantityScaled = cleanNonNegativeInteger(
        input?.reorderQuantityScaled || 0,
        'reorderQuantityScaled'
    );
    const idempotencyKey = cleanIdempotencyKey(input?.idempotencyKey);
    return {
        orgId,
        locationId,
        name,
        sku,
        canonicalUnit,
        quantityScale,
        reorderPointScaled,
        reorderQuantityScaled,
        idempotencyKey,
    };
}

export async function createInventoryIngredient(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const command = normalizeIngredientInput(input);
    const uid = actorUid(actor);
    const identity = command.sku || command.name.toLocaleLowerCase('en');
    const ingredientId = stableResourceId(
        'ing',
        `${command.orgId}:${identity}:${command.canonicalUnit}`
    );
    const payload = {
        ...command,
        idempotencyKey: undefined,
        ingredientId,
    };

    return runIdempotentInventoryTransaction({
        db,
        kind: 'ingredient.create',
        orgId: command.orgId,
        idempotencyKey: command.idempotencyKey,
        payload,
        execute: async (transaction, { operationId, timestamp }) => {
            const locationRef = db.collection('locations').doc(command.locationId);
            const ingredientRef = db.collection('inventoryIngredients').doc(
                ingredientId
            );
            const auditRef = db.collection('auditEvents').doc(
                `inventory-${operationId}`
            );
            const [locationSnapshot, ingredientSnapshot] = await Promise.all([
                transaction.get(locationRef),
                transaction.get(ingredientRef),
            ]);
            assertLocation(locationSnapshot, command.orgId, command.locationId);

            if (ingredientSnapshot.exists) {
                const existing = assertIngredient(
                    ingredientSnapshot,
                    command.orgId,
                    ingredientId
                );
                if (
                    existing.name !== command.name ||
                    (existing.sku || '') !== command.sku ||
                    existing.canonicalUnit !== command.canonicalUnit ||
                    existing.quantityScale !== command.quantityScale ||
                    Number(existing.reorderPointScaled || 0) !==
                        command.reorderPointScaled ||
                    Number(existing.reorderQuantityScaled || 0) !==
                        command.reorderQuantityScaled
                ) {
                    inventoryError(
                        409,
                        'ingredient_conflict',
                        'An ingredient with this identity already exists'
                    );
                }
                return {
                    created: false,
                    ingredient: serializeIngredient(ingredientId, existing),
                };
            }

            const ingredient = {
                orgId: command.orgId,
                name: command.name,
                sku: command.sku,
                canonicalUnit: command.canonicalUnit,
                quantityScale: command.quantityScale,
                reorderPointScaled: command.reorderPointScaled,
                reorderQuantityScaled: command.reorderQuantityScaled,
                active: true,
                createdBy: uid,
                createdAt: timestamp,
                updatedAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            };
            transaction.set(ingredientRef, ingredient);
            transaction.create(auditRef, {
                orgId: command.orgId,
                locationId: command.locationId,
                type: 'inventory.ingredient_created',
                ingredientId,
                canonicalUnit: command.canonicalUnit,
                actorUid: uid,
                createdAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            });
            return {
                created: true,
                ingredient: serializeIngredient(ingredientId, ingredient),
            };
        },
    });
}

export function normalizeSupplierInput(input) {
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const name = cleanString(input?.name, 160, 'name', { required: true });
    const currency = cleanCurrency(input?.currency);
    const leadTimeDays = Number(input?.leadTimeDays || 0);
    if (
        !Number.isSafeInteger(leadTimeDays) ||
        leadTimeDays < 0 ||
        leadTimeDays > 365
    ) {
        inventoryError(
            400,
            'invalid_inventory_request',
            'leadTimeDays must be an integer between 0 and 365'
        );
    }
    const idempotencyKey = cleanIdempotencyKey(input?.idempotencyKey);
    return {
        orgId,
        locationId,
        name,
        currency,
        leadTimeDays,
        idempotencyKey,
    };
}

export async function createInventorySupplier(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const command = normalizeSupplierInput(input);
    const uid = actorUid(actor);
    const supplierId = stableResourceId(
        'sup',
        `${command.orgId}:${command.name.toLocaleLowerCase('en')}:${command.currency}`
    );
    const payload = {
        ...command,
        idempotencyKey: undefined,
        supplierId,
    };

    return runIdempotentInventoryTransaction({
        db,
        kind: 'supplier.create',
        orgId: command.orgId,
        idempotencyKey: command.idempotencyKey,
        payload,
        execute: async (transaction, { operationId, timestamp }) => {
            const locationRef = db.collection('locations').doc(command.locationId);
            const supplierRef = db.collection('inventorySuppliers').doc(supplierId);
            const auditRef = db.collection('auditEvents').doc(
                `inventory-${operationId}`
            );
            const [locationSnapshot, supplierSnapshot] = await Promise.all([
                transaction.get(locationRef),
                transaction.get(supplierRef),
            ]);
            const location = assertLocation(
                locationSnapshot,
                command.orgId,
                command.locationId
            );
            if (location.currency !== command.currency) {
                inventoryError(
                    409,
                    'inventory_currency_mismatch',
                    'Supplier currency must match the location currency'
                );
            }
            if (supplierSnapshot.exists) {
                const existing = assertTenantRecord(
                    supplierSnapshot,
                    command.orgId,
                    'supplier_not_found',
                    'Supplier not found'
                );
                if (
                    existing.name !== command.name ||
                    existing.currency !== command.currency ||
                    Number(existing.leadTimeDays || 0) !== command.leadTimeDays
                ) {
                    inventoryError(
                        409,
                        'supplier_conflict',
                        'A supplier with this identity already exists'
                    );
                }
                return {
                    created: false,
                    supplier: serializeSupplier(supplierId, existing),
                };
            }

            const supplier = {
                orgId: command.orgId,
                name: command.name,
                currency: command.currency,
                leadTimeDays: command.leadTimeDays,
                active: true,
                createdBy: uid,
                createdAt: timestamp,
                updatedAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            };
            transaction.set(supplierRef, supplier);
            transaction.create(auditRef, {
                orgId: command.orgId,
                locationId: command.locationId,
                type: 'inventory.supplier_created',
                supplierId,
                currency: command.currency,
                actorUid: uid,
                createdAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            });
            return {
                created: true,
                supplier: serializeSupplier(supplierId, supplier),
            };
        },
    });
}

export function normalizeRecipeInput(input) {
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const productId = cleanIdentifier(input?.productId, 'productId');
    const yieldQuantityScaled = cleanPositiveInteger(
        input?.yieldQuantityScaled,
        'yieldQuantityScaled'
    );
    const idempotencyKey = cleanIdempotencyKey(input?.idempotencyKey);
    if (!Array.isArray(input?.items) || input.items.length < 1 || input.items.length > 50) {
        inventoryError(
            400,
            'invalid_inventory_recipe',
            'Recipe items must contain between 1 and 50 ingredients'
        );
    }
    const seen = new Set();
    const items = input.items.map((item) => {
        const ingredientId = cleanIdentifier(item?.ingredientId, 'ingredientId');
        if (seen.has(ingredientId)) {
            inventoryError(
                400,
                'invalid_inventory_recipe',
                'Recipe ingredients must be unique'
            );
        }
        seen.add(ingredientId);
        return {
            ingredientId,
            quantityScaled: cleanPositiveInteger(
                item?.quantityScaled,
                'items.quantityScaled'
            ),
        };
    });
    return {
        orgId,
        locationId,
        productId,
        yieldQuantityScaled,
        yieldScale: RECIPE_YIELD_SCALE,
        items,
        idempotencyKey,
    };
}

export async function saveInventoryRecipe(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const command = normalizeRecipeInput(input);
    const uid = actorUid(actor);
    const recipeId = stableResourceId(
        'recipe',
        `${command.orgId}:${command.locationId}:${command.productId}`
    );
    const payload = {
        ...command,
        idempotencyKey: undefined,
        recipeId,
    };

    return runIdempotentInventoryTransaction({
        db,
        kind: 'recipe.save',
        orgId: command.orgId,
        idempotencyKey: command.idempotencyKey,
        payload,
        execute: async (transaction, { operationId, timestamp }) => {
            const locationRef = db.collection('locations').doc(command.locationId);
            const productRef = db.collection('products').doc(command.productId);
            const recipeRef = db.collection('inventoryRecipes').doc(recipeId);
            const ingredientRefs = command.items.map((item) =>
                db.collection('inventoryIngredients').doc(item.ingredientId)
            );
            const auditRef = db.collection('auditEvents').doc(
                `inventory-${operationId}`
            );
            const [
                locationSnapshot,
                productSnapshot,
                recipeSnapshot,
                ...ingredientSnapshots
            ] = await Promise.all([
                transaction.get(locationRef),
                transaction.get(productRef),
                transaction.get(recipeRef),
                ...ingredientRefs.map((ref) => transaction.get(ref)),
            ]);
            assertLocation(locationSnapshot, command.orgId, command.locationId);
            if (!productSnapshot.exists) {
                inventoryError(404, 'product_not_found', 'Product not found');
            }
            const product = productSnapshot.data() || {};
            const productMatches = (
                product.orgId === command.orgId &&
                product.locationId === command.locationId
            ) || (
                (!product.orgId || product.orgId === command.orgId) &&
                product.restaurantId === command.locationId
            );
            if (!productMatches) {
                inventoryError(404, 'product_not_found', 'Product not found');
            }
            const items = ingredientSnapshots.map((snapshot, index) => {
                const requested = command.items[index];
                const ingredient = assertIngredient(
                    snapshot,
                    command.orgId,
                    requested.ingredientId
                );
                return {
                    ingredientId: requested.ingredientId,
                    name: ingredient.name || '',
                    quantityScaled: requested.quantityScaled,
                    canonicalUnit: ingredient.canonicalUnit,
                    quantityScale: ingredient.quantityScale,
                };
            });
            const previous = recipeSnapshot.exists
                ? assertTenantRecord(
                    recipeSnapshot,
                    command.orgId,
                    'recipe_not_found',
                    'Recipe not found'
                )
                : null;
            if (previous && previous.locationId !== command.locationId) {
                inventoryError(
                    409,
                    'inventory_location_mismatch',
                    'Recipe belongs to another location'
                );
            }
            const revision = Number(previous?.revision || 0) + 1;
            const recipe = {
                orgId: command.orgId,
                locationId: command.locationId,
                productId: command.productId,
                yieldQuantityScaled: command.yieldQuantityScaled,
                yieldScale: command.yieldScale,
                revision,
                items,
                createdBy: previous?.createdBy || uid,
                createdAt: previous?.createdAt || timestamp,
                updatedBy: uid,
                updatedAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            };
            transaction.set(recipeRef, recipe);
            transaction.create(auditRef, {
                orgId: command.orgId,
                locationId: command.locationId,
                type: previous
                    ? 'inventory.recipe_updated'
                    : 'inventory.recipe_created',
                recipeId,
                productId: command.productId,
                revision,
                ingredientIds: items.map((item) => item.ingredientId),
                actorUid: uid,
                createdAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            });
            return {
                created: !previous,
                recipe: serializeRecipe(recipeId, recipe),
            };
        },
    });
}

export function normalizeReceivingInput(input) {
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const supplierId = cleanIdentifier(input?.supplierId, 'supplierId');
    const currency = cleanCurrency(input?.currency);
    const reference = cleanString(input?.reference, 120, 'reference');
    const note = cleanString(input?.note, 500, 'note');
    const idempotencyKey = cleanIdempotencyKey(input?.idempotencyKey);
    if (!Array.isArray(input?.items) || input.items.length < 1 || input.items.length > 100) {
        inventoryError(
            400,
            'invalid_inventory_receiving',
            'Receiving items must contain between 1 and 100 ingredients'
        );
    }
    const seen = new Set();
    const items = input.items.map((item) => {
        const ingredientId = cleanIdentifier(item?.ingredientId, 'ingredientId');
        if (seen.has(ingredientId)) {
            inventoryError(
                400,
                'invalid_inventory_receiving',
                'Receiving ingredients must be unique'
            );
        }
        seen.add(ingredientId);
        return {
            ingredientId,
            quantityScaled: cleanPositiveInteger(
                item?.quantityScaled,
                'items.quantityScaled'
            ),
            totalCostMinor: cleanMoneyMinor(
                item?.totalCostMinor,
                'items.totalCostMinor'
            ),
        };
    });
    return {
        orgId,
        locationId,
        supplierId,
        currency,
        reference,
        note,
        items,
        idempotencyKey,
    };
}

export async function receiveInventory(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const command = normalizeReceivingInput(input);
    const uid = actorUid(actor);
    const payload = {
        ...command,
        idempotencyKey: undefined,
    };

    return runIdempotentInventoryTransaction({
        db,
        kind: 'receiving.create',
        orgId: command.orgId,
        idempotencyKey: command.idempotencyKey,
        payload,
        execute: async (transaction, { operationId, timestamp }) => {
            const locationRef = db.collection('locations').doc(command.locationId);
            const supplierRef = db.collection('inventorySuppliers').doc(
                command.supplierId
            );
            const receivingRef = db.collection('inventoryReceivings').doc(
                operationId
            );
            const ingredientRefs = command.items.map((item) =>
                db.collection('inventoryIngredients').doc(item.ingredientId)
            );
            const stockRefs = command.items.map((item) =>
                db.collection('inventoryStocks').doc(
                    stockDocumentId(
                        command.orgId,
                        command.locationId,
                        item.ingredientId
                    )
                )
            );
            const auditRef = db.collection('auditEvents').doc(
                `inventory-${operationId}`
            );
            const [
                locationSnapshot,
                supplierSnapshot,
                ...itemSnapshots
            ] = await Promise.all([
                transaction.get(locationRef),
                transaction.get(supplierRef),
                ...ingredientRefs.map((ref) => transaction.get(ref)),
                ...stockRefs.map((ref) => transaction.get(ref)),
            ]);
            const location = assertLocation(
                locationSnapshot,
                command.orgId,
                command.locationId
            );
            const supplier = assertTenantRecord(
                supplierSnapshot,
                command.orgId,
                'supplier_not_found',
                'Supplier not found'
            );
            if (supplier.active === false) {
                inventoryError(409, 'supplier_inactive', 'Supplier is inactive');
            }
            if (
                location.currency !== command.currency ||
                supplier.currency !== command.currency
            ) {
                inventoryError(
                    409,
                    'inventory_currency_mismatch',
                    'Receiving currency must match the location and supplier'
                );
            }
            const ingredientSnapshots = itemSnapshots.slice(
                0,
                ingredientRefs.length
            );
            const stockSnapshots = itemSnapshots.slice(ingredientRefs.length);
            const movements = command.items.map((item, index) => {
                const ingredient = assertIngredient(
                    ingredientSnapshots[index],
                    command.orgId,
                    item.ingredientId
                );
                const stockSnapshot = stockSnapshots[index];
                const previousQuantityScaled = stockSnapshot.exists
                    ? assertStockCompatibility(stockSnapshot.data() || {}, {
                        orgId: command.orgId,
                        locationId: command.locationId,
                        ingredientId: item.ingredientId,
                        canonicalUnit: ingredient.canonicalUnit,
                        quantityScale: ingredient.quantityScale,
                        currency: command.currency,
                    })
                    : 0;
                const previousInventoryValueMinor = stockSnapshot.exists
                    ? stockCosting(
                        stockSnapshot.data() || {},
                        previousQuantityScaled
                    ).inventoryValueMinor
                    : 0;
                const quantityScaled = previousQuantityScaled + item.quantityScaled;
                const inventoryValueMinor =
                    previousInventoryValueMinor + item.totalCostMinor;
                if (
                    !Number.isSafeInteger(quantityScaled) ||
                    quantityScaled > MAX_QUANTITY_SCALED ||
                    !Number.isSafeInteger(inventoryValueMinor) ||
                    inventoryValueMinor > MAX_MONEY_MINOR
                ) {
                    inventoryError(
                        409,
                        'inventory_quantity_overflow',
                        'Receiving quantity exceeds the supported range'
                    );
                }
                return {
                    ingredient,
                    ingredientId: item.ingredientId,
                    quantityDeltaScaled: item.quantityScaled,
                    previousQuantityScaled,
                    quantityScaled,
                    previousInventoryValueMinor,
                    inventoryValueMinor,
                    totalCostMinor: item.totalCostMinor,
                    stockRef: stockRefs[index],
                    ledgerRef: db.collection('inventoryLedger').doc(
                        sha256(`${operationId}:${item.ingredientId}:receiving`)
                    ),
                };
            });
            const totalCostMinor = movements.reduce(
                (sum, movement) => sum + movement.totalCostMinor,
                0
            );
            if (
                !Number.isSafeInteger(totalCostMinor) ||
                totalCostMinor > MAX_MONEY_MINOR
            ) {
                inventoryError(
                    409,
                    'inventory_cost_overflow',
                    'Receiving total exceeds the supported range'
                );
            }

            for (const movement of movements) {
                const stockData = newStockRecord({
                    orgId: command.orgId,
                    locationId: command.locationId,
                    ingredientId: movement.ingredientId,
                    canonicalUnit: movement.ingredient.canonicalUnit,
                    quantityScale: movement.ingredient.quantityScale,
                    currency: command.currency,
                    quantityScaled: movement.quantityScaled,
                    timestamp,
                });
                transaction.set(movement.stockRef, {
                    ...stockData,
                    createdAt: stockSnapshots[
                        movements.indexOf(movement)
                    ]?.data()?.createdAt || timestamp,
                    lastReceivedAt: timestamp,
                    lastReceiptTotalCostMinor: movement.totalCostMinor,
                    supplierId: command.supplierId,
                    inventoryValueMinor: movement.inventoryValueMinor,
                });
                transaction.create(movement.ledgerRef, {
                    orgId: command.orgId,
                    locationId: command.locationId,
                    ingredientId: movement.ingredientId,
                    operationId,
                    receivingId: receivingRef.id,
                    supplierId: command.supplierId,
                    reason: 'receiving',
                    quantityDeltaScaled: movement.quantityDeltaScaled,
                    previousQuantityScaled: movement.previousQuantityScaled,
                    quantityScaled: movement.quantityScaled,
                    canonicalUnit: movement.ingredient.canonicalUnit,
                    quantityScale: movement.ingredient.quantityScale,
                    currency: command.currency,
                    totalCostMinor: movement.totalCostMinor,
                    inventoryValueDeltaMinor: movement.totalCostMinor,
                    inventoryValueMinor: movement.inventoryValueMinor,
                    reference: command.reference,
                    source: 'supplier_receiving',
                    actorUid: uid,
                    createdAt: timestamp,
                    schemaVersion: SCHEMA_VERSION,
                });
            }
            transaction.create(receivingRef, {
                orgId: command.orgId,
                locationId: command.locationId,
                supplierId: command.supplierId,
                currency: command.currency,
                totalCostMinor,
                reference: command.reference,
                note: command.note,
                items: movements.map((movement) => ({
                    ingredientId: movement.ingredientId,
                    quantityScaled: movement.quantityDeltaScaled,
                    canonicalUnit: movement.ingredient.canonicalUnit,
                    quantityScale: movement.ingredient.quantityScale,
                    totalCostMinor: movement.totalCostMinor,
                    ledgerId: movement.ledgerRef.id,
                })),
                receivedBy: uid,
                receivedAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            });
            transaction.create(auditRef, {
                orgId: command.orgId,
                locationId: command.locationId,
                type: 'inventory.received',
                receivingId: receivingRef.id,
                supplierId: command.supplierId,
                ingredientIds: movements.map((movement) => movement.ingredientId),
                ledgerIds: movements.map((movement) => movement.ledgerRef.id),
                currency: command.currency,
                totalCostMinor,
                actorUid: uid,
                createdAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            });
            return {
                created: true,
                receivingId: receivingRef.id,
                currency: command.currency,
                totalCostMinor,
                movements: movements.map((movement) => ({
                    ingredientId: movement.ingredientId,
                    previousQuantityScaled: movement.previousQuantityScaled,
                    quantityScaled: movement.quantityScaled,
                    ledgerId: movement.ledgerRef.id,
                })),
            };
        },
    });
}

export function normalizeIngredientAdjustmentInput(input) {
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const ingredientId = cleanIdentifier(input?.ingredientId, 'ingredientId');
    const quantityDeltaScaled = cleanSignedInteger(
        input?.quantityDeltaScaled,
        'quantityDeltaScaled'
    );
    const reason = cleanString(input?.reason, 32, 'reason', {
        required: true,
    }).toLowerCase();
    if (!ADJUSTMENT_REASONS.has(reason)) {
        inventoryError(
            400,
            'invalid_inventory_adjustment',
            'reason must be waste, adjustment, or count'
        );
    }
    if (reason === 'waste' && quantityDeltaScaled >= 0) {
        inventoryError(
            400,
            'invalid_inventory_adjustment',
            'Waste must reduce inventory'
        );
    }
    const note = cleanString(input?.note, 500, 'note');
    const idempotencyKey = cleanIdempotencyKey(input?.idempotencyKey);
    return {
        orgId,
        locationId,
        ingredientId,
        quantityDeltaScaled,
        reason,
        note,
        idempotencyKey,
    };
}

export async function adjustIngredientInventory(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const command = normalizeIngredientAdjustmentInput(input);
    const uid = actorUid(actor);
    const payload = {
        ...command,
        idempotencyKey: undefined,
    };

    return runIdempotentInventoryTransaction({
        db,
        kind: 'stock.adjust',
        orgId: command.orgId,
        idempotencyKey: command.idempotencyKey,
        payload,
        execute: async (transaction, { operationId, timestamp }) => {
            const locationRef = db.collection('locations').doc(command.locationId);
            const ingredientRef = db.collection('inventoryIngredients').doc(
                command.ingredientId
            );
            const stockRef = db.collection('inventoryStocks').doc(
                stockDocumentId(
                    command.orgId,
                    command.locationId,
                    command.ingredientId
                )
            );
            const ledgerRef = db.collection('inventoryLedger').doc(
                sha256(`${operationId}:adjustment`)
            );
            const auditRef = db.collection('auditEvents').doc(
                `inventory-${operationId}`
            );
            const [
                locationSnapshot,
                ingredientSnapshot,
                stockSnapshot,
            ] = await Promise.all([
                transaction.get(locationRef),
                transaction.get(ingredientRef),
                transaction.get(stockRef),
            ]);
            const location = assertLocation(
                locationSnapshot,
                command.orgId,
                command.locationId
            );
            const ingredient = assertIngredient(
                ingredientSnapshot,
                command.orgId,
                command.ingredientId
            );
            const previousQuantityScaled = stockSnapshot.exists
                ? assertStockCompatibility(stockSnapshot.data() || {}, {
                    orgId: command.orgId,
                    locationId: command.locationId,
                    ingredientId: command.ingredientId,
                    canonicalUnit: ingredient.canonicalUnit,
                    quantityScale: ingredient.quantityScale,
                    currency: location.currency,
                })
                : 0;
            const previousInventoryValueMinor = stockSnapshot.exists
                ? stockCosting(
                    stockSnapshot.data() || {},
                    previousQuantityScaled
                ).inventoryValueMinor
                : 0;
            const quantityScaled =
                previousQuantityScaled + command.quantityDeltaScaled;
            if (!Number.isSafeInteger(quantityScaled) || quantityScaled < 0) {
                inventoryError(
                    409,
                    'insufficient_inventory',
                    'Inventory cannot be negative'
                );
            }
            if (quantityScaled > MAX_QUANTITY_SCALED) {
                inventoryError(
                    409,
                    'inventory_quantity_overflow',
                    'Inventory quantity exceeds the supported range'
                );
            }
            const inventoryValueMinor = proportionalInventoryValue(
                previousInventoryValueMinor,
                previousQuantityScaled,
                quantityScaled
            );
            transaction.set(stockRef, {
                ...newStockRecord({
                    orgId: command.orgId,
                    locationId: command.locationId,
                    ingredientId: command.ingredientId,
                    canonicalUnit: ingredient.canonicalUnit,
                    quantityScale: ingredient.quantityScale,
                    currency: location.currency,
                    quantityScaled,
                    timestamp,
                }),
                createdAt: stockSnapshot.data()?.createdAt || timestamp,
                inventoryValueMinor,
            });
            transaction.create(ledgerRef, {
                orgId: command.orgId,
                locationId: command.locationId,
                ingredientId: command.ingredientId,
                operationId,
                reason: command.reason,
                note: command.note,
                quantityDeltaScaled: command.quantityDeltaScaled,
                previousQuantityScaled,
                quantityScaled,
                canonicalUnit: ingredient.canonicalUnit,
                quantityScale: ingredient.quantityScale,
                currency: location.currency,
                inventoryValueDeltaMinor:
                    inventoryValueMinor - previousInventoryValueMinor,
                inventoryValueMinor,
                source: 'manual',
                actorUid: uid,
                createdAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            });
            transaction.create(auditRef, {
                orgId: command.orgId,
                locationId: command.locationId,
                type: 'inventory.adjusted',
                ingredientId: command.ingredientId,
                ledgerId: ledgerRef.id,
                reason: command.reason,
                quantityDeltaScaled: command.quantityDeltaScaled,
                actorUid: uid,
                createdAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            });
            return {
                created: true,
                ingredientId: command.ingredientId,
                previousQuantityScaled,
                quantityScaled,
                ledgerId: ledgerRef.id,
            };
        },
    });
}

export function normalizeTransferInput(input) {
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const sourceLocationId = cleanIdentifier(
        input?.sourceLocationId,
        'sourceLocationId'
    );
    const destinationLocationId = cleanIdentifier(
        input?.destinationLocationId,
        'destinationLocationId'
    );
    if (sourceLocationId === destinationLocationId) {
        inventoryError(
            400,
            'invalid_inventory_transfer',
            'Source and destination locations must be different'
        );
    }
    const ingredientId = cleanIdentifier(input?.ingredientId, 'ingredientId');
    const quantityScaled = cleanPositiveInteger(
        input?.quantityScaled,
        'quantityScaled'
    );
    const note = cleanString(input?.note, 500, 'note');
    const idempotencyKey = cleanIdempotencyKey(input?.idempotencyKey);
    return {
        orgId,
        sourceLocationId,
        destinationLocationId,
        ingredientId,
        quantityScaled,
        note,
        idempotencyKey,
    };
}

export async function transferInventory(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const command = normalizeTransferInput(input);
    const uid = actorUid(actor);
    const payload = {
        ...command,
        idempotencyKey: undefined,
    };

    return runIdempotentInventoryTransaction({
        db,
        kind: 'stock.transfer',
        orgId: command.orgId,
        idempotencyKey: command.idempotencyKey,
        payload,
        execute: async (transaction, { operationId, timestamp }) => {
            const sourceLocationRef = db.collection('locations').doc(
                command.sourceLocationId
            );
            const destinationLocationRef = db.collection('locations').doc(
                command.destinationLocationId
            );
            const ingredientRef = db.collection('inventoryIngredients').doc(
                command.ingredientId
            );
            const sourceStockRef = db.collection('inventoryStocks').doc(
                stockDocumentId(
                    command.orgId,
                    command.sourceLocationId,
                    command.ingredientId
                )
            );
            const destinationStockRef = db.collection('inventoryStocks').doc(
                stockDocumentId(
                    command.orgId,
                    command.destinationLocationId,
                    command.ingredientId
                )
            );
            const transferRef = db.collection('inventoryTransfers').doc(
                operationId
            );
            const sourceLedgerRef = db.collection('inventoryLedger').doc(
                sha256(`${operationId}:transfer_out`)
            );
            const destinationLedgerRef = db.collection('inventoryLedger').doc(
                sha256(`${operationId}:transfer_in`)
            );
            const auditRef = db.collection('auditEvents').doc(
                `inventory-${operationId}`
            );
            const [
                sourceLocationSnapshot,
                destinationLocationSnapshot,
                ingredientSnapshot,
                sourceStockSnapshot,
                destinationStockSnapshot,
            ] = await Promise.all([
                transaction.get(sourceLocationRef),
                transaction.get(destinationLocationRef),
                transaction.get(ingredientRef),
                transaction.get(sourceStockRef),
                transaction.get(destinationStockRef),
            ]);
            const sourceLocation = assertLocation(
                sourceLocationSnapshot,
                command.orgId,
                command.sourceLocationId
            );
            const destinationLocation = assertLocation(
                destinationLocationSnapshot,
                command.orgId,
                command.destinationLocationId
            );
            if (sourceLocation.currency !== destinationLocation.currency) {
                inventoryError(
                    409,
                    'inventory_currency_mismatch',
                    'Transfers require matching location currencies'
                );
            }
            const ingredient = assertIngredient(
                ingredientSnapshot,
                command.orgId,
                command.ingredientId
            );
            if (!sourceStockSnapshot.exists) {
                inventoryError(
                    409,
                    'insufficient_inventory',
                    'Source stock does not exist'
                );
            }
            const sourcePreviousQuantityScaled = assertStockCompatibility(
                sourceStockSnapshot.data() || {},
                {
                    orgId: command.orgId,
                    locationId: command.sourceLocationId,
                    ingredientId: command.ingredientId,
                    canonicalUnit: ingredient.canonicalUnit,
                    quantityScale: ingredient.quantityScale,
                    currency: sourceLocation.currency,
                }
            );
            const destinationPreviousQuantityScaled =
                destinationStockSnapshot.exists
                    ? assertStockCompatibility(
                        destinationStockSnapshot.data() || {},
                        {
                            orgId: command.orgId,
                            locationId: command.destinationLocationId,
                            ingredientId: command.ingredientId,
                            canonicalUnit: ingredient.canonicalUnit,
                            quantityScale: ingredient.quantityScale,
                            currency: destinationLocation.currency,
                        }
                    )
                    : 0;
            const sourcePreviousInventoryValueMinor = stockCosting(
                sourceStockSnapshot.data() || {},
                sourcePreviousQuantityScaled
            ).inventoryValueMinor;
            const destinationPreviousInventoryValueMinor =
                destinationStockSnapshot.exists
                    ? stockCosting(
                        destinationStockSnapshot.data() || {},
                        destinationPreviousQuantityScaled
                    ).inventoryValueMinor
                    : 0;
            const sourceQuantityScaled =
                sourcePreviousQuantityScaled - command.quantityScaled;
            const destinationQuantityScaled =
                destinationPreviousQuantityScaled + command.quantityScaled;
            if (sourceQuantityScaled < 0) {
                inventoryError(
                    409,
                    'insufficient_inventory',
                    'Source location does not have enough inventory'
                );
            }
            if (
                !Number.isSafeInteger(destinationQuantityScaled) ||
                destinationQuantityScaled > MAX_QUANTITY_SCALED
            ) {
                inventoryError(
                    409,
                    'inventory_quantity_overflow',
                    'Destination inventory exceeds the supported range'
                );
            }
            const transferredInventoryValueMinor = proportionalInventoryValue(
                sourcePreviousInventoryValueMinor,
                sourcePreviousQuantityScaled,
                command.quantityScaled
            );
            const sourceInventoryValueMinor =
                sourcePreviousInventoryValueMinor -
                transferredInventoryValueMinor;
            const destinationInventoryValueMinor =
                destinationPreviousInventoryValueMinor +
                transferredInventoryValueMinor;
            if (
                !Number.isSafeInteger(destinationInventoryValueMinor) ||
                destinationInventoryValueMinor > MAX_MONEY_MINOR
            ) {
                inventoryError(
                    409,
                    'inventory_cost_overflow',
                    'Destination inventory value exceeds the supported range'
                );
            }

            transaction.set(sourceStockRef, {
                ...newStockRecord({
                    orgId: command.orgId,
                    locationId: command.sourceLocationId,
                    ingredientId: command.ingredientId,
                    canonicalUnit: ingredient.canonicalUnit,
                    quantityScale: ingredient.quantityScale,
                    currency: sourceLocation.currency,
                    quantityScaled: sourceQuantityScaled,
                    timestamp,
                }),
                createdAt: sourceStockSnapshot.data()?.createdAt || timestamp,
                inventoryValueMinor: sourceInventoryValueMinor,
            });
            transaction.set(destinationStockRef, {
                ...newStockRecord({
                    orgId: command.orgId,
                    locationId: command.destinationLocationId,
                    ingredientId: command.ingredientId,
                    canonicalUnit: ingredient.canonicalUnit,
                    quantityScale: ingredient.quantityScale,
                    currency: destinationLocation.currency,
                    quantityScaled: destinationQuantityScaled,
                    timestamp,
                }),
                createdAt: destinationStockSnapshot.data()?.createdAt || timestamp,
                inventoryValueMinor: destinationInventoryValueMinor,
            });
            const commonLedger = {
                orgId: command.orgId,
                ingredientId: command.ingredientId,
                operationId,
                transferId: transferRef.id,
                canonicalUnit: ingredient.canonicalUnit,
                quantityScale: ingredient.quantityScale,
                currency: sourceLocation.currency,
                note: command.note,
                source: 'location_transfer',
                actorUid: uid,
                createdAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            };
            transaction.create(sourceLedgerRef, {
                ...commonLedger,
                locationId: command.sourceLocationId,
                counterpartLocationId: command.destinationLocationId,
                reason: 'transfer_out',
                quantityDeltaScaled: -command.quantityScaled,
                previousQuantityScaled: sourcePreviousQuantityScaled,
                quantityScaled: sourceQuantityScaled,
                inventoryValueDeltaMinor: -transferredInventoryValueMinor,
                inventoryValueMinor: sourceInventoryValueMinor,
            });
            transaction.create(destinationLedgerRef, {
                ...commonLedger,
                locationId: command.destinationLocationId,
                counterpartLocationId: command.sourceLocationId,
                reason: 'transfer_in',
                quantityDeltaScaled: command.quantityScaled,
                previousQuantityScaled: destinationPreviousQuantityScaled,
                quantityScaled: destinationQuantityScaled,
                inventoryValueDeltaMinor: transferredInventoryValueMinor,
                inventoryValueMinor: destinationInventoryValueMinor,
            });
            transaction.create(transferRef, {
                orgId: command.orgId,
                sourceLocationId: command.sourceLocationId,
                destinationLocationId: command.destinationLocationId,
                ingredientId: command.ingredientId,
                quantityScaled: command.quantityScaled,
                canonicalUnit: ingredient.canonicalUnit,
                quantityScale: ingredient.quantityScale,
                currency: sourceLocation.currency,
                inventoryValueMinor: transferredInventoryValueMinor,
                note: command.note,
                sourceLedgerId: sourceLedgerRef.id,
                destinationLedgerId: destinationLedgerRef.id,
                transferredBy: uid,
                transferredAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            });
            transaction.create(auditRef, {
                orgId: command.orgId,
                locationId: command.sourceLocationId,
                destinationLocationId: command.destinationLocationId,
                type: 'inventory.transferred',
                transferId: transferRef.id,
                ingredientId: command.ingredientId,
                quantityScaled: command.quantityScaled,
                ledgerIds: [sourceLedgerRef.id, destinationLedgerRef.id],
                actorUid: uid,
                createdAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            });
            return {
                created: true,
                transferId: transferRef.id,
                ingredientId: command.ingredientId,
                sourceLocationId: command.sourceLocationId,
                destinationLocationId: command.destinationLocationId,
                quantityScaled: command.quantityScaled,
                sourceQuantityScaled,
                destinationQuantityScaled,
                sourceLedgerId: sourceLedgerRef.id,
                destinationLedgerId: destinationLedgerRef.id,
            };
        },
    });
}

export function normalizePurchaseOrderCreateInput(input) {
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const supplierId = cleanIdentifier(input?.supplierId, 'supplierId');
    const currency = cleanCurrency(input?.currency);
    const reference = cleanString(input?.reference, 120, 'reference');
    const note = cleanString(input?.note, 500, 'note');
    const idempotencyKey = cleanIdempotencyKey(input?.idempotencyKey);
    if (!Array.isArray(input?.items) || input.items.length < 1 || input.items.length > 100) {
        inventoryError(
            400,
            'invalid_purchase_order',
            'Purchase order items must contain between 1 and 100 ingredients'
        );
    }
    const seen = new Set();
    const items = input.items.map((item) => {
        const ingredientId = cleanIdentifier(item?.ingredientId, 'ingredientId');
        if (seen.has(ingredientId)) {
            inventoryError(
                400,
                'invalid_purchase_order',
                'Purchase order ingredients must be unique'
            );
        }
        seen.add(ingredientId);
        return {
            ingredientId,
            quantity: cleanString(item?.quantity, 32, 'items.quantity', {
                required: true,
            }),
            unit: cleanString(item?.unit, 8, 'items.unit', { required: true })
                .toLowerCase(),
            estimatedCostMinor: cleanMoneyMinor(
                item?.estimatedCostMinor,
                'items.estimatedCostMinor'
            ),
        };
    });
    return {
        orgId,
        locationId,
        supplierId,
        currency,
        reference,
        note,
        items,
        idempotencyKey,
    };
}

export async function createInventoryPurchaseOrder(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const command = normalizePurchaseOrderCreateInput(input);
    const uid = actorUid(actor);
    const payload = { ...command, idempotencyKey: undefined };

    return runIdempotentInventoryTransaction({
        db,
        kind: 'purchase_order.create',
        orgId: command.orgId,
        idempotencyKey: command.idempotencyKey,
        payload,
        execute: async (transaction, { operationId, timestamp }) => {
            const locationRef = db.collection('locations').doc(command.locationId);
            const supplierRef = db.collection('inventorySuppliers').doc(
                command.supplierId
            );
            const ingredientRefs = command.items.map((item) =>
                db.collection('inventoryIngredients').doc(item.ingredientId)
            );
            const snapshots = await Promise.all([
                transaction.get(locationRef),
                transaction.get(supplierRef),
                ...ingredientRefs.map((ref) => transaction.get(ref)),
            ]);
            const location = assertLocation(
                snapshots[0],
                command.orgId,
                command.locationId
            );
            const supplier = assertTenantRecord(
                snapshots[1],
                command.orgId,
                'supplier_not_found',
                'Supplier not found'
            );
            if (supplier.active === false) {
                inventoryError(409, 'supplier_inactive', 'Supplier is inactive');
            }
            if (
                location.currency !== command.currency ||
                supplier.currency !== command.currency
            ) {
                inventoryError(
                    409,
                    'inventory_currency_mismatch',
                    'Purchase order currency must match the location and supplier'
                );
            }
            const items = command.items.map((item, index) => {
                const ingredient = assertIngredient(
                    snapshots[index + 2],
                    command.orgId,
                    item.ingredientId
                );
                const converted = convertMeasuredQuantityToCanonicalScaled(
                    item.quantity,
                    item.unit,
                    ingredient.canonicalUnit,
                    'items.quantity'
                );
                if (converted.quantityScaled < 1) {
                    inventoryError(
                        400,
                        'invalid_purchase_order',
                        'Purchase order quantities must be greater than zero'
                    );
                }
                return {
                    ingredientId: item.ingredientId,
                    name: ingredient.name || '',
                    canonicalUnit: ingredient.canonicalUnit,
                    quantityScale: ingredient.quantityScale,
                    orderedQuantityScaled: converted.quantityScaled,
                    receivedQuantityScaled: 0,
                    enteredQuantity: converted.enteredQuantity,
                    enteredUnit: converted.unit,
                    estimatedCostMinor: item.estimatedCostMinor,
                };
            });
            const estimatedTotalMinor = items.reduce(
                (sum, item) => sum + item.estimatedCostMinor,
                0
            );
            if (
                !Number.isSafeInteger(estimatedTotalMinor) ||
                estimatedTotalMinor > MAX_MONEY_MINOR
            ) {
                inventoryError(
                    409,
                    'inventory_cost_overflow',
                    'Purchase order total exceeds the supported range'
                );
            }
            const purchaseOrderId = `po_${operationId.slice(0, 28)}`;
            const purchaseOrderRef = db.collection('inventoryPurchaseOrders').doc(
                purchaseOrderId
            );
            const auditRef = db.collection('auditEvents').doc(
                `inventory-${operationId}`
            );
            const purchaseOrder = {
                orgId: command.orgId,
                locationId: command.locationId,
                supplierId: command.supplierId,
                supplierSnapshot: {
                    id: command.supplierId,
                    name: supplier.name || '',
                    currency: supplier.currency,
                },
                currency: command.currency,
                status: 'draft',
                reference: command.reference,
                note: command.note,
                estimatedTotalMinor,
                receivedTotalMinor: 0,
                items,
                createdBy: uid,
                createdAt: timestamp,
                updatedAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            };
            transaction.create(purchaseOrderRef, purchaseOrder);
            transaction.create(auditRef, {
                orgId: command.orgId,
                locationId: command.locationId,
                type: 'inventory.purchase_order_created',
                purchaseOrderId,
                supplierId: command.supplierId,
                currency: command.currency,
                estimatedTotalMinor,
                actorUid: uid,
                createdAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            });
            return {
                created: true,
                purchaseOrder: serializePurchaseOrder(
                    purchaseOrderId,
                    purchaseOrder
                ),
            };
        },
    });
}

export function normalizePurchaseOrderTransitionInput(input) {
    const action = cleanString(input?.action, 16, 'action', {
        required: true,
    }).toLowerCase();
    if (!['submit', 'cancel'].includes(action)) {
        inventoryError(
            400,
            'invalid_purchase_order_transition',
            'action must be submit or cancel'
        );
    }
    return {
        orgId: cleanIdentifier(input?.orgId, 'orgId'),
        locationId: cleanIdentifier(input?.locationId, 'locationId'),
        purchaseOrderId: cleanIdentifier(
            input?.purchaseOrderId,
            'purchaseOrderId'
        ),
        action,
        idempotencyKey: cleanIdempotencyKey(input?.idempotencyKey),
    };
}

export async function transitionInventoryPurchaseOrder(
    input,
    actor,
    options = {}
) {
    const db = options.db || getAdminDb();
    const command = normalizePurchaseOrderTransitionInput(input);
    const uid = actorUid(actor);
    const payload = { ...command, idempotencyKey: undefined };

    return runIdempotentInventoryTransaction({
        db,
        kind: `purchase_order.${command.action}`,
        orgId: command.orgId,
        idempotencyKey: command.idempotencyKey,
        payload,
        execute: async (transaction, { operationId, timestamp }) => {
            const purchaseOrderRef = db.collection('inventoryPurchaseOrders').doc(
                command.purchaseOrderId
            );
            const purchaseOrderSnapshot = await transaction.get(purchaseOrderRef);
            const purchaseOrder = assertTenantRecord(
                purchaseOrderSnapshot,
                command.orgId,
                'purchase_order_not_found',
                'Purchase order not found'
            );
            if (purchaseOrder.locationId !== command.locationId) {
                inventoryError(
                    404,
                    'purchase_order_not_found',
                    'Purchase order not found'
                );
            }
            const allowed = command.action === 'submit'
                ? purchaseOrder.status === 'draft'
                : ['draft', 'submitted', 'partially_received'].includes(
                    purchaseOrder.status
                );
            if (!allowed) {
                inventoryError(
                    409,
                    'invalid_purchase_order_transition',
                    `Purchase order cannot ${command.action} from ${purchaseOrder.status}`
                );
            }
            const status = command.action === 'submit' ? 'submitted' : 'cancelled';
            const update = {
                status,
                updatedAt: timestamp,
                updatedBy: uid,
                ...(status === 'submitted'
                    ? { submittedAt: timestamp, submittedBy: uid }
                    : { cancelledAt: timestamp, cancelledBy: uid }),
            };
            transaction.update(purchaseOrderRef, update);
            transaction.create(
                db.collection('auditEvents').doc(`inventory-${operationId}`),
                {
                    orgId: command.orgId,
                    locationId: command.locationId,
                    type: `inventory.purchase_order_${status}`,
                    purchaseOrderId: command.purchaseOrderId,
                    actorUid: uid,
                    createdAt: timestamp,
                    schemaVersion: SCHEMA_VERSION,
                }
            );
            return {
                created: true,
                purchaseOrder: serializePurchaseOrder(
                    command.purchaseOrderId,
                    { ...purchaseOrder, ...update }
                ),
            };
        },
    });
}

export function normalizePurchaseOrderReceivingInput(input) {
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const purchaseOrderId = cleanIdentifier(
        input?.purchaseOrderId,
        'purchaseOrderId'
    );
    const reference = cleanString(input?.reference, 120, 'reference');
    const note = cleanString(input?.note, 500, 'note');
    const idempotencyKey = cleanIdempotencyKey(input?.idempotencyKey);
    if (!Array.isArray(input?.items) || input.items.length < 1 || input.items.length > 100) {
        inventoryError(
            400,
            'invalid_purchase_order_receiving',
            'Receiving items must contain between 1 and 100 ingredients'
        );
    }
    const seen = new Set();
    const items = input.items.map((item) => {
        const ingredientId = cleanIdentifier(item?.ingredientId, 'ingredientId');
        if (seen.has(ingredientId)) {
            inventoryError(
                400,
                'invalid_purchase_order_receiving',
                'Receiving ingredients must be unique'
            );
        }
        seen.add(ingredientId);
        return {
            ingredientId,
            quantity: cleanString(item?.quantity, 32, 'items.quantity', {
                required: true,
            }),
            unit: cleanString(item?.unit, 8, 'items.unit', { required: true })
                .toLowerCase(),
            totalCostMinor: cleanMoneyMinor(
                item?.totalCostMinor,
                'items.totalCostMinor'
            ),
        };
    });
    return {
        orgId,
        locationId,
        purchaseOrderId,
        reference,
        note,
        items,
        idempotencyKey,
    };
}

export async function receiveInventoryPurchaseOrder(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const command = normalizePurchaseOrderReceivingInput(input);
    const uid = actorUid(actor);
    const payload = { ...command, idempotencyKey: undefined };

    return runIdempotentInventoryTransaction({
        db,
        kind: 'purchase_order.receive',
        orgId: command.orgId,
        idempotencyKey: command.idempotencyKey,
        payload,
        execute: async (transaction, { operationId, timestamp }) => {
            const locationRef = db.collection('locations').doc(command.locationId);
            const purchaseOrderRef = db.collection('inventoryPurchaseOrders').doc(
                command.purchaseOrderId
            );
            const ingredientRefs = command.items.map((item) =>
                db.collection('inventoryIngredients').doc(item.ingredientId)
            );
            const stockRefs = command.items.map((item) =>
                db.collection('inventoryStocks').doc(
                    stockDocumentId(
                        command.orgId,
                        command.locationId,
                        item.ingredientId
                    )
                )
            );
            const snapshots = await Promise.all([
                transaction.get(locationRef),
                transaction.get(purchaseOrderRef),
                ...ingredientRefs.map((ref) => transaction.get(ref)),
                ...stockRefs.map((ref) => transaction.get(ref)),
            ]);
            const location = assertLocation(
                snapshots[0],
                command.orgId,
                command.locationId
            );
            const purchaseOrder = assertTenantRecord(
                snapshots[1],
                command.orgId,
                'purchase_order_not_found',
                'Purchase order not found'
            );
            if (
                purchaseOrder.locationId !== command.locationId ||
                !['submitted', 'partially_received'].includes(purchaseOrder.status)
            ) {
                inventoryError(
                    409,
                    'invalid_purchase_order_transition',
                    'Purchase order is not open for receiving'
                );
            }
            if (
                purchaseOrder.currency !== location.currency ||
                purchaseOrder.supplierSnapshot?.currency !== location.currency
            ) {
                inventoryError(
                    409,
                    'inventory_currency_mismatch',
                    'Purchase order currency snapshot is invalid'
                );
            }
            const ingredientSnapshots = snapshots.slice(
                2,
                2 + ingredientRefs.length
            );
            const stockSnapshots = snapshots.slice(2 + ingredientRefs.length);
            const purchaseItems = new Map(
                (purchaseOrder.items || []).map((item) => [
                    item.ingredientId,
                    item,
                ])
            );
            const movements = command.items.map((item, index) => {
                const orderedItem = purchaseItems.get(item.ingredientId);
                if (!orderedItem) {
                    inventoryError(
                        400,
                        'invalid_purchase_order_receiving',
                        'Receiving item is not on the purchase order'
                    );
                }
                const ingredient = assertIngredient(
                    ingredientSnapshots[index],
                    command.orgId,
                    item.ingredientId
                );
                if (
                    ingredient.canonicalUnit !== orderedItem.canonicalUnit ||
                    ingredient.quantityScale !== Number(orderedItem.quantityScale)
                ) {
                    inventoryError(
                        409,
                        'inventory_unit_mismatch',
                        'Purchase order unit snapshot is invalid'
                    );
                }
                const converted = convertMeasuredQuantityToCanonicalScaled(
                    item.quantity,
                    item.unit,
                    ingredient.canonicalUnit,
                    'items.quantity'
                );
                if (converted.quantityScaled < 1) {
                    inventoryError(
                        400,
                        'invalid_purchase_order_receiving',
                        'Receiving quantities must be greater than zero'
                    );
                }
                const receivedBefore = Number(
                    orderedItem.receivedQuantityScaled || 0
                );
                const receivedAfter = receivedBefore + converted.quantityScaled;
                if (
                    !Number.isSafeInteger(receivedAfter) ||
                    receivedAfter > Number(orderedItem.orderedQuantityScaled)
                ) {
                    inventoryError(
                        409,
                        'purchase_order_over_receipt',
                        'Receiving quantity exceeds the purchase order remainder'
                    );
                }
                const stockSnapshot = stockSnapshots[index];
                const previousQuantityScaled = stockSnapshot.exists
                    ? assertStockCompatibility(stockSnapshot.data() || {}, {
                        orgId: command.orgId,
                        locationId: command.locationId,
                        ingredientId: item.ingredientId,
                        canonicalUnit: ingredient.canonicalUnit,
                        quantityScale: ingredient.quantityScale,
                        currency: purchaseOrder.currency,
                    })
                    : 0;
                const previousInventoryValueMinor = stockSnapshot.exists
                    ? stockCosting(
                        stockSnapshot.data() || {},
                        previousQuantityScaled
                    ).inventoryValueMinor
                    : 0;
                const quantityScaled =
                    previousQuantityScaled + converted.quantityScaled;
                const inventoryValueMinor =
                    previousInventoryValueMinor + item.totalCostMinor;
                if (
                    !Number.isSafeInteger(quantityScaled) ||
                    quantityScaled > MAX_QUANTITY_SCALED ||
                    !Number.isSafeInteger(inventoryValueMinor) ||
                    inventoryValueMinor > MAX_MONEY_MINOR
                ) {
                    inventoryError(
                        409,
                        'inventory_quantity_overflow',
                        'Receiving exceeds the supported inventory range'
                    );
                }
                return {
                    item,
                    ingredient,
                    orderedItem,
                    receivedAfter,
                    quantityDeltaScaled: converted.quantityScaled,
                    previousQuantityScaled,
                    quantityScaled,
                    previousInventoryValueMinor,
                    inventoryValueMinor,
                    stockRef: stockRefs[index],
                    stockSnapshot,
                    ledgerRef: db.collection('inventoryLedger').doc(
                        sha256(`${operationId}:${item.ingredientId}:po_receiving`)
                    ),
                };
            });
            const totalCostMinor = movements.reduce(
                (sum, movement) => sum + movement.item.totalCostMinor,
                0
            );
            if (
                !Number.isSafeInteger(totalCostMinor) ||
                totalCostMinor > MAX_MONEY_MINOR
            ) {
                inventoryError(
                    409,
                    'inventory_cost_overflow',
                    'Receiving total exceeds the supported range'
                );
            }
            const receivingRef = db.collection('inventoryReceivings').doc(
                `por_${operationId.slice(0, 28)}`
            );
            for (const movement of movements) {
                transaction.set(movement.stockRef, {
                    ...newStockRecord({
                        orgId: command.orgId,
                        locationId: command.locationId,
                        ingredientId: movement.item.ingredientId,
                        canonicalUnit: movement.ingredient.canonicalUnit,
                        quantityScale: movement.ingredient.quantityScale,
                        currency: purchaseOrder.currency,
                        quantityScaled: movement.quantityScaled,
                        timestamp,
                    }),
                    createdAt: movement.stockSnapshot.data()?.createdAt || timestamp,
                    inventoryValueMinor: movement.inventoryValueMinor,
                    lastReceivedAt: timestamp,
                    supplierId: purchaseOrder.supplierId,
                    purchaseOrderId: command.purchaseOrderId,
                });
                transaction.create(movement.ledgerRef, {
                    orgId: command.orgId,
                    locationId: command.locationId,
                    ingredientId: movement.item.ingredientId,
                    operationId,
                    purchaseOrderId: command.purchaseOrderId,
                    receivingId: receivingRef.id,
                    supplierId: purchaseOrder.supplierId,
                    supplierSnapshot: purchaseOrder.supplierSnapshot,
                    reason: 'purchase_order_receiving',
                    quantityDeltaScaled: movement.quantityDeltaScaled,
                    previousQuantityScaled: movement.previousQuantityScaled,
                    quantityScaled: movement.quantityScaled,
                    inventoryValueDeltaMinor: movement.item.totalCostMinor,
                    inventoryValueMinor: movement.inventoryValueMinor,
                    canonicalUnit: movement.ingredient.canonicalUnit,
                    quantityScale: movement.ingredient.quantityScale,
                    currency: purchaseOrder.currency,
                    actorUid: uid,
                    createdAt: timestamp,
                    schemaVersion: SCHEMA_VERSION,
                });
            }
            const receivedByIngredient = new Map(
                movements.map((movement) => [
                    movement.item.ingredientId,
                    movement.receivedAfter,
                ])
            );
            const items = (purchaseOrder.items || []).map((item) => ({
                ...item,
                receivedQuantityScaled:
                    receivedByIngredient.get(item.ingredientId) ??
                    Number(item.receivedQuantityScaled || 0),
            }));
            const fullyReceived = items.every(
                (item) =>
                    Number(item.receivedQuantityScaled) ===
                    Number(item.orderedQuantityScaled)
            );
            const status = fullyReceived ? 'received' : 'partially_received';
            const receivedTotalMinor =
                Number(purchaseOrder.receivedTotalMinor || 0) + totalCostMinor;
            if (
                !Number.isSafeInteger(receivedTotalMinor) ||
                receivedTotalMinor > MAX_MONEY_MINOR
            ) {
                inventoryError(
                    409,
                    'inventory_cost_overflow',
                    'Purchase order received total exceeds the supported range'
                );
            }
            const update = {
                items,
                status,
                receivedTotalMinor,
                updatedAt: timestamp,
                updatedBy: uid,
                ...(fullyReceived ? { receivedAt: timestamp } : {}),
            };
            transaction.update(purchaseOrderRef, update);
            transaction.create(receivingRef, {
                orgId: command.orgId,
                locationId: command.locationId,
                purchaseOrderId: command.purchaseOrderId,
                supplierId: purchaseOrder.supplierId,
                supplierSnapshot: purchaseOrder.supplierSnapshot,
                currency: purchaseOrder.currency,
                totalCostMinor,
                reference: command.reference,
                note: command.note,
                items: movements.map((movement) => ({
                    ingredientId: movement.item.ingredientId,
                    quantityScaled: movement.quantityDeltaScaled,
                    canonicalUnit: movement.ingredient.canonicalUnit,
                    quantityScale: movement.ingredient.quantityScale,
                    totalCostMinor: movement.item.totalCostMinor,
                    ledgerId: movement.ledgerRef.id,
                })),
                receivedBy: uid,
                receivedAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            });
            transaction.create(
                db.collection('auditEvents').doc(`inventory-${operationId}`),
                {
                    orgId: command.orgId,
                    locationId: command.locationId,
                    type: 'inventory.purchase_order_received',
                    purchaseOrderId: command.purchaseOrderId,
                    receivingId: receivingRef.id,
                    status,
                    totalCostMinor,
                    ledgerIds: movements.map((movement) => movement.ledgerRef.id),
                    actorUid: uid,
                    createdAt: timestamp,
                    schemaVersion: SCHEMA_VERSION,
                }
            );
            return {
                created: true,
                receivingId: receivingRef.id,
                purchaseOrder: serializePurchaseOrder(
                    command.purchaseOrderId,
                    { ...purchaseOrder, ...update }
                ),
                movements: movements.map((movement) => ({
                    ingredientId: movement.item.ingredientId,
                    quantityScaled: movement.quantityScaled,
                    inventoryValueMinor: movement.inventoryValueMinor,
                    ledgerId: movement.ledgerRef.id,
                })),
            };
        },
    });
}

export function normalizeStockCountStartInput(input) {
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const note = cleanString(input?.note, 500, 'note');
    const idempotencyKey = cleanIdempotencyKey(input?.idempotencyKey);
    if (
        !Array.isArray(input?.ingredientIds) ||
        input.ingredientIds.length < 1 ||
        input.ingredientIds.length > 100
    ) {
        inventoryError(
            400,
            'invalid_stock_count',
            'Stock count must contain between 1 and 100 ingredients'
        );
    }
    const ingredientIds = input.ingredientIds.map((value) =>
        cleanIdentifier(value, 'ingredientId')
    );
    if (new Set(ingredientIds).size !== ingredientIds.length) {
        inventoryError(
            400,
            'invalid_stock_count',
            'Stock count ingredients must be unique'
        );
    }
    return { orgId, locationId, note, ingredientIds, idempotencyKey };
}

export async function startInventoryStockCount(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const command = normalizeStockCountStartInput(input);
    const uid = actorUid(actor);
    const payload = { ...command, idempotencyKey: undefined };

    return runIdempotentInventoryTransaction({
        db,
        kind: 'stock_count.start',
        orgId: command.orgId,
        idempotencyKey: command.idempotencyKey,
        payload,
        execute: async (transaction, { operationId, timestamp }) => {
            const locationRef = db.collection('locations').doc(command.locationId);
            const ingredientRefs = command.ingredientIds.map((ingredientId) =>
                db.collection('inventoryIngredients').doc(ingredientId)
            );
            const stockRefs = command.ingredientIds.map((ingredientId) =>
                db.collection('inventoryStocks').doc(
                    stockDocumentId(
                        command.orgId,
                        command.locationId,
                        ingredientId
                    )
                )
            );
            const snapshots = await Promise.all([
                transaction.get(locationRef),
                ...ingredientRefs.map((ref) => transaction.get(ref)),
                ...stockRefs.map((ref) => transaction.get(ref)),
            ]);
            const location = assertLocation(
                snapshots[0],
                command.orgId,
                command.locationId
            );
            const ingredientSnapshots = snapshots.slice(
                1,
                1 + ingredientRefs.length
            );
            const stockSnapshots = snapshots.slice(1 + ingredientRefs.length);
            const items = command.ingredientIds.map((ingredientId, index) => {
                const ingredient = assertIngredient(
                    ingredientSnapshots[index],
                    command.orgId,
                    ingredientId
                );
                const expectedQuantityScaled = stockSnapshots[index].exists
                    ? assertStockCompatibility(stockSnapshots[index].data() || {}, {
                        orgId: command.orgId,
                        locationId: command.locationId,
                        ingredientId,
                        canonicalUnit: ingredient.canonicalUnit,
                        quantityScale: ingredient.quantityScale,
                        currency: location.currency,
                    })
                    : 0;
                return {
                    ingredientId,
                    name: ingredient.name || '',
                    canonicalUnit: ingredient.canonicalUnit,
                    quantityScale: ingredient.quantityScale,
                    expectedQuantityScaled,
                    countedQuantityScaled: null,
                    varianceQuantityScaled: null,
                    ledgerId: '',
                };
            });
            const countId = `count_${operationId.slice(0, 28)}`;
            const countRef = db.collection('inventoryStockCounts').doc(countId);
            const count = {
                orgId: command.orgId,
                locationId: command.locationId,
                currency: location.currency,
                status: 'open',
                note: command.note,
                items,
                startedBy: uid,
                startedAt: timestamp,
                updatedAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            };
            transaction.create(countRef, count);
            transaction.create(
                db.collection('auditEvents').doc(`inventory-${operationId}`),
                {
                    orgId: command.orgId,
                    locationId: command.locationId,
                    type: 'inventory.stock_count_started',
                    countId,
                    ingredientIds: command.ingredientIds,
                    actorUid: uid,
                    createdAt: timestamp,
                    schemaVersion: SCHEMA_VERSION,
                }
            );
            return {
                created: true,
                stockCount: serializeStockCount(countId, count),
            };
        },
    });
}

export function normalizeStockCountFinalizeInput(input) {
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const countId = cleanIdentifier(input?.countId, 'countId');
    const idempotencyKey = cleanIdempotencyKey(input?.idempotencyKey);
    if (!Array.isArray(input?.items) || input.items.length < 1 || input.items.length > 100) {
        inventoryError(
            400,
            'invalid_stock_count',
            'Counted items must contain between 1 and 100 ingredients'
        );
    }
    const seen = new Set();
    const items = input.items.map((item) => {
        const ingredientId = cleanIdentifier(item?.ingredientId, 'ingredientId');
        if (seen.has(ingredientId)) {
            inventoryError(
                400,
                'invalid_stock_count',
                'Counted ingredients must be unique'
            );
        }
        seen.add(ingredientId);
        return {
            ingredientId,
            quantity: cleanString(item?.quantity, 32, 'items.quantity', {
                required: true,
            }),
            unit: cleanString(item?.unit, 8, 'items.unit', { required: true })
                .toLowerCase(),
        };
    });
    return { orgId, locationId, countId, items, idempotencyKey };
}

export async function finalizeInventoryStockCount(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const command = normalizeStockCountFinalizeInput(input);
    const uid = actorUid(actor);
    const payload = { ...command, idempotencyKey: undefined };

    return runIdempotentInventoryTransaction({
        db,
        kind: 'stock_count.finalize',
        orgId: command.orgId,
        idempotencyKey: command.idempotencyKey,
        payload,
        execute: async (transaction, { operationId, timestamp }) => {
            const locationRef = db.collection('locations').doc(command.locationId);
            const countRef = db.collection('inventoryStockCounts').doc(
                command.countId
            );
            const ingredientRefs = command.items.map((item) =>
                db.collection('inventoryIngredients').doc(item.ingredientId)
            );
            const stockRefs = command.items.map((item) =>
                db.collection('inventoryStocks').doc(
                    stockDocumentId(
                        command.orgId,
                        command.locationId,
                        item.ingredientId
                    )
                )
            );
            const snapshots = await Promise.all([
                transaction.get(locationRef),
                transaction.get(countRef),
                ...ingredientRefs.map((ref) => transaction.get(ref)),
                ...stockRefs.map((ref) => transaction.get(ref)),
            ]);
            const location = assertLocation(
                snapshots[0],
                command.orgId,
                command.locationId
            );
            const count = assertTenantRecord(
                snapshots[1],
                command.orgId,
                'stock_count_not_found',
                'Stock count not found'
            );
            if (
                count.locationId !== command.locationId ||
                count.status !== 'open'
            ) {
                inventoryError(
                    409,
                    'invalid_stock_count_state',
                    'Stock count is not open'
                );
            }
            const expectedIds = new Set(
                (count.items || []).map((item) => item.ingredientId)
            );
            if (
                expectedIds.size !== command.items.length ||
                command.items.some((item) => !expectedIds.has(item.ingredientId))
            ) {
                inventoryError(
                    400,
                    'invalid_stock_count',
                    'All stock count ingredients must be submitted exactly once'
                );
            }
            const ingredientSnapshots = snapshots.slice(
                2,
                2 + ingredientRefs.length
            );
            const stockSnapshots = snapshots.slice(2 + ingredientRefs.length);
            const movements = command.items.map((item, index) => {
                const ingredient = assertIngredient(
                    ingredientSnapshots[index],
                    command.orgId,
                    item.ingredientId
                );
                const converted = convertMeasuredQuantityToCanonicalScaled(
                    item.quantity,
                    item.unit,
                    ingredient.canonicalUnit,
                    'items.quantity'
                );
                const stockSnapshot = stockSnapshots[index];
                const previousQuantityScaled = stockSnapshot.exists
                    ? assertStockCompatibility(stockSnapshot.data() || {}, {
                        orgId: command.orgId,
                        locationId: command.locationId,
                        ingredientId: item.ingredientId,
                        canonicalUnit: ingredient.canonicalUnit,
                        quantityScale: ingredient.quantityScale,
                        currency: location.currency,
                    })
                    : 0;
                const previousInventoryValueMinor = stockSnapshot.exists
                    ? stockCosting(
                        stockSnapshot.data() || {},
                        previousQuantityScaled
                    ).inventoryValueMinor
                    : 0;
                const inventoryValueMinor = proportionalInventoryValue(
                    previousInventoryValueMinor,
                    previousQuantityScaled,
                    converted.quantityScaled
                );
                const varianceQuantityScaled =
                    converted.quantityScaled - previousQuantityScaled;
                return {
                    item,
                    ingredient,
                    stockRef: stockRefs[index],
                    stockSnapshot,
                    previousQuantityScaled,
                    countedQuantityScaled: converted.quantityScaled,
                    varianceQuantityScaled,
                    previousInventoryValueMinor,
                    inventoryValueMinor,
                    ledgerRef: varianceQuantityScaled === 0
                        ? null
                        : db.collection('inventoryLedger').doc(
                            sha256(
                                `${operationId}:${item.ingredientId}:stock_count`
                            )
                        ),
                };
            });
            for (const movement of movements) {
                if (movement.varianceQuantityScaled === 0) continue;
                transaction.set(movement.stockRef, {
                    ...newStockRecord({
                        orgId: command.orgId,
                        locationId: command.locationId,
                        ingredientId: movement.item.ingredientId,
                        canonicalUnit: movement.ingredient.canonicalUnit,
                        quantityScale: movement.ingredient.quantityScale,
                        currency: location.currency,
                        quantityScaled: movement.countedQuantityScaled,
                        timestamp,
                    }),
                    createdAt: movement.stockSnapshot.data()?.createdAt || timestamp,
                    inventoryValueMinor: movement.inventoryValueMinor,
                    lastCountedAt: timestamp,
                });
                transaction.create(movement.ledgerRef, {
                    orgId: command.orgId,
                    locationId: command.locationId,
                    ingredientId: movement.item.ingredientId,
                    operationId,
                    stockCountId: command.countId,
                    reason: 'count',
                    quantityDeltaScaled: movement.varianceQuantityScaled,
                    previousQuantityScaled: movement.previousQuantityScaled,
                    quantityScaled: movement.countedQuantityScaled,
                    inventoryValueDeltaMinor:
                        movement.inventoryValueMinor -
                        movement.previousInventoryValueMinor,
                    inventoryValueMinor: movement.inventoryValueMinor,
                    canonicalUnit: movement.ingredient.canonicalUnit,
                    quantityScale: movement.ingredient.quantityScale,
                    currency: location.currency,
                    source: 'physical_stock_count',
                    actorUid: uid,
                    createdAt: timestamp,
                    schemaVersion: SCHEMA_VERSION,
                });
            }
            const countedByIngredient = new Map(
                movements.map((movement) => [
                    movement.item.ingredientId,
                    movement,
                ])
            );
            const items = (count.items || []).map((item) => {
                const movement = countedByIngredient.get(item.ingredientId);
                return {
                    ...item,
                    countedQuantityScaled: movement.countedQuantityScaled,
                    varianceQuantityScaled: movement.varianceQuantityScaled,
                    ledgerId: movement.ledgerRef?.id || '',
                };
            });
            const update = {
                status: 'completed',
                items,
                completedBy: uid,
                completedAt: timestamp,
                updatedAt: timestamp,
            };
            transaction.update(countRef, update);
            transaction.create(
                db.collection('auditEvents').doc(`inventory-${operationId}`),
                {
                    orgId: command.orgId,
                    locationId: command.locationId,
                    type: 'inventory.stock_count_completed',
                    countId: command.countId,
                    ledgerIds: movements
                        .map((movement) => movement.ledgerRef?.id)
                        .filter(Boolean),
                    actorUid: uid,
                    createdAt: timestamp,
                    schemaVersion: SCHEMA_VERSION,
                }
            );
            return {
                created: true,
                stockCount: serializeStockCount(
                    command.countId,
                    { ...count, ...update }
                ),
            };
        },
    });
}

export async function listInventoryWorkspace(input, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const locationSnapshot = await db.collection('locations').doc(locationId).get();
    assertLocation(locationSnapshot, orgId, locationId);
    const pageSize = input.pageSize ? Math.min(200, Math.max(1, Number(input.pageSize) || 100)) : MAX_WORKSPACE_RECORDS;
    let cursor = {};
    if (input.cursor) {
        try { cursor = JSON.parse(Buffer.from(input.cursor, 'base64url').toString()); } catch { inventoryError(400, 'invalid_cursor', 'Invalid inventory cursor'); }
        if (cursor.orgId !== orgId || cursor.locationId !== locationId) inventoryError(400, 'invalid_cursor', 'Inventory cursor belongs to another scope');
    }
    const collections = [['inventoryIngredients', 'orgId', orgId], ['inventorySuppliers', 'orgId', orgId], ['inventoryStocks', 'locationId', locationId], ['inventoryRecipes', 'locationId', locationId], ['inventoryPurchaseOrders', 'locationId', locationId], ['inventoryStockCounts', 'locationId', locationId]];
    const nextState = { orgId, locationId };
    let hasMore = false;
    const pages = await Promise.all(collections.map(async ([name, field, value]) => {
        const prior = cursor[name] || {};
        if (prior.done) { nextState[name] = { done: true }; return { docs: [] }; }
        let query = db.collection(name).where(field, '==', value);
        if (input.pageSize || input.cursor) query = query.orderBy('__name__');
        if (prior.after) {
            if (typeof prior.after !== 'string' || prior.after.length > 128) inventoryError(400, 'invalid_cursor', 'Invalid inventory cursor');
            query = query.startAfter(prior.after);
        }
        const snapshot = await query.limit(pageSize + 1).get();
        const docs = snapshot.docs.slice(0, pageSize);
        const more = snapshot.docs.length > pageSize;
        if (more) hasMore = true;
        nextState[name] = more ? { after: docs.at(-1).id } : { done: true };
        return { docs };
    }));
    const [ingredientsSnapshot, suppliersSnapshot, stocksSnapshot, recipesSnapshot, purchaseOrdersSnapshot, stockCountsSnapshot] = pages;

    const ingredients = ingredientsSnapshot.docs
        .filter((document) => document.data()?.orgId === orgId)
        .map((document) => serializeIngredient(document.id, document.data()))
        .filter((ingredient) => ingredient.active)
        .sort((left, right) => left.name.localeCompare(right.name));
    const suppliers = suppliersSnapshot.docs
        .filter((document) => document.data()?.orgId === orgId)
        .map((document) => serializeSupplier(document.id, document.data()))
        .filter((supplier) => supplier.active)
        .sort((left, right) => left.name.localeCompare(right.name));
    const directStocks = stocksSnapshot.docs.filter(document => document.data()?.orgId === orgId && document.data()?.entityType === 'product').map(document => {
        const stock = document.data();
        return { id: document.id, orgId, locationId, productId: stock.productId, saleUnit: stock.saleUnit, quantityScale: stock.quantityScale, quantityScaled: stock.quantityScaled, availableQuantityScaled: availableDirectQuantityScaled(stock), lotTracking: stock.lotTracking === true, lots: readDirectStockLots(stock), inventoryValueMinor: stock.inventoryValueMinor || 0, currency: stock.currency, updatedAt: timestampToIso(stock.updatedAt) };
    });
    const stocks = stocksSnapshot.docs
        .filter((document) => document.data()?.orgId === orgId && document.data()?.entityType !== 'product')
        .map((document) => serializeStock(document.id, document.data()));
    const recipes = recipesSnapshot.docs
        .filter((document) => document.data()?.orgId === orgId)
        .map((document) => serializeRecipe(document.id, document.data()));
    const purchaseOrders = purchaseOrdersSnapshot.docs
        .filter((document) => document.data()?.orgId === orgId)
        .map((document) => serializePurchaseOrder(document.id, document.data()))
        .sort((left, right) =>
            String(right.createdAt || '').localeCompare(left.createdAt || '')
        );
    const stockCounts = stockCountsSnapshot.docs
        .filter((document) => document.data()?.orgId === orgId)
        .map((document) => serializeStockCount(document.id, document.data()))
        .sort((left, right) =>
            String(right.startedAt || '').localeCompare(left.startedAt || '')
        );
    const stockByIngredient = new Map(
        stocks.map((stock) => [stock.ingredientId, stock])
    );
    const reorderSignals = ingredients
        .filter((ingredient) => ingredient.reorderPointScaled > 0)
        .map((ingredient) => {
            const stock = stockByIngredient.get(ingredient.id);
            const quantityScaled = Number(stock?.quantityScaled || 0);
            return {
                ingredientId: ingredient.id,
                name: ingredient.name,
                canonicalUnit: ingredient.canonicalUnit,
                quantityScale: ingredient.quantityScale,
                quantityScaled,
                reorderPointScaled: ingredient.reorderPointScaled,
                reorderQuantityScaled: ingredient.reorderQuantityScaled,
                status: quantityScaled === 0 ? 'out_of_stock' : 'low_stock',
            };
        })
        .filter((signal) => signal.quantityScaled <= signal.reorderPointScaled)
        .sort(
            (left, right) =>
                left.quantityScaled - right.quantityScaled ||
                left.name.localeCompare(right.name)
        );

    return {
        orgId,
        locationId,
        currency: cleanCurrency(
            locationSnapshot.data()?.currency || 'USD',
            'location.currency'
        ),
        ingredients,
        suppliers,
        stocks,
        directStocks,
        pagination: { pageSize, totalItems: null, nextCursor: hasMore ? Buffer.from(JSON.stringify(nextState)).toString('base64url') : null },
        recipes,
        purchaseOrders,
        stockCounts,
        reorderSignals,
        unitConversions: Object.entries(INVENTORY_UNIT_CONVERSIONS).map(
            ([unit, conversion]) => ({
                unit,
                canonicalUnit: conversion.canonicalUnit,
                sourceScale: conversion.sourceScale,
            })
        ),
    };
}

export const __test__ = {
    ADJUSTMENT_REASONS,
    CANONICAL_UNIT_SCALES,
    INVENTORY_UNIT_CONVERSIONS,
    MAX_MONEY_MINOR,
    MAX_QUANTITY_SCALED,
    RECIPE_YIELD_SCALE,
    operationDocumentId,
    stockDocumentId,
    convertMeasuredQuantityToCanonicalScaled,
};

export { adjustDirectInventory, prepareReturnedDirectStock } from './_directInventory.js';
