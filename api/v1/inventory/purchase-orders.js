import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    EnterpriseApiError,
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../_enterpriseApi.js';
import {
    createInventoryPurchaseOrder,
    receiveInventoryPurchaseOrder,
    transitionInventoryPurchaseOrder,
} from '../../_inventoryCore.js';

const PURCHASE_ORDER_MANAGERS = [
    'org_owner',
    'org_admin',
    'location_manager',
];
const PURCHASE_ORDER_RECEIVERS = [
    ...PURCHASE_ORDER_MANAGERS,
    'kitchen',
];

function idempotencyKey(req, body) {
    return String(
        req.headers?.['x-idempotency-key'] ||
        body.idempotencyKey ||
        ''
    ).trim();
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const body = await readJsonBody(req, { maxBytes: 64 * 1024 });
        const action = String(body.action || 'create').trim().toLowerCase();
        const actor = await requireEnterpriseActor(req, {
            capability: 'inventory',
            db,
            orgId: body.orgId,
            locationId: body.locationId,
            roles: action === 'receive'
                ? PURCHASE_ORDER_RECEIVERS
                : PURCHASE_ORDER_MANAGERS,
        });
        await enforceRateLimit({
            db,
            scope: `inventory_purchase_order_${action}`,
            subject: `${actor.uid}:${body.orgId}:${body.locationId}`,
            limit: action === 'receive' ? 180 : 120,
        });
        const command = {
            ...body,
            idempotencyKey: idempotencyKey(req, body),
        };
        let result;
        if (action === 'create') {
            result = await createInventoryPurchaseOrder(command, actor, { db });
        } else if (action === 'submit' || action === 'cancel') {
            result = await transitionInventoryPurchaseOrder(
                { ...command, action },
                actor,
                { db }
            );
        } else if (action === 'receive') {
            result = await receiveInventoryPurchaseOrder(command, actor, { db });
        } else {
            throw new EnterpriseApiError(
                400,
                'invalid_purchase_order_action',
                'Unsupported purchase order action'
            );
        }
        sendJson(res, result.created ? 201 : 200, {
            ok: true,
            ...result,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
