import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    getClientIp,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    sendJson,
} from '../../_enterpriseApi.js';
import {
    acceptOrganizationInvitation,
    authenticateVerifiedUser,
} from '../../_enterpriseTenancy.js';

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const actor = await authenticateVerifiedUser(req);
        await enforceRateLimit({
            db,
            scope: 'invitation_accept',
            subject: `${actor.uid}:${getClientIp(req)}`,
            limit: 20,
        });
        const body = await readJsonBody(req, { maxBytes: 16 * 1024 });
        const result = await acceptOrganizationInvitation(body, actor, {
            db,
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
