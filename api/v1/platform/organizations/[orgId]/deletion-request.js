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
} from '../../../../_enterpriseTenancy.js';
import {
    reviewOrganizationDeletion,
} from '../../../../_privacyOperations.js';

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
        methods: ['PATCH'],
    });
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
        const orgId = routeOrgId(req);
        await enforceRateLimit({
            db,
            scope: 'platform_organization_deletion_review',
            subject: actor.uid,
            limit: 30,
            windowMs: 60 * 60 * 1_000,
        });
        const result = await reviewOrganizationDeletion(
            orgId,
            await readJsonBody(req, { maxBytes: 4 * 1024 }),
            {
                db,
                actor,
                requestId: prepared.requestId,
            }
        );
        sendJson(res, 200, {
            ok: true,
            ...result,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
