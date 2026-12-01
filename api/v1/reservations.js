import { getAdminDb } from '../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../_enterpriseApi.js';
import { createReservation } from '../_reservationCore.js';

const RESERVATION_CREATORS = [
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
        const body = await readJsonBody(req, { maxBytes: 32 * 1024 });
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId: String(body.orgId || ''),
            locationId: String(body.locationId || ''),
            roles: RESERVATION_CREATORS,
        });
        await enforceRateLimit({
            db,
            scope: 'dashboard_reservation_create',
            subject: `${actor.uid}:${body.orgId || ''}:${body.locationId || ''}`,
            limit: 60,
        });

        const idempotencyHeader = req.headers?.['x-idempotency-key'];
        const result = await createReservation({
            ...body,
            idempotencyKey: String(idempotencyHeader || body.idempotencyKey || ''),
        }, {
            db,
            actor,
            requestId: prepared.requestId,
            requirePublished: false,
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
