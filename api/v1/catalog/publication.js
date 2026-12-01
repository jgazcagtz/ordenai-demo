import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../_enterpriseApi.js';
import {
    publishLocationCatalog,
    unpublishLocationCatalog,
} from '../../_catalogCore.js';
import { emitProductTelemetry } from '../../_productTelemetry.js';

const CATALOG_MANAGERS = ['org_owner', 'org_admin', 'location_manager'];

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, {
        methods: ['POST', 'DELETE'],
    });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const body = await readJsonBody(req, { maxBytes: 8 * 1024 });
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId: body.orgId,
            locationId: body.locationId,
            roles: CATALOG_MANAGERS,
        });
        await enforceRateLimit({
            db,
            scope: 'catalog_publication',
            subject: `${actor.uid}:${body.orgId}:${body.locationId}`,
            limit: 30,
        });
        const result = req.method === 'DELETE'
            ? await unpublishLocationCatalog(body, actor, { db })
            : await publishLocationCatalog(body, actor, { db });
        emitProductTelemetry('catalog_publication_changed', {
            orgId: body.orgId,
            locationId: body.locationId,
        }, {
            success: true,
            published: result.published,
            replayed: result.replayed,
        });
        sendJson(res, 200, {
            ok: true,
            ...result,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
