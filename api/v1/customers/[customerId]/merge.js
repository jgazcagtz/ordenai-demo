import { getAdminDb } from '../../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../../_enterpriseApi.js';
import { mergeScopedCustomers } from '../../../_crmCore.js';

const CUSTOMER_MERGERS = [
    'org_owner',
    'org_admin',
    'location_manager',
];

function routeCustomerId(req) {
    if (typeof req.query?.customerId === 'string') return req.query.customerId;
    const pathname = new URL(req.url || '/', 'https://ordenai.cloud').pathname;
    const parts = pathname.split('/').filter(Boolean);
    const customerIndex = parts.indexOf('customers');
    return decodeURIComponent(parts[customerIndex + 1] || '');
}

function idempotencyKey(req) {
    const value = req.headers?.['x-idempotency-key'];
    return Array.isArray(value) ? value[0] : String(value || '');
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const body = await readJsonBody(req, { maxBytes: 8 * 1024 });
        const sourceCustomerId = routeCustomerId(req);
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId: String(body.orgId || ''),
            locationId: String(body.locationId || ''),
            roles: CUSTOMER_MERGERS,
        });
        await enforceRateLimit({
            db,
            scope: 'crm_customer_merge',
            subject: `${actor.uid}:${body.orgId || ''}:${body.locationId || ''}`,
            limit: 30,
            windowMs: 60 * 60 * 1_000,
        });
        const result = await mergeScopedCustomers(sourceCustomerId, body, {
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
