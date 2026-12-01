import { getAdminDb } from '../../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../../_enterpriseApi.js';
import { transitionReservation } from '../../../_reservationCore.js';

const RESERVATION_MANAGERS = [
    'org_owner',
    'org_admin',
    'location_manager',
    'cashier',
    'server',
];

function routeReservationId(req) {
    if (typeof req.query?.reservationId === 'string') return req.query.reservationId;
    const pathname = new URL(req.url || '/', 'https://ordenai.cloud').pathname;
    return decodeURIComponent(pathname.split('/').filter(Boolean).at(-2) || '');
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['PATCH'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const body = await readJsonBody(req, { maxBytes: 16 * 1024 });
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId: String(body.orgId || ''),
            locationId: String(body.locationId || ''),
            roles: RESERVATION_MANAGERS,
        });
        await enforceRateLimit({
            db,
            scope: 'reservation_status_change',
            subject: `${actor.uid}:${body.orgId || ''}:${body.locationId || ''}`,
            limit: 180,
        });
        const result = await transitionReservation({
            reservationId: routeReservationId(req),
            orgId: body.orgId,
            locationId: body.locationId,
            status: body.status,
        }, {
            db,
            actor,
            requestId: prepared.requestId,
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
