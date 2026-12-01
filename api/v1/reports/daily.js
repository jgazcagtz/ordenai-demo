import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    EnterpriseApiError,
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    requireEnterpriseActor,
    sendJson,
} from '../../_enterpriseApi.js';
import {
    readDailyReports,
    rebuildDailyAggregates,
    ReportingCoreError,
} from '../../_reportingCore.js';

const REPORT_ROLES = [
    'org_owner',
    'org_admin',
    'location_manager',
    'analyst',
];
const REBUILD_ROLES = [
    'org_owner',
    'org_admin',
    'location_manager',
];

function queryValue(req, name) {
    const direct = req.query?.[name];
    if (typeof direct === 'string') return direct;
    return new URL(req.url || '/', 'https://ordenai.cloud').searchParams.get(name) || '';
}

function reportScope(req) {
    return {
        orgId: queryValue(req, 'orgId'),
        locationId: queryValue(req, 'locationId'),
        startDate: queryValue(req, 'startDate'),
        endDate: queryValue(req, 'endDate'),
    };
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, {
        methods: ['GET', 'POST'],
    });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const scope = reportScope(req);
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId: scope.orgId,
            locationId: scope.locationId,
            roles: req.method === 'POST' ? REBUILD_ROLES : REPORT_ROLES,
        });
        await enforceRateLimit({
            db,
            scope: req.method === 'POST' ? 'report_rebuild' : 'report_read',
            subject: `${actor.uid}:${scope.orgId}:${scope.locationId}`,
            limit: req.method === 'POST' ? 6 : 60,
        });

        let rebuild = null;
        if (req.method === 'POST') {
            rebuild = await rebuildDailyAggregates(scope, { db });
        }
        const report = await readDailyReports(scope, { db });
        sendJson(res, 200, {
            ok: true,
            report,
            ...(rebuild ? { rebuild } : {}),
            requestId: prepared.requestId,
        });
    } catch (error) {
        const mapped = error instanceof ReportingCoreError
            ? new EnterpriseApiError(
                error.statusCode || 400,
                error.code || 'report_request_failed',
                error.message
            )
            : error;
        handleEnterpriseError(res, mapped, prepared.requestId);
    }
}

export const __test__ = {
    reportScope,
    REPORT_ROLES,
    REBUILD_ROLES,
};
