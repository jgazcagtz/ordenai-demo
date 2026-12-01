import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../_enterpriseApi.js';
import { updateScopedCustomer } from '../../_crmCore.js';

const CUSTOMER_WRITERS = [
    'org_owner',
    'org_admin',
    'location_manager',
];

function routeCustomerId(req) {
    if (typeof req.query?.customerId === 'string') return req.query.customerId;
    const pathname = new URL(req.url || '/', 'https://ordenai.cloud').pathname;
    return decodeURIComponent(pathname.split('/').filter(Boolean).at(-1) || '');
}

function idempotencyKey(req) {
    const value = req.headers?.['x-idempotency-key'];
    return Array.isArray(value) ? value[0] : String(value || '');
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['PATCH'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const body = await readJsonBody(req, { maxBytes: 16 * 1024 });
        const customerId = routeCustomerId(req);
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId: String(body.orgId || ''),
            locationId: String(body.locationId || ''),
            roles: CUSTOMER_WRITERS,
        });
        await enforceRateLimit({
            db,
            scope: 'crm_customer_update',
            subject: `${actor.uid}:${body.orgId || ''}:${body.locationId || ''}`,
            limit: 120,
        });
        const result = await updateScopedCustomer(customerId, body, {
            db,
            actor,
            requestId: prepared.requestId,
            idempotencyKey: idempotencyKey(req),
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
