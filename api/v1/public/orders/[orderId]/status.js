import { getAdminDb } from '../../../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    getClientIp,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    sendJson,
} from '../../../../_enterpriseApi.js';
import { getOrderStatusByToken } from '../../../../_orderCore.js';

function routeOrderId(req) {
    if (typeof req.query?.orderId === 'string') return req.query.orderId;
    const pathname = new URL(req.url || '/', 'https://ordenai.cloud').pathname;
    return decodeURIComponent(pathname.split('/').filter(Boolean).at(-2) || '');
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        await enforceRateLimit({
            db,
            scope: 'public_order_status',
            subject: getClientIp(req),
            limit: 30,
        });
        const token = typeof req.query?.token === 'string' ? req.query.token : '';
        const order = await getOrderStatusByToken(routeOrderId(req), token, { db });
        sendJson(res, 200, {
            ok: true,
            order,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
