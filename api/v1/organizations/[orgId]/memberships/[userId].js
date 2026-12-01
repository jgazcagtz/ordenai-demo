import { getAdminDb } from '../../../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    sendJson,
} from '../../../../_enterpriseApi.js';
import {
    authenticateVerifiedUser,
    authorizeOrganization,
    updateOrganizationMembership,
} from '../../../../_enterpriseTenancy.js';

function routeParam(req, name, fallbackIndex) {
    if (typeof req.query?.[name] === 'string') return req.query[name];
    const parts = new URL(req.url || '/', 'https://ordenai.cloud')
        .pathname
        .split('/')
        .filter(Boolean);
    return decodeURIComponent(parts.at(fallbackIndex) || '');
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['PATCH'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const orgId = routeParam(req, 'orgId', -3);
        const userId = routeParam(req, 'userId', -1);
        const user = await authenticateVerifiedUser(req);
        const actor = await authorizeOrganization(user, orgId, {
            db,
            roles: ['org_owner', 'org_admin'],
        });
        await enforceRateLimit({
            db,
            scope: 'organization_membership_update',
            subject: `${actor.uid}:${orgId}`,
            limit: 120,
            windowMs: 60 * 60 * 1000,
        });
        const body = await readJsonBody(req, { maxBytes: 16 * 1024 });
        const result = await updateOrganizationMembership({
            ...body,
            orgId,
            userId,
        }, actor, {
            db,
            requestId: prepared.requestId,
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
