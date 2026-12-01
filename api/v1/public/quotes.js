import { getAdminDb } from '../../_firebaseAdmin.js';
import { enforceRateLimit, getClientIp, handleEnterpriseError, prepareEnterpriseRequest, readJsonBody, sendJson, verifyPublicAppCheck } from '../../_enterpriseApi.js';
import { prepareLegacyCompatibleOrderInput } from '../../_legacyPublicCatalog.js';
import { createCanonicalQuote } from '../../_orderCore.js';

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;
    try {
        const db = getAdminDb();
        await verifyPublicAppCheck(req);
        await enforceRateLimit({ db, scope: 'public_quote', subject: getClientIp(req), limit: 60 });
        const body = await readJsonBody(req, { maxBytes: 96 * 1024 });
        const input = await prepareLegacyCompatibleOrderInput({ ...body, source: 'web' }, { db });
        const quote = await createCanonicalQuote(input, { db });
        sendJson(res, 201, { ok: true, quote, requestId: prepared.requestId });
    } catch (error) { handleEnterpriseError(res, error, prepared.requestId); }
}
