import { getAdminDb } from '../../../../_firebaseAdmin.js';
import {
    assertPrivilegedMfa,
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    sendJson,
} from '../../../../_enterpriseApi.js';
import {
    authenticateVerifiedUser,
    setOrganizationOperationalStatus,
} from '../../../../_enterpriseTenancy.js';

function routeOrgId(req) {
    if (typeof req.query?.orgId === 'string') return req.query.orgId;
    const pathname = new URL(req.url || '/', 'https://ordenai.cloud').pathname;
    return decodeURIComponent(pathname.split('/').filter(Boolean).at(-2) || '');
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['PATCH'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const user = await authenticateVerifiedUser(req);
        if (user.platformAdmin !== true) {
            sendJson(res, 403, {
                ok: false,
                code: 'platform_admin_required',
                error: 'Platform administrator access is required',
                requestId: prepared.requestId,
            });
            return;
        }
        assertPrivilegedMfa(user.decodedToken, 'platform_admin');
        const actor = { ...user, role: 'platform_admin' };
        await enforceRateLimit({
            db,
            scope: 'platform_organization_status',
            subject: actor.uid,
            limit: 60,
            windowMs: 60 * 60 * 1000,
        });
        const body = await readJsonBody(req, { maxBytes: 8 * 1024 });
        const result = await setOrganizationOperationalStatus({
            ...body,
            orgId: routeOrgId(req),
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
