import { createHash, randomUUID } from 'node:crypto';
import { BusinessProfileError, assertLocationCapability } from '../shared/businessProfiles.js';
import { CommerceError } from './_commercePrimitives.js';
import { getAppCheck } from 'firebase-admin/app-check';
import { getAdminAuth, getAdminDb } from './_firebaseAdmin.js';
import { OrderCoreError } from './_orderCore.js';
import { KdsCoreError } from './_kdsCore.js';
import { captureServerException } from './_observability.js';

const DEFAULT_ORIGINS = [
    'https://ordenai.cloud',
    'http://localhost:5173',
    'http://localhost:3000',
];

export class EnterpriseApiError extends Error {
    constructor(statusCode, code, message) {
        super(message);
        this.name = 'EnterpriseApiError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

function allowedOrigins() {
    const configured = String(process.env.ORDENAI_ALLOWED_ORIGINS || '')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);
    const previewOrigin = process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : '';
    return new Set([...DEFAULT_ORIGINS, ...configured, previewOrigin].filter(Boolean));
}

function apiError(statusCode, code, message) {
    throw new EnterpriseApiError(statusCode, code, message);
}

function privilegedMfaRequired() {
    const configured = String(
        process.env.ORDENAI_REQUIRE_PRIVILEGED_MFA || ''
    ).trim().toLowerCase();
    if (configured) return configured !== 'false';
    return process.env.VERCEL_ENV === 'production';
}

export function hasTotpMfa(decoded) {
    return decoded?.firebase?.sign_in_second_factor === 'totp';
}

export function assertPrivilegedMfa(decoded, role) {
    if (!privilegedMfaRequired()) return;
    if (!['platform_admin', 'org_owner', 'org_admin'].includes(role)) return;
    if (!hasTotpMfa(decoded)) {
        apiError(
            403,
            'mfa_required',
            'Authenticator multi-factor verification is required'
        );
    }
}

function hash(value) {
    return createHash('sha256').update(String(value)).digest('hex');
}

function normalizedHeader(headers, name) {
    const value = headers?.[name] ?? headers?.[name.toLowerCase()];
    return Array.isArray(value) ? value[0] : String(value || '');
}

export function getRequestId(req) {
    const supplied = normalizedHeader(req.headers, 'x-request-id').trim();
    return /^[a-zA-Z0-9._:-]{8,128}$/.test(supplied) ? supplied : randomUUID();
}

export function getClientIp(req) {
    const forwarded = normalizedHeader(req.headers, 'x-forwarded-for')
        .split(',')[0]
        .trim();
    return forwarded || normalizedHeader(req.headers, 'x-real-ip').trim() || 'unknown';
}

export function sendJson(res, statusCode, payload, {
    cacheControl = 'no-store',
} = {}) {
    res.status(statusCode);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', cacheControl);
    res.end(JSON.stringify(payload));
}

export function prepareEnterpriseRequest(req, res, {
    methods,
    allowBrowser = true,
} = {}) {
    const requestId = getRequestId(req);
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    const allowedMethods = [...new Set([...(methods || []), 'OPTIONS'])];
    const origin = normalizedHeader(req.headers, 'origin').trim();
    if (origin && (!allowBrowser || !allowedOrigins().has(origin))) {
        sendJson(res, 403, {
            ok: false,
            code: 'origin_forbidden',
            error: 'Request origin is not allowed',
            requestId,
        });
        return { ok: false, requestId };
    }

    if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', allowedMethods.join(','));
    res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization,Content-Type,X-Firebase-AppCheck,X-Idempotency-Key,X-Request-Id'
    );
    res.setHeader('Access-Control-Max-Age', '600');

    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return { ok: false, requestId };
    }
    if (!methods?.includes(req.method)) {
        res.setHeader('Allow', allowedMethods.join(', '));
        sendJson(res, 405, {
            ok: false,
            code: 'method_not_allowed',
            error: 'Method not allowed',
            requestId,
        });
        return { ok: false, requestId };
    }

    return { ok: true, requestId };
}

export async function readJsonBody(req, { maxBytes = 64 * 1024 } = {}) {
    if (req.body !== undefined && req.body !== null) {
        let body = req.body;
        if (typeof body === 'string') {
            if (Buffer.byteLength(body, 'utf8') > maxBytes) {
                apiError(413, 'payload_too_large', 'Request body is too large');
            }
            try {
                body = JSON.parse(body || '{}');
            } catch {
                apiError(400, 'invalid_json', 'Request body must be valid JSON');
            }
        } else if (Buffer.byteLength(JSON.stringify(body), 'utf8') > maxBytes) {
            apiError(413, 'payload_too_large', 'Request body is too large');
        }

        if (!body || typeof body !== 'object' || Array.isArray(body)) {
            apiError(400, 'invalid_json', 'Request body must be a JSON object');
        }
        return body;
    }

    const chunks = [];
    let byteLength = 0;
    for await (const chunk of req) {
        byteLength += chunk.length;
        if (byteLength > maxBytes) {
            apiError(413, 'payload_too_large', 'Request body is too large');
        }
        chunks.push(chunk);
    }

    const raw = Buffer.concat(chunks).toString('utf8');
    try {
        const body = JSON.parse(raw || '{}');
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
            apiError(400, 'invalid_json', 'Request body must be a JSON object');
        }
        return body;
    } catch (error) {
        if (error instanceof EnterpriseApiError) throw error;
        apiError(400, 'invalid_json', 'Request body must be valid JSON');
    }
}

