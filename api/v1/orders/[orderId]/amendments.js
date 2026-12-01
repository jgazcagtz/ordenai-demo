import { getAdminDb } from '../../../_firebaseAdmin.js';
import { enforceRateLimit, handleEnterpriseError, prepareEnterpriseRequest, readJsonBody, requireEnterpriseActor, sendJson } from '../../../_enterpriseApi.js';
import { getOrderAmendment, proposeOrderAmendment } from '../../../_orderAmendmentCore.js';
export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET', 'POST'] });
    if (!prepared.ok) return;
    try {
        const db = getAdminDb(); const url = new URL(req.url || '/', 'https://ordenai.cloud');
        const body = req.method === 'POST' ? await readJsonBody(req, { maxBytes: 16 * 1024 }) : Object.fromEntries(url.searchParams);
        const orderId = typeof req.query?.orderId === 'string' ? req.query.orderId : decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-2) || '');
        const actor = await requireEnterpriseActor(req, { db, orgId: body.orgId, locationId: body.locationId, roles: ['org_owner', 'org_admin', 'location_manager', 'cashier'], capability: 'orders' });
        await enforceRateLimit({ db, scope: 'order_amendments', subject: actor.uid + ':' + body.orgId + ':' + body.locationId, limit: 30 });
        const input = { ...body, orderId, idempotencyKey: req.headers?.['x-idempotency-key'] || body.idempotencyKey };
        const result = req.method === 'POST' ? await proposeOrderAmendment(input, actor, { db }) : await getOrderAmendment(input, { db, actor });
        sendJson(res, 200, { ok: true, ...result, requestId: prepared.requestId });
    } catch (error) { handleEnterpriseError(res, error, prepared.requestId); }
}
