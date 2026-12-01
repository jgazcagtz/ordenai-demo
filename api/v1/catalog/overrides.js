import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../_enterpriseApi.js';
import { saveLocationCatalogOverride } from '../../_catalogCore.js';

const CATALOG_MANAGERS = ['org_owner', 'org_admin', 'location_manager'];

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, {
        methods: ['PUT'],
    });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const body = await readJsonBody(req, { maxBytes: 32 * 1024 });
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId: body.orgId,
            locationId: body.locationId,
            roles: CATALOG_MANAGERS,
        });
        await enforceRateLimit({
            db,
            scope: 'catalog_override_save',
            subject: `${actor.uid}:${body.orgId}:${body.locationId}`,
            limit: 180,
        });
        const result = await saveLocationCatalogOverride(body, actor, { db });
        sendJson(res, 200, {
            ok: true,
            ...result,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
