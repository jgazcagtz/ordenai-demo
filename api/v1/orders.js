import { getAdminDb } from '../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../_enterpriseApi.js';
import { createCanonicalOrder } from '../_orderCore.js';
import { emitProductTelemetry } from '../_productTelemetry.js';

const ORDER_CREATORS = [
    'org_owner',
    'org_admin',
    'location_manager',
    'cashier',
    'server',
];

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const body = await readJsonBody(req, { maxBytes: 96 * 1024 });
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId: String(body.orgId || ''),
            locationId: String(body.locationId || ''),
            roles: ORDER_CREATORS,
        });
        await enforceRateLimit({
            db,
            scope: 'authenticated_order',
            subject: `${actor.uid}:${body.orgId || ''}:${body.locationId || ''}`,
            limit: 120,
        });

        const result = await createCanonicalOrder({
            ...body,
            source: 'dashboard',
            idempotencyKey: String(
                req.headers?.['x-idempotency-key'] ||
                body.idempotencyKey ||
                ''
            ),
        }, {
            db,
            actor,
            requestId: prepared.requestId,
        });
        emitProductTelemetry('order_created', {
            orgId: body.orgId,
            locationId: body.locationId,
        }, {
            success: true,
            created: result.created,
            replayed: !result.created,
            source: 'dashboard',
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
