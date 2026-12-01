import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../_enterpriseApi.js';
import { upsertOrganizationCatalogItem } from '../../_catalogCore.js';

const BASE_CATALOG_MANAGERS = ['org_owner', 'org_admin'];

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, {
        methods: ['POST', 'PATCH'],
    });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const body = await readJsonBody(req, { maxBytes: 64 * 1024 });
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId: body.orgId,
            locationId: body.locationId,
            roles: BASE_CATALOG_MANAGERS,
        });
        await enforceRateLimit({
            db,
            scope: 'catalog_item_upsert',
            subject: `${actor.uid}:${body.orgId}:${body.locationId}`,
            limit: 120,
        });
        const result = await upsertOrganizationCatalogItem(body, actor, { db });
        sendJson(res, result.created ? 201 : 200, {
            ok: true,
            ...result,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
