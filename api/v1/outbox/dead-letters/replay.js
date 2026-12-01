import { getAdminDb } from '../../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../../_enterpriseApi.js';
import { replayDeadLetterEvents } from '../../../_outboxOperations.js';

const OUTBOX_OPERATORS = [
    'org_owner',
    'org_admin',
    'location_manager',
];

function idempotencyKey(req) {
    const value = req.headers?.['x-idempotency-key'];
    return Array.isArray(value) ? value[0] : String(value || '');
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const body = await readJsonBody(req, { maxBytes: 8 * 1024 });
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId: String(body.orgId || ''),
            locationId: String(body.locationId || ''),
            roles: OUTBOX_OPERATORS,
        });
        await enforceRateLimit({
            db,
            scope: 'outbox_dead_letter_replay',
            subject: `${actor.uid}:${body.orgId || ''}:${body.locationId || ''}`,
            limit: 30,
            windowMs: 60 * 60 * 1_000,
        });
        const result = await replayDeadLetterEvents(body, {
            db,
            actor,
            requestId: prepared.requestId,
            idempotencyKey: idempotencyKey(req),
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
