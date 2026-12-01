import { getAdminDb } from '../../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../../_enterpriseApi.js';
import { transitionCanonicalOrder } from '../../../_orderCore.js';

const STATUS_MANAGERS = [
    'org_owner',
    'org_admin',
    'location_manager',
    'cashier',
    'server',
    'kitchen',
];

function routeOrderId(req) {
    if (typeof req.query?.orderId === 'string') return req.query.orderId;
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
            roles: STATUS_MANAGERS,
        });
        await enforceRateLimit({
            db,
            scope: 'order_status_change',
            subject: `${actor.uid}:${body.orgId || ''}:${body.locationId || ''}`,
            limit: 240,
        });

        const result = await transitionCanonicalOrder({
            orderId: routeOrderId(req),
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
