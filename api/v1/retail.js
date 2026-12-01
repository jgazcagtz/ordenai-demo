import { getAdminDb } from '../_firebaseAdmin.js';
import { EnterpriseApiError, enforceRateLimit, handleEnterpriseError, prepareEnterpriseRequest, readJsonBody, requireEnterpriseActor, sendJson } from '../_enterpriseApi.js';
import { executeRetailOperation, listRetailWorkspace, RetailCoreError } from '../_retailCore.js';
import { BusinessProfileError } from '../../shared/businessProfiles.js';

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET', 'POST'] });
    if (!prepared.ok) return;
    try {
        const db = getAdminDb();
        const command = req.method === 'POST' ? await readJsonBody(req, { maxBytes: 16 * 1024 })
            : Object.fromEntries(new URL(req.url, 'https://ordenai.cloud').searchParams);
        const actor = await requireEnterpriseActor(req, { db, orgId: command.orgId, locationId: command.locationId,
            roles: req.method === 'POST' ? ['org_owner', 'org_admin', 'location_manager', 'cashier'] : ['org_owner', 'org_admin', 'location_manager', 'cashier', 'analyst'] });
        await enforceRateLimit({ db, scope: 'retail_operations', subject: `${actor.uid}:${command.orgId}:${command.locationId}`, limit: 120 });
        const result = req.method === 'POST'
            ? await executeRetailOperation({ ...command, idempotencyKey: req.headers?.['x-idempotency-key'] || command.idempotencyKey, requestId: prepared.requestId }, actor, { db })
            : await listRetailWorkspace(command, actor, { db });
        sendJson(res, 200, { ok: true, ...result, requestId: prepared.requestId });
    } catch (error) {
        handleEnterpriseError(res, error instanceof RetailCoreError || error instanceof BusinessProfileError
            ? new EnterpriseApiError(error.statusCode, error.code, error.message) : error, prepared.requestId);
    }
}
