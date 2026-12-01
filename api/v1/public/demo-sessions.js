import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    getClientIp,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    sendJson,
    verifyPublicAppCheck,
} from '../../_enterpriseApi.js';
import { createDemoSessionRecord } from '../../_demoSession.js';
import { emitProductTelemetry } from '../../_productTelemetry.js';

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;
    try {
        await verifyPublicAppCheck(req);
        const db = getAdminDb();
        await enforceRateLimit({
            db,
            scope: 'demo_session_create',
            subject: getClientIp(req),
            limit: 20,
        });
        const body = await readJsonBody(req, { maxBytes: 96 * 1024 });
        const session = createDemoSessionRecord(body);
        await db.collection('aiDemoSessions').doc(session.id).set(
            session.document
        );
        emitProductTelemetry('sandbox_session_created', {}, {
            success: true,
            productCount: session.document.catalog.items.length,
        });
        sendJson(res, 201, {
            ok: true,
            session: {
                id: session.id,
                token: session.token,
                expiresAt: new Date(session.expiresAt).toISOString(),
            },
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
