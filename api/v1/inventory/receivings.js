import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../_enterpriseApi.js';
import { receiveInventory } from '../../_inventoryCore.js';

const INVENTORY_OPERATORS = [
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
        const actor = await requireEnterpriseActor(req, {
            capability: 'inventory',
            db,
            orgId: body.orgId,
            locationId: body.locationId,
            roles: INVENTORY_OPERATORS,
        });
        await enforceRateLimit({
            db,
            scope: 'inventory_receiving',
            subject: `${actor.uid}:${body.orgId}:${body.locationId}`,
            limit: 180,
        });
        const result = await receiveInventory({
            ...body,
            idempotencyKey: idempotencyKey(req, body),
        }, actor, { db });
        sendJson(res, result.created ? 201 : 200, {
            ok: true,
            ...result,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
