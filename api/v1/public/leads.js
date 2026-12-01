import { FieldValue, getAdminDb } from '../../_firebaseAdmin.js';
import {
    EnterpriseApiError,
    enforceRateLimit,
    getClientIp,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    sendJson,
} from '../../_enterpriseApi.js';

const MAX_BODY_BYTES = 16 * 1024;
const LEAD_SOURCE = 'landing_contact_form';
const ALLOWED_FIELDS = new Set([
    'name',
    'email',
    'phone',
    'restaurantName',
    'message',
    'locale',
    'source',
    'website',
]);

function invalidLead() {
    throw new EnterpriseApiError(
        400,
        'invalid_lead',
        'Lead submission is invalid'
    );
}
function readBoundedString(body, field, {
    maxLength,
    required = false,
} = {}) {
    const value = body[field];
    if (value === undefined || value === null) {
        if (required) invalidLead();
        return '';
    }
    if (typeof value !== 'string') invalidLead();
    const normalized = value.trim();
    if ((required && !normalized) || normalized.length > maxLength) {
        invalidLead();
    }
    return normalized;
}

function readHeader(req, name, maxLength) {
    const raw = req.headers?.[name] ?? req.headers?.[name.toLowerCase()] ?? '';
    const value = Array.isArray(raw) ? raw[0] : String(raw);
    return value.trim().slice(0, maxLength);
}

export function normalizeLeadInput(body) {
    if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).some((field) => !ALLOWED_FIELDS.has(field))
    ) {
        invalidLead();
    }

    const website = readBoundedString(body, 'website', { maxLength: 200 });
    if (website) {
        return { isSpam: true };
    }

    const name = readBoundedString(body, 'name', {
        maxLength: 120,
        required: true,
    });
    const email = readBoundedString(body, 'email', {
        maxLength: 160,
        required: true,
    }).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalidLead();

    const phone = readBoundedString(body, 'phone', { maxLength: 40 });
    const restaurantName = readBoundedString(body, 'restaurantName', {
        maxLength: 160,
    });
    const message = readBoundedString(body, 'message', { maxLength: 2000 });
    const locale = readBoundedString(body, 'locale', { maxLength: 20 });
    if (locale && !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(locale)) {
        invalidLead();
    }

    const source = readBoundedString(body, 'source', { maxLength: 80 });
    if (source && source !== LEAD_SOURCE) invalidLead();

    return {
        isSpam: false,
        lead: {
            name,
            email,
            phone,
            restaurantName,
            message,
            locale,
            source: LEAD_SOURCE,
        },
    };
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        await enforceRateLimit({
            db,
            scope: 'public_lead_ip',
            subject: getClientIp(req),
            limit: 5,
            windowMs: 10 * 60_000,
        });

        const body = await readJsonBody(req, { maxBytes: MAX_BODY_BYTES });
        const normalized = normalizeLeadInput(body);
        if (normalized.isSpam) {
            sendJson(res, 202, {
                ok: true,
                accepted: true,
                requestId: prepared.requestId,
            });
            return;
        }

        const leadRef = db.collection('leads').doc();
        await leadRef.set({
            ...normalized.lead,
            status: 'new',
            schemaVersion: 1,
            userAgent: readHeader(req, 'user-agent', 500),
            referrer: readHeader(req, 'referer', 500),
            requestId: prepared.requestId,
            createdAt: FieldValue.serverTimestamp(),
        });

        sendJson(res, 202, {
            ok: true,
            accepted: true,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
