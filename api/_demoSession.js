import {
    createHmac,
    randomBytes,
    randomUUID,
    timingSafeEqual,
} from 'node:crypto';
import {
    majorToMinorUnits,
    normalizeCurrencyCode,
} from './_currency.js';
import { EnterpriseApiError } from './_enterpriseApi.js';

export const DEMO_SESSION_TTL_MS = 15 * 60 * 1000;

function demoError(statusCode, code, message) {
    throw new EnterpriseApiError(statusCode, code, message);
}

function signingSecret(override) {
    const secret = String(
        override ||
        process.env.ORDENAI_DEMO_SESSION_SECRET ||
        ''
    );
    if (secret.length < 32) {
        demoError(
            503,
            'demo_session_unavailable',
            'The sandbox is temporarily unavailable'
        );
    }
    return secret;
}

function cleanText(value, maximum, field, { required = false } = {}) {
    const text = typeof value === 'string'
        ? value.normalize('NFC').trim()
        : '';
    if (
        text.length > maximum ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text) ||
        (required && !text)
    ) {
        demoError(400, 'demo_session_invalid', `${field} is invalid`);
    }
    return text;
}

function base64url(value) {
    return Buffer.from(value).toString('base64url');
}

function signature(encoded, secret) {
    return createHmac('sha256', signingSecret(secret))
        .update(`ordenai-demo-session-v1.${encoded}`)
        .digest('base64url');
}

export function signDemoSession(payload, secret) {
    const encoded = base64url(JSON.stringify(payload));
    return `${encoded}.${signature(encoded, secret)}`;
}

export function verifyDemoSessionToken(token, secret, now = Date.now()) {
    const [encoded = '', suppliedSignature = '', extra] = String(token || '')
        .split('.');
    if (!encoded || !suppliedSignature || extra !== undefined) {
        demoError(401, 'demo_session_invalid', 'The sandbox session is invalid');
    }
    const expected = signature(encoded, secret);
    const suppliedBuffer = Buffer.from(suppliedSignature);
    const expectedBuffer = Buffer.from(expected);
    if (
        suppliedBuffer.length !== expectedBuffer.length ||
        !timingSafeEqual(suppliedBuffer, expectedBuffer)
    ) {
        demoError(401, 'demo_session_invalid', 'The sandbox session is invalid');
    }
    let payload;
    try {
        payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    } catch {
        demoError(401, 'demo_session_invalid', 'The sandbox session is invalid');
    }
    if (
        payload?.v !== 1 ||
        !/^[a-f0-9-]{36}$/i.test(String(payload.id || '')) ||
        !Number.isSafeInteger(payload.exp) ||
        payload.exp <= now ||
        payload.exp > now + DEMO_SESSION_TTL_MS + 60_000
    ) {
        demoError(401, 'demo_session_expired', 'The sandbox session has expired');
    }
    return payload;
}

function normalizedFulfillment(orderTypes) {
    const value = orderTypes && typeof orderTypes === 'object' ? orderTypes : {};
    const methods = [];
    if (value.dineIn === true) methods.push('dine_in');
    if (value.pickup === true) methods.push('pickup');
    if (value.delivery === true) methods.push('delivery');
    return methods.length ? methods : ['dine_in'];
}

export function buildDemoCatalog(input) {
    const config = input?.configuration && typeof input.configuration === 'object'
        ? input.configuration
        : {};
    let currency;
    try {
        currency = normalizeCurrencyCode(config.currencyCode || 'MXN');
    } catch {
        demoError(400, 'demo_session_invalid', 'currencyCode is invalid');
    }
    const locale = cleanText(config.defaultLanguage || 'es', 20, 'defaultLanguage') || 'es';
    const restaurantName = cleanText(
        config.restaurantName || config.name || 'Sandbox restaurant',
        160,
        'restaurantName',
        { required: true }
    );
    const products = Array.isArray(input?.products)
        ? input.products.slice(0, 100)
        : [];
    const items = products.map((product, index) => {
        const id = cleanText(product?.id || `item-${index + 1}`, 128, 'product.id', {
            required: true,
        });
        const name = cleanText(product?.name, 160, 'product.name', {
            required: true,
        });
        let priceMinor;
        try {
            priceMinor = majorToMinorUnits(product?.price, currency, {
                maximum: 100_000_000_000,
            });
        } catch {
            demoError(400, 'demo_session_invalid', 'product.price is invalid');
        }
        if (priceMinor < 0) {
            demoError(400, 'demo_session_invalid', 'product.price is invalid');
        }
        return {
            id,
            name,
            description: cleanText(product?.description, 400, 'product.description'),
            categoryId: cleanText(product?.category || 'menu', 128, 'product.category'),
            priceMinor,
            available: product?.available !== false,
            modifiers: [],
        };
    }).filter((item) => item.available);
    if (!items.length) {
        demoError(400, 'demo_menu_required', 'Add an available menu item to try AI');
    }
    return {
        slug: 'sandbox',
        revision: `sandbox-${randomBytes(8).toString('hex')}`,
        locale,
        currency,
        timezone: 'UTC',
        fulfillmentMethods: normalizedFulfillment(config.orderTypes),
        location: {
            name: restaurantName,
            description: cleanText(config.customInstructions, 500, 'customInstructions'),
            address: '',
            phone: '',
        },
        items,
    };
}

export function createDemoSessionRecord(input, options = {}) {
    const now = options.now ?? Date.now();
    const id = options.id || randomUUID();
    const expiresAt = now + DEMO_SESSION_TTL_MS;
    const catalog = buildDemoCatalog(input);
    const token = signDemoSession({ v: 1, id, exp: expiresAt }, options.secret);
    return {
        id,
        token,
        expiresAt,
        document: {
            catalog,
            expiresAt: new Date(expiresAt),
            createdAt: new Date(now),
            schemaVersion: 1,
        },
    };
}

export const __test__ = { signingSecret };
