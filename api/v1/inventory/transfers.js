import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../_enterpriseApi.js';
import { transferInventory } from '../../_inventoryCore.js';

const TRANSFER_MANAGERS = ['org_owner', 'org_admin', 'location_manager'];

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
        const body = await readJsonBody(req, { maxBytes: 16 * 1024 });
        const sourceActor = await requireEnterpriseActor(req, {
            capability: 'inventory',
            db,
            orgId: body.orgId,
            locationId: body.sourceLocationId,
            roles: TRANSFER_MANAGERS,
        });
        await requireEnterpriseActor(req, {
            capability: 'inventory',
            db,
            orgId: body.orgId,
            locationId: body.destinationLocationId,
            roles: TRANSFER_MANAGERS,
        });
        await enforceRateLimit({
            db,
            scope: 'inventory_transfer',
            subject: `${sourceActor.uid}:${body.orgId}:${body.sourceLocationId}`,
            limit: 120,
        });
        const result = await transferInventory({
            ...body,
            idempotencyKey: idempotencyKey(req, body),
        }, sourceActor, { db });
        sendJson(res, result.created ? 201 : 200, {
            ok: true,
            ...result,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
