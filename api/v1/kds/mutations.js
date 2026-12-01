import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../_enterpriseApi.js';
import { mutateKdsTicket } from '../../_kdsCore.js';

const KDS_ROLES = [
    'org_owner',
    'org_admin',
    'location_manager',
    'kitchen',
];

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const body = await readJsonBody(req, { maxBytes: 32 * 1024 });
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId: String(body.orgId || ''),
            locationId: String(body.locationId || ''),
            roles: KDS_ROLES,
            capability: 'kitchen',
        });
        await enforceRateLimit({
            db,
            scope: 'kds_mutation',
            subject: `${actor.uid}:${body.orgId || ''}:${body.locationId || ''}`,
            limit: 600,
        });
        const result = await mutateKdsTicket({
            ...body,
            idempotencyKey: String(
                req.headers?.['x-idempotency-key'] ||
                body.idempotencyKey ||
                ''
            ),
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
