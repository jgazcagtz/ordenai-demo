import { applyOwnerCors, sendJson } from './_ownerAuth.js';

// The legacy proxy accepted a bot token from the browser and relayed arbitrary
// Telegram API actions. Ordering integrations now use the authenticated
// /api/integrations/telegram endpoint and signed webhook route instead.
export default async function handler(req, res) {
    if (applyOwnerCors(req, res)) return;
    res.setHeader('Cache-Control', 'no-store');
    sendJson(res, 410, {
        ok: false,
        code: 'legacy_endpoint_retired',
        error: 'This legacy integration endpoint has been retired',
    });
}
