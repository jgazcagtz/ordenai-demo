import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    requireEnterpriseActor,
    sendJson,
} from '../../_enterpriseApi.js';
import { listCatalogWorkspace } from '../../_catalogCore.js';

const CATALOG_ROLES = [
    'org_owner',
    'org_admin',
    'location_manager',
    'cashier',
    'server',
    'kitchen',
    'analyst',
];

function queryValue(req, name) {
    const direct = req.query?.[name];
    if (typeof direct === 'string') return direct;
    return new URL(req.url || '/', 'https://ordenai.cloud')
        .searchParams.get(name) || '';
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const orgId = queryValue(req, 'orgId');
        const locationId = queryValue(req, 'locationId');
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId,
            locationId,
            roles: CATALOG_ROLES,
        });
        await enforceRateLimit({
            db,
            scope: 'catalog_workspace',
            subject: `${actor.uid}:${orgId}:${locationId}`,
            limit: 120,
        });
        const workspace = await listCatalogWorkspace(
            { orgId, locationId, pageSize: queryValue(req, 'pageSize') || undefined, cursor: queryValue(req, 'cursor'), search: queryValue(req, 'search'), lookup: queryValue(req, 'lookup') },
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
