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
    finalizeInventoryStockCount,
    startInventoryStockCount,
} from '../../_inventoryCore.js';

const STOCK_COUNT_OPERATORS = [
    'org_owner',
    'org_admin',
    'location_manager',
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
        const body = await readJsonBody(req, { maxBytes: 48 * 1024 });
        const action = String(body.action || 'start').trim().toLowerCase();
        const actor = await requireEnterpriseActor(req, {
            capability: 'inventory',
            db,
            orgId: body.orgId,
            locationId: body.locationId,
            roles: STOCK_COUNT_OPERATORS,
        });
        await enforceRateLimit({
            db,
            scope: `inventory_stock_count_${action}`,
            subject: `${actor.uid}:${body.orgId}:${body.locationId}`,
            limit: 120,
        });
        const command = {
            ...body,
            idempotencyKey: idempotencyKey(req, body),
        };
        let result;
        if (action === 'start') {
            result = await startInventoryStockCount(command, actor, { db });
        } else if (action === 'finalize') {
            result = await finalizeInventoryStockCount(command, actor, { db });
        } else {
            throw new EnterpriseApiError(
                400,
                'invalid_stock_count_action',
                'Unsupported stock count action'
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
