import { getAdminDb } from '../_firebaseAdmin.js';
import { enforceRateLimit, handleEnterpriseError, prepareEnterpriseRequest, readJsonBody, requireEnterpriseActor, sendJson } from '../_enterpriseApi.js';
import { createCanonicalQuote } from '../_orderCore.js';

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;
    try {
        const db = getAdminDb();
        const body = await readJsonBody(req, { maxBytes: 96 * 1024 });
        const actor = await requireEnterpriseActor(req, { db, orgId: body.orgId, locationId: body.locationId, roles: ['org_owner', 'org_admin', 'location_manager', 'cashier', 'server'] });
        await enforceRateLimit({ db, scope: 'dashboard_quote', subject: `${actor.uid}:${body.locationId}`, limit: 120 });
        const quote = await createCanonicalQuote({ ...body, source: 'dashboard' }, { db });
        sendJson(res, 201, { ok: true, quote, requestId: prepared.requestId });
    } catch (error) { handleEnterpriseError(res, error, prepared.requestId); }
}
