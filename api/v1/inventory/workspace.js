import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    requireEnterpriseActor,
    sendJson,
} from '../../_enterpriseApi.js';
import { listInventoryWorkspace } from '../../_inventoryCore.js';

const INVENTORY_ROLES = [
    'org_owner',
    'org_admin',
    'location_manager',
    'kitchen',
];

function queryValue(req, name) {
    const direct = req.query?.[name];
    if (typeof direct === 'string') return direct;
    return new URL(req.url || '/', 'https://ordenai.cloud').searchParams.get(name) || '';
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const orgId = queryValue(req, 'orgId');
        const locationId = queryValue(req, 'locationId');
        const actor = await requireEnterpriseActor(req, {
            capability: 'inventory',
            db,
            orgId,
            locationId,
            roles: INVENTORY_ROLES,
        });
        await enforceRateLimit({
            db,
            scope: 'inventory_workspace',
            subject: `${actor.uid}:${orgId}:${locationId}`,
            limit: 120,
        });
        const workspace = await listInventoryWorkspace(
            { orgId, locationId, pageSize: queryValue(req, 'pageSize') || undefined, cursor: queryValue(req, 'cursor') },
            { db }
        );
        sendJson(res, 200, {
            ok: true,
            workspace,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
