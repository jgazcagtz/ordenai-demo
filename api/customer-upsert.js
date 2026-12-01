import {
    applyOwnerCors,
    handleApiError,
    readRequestBody,
    requireOwner,
} from './_ownerAuth.js';
import { cleanString } from './_publicApi.js';

/**
 * Retained only as an authenticated migration tombstone. Customer/order
 * aggregates must be written by the canonical order command, never from
 * browser-supplied totals.
 */
export default async function handler(req, res) {
    if (applyOwnerCors(req, res)) return;

    try {
        if (req.method !== 'POST') {
            return res.status(405).json({ error: 'Method not allowed' });
        }
        const body = await readRequestBody(req, { maxBytes: 16 * 1024 });
        const restaurantId = cleanString(body.restaurantId, 120);
        await requireOwner(req, restaurantId);
        return res.status(410).json({
            ok: false,
            code: 'legacy_customer_writer_retired',
            error: 'Use the versioned customer and order APIs',
        });
    } catch (error) {
        return handleApiError(res, error);
    }
}
