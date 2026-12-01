import { getAdminDb } from '../../_firebaseAdmin.js';
import { EnterpriseApiError, enforceRateLimit, getClientIp, handleEnterpriseError, prepareEnterpriseRequest, readJsonBody, sendJson, verifyPublicAppCheck } from '../../_enterpriseApi.js';
import { createPublicServiceRequest, RetailCoreError } from '../../_retailCore.js';
import { BusinessProfileError } from '../../../shared/businessProfiles.js';

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;
    try {
        const db = getAdminDb();
        await verifyPublicAppCheck(req);
        await enforceRateLimit({ db, scope: 'public_service_ip', subject: getClientIp(req), limit: 5 });
        const body = await readJsonBody(req, { maxBytes: 8 * 1024 });
        if (typeof body.slug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,119}$/.test(body.slug)) throw new EnterpriseApiError(400, 'invalid_service_business', 'Use a valid business link');
        await enforceRateLimit({ db, scope: 'public_service_location', subject: body.slug, limit: 30 });
        const result = await createPublicServiceRequest(body, { db });
        sendJson(res, result.replayed ? 200 : 201, { ok: true, ...result });
    } catch (error) {
        handleEnterpriseError(res, error instanceof RetailCoreError || error instanceof BusinessProfileError
            ? new EnterpriseApiError(error.statusCode, error.code, error.message) : error, prepared.requestId);
    }
}
