import { getAdminDb } from '../../../../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
} from '../../../../../_enterpriseApi.js';
import {
    authenticateVerifiedUser,
    authorizeOrganization,
} from '../../../../../_enterpriseTenancy.js';
import { exportCustomerData } from '../../../../../_privacyOperations.js';

function routeParams(req) {
    if (
        typeof req.query?.orgId === 'string' &&
        typeof req.query?.customerId === 'string'
    ) {
        return {
            orgId: req.query.orgId,
            customerId: req.query.customerId,
        };
    }
    const parts = new URL(req.url || '/', 'https://ordenai.cloud')
        .pathname
        .split('/')
        .filter(Boolean)
        .map(decodeURIComponent);
    const organizationsIndex = parts.indexOf('organizations');
    const customersIndex = parts.indexOf('customers');
    return {
        orgId: parts[organizationsIndex + 1] || '',
        customerId: parts[customersIndex + 1] || '',
    };
}
function sendDownload(res, payload, customerId) {
    const body = JSON.stringify(payload, null, 2);
    const safeId = String(customerId).replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 80);
    res.status(200);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="ordenai-customer-${safeId}.json"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Length', Buffer.byteLength(body, 'utf8'));
    res.end(body);
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const { orgId, customerId } = routeParams(req);
        const user = await authenticateVerifiedUser(req);
        const actor = await authorizeOrganization(user, orgId, {
            db,
            roles: ['org_owner', 'org_admin'],
        });
        await enforceRateLimit({
            db,
            scope: 'customer_privacy_export',
            subject: `${actor.uid}:${orgId}`,
            limit: 20,
            windowMs: 60 * 60 * 1000,
        });
        const payload = await exportCustomerData({
            orgId,
            customerId,
        }, {
            db,
            actor,
            requestId: prepared.requestId,
        });
        sendDownload(res, payload, customerId);
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
