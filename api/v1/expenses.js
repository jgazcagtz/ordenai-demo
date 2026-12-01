import { getAdminDb } from '../_firebaseAdmin.js';
import {
    EnterpriseApiError,
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../_enterpriseApi.js';
import {
    createExpense,
    ExpenseCoreError,
    listExpenses,
} from '../_expenseCore.js';

const EXPENSE_READERS = [
    'org_owner',
    'org_admin',
    'location_manager',
    'analyst',
];
const EXPENSE_MANAGERS = [
    'org_owner',
    'org_admin',
    'location_manager',
];

function queryValue(req, name) {
    const direct = req.query?.[name];
    if (typeof direct === 'string') return direct;
    return new URL(req.url || '/', 'https://ordenai.cloud')
        .searchParams
        .get(name) || '';
}

function idempotencyKey(req, body) {
    return String(
        req.headers?.['x-idempotency-key'] ||
        body.idempotencyKey ||
        ''
    ).trim();
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, {
        methods: ['GET', 'POST'],
    });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const body = req.method === 'POST'
            ? await readJsonBody(req, { maxBytes: 16 * 1024 })
            : null;
        const scope = body || {
            orgId: queryValue(req, 'orgId'),
            locationId: queryValue(req, 'locationId'),
            startDate: queryValue(req, 'startDate'),
            endDate: queryValue(req, 'endDate'),
        };
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId: scope.orgId,
            locationId: scope.locationId,
            roles: req.method === 'POST' ? EXPENSE_MANAGERS : EXPENSE_READERS,
        });
        await enforceRateLimit({
            db,
            scope: req.method === 'POST' ? 'expense_create' : 'expense_read',
            subject: `${actor.uid}:${scope.orgId}:${scope.locationId}`,
            limit: req.method === 'POST' ? 60 : 120,
        });

        if (req.method === 'POST') {
            const result = await createExpense({
                ...body,
                idempotencyKey: idempotencyKey(req, body),
                requestId: prepared.requestId,
            }, actor, { db });
            sendJson(res, result.created ? 201 : 200, {
                ok: true,
                ...result,
                requestId: prepared.requestId,
            });
            return;
        }

        const expenses = await listExpenses(scope, { db });
        sendJson(res, 200, {
            ok: true,
            expenses,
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
    EXPENSE_READERS,
    idempotencyKey,
};
