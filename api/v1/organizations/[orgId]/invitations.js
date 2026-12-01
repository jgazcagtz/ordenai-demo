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
    createOrganizationInvitation,
} from '../../../_enterpriseTenancy.js';

function routeOrgId(req) {
    if (typeof req.query?.orgId === 'string') return req.query.orgId;
    const pathname = new URL(req.url || '/', 'https://ordenai.cloud').pathname;
    return decodeURIComponent(pathname.split('/').filter(Boolean).at(-2) || '');
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const orgId = routeOrgId(req);
        const user = await authenticateVerifiedUser(req);
        const actor = await authorizeOrganization(user, orgId, {
            db,
            roles: ['org_owner', 'org_admin'],
        });
        await enforceRateLimit({
            db,
            scope: 'organization_invitation',
            subject: `${actor.uid}:${orgId}`,
            limit: 30,
            windowMs: 60 * 60 * 1000,
        });
        const body = await readJsonBody(req, { maxBytes: 16 * 1024 });
        const result = await createOrganizationInvitation({
            ...body,
            orgId,
        }, actor, {
            db,
            requestId: prepared.requestId,
        });
        sendJson(res, 201, {
            ok: true,
            ...result,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
