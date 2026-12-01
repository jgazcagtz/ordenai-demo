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
    createOrganizationLocation,
    listOrganizationLocations,
} from '../../../_enterpriseTenancy.js';

function routeOrgId(req) {
    if (typeof req.query?.orgId === 'string') return req.query.orgId;
    const pathname = new URL(req.url || '/', 'https://ordenai.cloud').pathname;
    return decodeURIComponent(pathname.split('/').filter(Boolean).at(-2) || '');
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET', 'POST'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const orgId = routeOrgId(req);
        const user = await authenticateVerifiedUser(req);
        const actor = await authorizeOrganization(user, orgId, {
            db,
            roles: ['org_owner', 'org_admin'],
        });
        if (req.method === 'POST') {
            await enforceRateLimit({
                db,
                scope: 'organization_location_create',
                subject: `${actor.uid}:${orgId}`,
                limit: 20,
                windowMs: 60 * 60 * 1000,
            });
            const body = await readJsonBody(req, { maxBytes: 16 * 1024 });
            const result = await createOrganizationLocation({
                ...body,
                orgId,
            }, actor, {
                db,
                requestId: prepared.requestId,
            });
            sendJson(res, result.created ? 201 : 200, {
                ok: true,
                ...result,
                requestId: prepared.requestId,
            });
            return;
        }
        const locations = await listOrganizationLocations(orgId, { db });
        sendJson(res, 200, {
            ok: true,
            locations,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
