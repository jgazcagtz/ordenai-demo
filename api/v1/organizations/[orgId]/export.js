import { getAdminDb } from '../../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
} from '../../../_enterpriseApi.js';
import {
    authenticateVerifiedUser,
    authorizeOrganization,
} from '../../../_enterpriseTenancy.js';
import { exportOrganizationData } from '../../../_privacyOperations.js';

function routeOrgId(req) {
    if (typeof req.query?.orgId === 'string') return req.query.orgId;
    const parts = new URL(req.url || '/', 'https://ordenai.cloud')
        .pathname
        .split('/')
        .filter(Boolean);
    return decodeURIComponent(parts[parts.indexOf('organizations') + 1] || '');
}
function sendDownload(res, payload, orgId) {
    const body = JSON.stringify(payload, null, 2);
    const safeId = String(orgId).replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 80);
    res.status(200);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="ordenai-organization-${safeId}.json"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Length', Buffer.byteLength(body, 'utf8'));
    res.end(body);
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET'] });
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
            scope: 'organization_privacy_export',
            subject: `${actor.uid}:${orgId}`,
            limit: 5,
            windowMs: 60 * 60 * 1000,
        });
        const payload = await exportOrganizationData(orgId, {
            db,
            actor,
            requestId: prepared.requestId,
        });
        sendDownload(res, payload, orgId);
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
