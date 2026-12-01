import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../_enterpriseApi.js';
import {
    readLocationPaymentHandoffs,
    saveLocationPaymentHandoffs,
} from '../../_locationSettingsCore.js';

const PAYMENT_SETTINGS_ROLES = [
    'org_owner',
    'org_admin',
    'location_manager',
];

function queryValue(req, name) {
    const direct = req.query?.[name];
    if (typeof direct === 'string') return direct;
    return new URL(req.url || '/', 'https://ordenai.cloud')
        .searchParams.get(name) || '';
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, {
        methods: ['GET', 'PUT'],
    });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const body = req.method === 'PUT'
            ? await readJsonBody(req, { maxBytes: 32 * 1024 })
            : {};
        const orgId = req.method === 'PUT'
            ? body.orgId
            : queryValue(req, 'orgId');
        const locationId = req.method === 'PUT'
            ? body.locationId
            : queryValue(req, 'locationId');
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId,
            locationId,
            roles: PAYMENT_SETTINGS_ROLES,
        });
        await enforceRateLimit({
            db,
            scope: req.method === 'PUT'
                ? 'payment_handoffs_write'
                : 'payment_handoffs_read',
            subject: `${actor.uid}:${orgId}:${locationId}`,
            limit: req.method === 'PUT' ? 30 : 120,
        });
        if (req.method === 'GET') {
            const settings = await readLocationPaymentHandoffs(
                { orgId, locationId },
                { db }
            );
            sendJson(res, 200, {
                ok: true,
                settings,
                requestId: prepared.requestId,
            });
            return;
        }
        const result = await saveLocationPaymentHandoffs(
            { ...body, orgId, locationId },
            actor,
            { db }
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
