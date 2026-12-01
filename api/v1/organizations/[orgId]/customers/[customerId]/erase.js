import { getAdminDb } from '../../../../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    sendJson,
} from '../../../../../_enterpriseApi.js';
import {
    authenticateVerifiedUser,
    authorizeOrganization,
} from '../../../../../_enterpriseTenancy.js';
import { eraseCustomerData } from '../../../../../_privacyOperations.js';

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
    return {
        orgId: parts[parts.indexOf('organizations') + 1] || '',
        customerId: parts[parts.indexOf('customers') + 1] || '',
    };
}
export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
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
            scope: 'customer_privacy_erasure',
            subject: `${actor.uid}:${orgId}`,
            limit: 20,
            windowMs: 60 * 60 * 1000,
        });
        const body = await readJsonBody(req, { maxBytes: 1024 });
        if (
            Object.keys(body).length !== 1 ||
            body.confirmation !== 'ERASE_CUSTOMER_DATA'
        ) {
            sendJson(res, 400, {
                ok: false,
                code: 'erasure_confirmation_required',
                error: 'Explicit customer erasure confirmation is required',
                requestId: prepared.requestId,
            });
            return;
        }
        const result = await eraseCustomerData({
            orgId,
            customerId,
        }, {
            db,
            actor,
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
