import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    EnterpriseApiError,
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../_enterpriseApi.js';
import {
    ExpenseCoreError,
    updateExpenseRecord,
    voidExpenseRecord,
} from '../../_expenseCore.js';

const EXPENSE_MANAGERS = [
    'org_owner',
    'org_admin',
    'location_manager',
];

function routeExpenseId(req) {
    if (typeof req.query?.expenseId === 'string') return req.query.expenseId;
    const pathname = new URL(req.url || '/', 'https://ordenai.cloud').pathname;
    return decodeURIComponent(pathname.split('/').filter(Boolean).at(-1) || '');
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, {
        methods: ['PATCH', 'DELETE'],
    });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const body = await readJsonBody(req, { maxBytes: 16 * 1024 });
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId: body.orgId,
            locationId: body.locationId,
            roles: EXPENSE_MANAGERS,
        });
        await enforceRateLimit({
            db,
            scope: req.method === 'DELETE' ? 'expense_void' : 'expense_update',
            subject: `${actor.uid}:${body.orgId}:${body.locationId}`,
            limit: 120,
        });
        const command = {
            ...body,
            expenseId: routeExpenseId(req),
            requestId: prepared.requestId,
        };
        const result = req.method === 'DELETE'
            ? await voidExpenseRecord(command, actor, { db })
            : await updateExpenseRecord(command, actor, { db });
        sendJson(res, 200, {
            ok: true,
            ...result,
            requestId: prepared.requestId,
        });
    } catch (error) {
        const mapped = error instanceof ExpenseCoreError
            ? new EnterpriseApiError(
                error.statusCode || 400,
                error.code || 'expense_request_failed',
                error.message
            )
            : error;
        handleEnterpriseError(res, mapped, prepared.requestId);
    }
}

export const __test__ = {
    EXPENSE_MANAGERS,
    routeExpenseId,
};
