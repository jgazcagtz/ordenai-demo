import { getAdminDb } from '../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../_enterpriseApi.js';
import {
    listScopedCustomers,
    upsertScopedCustomer,
} from '../_crmCore.js';

const CUSTOMER_READERS = [
    'org_owner',
    'org_admin',
    'location_manager',
];
const CUSTOMER_WRITERS = [
    'org_owner',
    'org_admin',
    'location_manager',
];
const SUPPRESSION_READERS = new Set([
    'platform_admin',
    'org_owner',
    'org_admin',
    'location_manager',
]);

function queryValue(req, name) {
    if (typeof req.query?.[name] === 'string') return req.query[name];
    return new URL(req.url || '/', 'https://ordenai.cloud').searchParams.get(name) || '';
}

function idempotencyKey(req) {
    const value = req.headers?.['x-idempotency-key'];
    return Array.isArray(value) ? value[0] : String(value || '');
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, {
        methods: ['GET', 'POST'],
    });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        if (req.method === 'GET') {
            const orgId = queryValue(req, 'orgId');
            const locationId = queryValue(req, 'locationId');
            const actor = await requireEnterpriseActor(req, {
                db,
                orgId,
                locationId,
                roles: CUSTOMER_READERS,
            });
            await enforceRateLimit({
                db,
                scope: 'crm_customer_list',
                subject: `${actor.uid}:${orgId}:${locationId}`,
                limit: 240,
            });
            const includeSuppressed = queryValue(req, 'includeSuppressed') === 'true';
            if (includeSuppressed && !SUPPRESSION_READERS.has(actor.role)) {
                return sendJson(res, 403, {
                    ok: false,
                    code: 'access_forbidden',
                    error: 'You do not have access to suppressed customers',
                    requestId: prepared.requestId,
                });
            }
            const result = await listScopedCustomers({
                orgId,
                locationId,
                limit: queryValue(req, 'limit') || undefined,
                includeSuppressed,
            }, { db });
            sendJson(res, 200, {
                ok: true,
                ...result,
                requestId: prepared.requestId,
            });
            return;
        }

        const body = await readJsonBody(req, { maxBytes: 16 * 1024 });
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId: String(body.orgId || ''),
            locationId: String(body.locationId || ''),
            roles: CUSTOMER_WRITERS,
        });
        await enforceRateLimit({
            db,
            scope: 'crm_customer_upsert',
            subject: `${actor.uid}:${body.orgId || ''}:${body.locationId || ''}`,
            limit: 120,
        });
        const result = await upsertScopedCustomer(body, {
            db,
            actor,
            requestId: prepared.requestId,
            idempotencyKey: idempotencyKey(req),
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
