import { applyCors } from './_publicApi.js';

// Phone-number lookup exposed recent order/customer details. The capability is
// replaced by GET /api/v1/public/orders/:orderId/status?token=... where only a
// one-time opaque tracking token can authorize access.
export default async function handler(req, res) {
    if (!applyCors(req, res)) return;
    res.setHeader('Cache-Control', 'no-store');
    return res.status(410).json({
        ok: false,
        code: 'legacy_order_lookup_retired',
        error: 'Use the secure order tracking link',
    });
}
