import { createHash } from 'node:crypto';
import { FieldValue, getAdminDb } from './_firebaseAdmin.js';
import { commerceError, directStockDocumentId, integerRatio, SALE_UNITS } from './_commercePrimitives.js';
import { readDirectStockLots, adjustDirectStockLots, restoreDirectStockLots, returnedLotAllocations } from './_inventoryLots.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const integer = (value, field, allowNegative = false) => {
    const number = Number(value);
    if (!Number.isSafeInteger(number) || (!allowNegative && number < 0) || Math.abs(number) > 1_000_000_000_000) commerceError('invalid_inventory_quantity', `${field} is invalid`);
    return number;
};

export function validateDirectStock(stock, { orgId, locationId, productId, saleUnit, currency }) {
    if (stock.orgId !== orgId || stock.locationId !== locationId || stock.productId !== productId || stock.entityType !== 'product') commerceError('inventory_scope_invalid', 'Product stock belongs to another scope', 409);
    if (stock.currency !== currency || stock.saleUnit !== saleUnit || stock.quantityScale !== SALE_UNITS[saleUnit]?.scale) commerceError('inventory_unit_mismatch', 'Product stock has a different currency or sale unit', 409);
    readDirectStockLots(stock);
    return { quantityScaled: integer(stock.quantityScaled, 'stock.quantityScaled'), inventoryValueMinor: integer(stock.inventoryValueMinor || 0, 'stock.inventoryValueMinor') };
}

export async function adjustDirectInventory(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const { orgId, locationId, productId } = input;
    for (const value of [orgId, locationId, productId]) if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(String(value || ''))) commerceError('invalid_inventory_request', 'Invalid inventory scope');
    const key = String(input.idempotencyKey || '');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,127}$/.test(key)) commerceError('invalid_inventory_request', 'Invalid idempotency key');
    if (!['count', 'waste', 'adjustment', 'receiving'].includes(input.reason)) commerceError('invalid_inventory_request', 'Invalid adjustment reason');
    const note = String(input.note || '').trim();
    if (note.length > 500) commerceError('invalid_inventory_request', 'Note is too long');
    const counted = input.countedQuantityScaled === undefined ? null : integer(input.countedQuantityScaled, 'countedQuantityScaled');
    const expected = counted === null ? null : integer(input.expectedQuantityScaled, 'expectedQuantityScaled');
    const requestedDelta = counted === null ? integer(input.quantityDeltaScaled, 'quantityDeltaScaled', true) : null;
    const receiptCost = input.inventoryValueDeltaMinor === undefined ? null : integer(input.inventoryValueDeltaMinor, 'inventoryValueDeltaMinor');
    const operationId = hash(`${orgId}:${locationId}:direct:${key}`);
    const payloadHash = hash(JSON.stringify({ productId, counted, expected, requestedDelta, receiptCost, reason: input.reason, note, lotTracking: input.lotTracking ?? null, lot: input.lot || null, lotId: input.lotId || null }));
    const receiptRef = db.collection('inventoryAdjustmentIdempotency').doc(operationId);
    return db.runTransaction(async transaction => {
        const itemRef = db.collection('organizations').doc(orgId).collection('catalogItems').doc(productId);
        const locationRef = db.collection('locations').doc(locationId);
        const stockRef = db.collection('inventoryStocks').doc(directStockDocumentId(orgId, locationId, productId));
        const [receiptSnapshot, itemSnapshot, locationSnapshot, stockSnapshot] = await Promise.all([receiptRef, itemRef, locationRef, stockRef].map(ref => transaction.get(ref)));
        if (receiptSnapshot.exists) {
            const receipt = receiptSnapshot.data();
            if (receipt.payloadHash !== payloadHash) commerceError('idempotency_conflict', 'This operation key was already used with different values', 409);
            return { ...receipt.result, created: false, replayed: true };
        }
        const item = itemSnapshot.data() || {}, location = locationSnapshot.data() || {};
        if (!itemSnapshot.exists || item.orgId !== orgId || !locationSnapshot.exists || location.orgId !== orgId) commerceError('product_not_found', 'Product not found', 404);
        if (item.inventoryMode !== 'direct') commerceError('direct_inventory_required', 'Choose direct stock tracking for this product', 409);
        const saleUnit = item.saleUnit || 'each', quantityScale = SALE_UNITS[saleUnit]?.scale;
        if (!quantityScale) commerceError('inventory_unit_mismatch', 'Invalid product sale unit', 409);
        const prior = stockSnapshot.exists ? validateDirectStock(stockSnapshot.data(), { orgId, locationId, productId, saleUnit, currency: location.currency }) : { quantityScaled: 0, inventoryValueMinor: 0 };
        const priorStock = stockSnapshot.data() || prior;
        const countLotId = input.lotId || input.lot?.id;
        const priorCount = priorStock.lotTracking === true && countLotId ? readDirectStockLots(priorStock).find(lot => lot.id === countLotId)?.quantityScaled || 0 : prior.quantityScaled;
        if (counted !== null && priorStock.lotTracking === true && !countLotId) commerceError('inventory_lot_required', 'Count each tracked lot separately', 409);
        if (counted !== null && expected !== priorCount) commerceError('inventory_changed', 'Stock changed while you counted; refresh and review the count', 409);
        const delta = counted === null ? requestedDelta : counted - priorCount;
        const quantityScaled = prior.quantityScaled + delta;
        integer(quantityScaled, 'resulting stock');
        if (input.reason === 'waste' && delta >= 0) commerceError('invalid_inventory_request', 'Waste must reduce stock');
        if (input.reason === 'receiving' && delta <= 0) commerceError('invalid_inventory_request', 'Receiving must add physical stock');
        if (delta === 0 && receiptCost > 0) commerceError('invalid_inventory_request', 'Receiving value requires a positive received quantity');
        if (receiptCost !== null && delta < 0) commerceError('invalid_inventory_request', 'A stock reduction cannot add receiving value');
        const inventoryValueMinor = receiptCost !== null
            ? prior.inventoryValueMinor + receiptCost
            : prior.quantityScaled > 0 ? integerRatio(prior.inventoryValueMinor, quantityScaled, prior.quantityScaled) : 0;
        integer(inventoryValueMinor, 'resulting inventory value');
        const timestamp = FieldValue.serverTimestamp();
        const costKnown = stockSnapshot.exists ? (stockSnapshot.data().costKnown ?? Object.hasOwn(stockSnapshot.data(), 'inventoryValueMinor')) && (delta <= 0 || receiptCost !== null || (input.reason === 'count' && prior.quantityScaled > 0)) : receiptCost !== null;
        const lotUpdate = adjustDirectStockLots(priorStock, { ...input, lotId: input.lotId || input.lot?.id }, delta);
        const stock = { orgId, locationId, entityType: 'product', productId, saleUnit, quantityScale, quantityScaled, currency: location.currency, timezone: location.timezone || 'UTC', inventoryValueMinor, costKnown, lotTracking: lotUpdate.lotTracking, lots: lotUpdate.lots, updatedAt: timestamp, createdAt: stockSnapshot.data()?.createdAt || timestamp, schemaVersion: 1 };
        const movement = { ...stock, lotAllocations: lotUpdate.lotAllocations, operationId, previousQuantityScaled: prior.quantityScaled, quantityDeltaScaled: delta, inventoryValueDeltaMinor: inventoryValueMinor - prior.inventoryValueMinor, reason: input.reason, note, createdBy: actor.uid, createdAt: timestamp };
        const result = { created: true, productId, stock, quantityScaled, previousQuantityScaled: prior.quantityScaled, ledgerId: operationId };
        transaction.set(stockRef, stock);
        transaction.set(db.collection('inventoryLedger').doc(operationId), movement);
        transaction.set(receiptRef, { orgId, locationId, payloadHash, result, createdAt: timestamp, expiresAt: new Date(Date.now() + 86_400_000) });
        transaction.set(db.collection('auditEvents').doc(`inventory-${operationId}`), { orgId, locationId, type: 'inventory.direct_adjusted', productId, operationId, actorUid: actor.uid, createdAt: timestamp });
        return result;
    });
}

