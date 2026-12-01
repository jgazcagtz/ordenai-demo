import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    requireEnterpriseActor,
    sendJson,
} from '../../_enterpriseApi.js';
import { listKdsWorkspace } from '../../_kdsCore.js';

const KDS_ROLES = [
    'org_owner',
    'org_admin',
    'location_manager',
    'kitchen',
];

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const orgId = String(req.query?.orgId || '');
        const locationId = String(req.query?.locationId || '');
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId,
            locationId,
            roles: KDS_ROLES,
            capability: 'kitchen',
        });
        await enforceRateLimit({
            db,
            scope: 'kds_workspace',
            subject: `${actor.uid}:${orgId}:${locationId}`,
            limit: 360,
        });
        const workspace = await listKdsWorkspace({ orgId, locationId }, { db });
        sendJson(res, 200, {
            ok: true,
            workspace,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
