import { createHash } from 'node:crypto';

const MAX_ROWS = 100;
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE = /(?<!\w)\+?\d[\d\s().-]{6,}\d(?!\w)/g;
const SECRET_KEY = /(?:token|secret|password|credential|authorization|cookie)/i;
const DIRECT_IDENTITY_KEY = /^(?:name|fullName|customerName|phone|customerPhone|email|customerEmail|address|deliveryAddress)$/i;

function record(value) {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value
        : {};
}

function boundedString(value, maximum = 300) {
    return typeof value === 'string'
        ? value.normalize('NFC').trim().slice(0, maximum)
        : '';
}

function boundedNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
}

export function redactDirectIdentifiers(value) {
    return boundedString(value, 8_000)
        .replace(EMAIL, '[redacted-email]')
        .replace(PHONE, '[redacted-phone]');
}

function customerRef(value, index) {
    const supplied = boundedString(record(value).customerRef, 80);
    if (/^customer-[a-z0-9_-]{1,64}$/i.test(supplied)) return supplied;
    return `customer-${String(index + 1).padStart(3, '0')}`;
}

function projectCustomer(value, index) {
    const source = record(value);
    return {
        customerRef: customerRef(source, index),
        totalOrders: Math.max(0, boundedNumber(source.totalOrders)),
        totalSpent: Math.max(0, boundedNumber(source.totalSpent)),
        daysInactive: Math.max(0, boundedNumber(source.daysInactive)),
        lastOrderDate: boundedString(source.lastOrderDate, 40),
        favoriteItems: Array.isArray(source.favoriteItems)
            ? source.favoriteItems
                .map((item) => boundedString(item, 120))
                .filter(Boolean)
                .slice(0, 20)
            : [],
    };
}

function projectOrder(value) {
    const source = record(value);
    return {
        id: boundedString(source.id, 128),
        status: boundedString(source.status, 40),
        source: boundedString(source.source, 40),
        currency: boundedString(source.currency, 3),
        totalMinor: boundedNumber(source.totalMinor),
        createdAt: boundedString(source.createdAt, 40),
        fulfillmentType: boundedString(
            record(source.fulfillment).type || source.orderType,
            40
        ),
        items: Array.isArray(source.items)
            ? source.items.slice(0, 50).map((item) => {
                const row = record(item);
                return {
                    productId: boundedString(row.productId || row.id, 128),
                    productName: boundedString(row.productName || row.name, 160),
                    quantity: Math.max(0, boundedNumber(row.quantity)),
                    lineTotalMinor: boundedNumber(row.lineTotalMinor),
                };
            })
            : [],
    };
}

function projectReservation(value) {
    const source = record(value);
    return {
        id: boundedString(source.id, 128),
        date: boundedString(source.date, 20),
        time: boundedString(source.time, 20),
        guests: Math.max(0, boundedNumber(source.guests)),
        status: boundedString(source.status, 40),
        tableId: boundedString(source.tableId, 128),
    };
}

function genericPrivacyProjection(value, depth = 0) {
    if (depth > 5) return null;
    if (typeof value === 'string') return redactDirectIdentifiers(value);
    if (typeof value === 'number' || typeof value === 'boolean' || value == null) {
        return value;
    }
    if (Array.isArray(value)) {
        return value.slice(0, MAX_ROWS).map((entry) =>
            genericPrivacyProjection(entry, depth + 1)
        );
    }
    const result = {};
    for (const [key, entry] of Object.entries(record(value)).slice(0, 100)) {
        if (SECRET_KEY.test(key) || DIRECT_IDENTITY_KEY.test(key)) continue;
        result[key] = genericPrivacyProjection(entry, depth + 1);
    }
    return result;
}

function parseJson(value) {
    if (typeof value !== 'string') return value;
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
}

function sanitizeToolMessage(message) {
    const source = record(message);
    const name = boundedString(source.name, 80);
    const parsed = parseJson(source.content);
    let content;
    if (name === 'list_customers') {
        content = Array.isArray(parsed)
            ? parsed.slice(0, MAX_ROWS).map(projectCustomer)
            : [];
    } else if (name === 'list_orders') {
        content = Array.isArray(parsed)
            ? parsed.slice(0, MAX_ROWS).map(projectOrder)
            : [];
    } else if (name === 'list_reservations') {
        content = Array.isArray(parsed)
            ? parsed.slice(0, MAX_ROWS).map(projectReservation)
            : [];
    } else {
        content = parsed === null
            ? redactDirectIdentifiers(source.content)
            : genericPrivacyProjection(parsed);
    }
    return {
        role: 'tool',
        name,
        tool_call_id: boundedString(source.tool_call_id, 128),
        content: typeof content === 'string'
            ? content
            : JSON.stringify(content),
    };
}

function sanitizeMessages(messages) {
    return messages.slice(-80).map((message) => {
        const source = record(message);
        if (source.role === 'tool') return sanitizeToolMessage(source);
        return {
            role: ['system', 'assistant', 'user'].includes(source.role)
                ? source.role
                : 'user',
            content: redactDirectIdentifiers(source.content),
            ...(Array.isArray(source.tool_calls)
                ? { tool_calls: genericPrivacyProjection(source.tool_calls) }
                : {}),
        };
    });
}

function sanitizeStructuredPrompt(mode, prompt) {
    const parsed = parseJson(prompt);
    if (mode === 'reengagement') {
        const source = record(parsed);
        return {
            customers: Array.isArray(source.customers)
                ? source.customers.slice(0, MAX_ROWS).map(projectCustomer)
                : [],
            restaurantName: boundedString(source.restaurantName, 160),
        };
    }
    if (mode === 'for_you') {
        const source = record(parsed);
        return {
            customerRef: /^customer-[a-z0-9_-]{1,64}$/i.test(
                boundedString(source.customerRef, 80)
            ) ? source.customerRef : 'customer-001',
            orderHistory: genericPrivacyProjection(source.orderHistory || []),
            fullMenu: genericPrivacyProjection(source.fullMenu || []),
            topSelling: genericPrivacyProjection(source.topSelling || []),
            restaurantName: boundedString(source.restaurantName, 160),
        };
    }
    if (Array.isArray(parsed)) return sanitizeMessages(parsed);
    if (parsed && typeof parsed === 'object') return genericPrivacyProjection(parsed);
    return redactDirectIdentifiers(prompt);
}

function sanitizeContext(value) {
    const source = record(value);
    return {
        language: boundedString(source.language, 20),
        locale: boundedString(source.locale, 20),
        currency: boundedString(source.currency, 3),
        orgId: boundedString(source.orgId, 128),
        locationId: boundedString(source.locationId, 128),
        restaurantId: boundedString(source.restaurantId, 128),
        restaurantName: boundedString(source.restaurantName, 160),
        restaurantStats: genericPrivacyProjection(source.restaurantStats || {}),
    };
}

export function sanitizeOwnerAiBody(body) {
    const source = record(body);
    const mode = boundedString(source.mode, 80);
    const prompt = sanitizeStructuredPrompt(mode, source.prompt);
    return {
        ...source,
        mode,
        prompt: typeof source.prompt === 'string' && !Array.isArray(prompt)
            ? JSON.stringify(prompt)
            : prompt,
        context: sanitizeContext(source.context),
    };
}

export function privacyProjectionDigest(value) {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export const __test__ = {
    projectCustomer,
    projectOrder,
    projectReservation,
    sanitizeMessages,
};
