import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    sendJson,
} from '../../_enterpriseApi.js';
import {
    authenticateVerifiedUser,
    bootstrapOrganization,
} from '../../_enterpriseTenancy.js';
import { emitProductTelemetry } from '../../_productTelemetry.js';

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const actor = await authenticateVerifiedUser(req);
        await enforceRateLimit({
            db,
            scope: 'organization_bootstrap',
            subject: actor.uid,
            limit: 5,
            windowMs: 60 * 60 * 1000,
        });
        const body = await readJsonBody(req, { maxBytes: 16 * 1024 });
        const result = await bootstrapOrganization(body, actor, {
            db,
            requestId: prepared.requestId,
        });
        emitProductTelemetry('workspace_bootstrap_completed', {
            orgId: result.organization?.id,
            locationId: result.location?.id,
        }, {
            success: true,
            created: result.created,
            replayed: result.replayed,
        });
        sendJson(res, result.created ? 201 : 200, {
            ok: true,
            ...result,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