export async function verifyPublicAppCheck(req) {
    const required = process.env.ORDENAI_REQUIRE_APP_CHECK === 'true' ||
        (
            process.env.ORDENAI_REQUIRE_APP_CHECK !== 'false' &&
            process.env.VERCEL_ENV === 'production'
        );
    const token = normalizedHeader(req.headers, 'x-firebase-appcheck').trim();

    if (!token && !required) return null;
    if (!token) {
        apiError(401, 'app_check_required', 'App verification is required');
    }

    try {
        // Ensure the default app is initialized by the repository's credential helper.
        getAdminDb();
        return await getAppCheck().verifyToken(token);
    } catch {
        apiError(401, 'app_check_invalid', 'App verification failed');
    }
}

export async function enforceRateLimit({
    db = getAdminDb(),
    scope,
    subject,
    limit,
    windowMs = 60_000,
}) {
    const safeScope = String(scope || '').slice(0, 80);
    const safeSubject = String(subject || '').slice(0, 300);
    if (!safeScope || !safeSubject || !Number.isSafeInteger(limit) || limit < 1) {
        apiError(500, 'rate_limit_misconfigured', 'Request could not be processed');
    }

    const bucket = Math.floor(Date.now() / windowMs);
    const ref = db.collection('apiRateLimits').doc(
        hash(`${safeScope}:${safeSubject}:${bucket}`)
    );
    const allowed = await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        const count = snapshot.exists ? Number(snapshot.data()?.count || 0) : 0;
        if (count >= limit) return false;
        transaction.set(ref, {
            scope: safeScope,
            subjectHash: hash(safeSubject),
            bucket,
            count: count + 1,
            expiresAt: new Date((bucket + 2) * windowMs),
            updatedAt: new Date(),
        }, { merge: true });
        return true;
    });

    if (!allowed) {
        apiError(429, 'rate_limited', 'Too many requests; try again shortly');
    }
}

export async function requireEnterpriseActor(req, {
    db = getAdminDb(),
    orgId,
    locationId,
    roles,
    capability,
} = {}) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(String(orgId || '')) ||
        !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(String(locationId || ''))) {
        apiError(400, 'invalid_scope', 'A valid organization and location are required');
    }

    const authorization = normalizedHeader(req.headers, 'authorization');
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) apiError(401, 'auth_required', 'Authentication is required');

    let decoded;
    try {
        decoded = await getAdminAuth().verifyIdToken(match[1]);
    } catch {
        apiError(401, 'auth_invalid', 'Authentication failed');
    }
    if (!decoded?.uid) apiError(401, 'auth_invalid', 'Authentication failed');
    if (decoded.email_verified !== true) {
        apiError(
            403,
            'email_verification_required',
            'Verify your email before continuing'
        );
    }

    const checkCapability = async () => {
        if (!capability) return;
        const [locationSnapshot, organizationSnapshot] = await Promise.all([
            db.collection('locations').doc(locationId).get(),
            db.collection('organizations').doc(orgId).get(),
        ]);
        if (!locationSnapshot.exists || locationSnapshot.data()?.orgId !== orgId) apiError(404, 'location_not_found', 'Location not found');
        assertLocationCapability(locationSnapshot.data(), capability, organizationSnapshot.data());
    };
    if (decoded.platformAdmin === true) {
        assertPrivilegedMfa(decoded, 'platform_admin');
        await checkCapability();
        return {
            uid: decoded.uid,
            role: 'platform_admin',
            kind: 'user',
            platformAdmin: true,
        };
    }

    const organizationRef = db.collection('organizations').doc(orgId);
    const membershipRef = organizationRef
        .collection('members')
        .doc(decoded.uid);
    const [organizationSnapshot, membershipSnapshot] = await Promise.all([
        organizationRef.get(),
        membershipRef.get(),
    ]);
    if (!organizationSnapshot.exists) {
        apiError(404, 'organization_not_found', 'Organization not found');
    }
    const organizationStatus = organizationSnapshot.data()?.status || 'active';
    if (organizationStatus !== 'active') {
        apiError(
            403,
            organizationStatus === 'suspended'
                ? 'organization_suspended'
                : 'organization_inactive',
            organizationStatus === 'suspended'
                ? 'Organization access is suspended'
                : 'Organization access is inactive'
        );
    }
    if (membershipSnapshot.exists) {
        const membership = membershipSnapshot.data();
        const locationIds = Array.isArray(membership.locationIds)
            ? membership.locationIds
            : [];
        const hasLocationAccess = ['org_owner', 'org_admin'].includes(membership.role) ||
            locationIds.includes('*') ||
            locationIds.includes(locationId);
        if (membership.status !== 'active' ||
            !hasLocationAccess ||
            (roles?.length && !roles.includes(membership.role))) {
            apiError(403, 'access_forbidden', 'You do not have access to this location');
        }
        assertPrivilegedMfa(decoded, membership.role);
        await checkCapability();
        return {
            uid: decoded.uid,
            role: membership.role,
            kind: 'user',
            platformAdmin: false,
        };
    }

    apiError(403, 'access_forbidden', 'You do not have access to this location');
}

export function handleEnterpriseError(res, error, requestId) {
    const known = error instanceof EnterpriseApiError ||
        error instanceof OrderCoreError ||
        error instanceof KdsCoreError || error instanceof BusinessProfileError || error instanceof CommerceError;
    const statusCode = known ? error.statusCode : 500;
    const code = known ? error.code : 'internal_error';
    const message = known ? error.message : 'Request could not be processed';

    if (!known) {
        console.error(JSON.stringify({
            level: 'error',
            event: 'enterprise_api_error',
            requestId,
            code,
            errorName: error?.name || 'Error',
        }));
        void captureServerException(error, {
            requestId,
            code,
            errorName: error?.name || 'Error',
        });
    }

    sendJson(res, statusCode, {
        ok: false,
        code,
        error: message,
        requestId,
    });
}

export const __test__ = {
    allowedOrigins,
    hash,
    hasTotpMfa,
    normalizedHeader,
};