// Called inside the payment/refund transaction before any writes. The caller
// validates sale/refund quantities and persists cumulative returned quantities.
export async function prepareReturnedDirectStock(transaction, { db, order, items, operationId, actor }) {
    const seen = new Set();
    const movements = [];
    for (const item of items) {
        if (seen.has(item.productId)) commerceError('invalid_return', 'Combine returned quantities for each product');
        seen.add(item.productId);
        const original = (order.inventoryMovements || []).filter(m => m.kind === 'direct' && m.productId === item.productId);
        if (original.length !== 1) commerceError('return_not_restockable', 'Only a directly stocked product can be returned to inventory', 409);
        const movement = original[0];
        const quantityScaled = integer(item.quantityScaled, 'returned quantity');
        const previous = integer(item.previousReturnedQuantityScaled || 0, 'previous returned quantity');
        if (quantityScaled < 1 || previous + quantityScaled > movement.quantityScaled) commerceError('invalid_return', 'Returned quantity exceeds the original sale');
        const ref = db.collection('inventoryStocks').doc(directStockDocumentId(order.orgId, order.locationId, item.productId));
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists) commerceError('inventory_missing', 'Original product stock record is missing', 409);
        const current = validateDirectStock(snapshot.data(), { orgId: order.orgId, locationId: order.locationId, productId: item.productId, currency: order.currency, saleUnit: movement.saleUnit });
        const valueMinor = integerRatio(movement.valueMinor, previous + quantityScaled, movement.quantityScaled) - integerRatio(movement.valueMinor, previous, movement.quantityScaled);
        const nextQuantity = integer(current.quantityScaled + quantityScaled, 'resulting quantity');
        const nextValue = integer(current.inventoryValueMinor + valueMinor, 'resulting value');
        const lotUpdate = restoreDirectStockLots(snapshot.data(), returnedLotAllocations(movement.lotAllocations, previous, quantityScaled), quantityScaled);
        movements.push({ ref, productId: item.productId, quantityScaled, valueMinor, nextQuantity, nextValue, lots: lotUpdate.lots, lotAllocations: lotUpdate.lotAllocations, acceptanceLedgerId: movement.acceptanceLedgerId });
    }
    return {
        movements: movements.map(({ ref: _ref, ...movement }) => movement),
        totalCostMinor: movements.reduce((sum, movement) => sum + movement.valueMinor, 0),
        apply() {
            const timestamp = FieldValue.serverTimestamp();
            for (const movement of movements) {
                transaction.update(movement.ref, { quantityScaled: movement.nextQuantity, inventoryValueMinor: movement.nextValue, lots: movement.lots, updatedAt: timestamp });
                transaction.set(db.collection('inventoryLedger').doc(hash(`${operationId}:${movement.productId}:return`)), { orgId: order.orgId, locationId: order.locationId, orderId: order.id, operationId, entityType: 'product', productId: movement.productId, quantityDeltaScaled: movement.quantityScaled, inventoryValueDeltaMinor: movement.valueMinor, lotAllocations: movement.lotAllocations, compensatesLedgerId: movement.acceptanceLedgerId, reason: 'sale_return', actorUid: actor.uid, createdAt: timestamp });
            }
        },
    };
}
