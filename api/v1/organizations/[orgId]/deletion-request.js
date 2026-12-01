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
    cancelOrganizationDeletion,
    getOrganizationDeletionRequest,
    requestOrganizationDeletion,
} from '../../../_privacyOperations.js';

function routeOrgId(req) {
    if (typeof req.query?.orgId === 'string') return req.query.orgId;
    const parts = new URL(req.url || '/', 'https://ordenai.cloud')
        .pathname
        .split('/')
        .filter(Boolean);
    return decodeURIComponent(parts[parts.indexOf('organizations') + 1] || '');
}

function idempotencyKey(req) {
    const value = req.headers?.['x-idempotency-key'];
    return Array.isArray(value) ? value[0] : String(value || '');
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, {
        methods: ['GET', 'POST', 'DELETE'],
    });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const orgId = routeOrgId(req);
        const user = await authenticateVerifiedUser(req);
        const actor = await authorizeOrganization(user, orgId, {
            db,
            roles: ['org_owner'],
        });
        if (req.method === 'GET') {
            const result = await getOrganizationDeletionRequest(orgId, { db });
            sendJson(res, 200, {
                ok: true,
                ...result,
                requestId: prepared.requestId,
            });
            return;
        }

        await enforceRateLimit({
            db,
            scope: 'organization_deletion_workflow',
            subject: `${actor.uid}:${orgId}`,
            limit: 10,
            windowMs: 60 * 60 * 1_000,
        });
        const result = req.method === 'DELETE'
            ? await cancelOrganizationDeletion(orgId, {
                db,
                actor,
                requestId: prepared.requestId,
            })
            : await requestOrganizationDeletion(
                orgId,
                await readJsonBody(req, { maxBytes: 4 * 1024 }),
                {
                    db,
                    actor,
                    requestId: prepared.requestId,
                    idempotencyKey: idempotencyKey(req),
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
