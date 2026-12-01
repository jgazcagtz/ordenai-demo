import { getAdminAuth } from './_firebaseAdmin.js';

const ALLOWED_METHODS = 'GET,POST,OPTIONS';
const ALLOWED_HEADERS = 'Content-Type,Authorization';
const DEFAULT_MAX_BODY_BYTES = 128 * 1024;
const DEFAULT_ALLOWED_ORIGINS = new Set([
    'https://ordenai.cloud',
    'https://www.ordenai.cloud',
    'http://localhost:5173',
    'http://localhost:3000',
]);
const VERCEL_PREVIEW_ORIGIN = /^https:\/\/[a-z0-9-]+\.vercel\.app$/i;

function configuredOrigins() {
    const configured = String(process.env.ORDENAI_ALLOWED_ORIGINS || '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
    return new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured]);
}

export function isAllowedOwnerOrigin(origin) {
    if (!origin || typeof origin !== 'string') return false;
    return configuredOrigins().has(origin) || VERCEL_PREVIEW_ORIGIN.test(origin);
}

export function applyOwnerCors(req, res) {
    const origin = String(req.headers.origin || '');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', ALLOWED_METHODS);
    res.setHeader('Access-Control-Allow-Headers', ALLOWED_HEADERS);
    res.setHeader('Access-Control-Max-Age', '86400');

    if (origin && isAllowedOwnerOrigin(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
    }

    if (req.method === 'OPTIONS') {
        if (!origin || !isAllowedOwnerOrigin(origin)) {
            sendJson(res, 403, { ok: false, code: 'origin_forbidden', error: 'Origin not allowed' });
            return true;
        }
        res.status(204).end();
        return true;
    }

    if (origin && !isAllowedOwnerOrigin(origin)) {
        sendJson(res, 403, { ok: false, code: 'origin_forbidden', error: 'Origin not allowed' });
        return true;
    }

    return false;
}

export function sendJson(res, statusCode, payload) {
    res.status(statusCode).setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(payload));
}

export function httpError(statusCode, message, code = 'request_failed') {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.code = code;
    return error;
}

export function handleApiError(res, error) {
    const statusCode = error?.statusCode || 500;
    const isSafeClientError = statusCode >= 400 && statusCode < 500;
    sendJson(res, statusCode, {
        ok: false,
        code: isSafeClientError ? (error?.code || 'request_failed') : 'internal_error',
        error: isSafeClientError ? (error?.message || 'Request failed') : 'Unexpected server error',
    });
}

function assertBodySize(raw, maxBytes) {
    if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
        throw httpError(413, 'Request body is too large', 'request_too_large');
    }
}

function parseBody(raw, contentType) {
    if (!raw) return {};
    if (contentType.includes('application/json')) {
        try {
            return JSON.parse(raw);
        } catch {
            throw httpError(400, 'Invalid JSON request body', 'invalid_json');
        }
    }
    if (contentType.includes('application/x-www-form-urlencoded')) {
        return Object.fromEntries(new URLSearchParams(raw));
    }
    throw httpError(415, 'Unsupported content type', 'unsupported_content_type');
}

export async function readRequestBody(req, { maxBytes = DEFAULT_MAX_BODY_BYTES } = {}) {
    if (req.body && typeof req.body === 'object') {
        assertBodySize(JSON.stringify(req.body), maxBytes);
        return req.body;
    }
    if (typeof req.body === 'string') {
        assertBodySize(req.body, maxBytes);
        const contentType = req.headers['content-type'] || '';
        return parseBody(req.body, contentType);
    }

    const chunks = [];
    let totalBytes = 0;
    for await (const chunk of req) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buffer.length;
        if (totalBytes > maxBytes) {
            throw httpError(413, 'Request body is too large', 'request_too_large');
        }
        chunks.push(buffer);
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    if (!raw) return {};

    const contentType = req.headers['content-type'] || '';
    return parseBody(raw, contentType);
}

export async function requireOwner(req, restaurantId) {
    const authorization = req.headers.authorization || '';
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) {
        throw httpError(401, 'Missing Firebase ID token', 'auth_required');
    }

    const decoded = await getAdminAuth().verifyIdToken(match[1]);
    if (!decoded?.uid) {
        throw httpError(401, 'Invalid Firebase ID token', 'auth_invalid');
    }
    if (restaurantId && decoded.uid !== restaurantId) {
        throw httpError(403, 'You can only manage integrations for your own restaurant', 'restaurant_forbidden');
    }
    return decoded;
}
