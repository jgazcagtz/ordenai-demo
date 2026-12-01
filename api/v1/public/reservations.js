import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    getClientIp,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    sendJson,
    verifyPublicAppCheck,
} from '../../_enterpriseApi.js';
import { prepareLegacyCompatibleOrderInput } from '../../_legacyPublicCatalog.js';
import { createPublicReservation } from '../../_reservationCore.js';
import { emitProductTelemetry } from '../../_productTelemetry.js';

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        await verifyPublicAppCheck(req);
        await enforceRateLimit({
            db,
            scope: 'public_reservation_ip',
            subject: getClientIp(req),
            limit: 10,
        });
        const body = await readJsonBody(req, { maxBytes: 32 * 1024 });
        const idempotencyHeader = req.headers?.['x-idempotency-key'];
        const input = await prepareLegacyCompatibleOrderInput({
            ...body,
            idempotencyKey: String(idempotencyHeader || body.idempotencyKey || ''),
        }, { db });
        await enforceRateLimit({
            db,
            scope: 'public_reservation_location',
            subject: `${input.orgId}:${input.locationId}`,
            limit: 30,
        });

        const result = await createPublicReservation(input, {
            db,
            requestId: prepared.requestId,
        });
        emitProductTelemetry('reservation_created', {
            orgId: input.orgId,
            locationId: input.locationId,
        }, {
            success: true,
            created: result.created,
            replayed: !result.created,
            source: 'web',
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
