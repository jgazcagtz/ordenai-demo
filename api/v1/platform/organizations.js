import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    assertPrivilegedMfa,
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    sendJson,
} from '../../_enterpriseApi.js';
import { authenticateVerifiedUser } from '../../_enterpriseTenancy.js';

function timestampIso(value) {
    const date = value?.toDate?.() ||
        (value instanceof Date ? value : new Date(value || 0));
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function cleanQuery(value) {
    return String(value || '').normalize('NFC').trim().toLowerCase().slice(0, 100);
}

function cleanOrganizationId(value) {
    const organizationId = String(value || '').normalize('NFC').trim().slice(0, 128);
    return /^[A-Za-z0-9_-]+$/.test(organizationId) ? organizationId : '';
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET'] });
    if (!prepared.ok) return;
    try {
        const actor = await authenticateVerifiedUser(req);
        if (actor.platformAdmin !== true) {
            return sendJson(res, 403, {
                ok: false,
                code: 'platform_admin_required',
                error: 'Platform administrator access is required',
                requestId: prepared.requestId,
            });
        }
        assertPrivilegedMfa(actor.decodedToken, 'platform_admin');
        const db = getAdminDb();
        await enforceRateLimit({
            db,
            scope: 'platform_organization_search',
            subject: actor.uid,
            limit: 120,
            windowMs: 60 * 60 * 1000,
        });
        const query = cleanQuery(req.query?.q);
        const selectedOrgId = cleanOrganizationId(req.query?.orgId);
        const snapshot = await db.collection('organizations').limit(100).get();
        const organizations = snapshot.docs.map((doc) => {
            const data = doc.data() || {};
            return {
                id: doc.id,
                name: String(data.name || ''),
                status: String(data.status || 'active'),
                statusReason: String(data.statusReason || ''),
                defaultLocale: String(data.defaultLocale || ''),
                defaultCurrency: String(data.defaultCurrency || ''),
                updatedAt: timestampIso(data.updatedAt),
            };
        }).filter((organization) =>
            !query ||
            organization.id.toLowerCase().includes(query) ||
            organization.name.toLowerCase().includes(query)
        ).slice(0, 50);

        let auditHistory = [];
        if (selectedOrgId) {
            const auditSnapshot = await db.collection('auditEvents')
                .where('orgId', '==', selectedOrgId)
                .limit(50)
                .get();
            auditHistory = auditSnapshot.docs.map((doc) => {
                const data = doc.data() || {};
                return {
                    id: doc.id,
                    type: String(data.type || ''),
                    fromStatus: String(data.fromStatus || data.previousStatus || ''),
                    toStatus: String(data.toStatus || data.nextStatus || ''),
                    reason: String(data.reason || ''),
                    actorUid: String(data.actorUid || ''),
                    createdAt: timestampIso(data.createdAt),
                };
            }).sort((left, right) =>
                String(right.createdAt || '').localeCompare(String(left.createdAt || ''))
            );
        }
        sendJson(res, 200, {
            ok: true,
            organizations,
            auditHistory,
            truncated: snapshot.docs.length >= 100,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
