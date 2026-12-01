import { getAdminDb } from '../../../_firebaseAdmin.js';
import {
    handleEnterpriseError,
    prepareEnterpriseRequest,
    sendJson,
} from '../../../_enterpriseApi.js';
import {
    authenticateVerifiedUser,
    authorizeOrganization,
    listOrganizationMemberships,
} from '../../../_enterpriseTenancy.js';

function routeOrgId(req) {
    if (typeof req.query?.orgId === 'string') return req.query.orgId;
    const pathname = new URL(req.url || '/', 'https://ordenai.cloud').pathname;
    return decodeURIComponent(pathname.split('/').filter(Boolean).at(-2) || '');
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const orgId = routeOrgId(req);
        const user = await authenticateVerifiedUser(req);
        await authorizeOrganization(user, orgId, {
            db,
            roles: ['org_owner', 'org_admin'],
        });
        const memberships = await listOrganizationMemberships(orgId, { db });
        sendJson(res, 200, {
            ok: true,
            memberships,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
