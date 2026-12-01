import { getAdminDb } from '../../../../_firebaseAdmin.js';
import { enforceRateLimit, getClientIp, handleEnterpriseError, prepareEnterpriseRequest, readJsonBody, sendJson, verifyPublicAppCheck } from '../../../../_enterpriseApi.js';
import { decideOrderAmendment, getOrderAmendment } from '../../../../_orderAmendmentCore.js';
export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET', 'POST'] });
    if (!prepared.ok) return;
    try {
        const db = getAdminDb(); const url = new URL(req.url || '/', 'https://ordenai.cloud');
        if (req.method === 'POST') await verifyPublicAppCheck(req);
        await enforceRateLimit({ db, scope: 'public_order_amendment', subject: getClientIp(req), limit: 30 });
        const body = req.method === 'POST' ? await readJsonBody(req, { maxBytes: 4 * 1024 }) : { trackingToken: req.query?.token || url.searchParams.get('token') || '' };
        const orderId = typeof req.query?.orderId === 'string' ? req.query.orderId : decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-2) || '');
        const input = { ...body, orderId, idempotencyKey: req.headers?.['x-idempotency-key'] || body.idempotencyKey };
        const result = req.method === 'POST' ? await decideOrderAmendment(input, { db }) : await getOrderAmendment(input, { db });
        sendJson(res, 200, { ok: true, ...result, requestId: prepared.requestId });
    } catch (error) { handleEnterpriseError(res, error, prepared.requestId); }
}
