import { getAdminDb } from '../../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    sendJson,
} from '../../../_enterpriseApi.js';
import {
    authenticateVerifiedUser,
    authorizeOrganization,
} from '../../../_enterpriseTenancy.js';
import {
    getRetentionPolicy,
    setRetentionPolicy,
} from '../../../_privacyOperations.js';

function routeOrgId(req) {
    if (typeof req.query?.orgId === 'string') return req.query.orgId;
    const parts = new URL(req.url || '/', 'https://ordenai.cloud')
        .pathname
        .split('/')
        .filter(Boolean);
    return decodeURIComponent(parts[parts.indexOf('organizations') + 1] || '');
}
export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, {
        methods: ['GET', 'PUT'],
    });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const orgId = routeOrgId(req);
        const user = await authenticateVerifiedUser(req);
        const actor = await authorizeOrganization(user, orgId, {
            db,
            roles: ['org_owner', 'org_admin'],
        });
        if (req.method === 'GET') {
            const policy = await getRetentionPolicy(orgId, { db });
            sendJson(res, 200, {
                ok: true,
                policy,
                requestId: prepared.requestId,
            });
            return;
        }

        await enforceRateLimit({
            db,
            scope: 'organization_retention_update',
            subject: `${actor.uid}:${orgId}`,
            limit: 20,
            windowMs: 60 * 60 * 1000,
        });
        const body = await readJsonBody(req, { maxBytes: 8 * 1024 });
        const policy = await setRetentionPolicy(orgId, body, {
            db,
            actor,
            requestId: prepared.requestId,
        });
        sendJson(res, 200, {
            ok: true,
            policy,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
