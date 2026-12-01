import { createHash } from 'node:crypto';
import { FieldValue, getAdminDb } from '../../_firebaseAdmin.js';
import {
    EnterpriseApiError,
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../_enterpriseApi.js';
import { adjustIngredientInventory, adjustDirectInventory } from '../../_inventoryCore.js';

const INVENTORY_MANAGERS = [
    'org_owner',
    'org_admin',
    'location_manager',
    'kitchen',
];
const REASONS = new Set([
    'count',
    'waste',
    'adjustment',
]);
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

function fail(statusCode, code, message) {
    throw new EnterpriseApiError(statusCode, code, message);
}

function identifier(value, field) {
    const result = String(value || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(result)) {
        fail(400, 'invalid_inventory_adjustment', `${field} is invalid`);
    }
    return result;
}

function hash(value) {
    return createHash('sha256').update(String(value)).digest('hex');
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const body = await readJsonBody(req, { maxBytes: 16 * 1024 });
        const orgId = identifier(body.orgId, 'orgId');
        const locationId = identifier(body.locationId, 'locationId');
        const actor = await requireEnterpriseActor(req, {
            capability: 'inventory',
            db,
            orgId,
            locationId,
            roles: INVENTORY_MANAGERS,
        });
        await enforceRateLimit({
            db,
            scope: 'inventory_adjustment',
            subject: `${actor.uid}:${orgId}:${locationId}`,
            limit: 240,
        });

        const idempotencyKey = String(
            req.headers?.['x-idempotency-key'] ||
            body.idempotencyKey ||
            ''
        ).trim();
        if (body.ingredientId) {
            const result = await adjustIngredientInventory({
                ...body,
                idempotencyKey,
            }, actor, { db });
            sendJson(res, result.created ? 201 : 200, {
                ok: true,
                ...result,
                requestId: prepared.requestId,
            });
            return;
        }

        if (body.quantityDeltaScaled !== undefined || body.countedQuantityScaled !== undefined) {
            const result = await adjustDirectInventory({ ...body, orgId, locationId, idempotencyKey }, actor, { db });
            sendJson(res, result.created ? 201 : 200, { ok: true, ...result, requestId: prepared.requestId });
            return;
        }

        const productId = identifier(body.productId, 'productId');
        const quantityDelta = Number(body.quantityDelta);
        if (!Number.isSafeInteger(quantityDelta) ||
            quantityDelta === 0 ||
            Math.abs(quantityDelta) > 1_000_000) {
            fail(
                400,
                'invalid_inventory_adjustment',
                'quantityDelta must be a non-zero safe integer'
            );
        }
        const reason = String(body.reason || '').trim().toLowerCase();
        if (!REASONS.has(reason)) {
            fail(400, 'invalid_inventory_adjustment', 'reason is invalid');
        }
        if (reason === 'waste' && quantityDelta >= 0) {
            fail(400, 'invalid_inventory_adjustment', 'Waste must reduce inventory');
        }
        const note = String(body.note || '').trim();
        if (note.length > 500) {
            fail(400, 'invalid_inventory_adjustment', 'note is too long');
        }
        if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,127}$/.test(idempotencyKey)) {
            fail(400, 'invalid_inventory_adjustment', 'idempotency key is invalid');
        }

        const payloadHash = hash(JSON.stringify({
            orgId,
            locationId,
            productId,
            quantityDelta,
            reason,
            note,
        }));
        const operationId = hash(`${orgId}:${locationId}:${idempotencyKey}`);
        const productRef = db.collection('products').doc(productId);
        const ledgerRef = db.collection('inventoryLedger').doc(operationId);
        const receiptRef = db.collection('inventoryAdjustmentIdempotency').doc(operationId);
        const auditRef = db.collection('auditEvents').doc(`inventory-${operationId}`);

        const result = await db.runTransaction(async (transaction) => {
            const [receiptSnapshot, productSnapshot] = await Promise.all([
                transaction.get(receiptRef),
                transaction.get(productRef),
            ]);
            if (receiptSnapshot.exists) {
                const receipt = receiptSnapshot.data() || {};
                if (receipt.payloadHash !== payloadHash) {
                    fail(
                        409,
                        'idempotency_conflict',
                        'The idempotency key was used for another adjustment'
                    );
                }
                return {
                    created: false,
                    replayed: true,
                    productId,
                    previousQuantity: receipt.previousQuantity,
                    stockQuantity: receipt.stockQuantity,
                    ledgerId: operationId,
                };
            }
            if (!productSnapshot.exists) {
                fail(404, 'product_not_found', 'Product not found');
            }
            const product = productSnapshot.data() || {};
            const belongsToLocation =
                (
                    product.orgId === orgId &&
                    product.locationId === locationId
                ) ||
                (
                    (!product.orgId || product.orgId === orgId) &&
                    product.restaurantId === locationId
                );
            if (!belongsToLocation) {
                fail(404, 'product_not_found', 'Product not found');
            }
            const previousQuantity = Number(product.stockQuantity || 0);
            if (!Number.isSafeInteger(previousQuantity) || previousQuantity < 0) {
                fail(409, 'inventory_invalid', 'Product inventory is invalid');
            }
            const stockQuantity = previousQuantity + quantityDelta;
            if (!Number.isSafeInteger(stockQuantity) || stockQuantity < 0) {
                fail(409, 'insufficient_inventory', 'Inventory cannot be negative');
            }

            const timestamp = FieldValue.serverTimestamp();
            transaction.update(productRef, {
                stockQuantity,
                trackInventory: true,
                updatedAt: timestamp,
            });
            transaction.set(ledgerRef, {
                orgId,
                locationId,
                productId,
                quantityDelta,
                previousQuantity,
                stockQuantity,
                reason,
                note,
                source: 'manual',
                createdBy: actor.uid,
                createdAt: timestamp,
                schemaVersion: 1,
            });
            transaction.set(receiptRef, {
                orgId,
                locationId,
                productId,
                payloadHash,
                previousQuantity,
                stockQuantity,
                ledgerId: ledgerRef.id,
                createdAt: timestamp,
                expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
                schemaVersion: 1,
            });
            transaction.set(auditRef, {
                orgId,
                locationId,
                type: 'inventory.adjusted',
                productId,
                ledgerId: ledgerRef.id,
                quantityDelta,
                reason,
                actorUid: actor.uid,
                createdAt: timestamp,
                schemaVersion: 1,
            });

            return {
                created: true,
                replayed: false,
                productId,
                previousQuantity,
                stockQuantity,
                ledgerId: ledgerRef.id,
            };
        });

        sendJson(res, result.created ? 201 : 200, {
            ok: true,
            ...result,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
