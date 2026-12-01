import {
    createHash,
    randomBytes,
    timingSafeEqual,
} from 'node:crypto';
import { FieldValue, getAdminDb } from './_firebaseAdmin.js';
import {
    majorToMinorUnits,
    minorToMajorUnits,
    normalizeCurrencyCode,
} from './_currency.js';
import {
    businessHoursAllow,
    normalizeBusinessHours,
    normalizeFulfillmentMethods,
} from './_locationAvailability.js';
import {
    getTenantOrderRouting,
    ORDER_ROUTING_MODES,
    resolveTenantOrderRouting,
} from './_tenantOrderRouting.js';

import { normalizeSaleQuantity, normalizeRetailItem, normalizeDeliveryPolicy, integerRatio, directStockDocumentId, loadPublishedCatalogItems } from './_commercePrimitives.js';
import { validateDirectStock } from './_directInventory.js';
import { normalizeBusinessProfile } from '../shared/businessProfiles.js';
import { availableDirectQuantityScaled, consumeDirectStockLots, restoreDirectStockLots } from './_inventoryLots.js';
import { resolveFulfillmentWindow, localDateAt } from '../shared/fulfillmentWindows.js';

const SCHEMA_VERSION = 1;
const MAX_ORDER_ITEMS = 50;
const MAX_QUANTITY = 1_000_000;
const MAX_TOTAL_MINOR = 100_000_000_000;
const MAX_INGREDIENT_QUANTITY_SCALED = 1_000_000_000_000;
const MAX_INGREDIENT_MOVEMENTS = 180;
const MAX_RECIPE_COMPONENTS = 400;
const INVENTORY_RECIPE_YIELD_SCALE = 1_000;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const TRACKING_TOKEN_BYTES = 32;
const INVENTORY_UNIT_SCALES = Object.freeze({
    each: 1,
    g: 1_000,
    ml: 1_000,
});

const ORDER_SOURCES = new Set(['web', 'whatsapp', 'telegram', 'dashboard']);
const ORDER_STATUSES = new Set([
    'pending',
    'accepted',
    'preparing',
    'ready',
    'completed',
    'rejected',
    'cancelled',
]);
const PAYMENT_METHODS = new Set(['cash', 'payment_link', 'other']);
const FULFILLMENT_TYPES = new Set(['dine_in', 'pickup', 'delivery']);

const STATUS_TRANSITIONS = Object.freeze({
    pending: new Set(['accepted', 'rejected', 'cancelled']),
    accepted: new Set(['preparing', 'cancelled']),
    preparing: new Set(['ready', 'cancelled']),
    ready: new Set(['completed', 'cancelled']),
    completed: new Set(),
    rejected: new Set(),
    cancelled: new Set(),
});

const FULL_ORDER_WORKFLOW_ROLES = new Set([
    'platform_admin',
    'org_owner',
    'org_admin',
    'location_manager',
]);

const ROLE_STATUS_TRANSITIONS = Object.freeze({
    cashier: new Set([
        'pending:accepted',
        'pending:rejected',
        'pending:cancelled',
        'ready:completed',
    ]),
    server: new Set([
        'pending:accepted',
        'pending:rejected',
        'pending:cancelled',
        'ready:completed',
    ]),
    kitchen: new Set([
        'accepted:preparing',
        'preparing:ready',
    ]),
});

function canActorManageOrderStatus(actor) {
    const role = String(actor?.role || '');
    return (
        FULL_ORDER_WORKFLOW_ROLES.has(role) ||
        Object.hasOwn(ROLE_STATUS_TRANSITIONS, role)
    );
}

function canActorTransitionOrder(actor, previousStatus, nextStatus) {
    const role = String(actor?.role || '');
    if (FULL_ORDER_WORKFLOW_ROLES.has(role)) return true;
    return ROLE_STATUS_TRANSITIONS[role]?.has(
        `${previousStatus}:${nextStatus}`
    ) === true;
}

const LEGACY_STATUS_MAP = Object.freeze({
    confirmed: 'accepted',
    delivered: 'completed',
});

export function organizationAcceptsOrders(organization) {
    return organization?.status === 'active';
}

export class OrderCoreError extends Error {
    constructor(statusCode, code, message) {
        super(message);
        this.name = 'OrderCoreError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

function orderError(statusCode, code, message) {
    throw new OrderCoreError(statusCode, code, message);
}

function cleanString(value, maxLength, field, { required = false } = {}) {
    const result = typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
    if (required && !result) {
        orderError(400, 'invalid_order', `${field} is required`);
    }
    return result;
}

function cleanIdentifier(value, field) {
    const result = cleanString(value, 128, field, { required: true });
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(result)) {
        orderError(400, 'invalid_order', `${field} is invalid`);
    }
    return result;
}

function cleanSlug(value) {
    const slug = cleanString(value, 120, 'catalogSlug', { required: true }).toLowerCase();
    if (!/^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/.test(slug)) {
        orderError(400, 'invalid_order', 'catalogSlug is invalid');
    }
    return slug;
}

function cleanPhone(value) {
    const raw = cleanString(value, 32, 'customer.phone');
    if (!raw) return '';
    const prefix = raw.startsWith('+') ? '+' : '';
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 18) {
        orderError(400, 'invalid_order', 'customer.phone is invalid');
    }
    return `${prefix}${digits}`;
}

function cleanEmail(value) {
    const email = cleanString(value, 254, 'customer.email').toLowerCase();
    if (!email) return '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        orderError(400, 'invalid_order', 'customer.email is invalid');
    }
    return email;
}

function cleanLocale(value, fallback = 'en') {
    const locale = cleanString(value, 20, 'locale') || fallback;
    if (!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/.test(locale)) {
        orderError(400, 'invalid_order', 'locale is invalid');
    }
    return locale;
}

function safeInteger(value, field, { minimum = 0, maximum = Number.MAX_SAFE_INTEGER } = {}) {
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < minimum || number > maximum) {
        orderError(400, 'invalid_order', `${field} is invalid`);
    }
    return number;
}

function currencyCode(value) {
    try {
        return normalizeCurrencyCode(cleanString(value, 3, 'currency'));
    } catch {
        orderError(409, 'catalog_invalid', 'The published catalog currency is invalid');
    }
}

function timezoneName(value) {
    const timezone = cleanString(value || 'UTC', 80, 'timezone') || 'UTC';
    try {
        new Intl.DateTimeFormat('en', { timeZone: timezone }).format();
    } catch {
        orderError(409, 'catalog_invalid', 'The published catalog timezone is invalid');
    }
    return timezone;
}

function scheduleClockMinutes(value) {
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''))) {
        orderError(409, 'catalog_invalid', 'A catalog schedule is invalid');
    }
    const [hours, minutes] = value.split(':').map(Number);
    return hours * 60 + minutes;
}

function normalizedCatalogSchedule(value) {
    if (value === undefined || value === null) return null;
    if (!Array.isArray(value) || value.length > 28) {
        orderError(409, 'catalog_invalid', 'A catalog schedule is invalid');
    }
    return value.map((window) => {
        const days = Array.isArray(window?.days)
            ? [...new Set(window.days.map(Number))]
            : [];
        if (
            days.length < 1 ||
            days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
        ) {
            orderError(409, 'catalog_invalid', 'A catalog schedule is invalid');
        }
        const start = scheduleClockMinutes(window.start);
        const end = scheduleClockMinutes(window.end);
        if (start === end) {
            orderError(409, 'catalog_invalid', 'A catalog schedule is invalid');
        }
        return {
            days: days.sort((left, right) => left - right),
            start: String(window.start),
            end: String(window.end),
            startMinutes: start,
            endMinutes: end,
        };
    });
}

function zonedDayAndMinutes(now, timezone) {
    const date = now instanceof Date ? now : new Date(now);
    if (!Number.isFinite(date.getTime())) {
        orderError(500, 'order_time_invalid', 'Order time could not be resolved');
    }
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(date);
    const part = (type) => parts.find((entry) => entry.type === type)?.value;
    const weekday = {
        Sun: 0,
        Mon: 1,
        Tue: 2,
        Wed: 3,
        Thu: 4,
        Fri: 5,
        Sat: 6,
    }[part('weekday')];
    const hour = Number(part('hour'));
    const minute = Number(part('minute'));
    if (
        !Number.isInteger(weekday) ||
        !Number.isInteger(hour) ||
        !Number.isInteger(minute)
    ) {
        orderError(500, 'order_time_invalid', 'Order time could not be resolved');
    }
    return { weekday, minutes: hour * 60 + minute };
}

function catalogScheduleAllows(value, timezone, now = new Date(), durationMinutes = 0) {
    const schedule = normalizedCatalogSchedule(value);
    if (schedule === null) return true;
    if (!schedule.length) return true;
    const local = zonedDayAndMinutes(now, timezone);
    const previousDay = (local.weekday + 6) % 7;
    return schedule.some((window) => {
        if (window.startMinutes < window.endMinutes) {
            return window.days.includes(local.weekday) &&
                local.minutes >= window.startMinutes &&
                local.minutes < window.endMinutes && local.minutes + durationMinutes <= window.endMinutes;
        }
        return (
            window.days.includes(local.weekday) &&
            local.minutes >= window.startMinutes && local.minutes + durationMinutes <= window.endMinutes + 1440
        ) || (
            window.days.includes(previousDay) &&
            local.minutes < window.endMinutes && local.minutes + durationMinutes <= window.endMinutes
        );
    });
}

function parseCatalogPriceMinor(item, field, currency = 'USD') {
    if (Number.isSafeInteger(item?.priceMinor) && item.priceMinor >= 0) {
        return item.priceMinor;
    }

    const legacyPrice = Number(item?.price);
    if (Number.isFinite(legacyPrice) && legacyPrice >= 0) {
        try {
            return majorToMinorUnits(legacyPrice, currency, {
                maximum: MAX_TOTAL_MINOR,
            });
        } catch {
            // The catalog error below is intentionally generic.
        }
    }

    orderError(409, 'catalog_invalid', `${field} does not have a valid price`);
}

function safeAdd(left, right, field) {
    const result = left + right;
    if (!Number.isSafeInteger(result) || result < 0 || result > MAX_TOTAL_MINOR) {
        orderError(400, 'order_total_invalid', `${field} exceeds the supported order limit`);
    }
    return result;
}

function roundedRatio(value, numerator, denominator, field) {
    const rounded = (
        BigInt(value) * BigInt(numerator) + BigInt(Math.floor(denominator / 2))
    ) / BigInt(denominator);
    const result = Number(rounded);
    if (!Number.isSafeInteger(result) || result < 0 || result > MAX_TOTAL_MINOR) {
        orderError(400, 'order_total_invalid', `${field} exceeds the supported order limit`);
    }
    return result;
}

function sourceLabel(source) {
    return {
        web: 'Web',
        whatsapp: 'WhatsApp',
        telegram: 'Telegram',
        dashboard: 'Dashboard',
    }[source] || 'Web';
}

function legacyOrderType(type) {
    return type === 'dine_in' ? 'dine-in' : type;
}

function legacyPaymentMethod(payment) {
    if (payment.method === 'cash') return 'cash';
    if (payment.handoffProvider === 'paypal') return 'paypal';
    if (payment.handoffProvider === 'mercado_pago') return 'mercado_pago';
    return 'payment_link';
}

function normalizeStatus(status) {
    return LEGACY_STATUS_MAP[status] || status || 'pending';
}

function timestampToIso(value) {
    const date = value?.toDate?.() || (value instanceof Date ? value : null);
    return date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function inventoryEligibilityInstant(fulfillment, now = new Date()) {
    const processingTime = new Date(now).getTime();
    const requestedTime = fulfillment?.requestedAt ? Date.parse(fulfillment.requestedAt) : 0;
    if (!Number.isFinite(processingTime) || !Number.isFinite(requestedTime)) orderError(409, 'inventory_snapshot_invalid', 'The fulfillment time needs review before allocating stock');
    return new Date(Math.max(processingTime, requestedTime));
}

function isHttpsUrl(value) {
    try {
        return new URL(value).protocol === 'https:';
    } catch {
        return false;
    }
}

export function trackingHashEquals(storedHash, suppliedToken) {
    if (!/^[a-f0-9]{64}$/i.test(String(storedHash || ''))) return false;
    const suppliedHash = hashTrackingToken(suppliedToken);
    return timingSafeEqual(Buffer.from(storedHash, 'hex'), Buffer.from(suppliedHash, 'hex'));
}

function customerIdentity(orgId, locationId, customer) {
    const identity = customer.phone
        ? `phone:${customer.phone}`
        : customer.email
            ? `email:${customer.email}`
            : '';
    return identity ? sha256(`${orgId}:${locationId}:${identity}`) : '';
}

function customerIdentityValues(customer) {
    const identities = [];
    if (customer.phone) {
        identities.push({
            type: 'phone',
            normalized: customer.phone.replace(/\D/g, ''),
        });
    }
    if (customer.email) {
        identities.push({
            type: 'email',
            normalized: customer.email.toLowerCase(),
        });
    }
    return identities;
}

function customerIdentityDocumentId(orgId, locationId, identity) {
    return sha256(
        `${orgId}:${locationId}:${identity.type}:${identity.normalized}`
    );
}

function idempotencyDocumentId(command) {
    return sha256([
        command.orgId,
        command.locationId,
        command.source,
        command.idempotencyKey,
    ].join(':'));
}

function orderEventDocumentId(orderId, eventName, suffix = '') {
    return `${orderId}-${sha256(`${eventName}:${suffix}`).slice(0, 20)}`;
}

function inventoryDocumentId(orderId, item, index, direction) {
    return `${orderId}-${sha256(`${item.productId}:${index}:${direction}`).slice(0, 20)}`;
}

function stableInventoryResourceId(prefix, value) {
    return `${prefix}_${sha256(value).slice(0, 28)}`;
}

function inventoryRecipeDocumentId(orgId, locationId, productId) {
    return stableInventoryResourceId(
        'recipe',
        `${orgId}:${locationId}:${productId}`
    );
}

function ingredientStockDocumentId(orgId, locationId, ingredientId) {
    return stableInventoryResourceId(
        'stock',
        `${orgId}:${locationId}:${ingredientId}`
    );
}

function ingredientInventoryDocumentId(orderId, ingredientId, direction) {
    return `${orderId}-ingredient-${sha256(
        `${ingredientId}:${direction}`
    ).slice(0, 20)}`;
}

function isStoredIdentifier(value) {
    return /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(String(value || ''));
}

function storedPositiveInteger(value, code, message, maximum) {
    const number = Number(value);
    if (
        !Number.isSafeInteger(number) ||
        number < 1 ||
        number > maximum
    ) {
        orderError(409, code, message);
    }
    return number;
}

function recipeRequirement(
    recipeItemQuantityScaled,
    orderQuantity,
    yieldQuantityScaled
) {
    const numerator =
        BigInt(recipeItemQuantityScaled) *
        BigInt(orderQuantity) *
        BigInt(INVENTORY_RECIPE_YIELD_SCALE);
    const denominator = BigInt(yieldQuantityScaled);
    const roundedUp = (numerator + denominator - 1n) / denominator;
    const result = Number(roundedUp);
    if (
        !Number.isSafeInteger(result) ||
        result < 1 ||
        result > MAX_INGREDIENT_QUANTITY_SCALED
    ) {
        orderError(
            409,
            'inventory_recipe_invalid',
            'A recipe requires an unsupported ingredient quantity'
        );
    }
    return result;
}

function normalizeInventoryRecipe(
    recipeSnapshot,
    { orgId, locationId, productId, orderQuantity }
) {
    if (!recipeSnapshot.exists) return null;
    const recipe = recipeSnapshot.data() || {};
    if (
        recipe.orgId !== orgId ||
        recipe.locationId !== locationId ||
        recipe.productId !== productId
    ) {
        orderError(
            409,
            'inventory_recipe_scope_mismatch',
            'A product recipe belongs to another inventory scope'
        );
    }
    const yieldQuantityScaled = storedPositiveInteger(
        recipe.yieldQuantityScaled,
        'inventory_recipe_invalid',
        'A product recipe has an invalid yield',
        MAX_INGREDIENT_QUANTITY_SCALED
    );
    if (Number(recipe.yieldScale) !== INVENTORY_RECIPE_YIELD_SCALE) {
        orderError(
            409,
            'inventory_recipe_invalid',
            'A product recipe has an invalid yield scale'
        );
    }
    const revision = storedPositiveInteger(
        recipe.revision,
        'inventory_recipe_invalid',
        'A product recipe has an invalid revision',
        Number.MAX_SAFE_INTEGER
    );
    if (
        !Array.isArray(recipe.items) ||
        recipe.items.length < 1 ||
        recipe.items.length > 50
    ) {
        orderError(
            409,
            'inventory_recipe_invalid',
            'A product recipe has invalid ingredients'
        );
    }
    const seen = new Set();
    const items = recipe.items.map((item) => {
        const ingredientId = String(item?.ingredientId || '');
        if (!isStoredIdentifier(ingredientId) || seen.has(ingredientId)) {
            orderError(
                409,
                'inventory_recipe_invalid',
                'A product recipe has invalid ingredients'
            );
        }
        seen.add(ingredientId);
        const canonicalUnit = String(item?.canonicalUnit || '');
        const quantityScale = Number(item?.quantityScale);
        if (
            !Object.hasOwn(INVENTORY_UNIT_SCALES, canonicalUnit) ||
            quantityScale !== INVENTORY_UNIT_SCALES[canonicalUnit]
        ) {
            orderError(
                409,
                'inventory_unit_mismatch',
                'A recipe ingredient has an invalid canonical unit'
            );
        }
        const recipeItemQuantityScaled = storedPositiveInteger(
            item?.quantityScaled,
            'inventory_recipe_invalid',
            'A recipe ingredient has an invalid quantity',
            MAX_INGREDIENT_QUANTITY_SCALED
        );
        return {
            ingredientId,
            canonicalUnit,
            quantityScale,
            quantityScaled: recipeRequirement(
                recipeItemQuantityScaled,
                orderQuantity,
                yieldQuantityScaled
            ),
            source: {
                recipeId: recipeSnapshot.id,
                recipeRevision: revision,
                productId,
            },
        };
    });
    return { items };
}

function normalizeStoredIngredientMovements(value, {
    orderId,
    currency,
}) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > MAX_INGREDIENT_MOVEMENTS) {
        orderError(
            409,
            'inventory_snapshot_invalid',
            'The order ingredient inventory snapshot is invalid'
        );
    }
    const seen = new Set();
    return value.map((movement) => {
        const ingredientId = String(movement?.ingredientId || '');
        const canonicalUnit = String(movement?.canonicalUnit || '');
        const quantityScale = Number(movement?.quantityScale);
        const movementCurrency = String(movement?.currency || '');
        const quantityScaled = Number(movement?.quantityScaled);
        const acceptanceLedgerId = String(
            movement?.acceptanceLedgerId || ''
        );
        if (
            !isStoredIdentifier(ingredientId) ||
            seen.has(ingredientId) ||
            !Object.hasOwn(INVENTORY_UNIT_SCALES, canonicalUnit) ||
            quantityScale !== INVENTORY_UNIT_SCALES[canonicalUnit] ||
            movementCurrency !== currency ||
            !Number.isSafeInteger(quantityScaled) ||
            quantityScaled < 1 ||
            quantityScaled > MAX_INGREDIENT_QUANTITY_SCALED ||
            acceptanceLedgerId !== ingredientInventoryDocumentId(
                orderId,
                ingredientId,
                'decrement'
            )
        ) {
            orderError(
                409,
                'inventory_snapshot_invalid',
                'The order ingredient inventory snapshot is invalid'
            );
        }
        seen.add(ingredientId);
        const recipeSources = Array.isArray(movement.recipeSources)
            ? movement.recipeSources
                .slice(0, 50)
                .filter((source) =>
                    isStoredIdentifier(source?.recipeId) &&
                    isStoredIdentifier(source?.productId) &&
                    Number.isSafeInteger(Number(source?.recipeRevision)) &&
                    Number(source.recipeRevision) > 0
                )
                .map((source) => ({
                    recipeId: String(source.recipeId),
                    recipeRevision: Number(source.recipeRevision),
                    productId: String(source.productId),
                }))
            : [];
        return {
            ingredientId,
            canonicalUnit,
            quantityScale,
            currency: movementCurrency,
            quantityScaled,
            valueMinor: safeInteger(movement.valueMinor || 0, 'ingredient.valueMinor'),
            acceptanceLedgerId,
            recipeSources,
        };
    });
}

function ingredientStockQuantity(
    stockSnapshot,
    movement,
    { orgId, locationId, currency, missingCode }
) {
    if (!stockSnapshot.exists) {
        orderError(
            409,
            missingCode,
            'Ingredient inventory is not available for this order'
        );
    }
    const stock = stockSnapshot.data() || {};
    if (
        stock.orgId !== orgId ||
        stock.locationId !== locationId ||
        stock.ingredientId !== movement.ingredientId
    ) {
        orderError(
            409,
            'inventory_stock_scope_mismatch',
            'Ingredient stock belongs to another inventory scope'
        );
    }
    if (
        stock.canonicalUnit !== movement.canonicalUnit ||
        Number(stock.quantityScale) !== movement.quantityScale
    ) {
        orderError(
            409,
            'inventory_unit_mismatch',
            'Ingredient stock uses a different canonical unit'
        );
    }
    if (stock.currency !== currency) {
        orderError(
            409,
            'inventory_currency_mismatch',
            'Ingredient stock uses a different currency'
        );
    }
    const quantityScaled = Number(stock.quantityScaled);
    if (
        !Number.isSafeInteger(quantityScaled) ||
        quantityScaled < 0 ||
        quantityScaled > MAX_INGREDIENT_QUANTITY_SCALED
    ) {
        orderError(
            409,
            'inventory_stock_invalid',
            'Ingredient stock quantity is invalid'
        );
    }
    return quantityScaled;
}

function validateCommand(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        orderError(400, 'invalid_order', 'A JSON order object is required');
    }

    const source = cleanString(input.source, 20, 'source', { required: true });
    if (!ORDER_SOURCES.has(source)) {
        orderError(400, 'invalid_order', 'source is invalid');
    }

    const rawItems = Array.isArray(input.items) ? input.items : [];
    if (rawItems.length < 1 || rawItems.length > MAX_ORDER_ITEMS) {
        orderError(400, 'invalid_order', `items must contain between 1 and ${MAX_ORDER_ITEMS} entries`);
    }

    const fulfillmentInput = input.fulfillment && typeof input.fulfillment === 'object'
        ? input.fulfillment
        : {};
    const fulfillmentType = cleanString(
        fulfillmentInput.type,
        20,
        'fulfillment.type',
        { required: true }
    );
    if (!FULFILLMENT_TYPES.has(fulfillmentType)) {
        orderError(400, 'invalid_order', 'fulfillment.type is invalid');
    }

    const address = cleanString(fulfillmentInput.address, 500, 'fulfillment.address');
    if (fulfillmentType === 'delivery' && !address) {
        orderError(400, 'invalid_order', 'fulfillment.address is required for delivery');
    }

    const paymentInput = input.payment && typeof input.payment === 'object' ? input.payment : {};
    const paymentMethod = cleanString(paymentInput.method || 'cash', 30, 'payment.method');
    if (!PAYMENT_METHODS.has(paymentMethod)) {
        orderError(400, 'invalid_order', 'payment.method is invalid');
    }

    const customerInput = input.customer && typeof input.customer === 'object' ? input.customer : {};

    return {
        orgId: cleanIdentifier(input.orgId, 'orgId'),
        locationId: cleanIdentifier(input.locationId, 'locationId'),
        catalogSlug: cleanSlug(input.catalogSlug),
        catalogRevision: cleanString(
            String(input.catalogRevision || ''),
            120,
            'catalogRevision',
            { required: true }
        ),
        source,
        idempotencyKey: cleanString(
            input.idempotencyKey,
            128,
            'idempotencyKey',
            { required: true }
        ),
        locale: cleanLocale(input.locale || 'en'),
        quoteId: cleanString(input.quoteId, 128, 'quoteId'),
        quoteToken: cleanString(input.quoteToken, 128, 'quoteToken'),
        items: rawItems.map((item, index) => {
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
                orderError(400, 'invalid_order', `items[${index}] is invalid`);
            }
            const modifierIds = Array.isArray(item.modifierIds)
                ? [...new Set(item.modifierIds.map((modifierId) =>
                    cleanIdentifier(modifierId, `items[${index}].modifierIds`)
                ))].slice(0, 20)
                : [];
            return {
                productId: cleanIdentifier(item.productId, `items[${index}].productId`),
                ...(item.quantityScaled === undefined ? { quantity: safeInteger(item.quantity, `items[${index}].quantity`, { minimum: 1, maximum: MAX_QUANTITY }) } : {
                    quantityScaled: safeInteger(item.quantityScaled, `items[${index}].quantityScaled`, { minimum: 1, maximum: 1_000_000_000 }),
                    saleUnit: cleanString(item.saleUnit, 8, 'saleUnit', { required: true }),
                }),
                modifierIds,
                notes: cleanString(item.notes, 500, `items[${index}].notes`),
            };
        }),
        customer: {
            name: cleanString(customerInput.name, 120, 'customer.name'),
            phone: cleanPhone(customerInput.phone),
            email: cleanEmail(customerInput.email),
            marketingConsent: customerInput.marketingConsent === true,
        },
        fulfillment: {
            type: fulfillmentType,
            tableId: cleanString(fulfillmentInput.tableId, 128, 'fulfillment.tableId'),
            reservationId: cleanString(
                fulfillmentInput.reservationId,
                128,
                'fulfillment.reservationId'
            ),
            address,
            deliveryZoneId: cleanString(fulfillmentInput.deliveryZoneId, 128, 'fulfillment.deliveryZoneId'),
            requestedDate: cleanString(fulfillmentInput.requestedDate, 10, 'fulfillment.requestedDate'),
            windowId: cleanString(fulfillmentInput.windowId, 64, 'fulfillment.windowId'),
            requestedAt: cleanString(
                fulfillmentInput.requestedAt,
                64,
                'fulfillment.requestedAt'
            ),
            notes: cleanString(fulfillmentInput.notes, 500, 'fulfillment.notes'),
        },
        payment: {
            method: paymentMethod,
            handoffProvider: cleanString(
                paymentInput.handoffProvider,
                60,
                'payment.handoffProvider'
            ).toLowerCase(),
        },
    };
}

function buildOrderSnapshot(command, catalog, location, now = new Date(), organization = {}) {
    if (catalog.published !== true || location.publishState === 'paused') {
        orderError(409, 'catalog_unavailable', 'This location is not accepting public orders');
    }
    if (String(catalog.revision || '') !== command.catalogRevision) {
        orderError(409, 'catalog_revision_changed', 'The menu changed; refresh before ordering');
    }
    if (catalog.orgId !== command.orgId || catalog.locationId !== command.locationId) {
        orderError(403, 'catalog_forbidden', 'The catalog does not belong to this location');
    }
    if (location.orgId !== command.orgId) {
        orderError(403, 'location_forbidden', 'The location does not belong to this organization');
    }

    const profile = normalizeBusinessProfile(location, organization);
    if (!profile.capabilities.orders) orderError(403, 'orders_disabled', 'Ordering is disabled for this business');
    if (command.fulfillment.type === 'dine_in' && !profile.capabilities.tables) orderError(409, 'fulfillment_unavailable', 'Table ordering is unavailable for this business');
    const timezone = timezoneName(
        location.timezone || catalog.timezone || 'UTC'
    );
    const currency = currencyCode(location.currency || catalog.currency);
    const fulfillmentMethods = normalizeFulfillmentMethods(
        catalog.fulfillmentMethods
    );
    if (!fulfillmentMethods.includes(command.fulfillment.type)) {
        orderError(
            409,
            'fulfillment_unavailable',
            'The selected fulfillment method is unavailable'
        );
    }
    const policy = normalizeDeliveryPolicy(location.deliveryPolicy || catalog.deliveryPolicy);
    let fulfillmentWindow;
    try { fulfillmentWindow = resolveFulfillmentWindow(policy, command.fulfillment, timezone, now); }
    catch (error) { orderError(error.statusCode || 409, error.code || 'fulfillment_window_unavailable', error.message); }
    if (fulfillmentWindow) command.fulfillment.requestedAt = fulfillmentWindow.startsAt;
    const windowMinutes = fulfillmentWindow
        ? Number(fulfillmentWindow.endTime.slice(0, 2)) * 60 + Number(fulfillmentWindow.endTime.slice(3)) - Number(fulfillmentWindow.startTime.slice(0, 2)) * 60 - Number(fulfillmentWindow.startTime.slice(3))
        : 0;
    const currentHours = location.businessHours || catalog.businessHours;
    const publishedHours = catalog.businessHours || currentHours;
    let fulfillmentInstant = now instanceof Date ? now : new Date(now);
    if (command.fulfillment.requestedAt) {
        if (
            !/(?:Z|[+-]\d{2}:\d{2})$/i.test(command.fulfillment.requestedAt)
        ) {
            orderError(
                400,
                'invalid_order',
                'fulfillment.requestedAt must include a timezone offset'
            );
        }
        fulfillmentInstant = new Date(command.fulfillment.requestedAt);
        if (!Number.isFinite(fulfillmentInstant.getTime())) {
            orderError(
                400,
                'invalid_order',
                'fulfillment.requestedAt is invalid'
            );
        }
    }
    if (!businessHoursAllow(
        currentHours,
        timezone,
        fulfillmentInstant,
        { durationMinutes: windowMinutes }
    ) || !businessHoursAllow(
        publishedHours,
        timezone,
        fulfillmentInstant,
        { durationMinutes: windowMinutes }
    )) {
        orderError(
            409,
            'location_closed',
            'This location is closed at the requested time'
        );
    }
    const catalogItems = Array.isArray(catalog.items) ? catalog.items : [];
    const itemsById = new Map(catalogItems.map((item) => [String(item?.id || ''), item]));
    let subtotalMinor = 0;

    const items = command.items.map((requestedItem, itemIndex) => {
        const catalogItem = itemsById.get(requestedItem.productId);
        if (!catalogItem || catalogItem.available === false) {
            orderError(409, 'item_unavailable', `Item ${requestedItem.productId} is unavailable`);
        }
        if (!catalogScheduleAllows(catalogItem.schedule, timezone, fulfillmentInstant, windowMinutes)) {
            orderError(
                409,
                'item_outside_schedule',
                `Item ${requestedItem.productId} is not available at this time`
            );
        }

        const unitPriceMinor = parseCatalogPriceMinor(
            catalogItem,
            `items[${itemIndex}]`,
            currency
        );
        const modifiers = Array.isArray(catalogItem.modifiers) ? catalogItem.modifiers : [];
        const modifiersById = new Map(modifiers.map((modifier) => [
            String(modifier?.id || ''),
            modifier,
        ]));

        let modifiersMinor = 0;
        const modifierSnapshots = requestedItem.modifierIds.map((modifierId) => {
            const modifier = modifiersById.get(modifierId);
            if (!modifier || modifier.available === false) {
                orderError(409, 'modifier_unavailable', `Modifier ${modifierId} is unavailable`);
            }
            const priceMinor = parseCatalogPriceMinor(
                modifier,
                `modifier ${modifierId}`,
                currency
            );
            modifiersMinor = safeAdd(modifiersMinor, priceMinor, 'modifier total');
            return {
                id: modifierId,
                name: cleanString(modifier.name, 160, 'modifier.name') || modifierId,
                priceMinor,
            };
        });

        const saleQuantity = normalizeSaleQuantity(requestedItem, catalogItem);
        if (saleQuantity.saleUnit !== 'each' && !profile.capabilities.weightedProducts) orderError(409, 'weighted_products_disabled', 'Measured sales are disabled for this business');
        const singleItemMinor = safeAdd(unitPriceMinor, modifiersMinor, 'item total');
        const lineTotalMinor = integerRatio(singleItemMinor, saleQuantity.quantityScaled, saleQuantity.quantityScale);
        if (!Number.isSafeInteger(lineTotalMinor) || lineTotalMinor > MAX_TOTAL_MINOR) {
            orderError(400, 'order_total_invalid', 'An item total exceeds the supported limit');
        }
        subtotalMinor = safeAdd(subtotalMinor, lineTotalMinor, 'order subtotal');

        return {
            productId: requestedItem.productId,
            name: cleanString(catalogItem.name, 160, 'item.name') || requestedItem.productId,
            ...saleQuantity,
            lineId: `line-${itemIndex + 1}`,
            sku: catalogItem.sku || '', barcode: catalogItem.barcode || '',
            inventoryMode: catalogItem.inventoryMode || 'recipe',
            unitPriceMinor,
            modifiersMinor,
            lineTotalMinor,
            modifierIds: requestedItem.modifierIds,
            modifiers: modifierSnapshots,
            // Transitional compatibility for current dashboard readers.
            price: minorToMajorUnits(singleItemMinor, currency),
            ...(requestedItem.notes ? { notes: requestedItem.notes } : {}),
        };
    });

    const taxMode = ['exclusive', 'inclusive', 'none'].includes(location.taxMode)
        ? location.taxMode
        : ['exclusive', 'inclusive', 'none'].includes(catalog.taxMode)
            ? catalog.taxMode
            : 'none';
    const rawTaxRateBps = location.taxRateBps ?? catalog.taxRateBps ?? 0;
    const taxRateBps = safeInteger(rawTaxRateBps, 'taxRateBps', {
        minimum: 0,
        maximum: 100_000,
    });

    let taxMinor = 0;
    let totalMinor = subtotalMinor;
    if (taxMode === 'exclusive') {
        taxMinor = roundedRatio(
            subtotalMinor,
            taxRateBps,
            10_000,
            'order tax'
        );
        totalMinor = safeAdd(subtotalMinor, taxMinor, 'order total');
    } else if (taxMode === 'inclusive' && taxRateBps > 0) {
        taxMinor = roundedRatio(
            subtotalMinor,
            taxRateBps,
            10_000 + taxRateBps,
            'order tax'
        );
    }

    if (command.fulfillment.requestedAt) {
        const localAhead = (Date.parse(localDateAt(fulfillmentInstant, timezone)) - Date.parse(localDateAt(now, timezone))) / 86400000;
        if (fulfillmentInstant.getTime() < new Date(now).getTime() || localAhead > policy.maxAdvanceDays) orderError(409, 'fulfillment_time_unavailable', 'Choose a future time within the booking window');
    }
    let deliveryFeeMinor = 0;
    if (command.fulfillment.type === 'delivery') {
        const zones = Array.isArray(policy.zones) ? policy.zones : [];
        const zone = zones.find(candidate => candidate.id === command.fulfillment.deliveryZoneId);
        if (zones.length && !zone) orderError(409, 'delivery_zone_required', 'Choose an available delivery area');
        const minimumMinor = safeInteger(zone?.minimumOrderMinor ?? policy.minimumOrderMinor ?? 0, 'minimumOrderMinor');
        if (subtotalMinor < minimumMinor) orderError(409, 'minimum_order_not_met', 'The basket is below the delivery minimum');
        deliveryFeeMinor = safeInteger(zone?.feeMinor ?? policy.feeMinor ?? 0, 'deliveryFeeMinor');
        totalMinor = safeAdd(totalMinor, deliveryFeeMinor, 'order total');
    }
    const paymentHandoffs = Array.isArray(catalog.paymentHandoffs)
        ? catalog.paymentHandoffs
        : [];
    let paymentLink = '';
    let paymentStatus = 'not_required';
    if (command.payment.method === 'payment_link') {
        const handoff = paymentHandoffs.find((candidate) =>
            candidate?.enabled !== false &&
            (!command.payment.handoffProvider ||
                String(candidate?.provider || '').toLowerCase() === command.payment.handoffProvider)
        );
        if (!handoff || !isHttpsUrl(handoff.url)) {
            orderError(409, 'payment_unavailable', 'The selected payment link is unavailable');
        }
        paymentLink = handoff.url;
        paymentStatus = 'link_available';
        command.payment.handoffProvider = cleanString(
            handoff.provider,
            60,
            'payment.handoffProvider'
        ).toLowerCase();
    }

    return {
        currency,
        timezone,
        locale: cleanLocale(command.locale, catalog.locale || location.locale || 'en'),
        taxMode,
        taxRateBps,
        items,
        subtotalMinor,
        taxMinor,
        totalMinor,
        paymentStatus,
        deliveryFeeMinor,
        fulfillmentWindow,
        fulfillmentPolicyHash: sha256(JSON.stringify({ policy, timezone, businessHours: currentHours, publishedBusinessHours: publishedHours })),
        paymentLink,
    };
}

function legacyCompatibleOrder({
    orderId,
    command,
    orderSnapshot,
    location,
    trackingTokenHash,
    timestamp,
    actor,
    channelContext,
}) {
    const legacyRestaurantId = cleanString(
        location.legacyRestaurantId || command.locationId,
        128,
        'legacyRestaurantId'
    );
    return {
        id: orderId,
        orgId: command.orgId,
        locationId: command.locationId,
        schemaVersion: SCHEMA_VERSION,
        source: command.source,
        status: 'pending',
        paymentStatus: orderSnapshot.paymentStatus,
        paymentMethod: legacyPaymentMethod(command.payment),
        paymentHandoffProvider: command.payment.handoffProvider || null,
        currency: orderSnapshot.currency,
        timezone: orderSnapshot.timezone,
        locale: orderSnapshot.locale,
        catalogSlug: command.catalogSlug,
        catalogRevision: command.catalogRevision,
        catalogSnapshot: {
            slug: command.catalogSlug,
            revision: command.catalogRevision,
            currency: orderSnapshot.currency,
            timezone: orderSnapshot.timezone,
            taxMode: orderSnapshot.taxMode,
            taxRateBps: orderSnapshot.taxRateBps,
        },
        items: orderSnapshot.items,
        subtotalMinor: orderSnapshot.subtotalMinor,
        taxMinor: orderSnapshot.taxMinor,
        totalMinor: orderSnapshot.totalMinor,
        deliveryFeeMinor: orderSnapshot.deliveryFeeMinor || 0,
        quoteId: command.quoteId || null,
        customer: command.customer,
        fulfillment: command.fulfillment,
        fulfillmentWindow: orderSnapshot.fulfillmentWindow,
        fulfillmentPolicyHash: orderSnapshot.fulfillmentPolicyHash,
        trackingTokenHash,
        trackingTokenIssuedAt: timestamp,
        trackingTokenVersion: 1,
        createdBy: actor?.uid || null,
        createdAt: timestamp,
        updatedAt: timestamp,

        // Compatibility fields for the current dashboard while new readers migrate.
        restaurantId: legacyRestaurantId,
        userId: actor?.uid || legacyRestaurantId,
        total: minorToMajorUnits(
            orderSnapshot.totalMinor,
            orderSnapshot.currency
        ),
        orderType: legacyOrderType(command.fulfillment.type),
        deliveryAddress: command.fulfillment.address || '',
        notes: command.fulfillment.notes || '',
        customerName: command.customer.name || '',
        customerPhone: command.customer.phone || '',
        sourceChannel: command.source,
        sourceLabel: sourceLabel(command.source),
        legacyItems: orderSnapshot.items.map((item) => ({
            productId: item.productId,
            name: item.name,
            quantity: item.quantity,
            price: minorToMajorUnits(
                item.unitPriceMinor + item.modifiersMinor,
                orderSnapshot.currency
            ),
        })),
        ...(channelContext || {}),
    };
}

function replayResponse(orderId, order) {
    return {
        created: false,
        replayed: true,
        orderId,
        trackingToken: null,
        paymentLink: null,
        order: serializeOrderForResponse(orderId, order),
    };
}

export function sha256(value) {
    return createHash('sha256').update(String(value)).digest('hex');
}

export function hashTrackingToken(token) {
    const normalized = cleanString(token, 256, 'trackingToken', { required: true });
    if (normalized.length < 32) {
        orderError(404, 'order_not_found', 'Order not found');
    }
    return sha256(normalized);
}

export function createTrackingToken() {
    return randomBytes(TRACKING_TOKEN_BYTES).toString('base64url');
}

export async function createCanonicalOrder(input, options = {}) {
    const db = options.db || getAdminDb();
    const command = validateCommand(input);
    const trackingToken = createTrackingToken();
    const trackingTokenHash = hashTrackingToken(trackingToken);
    const orderRef = db.collection('orders').doc();
    const idempotencyRef = db.collection('orderIdempotency').doc(
        idempotencyDocumentId(command)
    );
    const catalogRef = db.collection('publicCatalogs').doc(command.catalogSlug);
    const organizationRef = db.collection('organizations').doc(command.orgId);
    const locationRef = db.collection('locations').doc(command.locationId);
    const privateSettingsRef = db
        .collection('locationPrivateSettings')
        .doc(command.locationId);
    const defaultCustomerId = customerIdentity(
        command.orgId,
        command.locationId,
        command.customer
    );
    const customerIdentityEntries = customerIdentityValues(command.customer).map(
        (identity) => ({
            identity,
            ref: db.collection('customerIdentities').doc(
                customerIdentityDocumentId(
                    command.orgId,
                    command.locationId,
                    identity
                )
            ),
        })
    );
    const tableRef = command.fulfillment.tableId
        ? db.collection('tables').doc(command.fulfillment.tableId)
        : null;
    const reservationRef = command.fulfillment.reservationId
        ? db.collection('reservations').doc(command.fulfillment.reservationId)
        : null;
    const eventRef = db.collection('orderEvents').doc(
        orderEventDocumentId(orderRef.id, 'created')
    );
    const outboxRef = db.collection('notificationOutbox').doc(
        orderEventDocumentId(orderRef.id, 'order.created')
    );

    return db.runTransaction(async (transaction) => {
        const idempotencySnapshot = await transaction.get(idempotencyRef);
        if (idempotencySnapshot.exists) {
            const receipt = idempotencySnapshot.data();
            const existingOrderId = cleanString(
                receipt.orderId,
                128,
                'idempotency.orderId',
                { required: true }
            );
            const existingOrderRef = db.collection('orders').doc(existingOrderId);
            const existingOrderSnapshot = await transaction.get(existingOrderRef);
            if (!existingOrderSnapshot.exists) {
                orderError(409, 'idempotency_conflict', 'The idempotency receipt is incomplete');
            }
            return replayResponse(existingOrderId, existingOrderSnapshot.data());
        }

        const customerIdentitySnapshots = [];
        for (const entry of customerIdentityEntries) {
            customerIdentitySnapshots.push(await transaction.get(entry.ref));
        }
        const mappedCustomerIds = new Set(
            customerIdentitySnapshots
                .filter((snapshot) => snapshot.exists)
                .map((snapshot) => {
                    const mapping = snapshot.data() || {};
                    if (
                        mapping.orgId !== command.orgId ||
                        mapping.locationId !== command.locationId ||
                        typeof mapping.customerId !== 'string'
                    ) {
                        orderError(
                            409,
                            'customer_identity_conflict',
                            'Customer identity could not be resolved safely'
                        );
                    }
                    return mapping.customerId;
                })
        );
        if (mappedCustomerIds.size > 1) {
            orderError(
                409,
                'customer_identity_conflict',
                'Customer contact details belong to different records'
            );
        }
        const customerId = [...mappedCustomerIds][0] || defaultCustomerId;
        const customerRef = customerId
            ? db.collection('customers').doc(customerId)
            : null;

        const catalogSnapshot = await transaction.get(catalogRef);
        const organizationSnapshot = await transaction.get(organizationRef);
        const locationSnapshot = await transaction.get(locationRef);
        const privateSettingsSnapshot = await transaction.get(privateSettingsRef);
        if (!catalogSnapshot.exists || !locationSnapshot.exists) {
            orderError(404, 'catalog_not_found', 'Published location not found');
        }
        if (
            !organizationSnapshot.exists ||
            !organizationAcceptsOrders(organizationSnapshot.data())
        ) {
            orderError(
                409,
                'catalog_unavailable',
                'This location is not accepting public orders'
            );
        }
        const orderRouting = resolveTenantOrderRouting(
            organizationSnapshot.data(),
            options.now || new Date(),
            organizationSnapshot.data() || {}
        );
        if (orderRouting.mode !== ORDER_ROUTING_MODES.CANONICAL) {
            orderError(
                503,
                'order_routing_paused',
                'Ordering is temporarily unavailable for this organization'
            );
        }

        const customerSnapshot = customerRef ? await transaction.get(customerRef) : null;
        const tableSnapshot = tableRef ? await transaction.get(tableRef) : null;
        const reservationSnapshot = reservationRef
            ? await transaction.get(reservationRef)
            : null;

        const catalog = await loadPublishedCatalogItems(catalogSnapshot.data(), { db, transaction, productIds: command.items.map(item => item.productId) });
        const location = { ...locationSnapshot.data(), businessType: locationSnapshot.data().businessType || organizationSnapshot.data().businessType };
        const privateSettings = privateSettingsSnapshot.exists
            ? privateSettingsSnapshot.data()
            : null;
        if (
            privateSettings &&
            (
                privateSettings.orgId !== command.orgId ||
                privateSettings.locationId !== command.locationId
            )
        ) {
            orderError(409, 'catalog_invalid', 'The published catalog is invalid');
        }
        const orderCatalog = {
            ...catalog,
            paymentHandoffs: Array.isArray(privateSettings?.paymentHandoffs)
                ? privateSettings.paymentHandoffs
                : [],
        };
        const orderSnapshot = buildOrderSnapshot(
            command,
            orderCatalog,
            location,
            options.now || new Date()
        );

        await assertDirectStockForOrder(orderSnapshot, command, { db, transaction, now: options.now || new Date() });

        if (command.quoteId || command.quoteToken) {
            if (!command.quoteId || !command.quoteToken) orderError(400, 'invalid_quote', 'A complete quote receipt is required');
            const quoteSnapshot = await transaction.get(db.collection('orderQuotes').doc(cleanIdentifier(command.quoteId, 'quoteId')));
            const quote = quoteSnapshot.data() || {};
            const instant = (options.now || new Date()).getTime();
            if (!quoteSnapshot.exists || quote.orgId !== command.orgId || quote.locationId !== command.locationId || !trackingHashEquals(quote.tokenHash, command.quoteToken)) orderError(409, 'quote_invalid', 'Request a new quote before ordering');
            const expires = quote.expiresAt?.toDate ? quote.expiresAt.toDate() : new Date(quote.expiresAt);
            if (expires.getTime() <= instant) orderError(409, 'quote_expired', 'Your quote expired; review a new quote');
            if (quote.commandHash !== quoteCommandHash(command) || quote.snapshotHash !== quoteSnapshotHash(orderSnapshot)) orderError(409, 'quote_changed', 'The basket or price changed; review a new quote');
        }

        if (tableSnapshot) {
            if (!tableSnapshot.exists) {
                orderError(409, 'table_unavailable', 'The selected table no longer exists');
            }
            const table = tableSnapshot.data();
            const legacyRestaurantId =
                location.legacyRestaurantId || command.locationId;
            const scopedRestaurantIdIsCompatible =
                !table.restaurantId ||
                table.restaurantId === command.locationId ||
                table.restaurantId === legacyRestaurantId;
            const belongsToLocation =
                (
                    table.orgId === command.orgId &&
                    table.locationId === command.locationId &&
                    scopedRestaurantIdIsCompatible
                ) ||
                (!table.orgId && table.restaurantId === legacyRestaurantId);
            if (!belongsToLocation || table.status === 'maintenance') {
                orderError(409, 'table_unavailable', 'The selected table is unavailable');
            }
        }

        if (reservationSnapshot) {
            if (!reservationSnapshot.exists) {
                orderError(409, 'reservation_unavailable', 'The reservation no longer exists');
            }
            const reservation = reservationSnapshot.data();
            const belongsToLocation =
                (reservation.orgId === command.orgId &&
                    reservation.locationId === command.locationId) ||
                (!reservation.orgId &&
                    reservation.restaurantId === (location.legacyRestaurantId || command.locationId));
            if (!belongsToLocation ||
                ['cancelled', 'completed', 'no-show'].includes(reservation.status)) {
                orderError(409, 'reservation_unavailable', 'The reservation is unavailable');
            }
        }

        const timestamp = FieldValue.serverTimestamp();
        const actor = options.actor || null;
        const order = legacyCompatibleOrder({
            orderId: orderRef.id,
            command,
            orderSnapshot,
            location,
            trackingTokenHash,
            timestamp,
            actor,
            channelContext: options.channelContext,
        });

        transaction.set(orderRef, order);
        transaction.set(idempotencyRef, {
            orgId: command.orgId,
            locationId: command.locationId,
            source: command.source,
            orderId: orderRef.id,
            createdAt: timestamp,
            expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
            trackingTokenReturned: true,
            schemaVersion: SCHEMA_VERSION,
        });
        transaction.set(eventRef, {
            orderId: orderRef.id,
            orgId: command.orgId,
            locationId: command.locationId,
            type: 'order.created',
            fromStatus: null,
            toStatus: 'pending',
            actor: actor
                ? {
                    uid: actor.uid,
                    role: actor.role || null,
                    kind: actor.kind || 'user',
                }
                : { uid: null, role: null, kind: 'public' },
            source: command.source,
            requestId: options.requestId || null,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        transaction.set(outboxRef, {
            eventId: outboxRef.id,
            orderId: orderRef.id,
            orgId: command.orgId,
            locationId: command.locationId,
            type: 'order.created',
            status: 'pending',
            attempts: 0,
            nextAttemptAt: new Date(),
            leaseUntil: null,
            createdAt: timestamp,
            updatedAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });

        if (customerRef) {
            const existingCustomer = customerSnapshot?.exists
                ? customerSnapshot.data()
                : {};
            const customerBelongsToLocation =
                !customerSnapshot?.exists ||
                (
                    existingCustomer.orgId === command.orgId &&
                    existingCustomer.locationId === command.locationId
                ) ||
                (
                    !existingCustomer.orgId &&
                    existingCustomer.restaurantId === (
                        location.legacyRestaurantId || command.locationId
                    )
                );
            if (!customerBelongsToLocation) {
                orderError(
                    409,
                    'customer_identity_conflict',
                    'Customer identity could not be resolved safely'
                );
            }
            const totalOrders = Number(existingCustomer.totalOrders || 0) + 1;
            const existingCurrency = existingCustomer.currency
                ? currencyCode(existingCustomer.currency)
                : orderSnapshot.currency;
            if (
                existingCustomer.totalOrders &&
                existingCurrency !== orderSnapshot.currency
            ) {
                orderError(
                    409,
                    'customer_currency_mismatch',
                    'Customer totals use a different currency'
                );
            }
            let existingTotalSpentMinor = existingCustomer.totalSpentMinor;
            if (existingTotalSpentMinor === undefined) {
                try {
                    existingTotalSpentMinor = majorToMinorUnits(
                        Number(existingCustomer.totalSpent || 0),
                        existingCurrency,
                        { maximum: MAX_TOTAL_MINOR }
                    );
                } catch {
                    orderError(
                        409,
                        'customer_total_invalid',
                        'Customer totals could not be migrated safely'
                    );
                }
            }
            const totalSpentMinor = safeAdd(
                safeInteger(existingTotalSpentMinor, 'customer.totalSpentMinor'),
                orderSnapshot.totalMinor,
                'customer total'
            );
            const favoriteItems = [
                ...new Set([
                    ...(
                        Array.isArray(existingCustomer.favoriteItems)
                            ? existingCustomer.favoriteItems
                            : []
                    ),
                    ...orderSnapshot.items.map((item) => item.name),
                ]),
            ].slice(-10);
            const existingConsentStatus = existingCustomer.consentStatus ||
                (
                    existingCustomer.marketingOptOut === true
                        ? 'opted_out'
                        : existingCustomer.marketingConsent === true
                            ? 'opted_in'
                            : 'unknown'
                );
            const consentStatus = existingConsentStatus === 'opted_out'
                ? 'opted_out'
                : command.customer.marketingConsent === true
                    ? 'opted_in'
                    : existingConsentStatus;
            const marketingConsent = consentStatus === 'opted_in';

            transaction.set(customerRef, {
                orgId: command.orgId,
                locationId: command.locationId,
                restaurantId: location.legacyRestaurantId || command.locationId,
                name: command.customer.name || existingCustomer.name || 'Customer',
                phone: command.customer.phone || existingCustomer.phone || '',
                email: command.customer.email || existingCustomer.email || '',
                consentStatus,
                consentSource: existingConsentStatus === consentStatus
                    ? existingCustomer.consentSource || null
                    : 'web_form',
                marketingConsent,
                marketingOptOut: consentStatus === 'opted_out',
                consentUpdatedAt: existingConsentStatus === consentStatus
                    ? existingCustomer.consentUpdatedAt || null
                    : timestamp,
                totalOrders,
                totalSpentMinor,
                totalSpent: minorToMajorUnits(
                    totalSpentMinor,
                    orderSnapshot.currency
                ),
                currency: orderSnapshot.currency,
                favoriteItems,
                tags: totalOrders >= 10
                    ? ['VIP']
                    : totalOrders >= 5
                        ? ['frequent']
                        : totalOrders === 1
                            ? ['new']
                            : ['regular'],
                firstOrderDate: existingCustomer.firstOrderDate || timestamp,
                lastOrderDate: timestamp,
                createdAt: existingCustomer.createdAt || timestamp,
                updatedAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            }, { merge: true });
            customerIdentityEntries.forEach(({ identity, ref }) => {
                transaction.set(ref, {
                    orgId: command.orgId,
                    locationId: command.locationId,
                    customerId,
                    type: identity.type,
                    valueHash: sha256(identity.normalized),
                    createdAt: timestamp,
                    updatedAt: timestamp,
                    schemaVersion: SCHEMA_VERSION,
                }, { merge: true });
            });
        }

        if (tableRef) {
            transaction.update(tableRef, {
                currentOrderId: orderRef.id,
                status: 'occupied',
                updatedAt: timestamp,
            });
        }
        if (reservationRef) {
            transaction.update(reservationRef, {
                currentOrderId: orderRef.id,
                status: 'seated',
                updatedAt: timestamp,
            });
        }

        return {
            created: true,
            replayed: false,
            orderId: orderRef.id,
            trackingToken,
            paymentLink: orderSnapshot.paymentLink || null,
            order: serializeOrderForResponse(orderRef.id, {
                ...order,
                createdAt: new Date(),
                updatedAt: new Date(),
            }),
        };
    });
}

/**
 * Compatibility bridge for the existing WhatsApp/Telegram conversation engine.
 * It deliberately opts in only when all enterprise routing fields are present.
 * Explicit enterprise integrations fail closed instead of reaching the legacy
 * writer; integrations without a routing marker remain migration-only.
 */
export async function createCanonicalOrderFromChannel(input, options = {}) {
    const integration = input?.integration || {};
    const routing = integration.enterpriseRouting || integration;
    const orgId = routing.orgId;
    const locationId = routing.locationId;
    const catalogSlug = routing.catalogSlug;
    const catalogRevision = input?.catalogRevision || routing.catalogRevision;
    const hasRoutingMarker = integration.enterpriseRouting !== undefined ||
        integration.routingMode === 'enterprise' ||
        [orgId, locationId, catalogSlug, catalogRevision].some(Boolean);
    if (!hasRoutingMarker) {
        return { handled: false };
    }
    if (!orgId || !locationId || !catalogSlug || !catalogRevision) {
        orderError(
            409,
            'enterprise_routing_incomplete',
            'Channel enterprise routing must be configured atomically'
        );
    }

    const db = options.db || getAdminDb();
    const orderRouting = await getTenantOrderRouting(db, orgId, {
        now: options.now,
    });
    if (
        orderRouting.mode ===
        ORDER_ROUTING_MODES.LEGACY_CHANNEL_COMPATIBILITY
    ) {
        return {
            handled: false,
            rollbackMode: ORDER_ROUTING_MODES.LEGACY_CHANNEL_COMPATIBILITY,
        };
    }
    if (orderRouting.mode !== ORDER_ROUTING_MODES.CANONICAL) {
        orderError(
            503,
            'order_routing_paused',
            'Ordering is temporarily unavailable for this organization'
        );
    }

    const channel = input?.channel;
    if (!['whatsapp', 'telegram'].includes(channel)) {
        orderError(400, 'invalid_order', 'Channel adapter source is invalid');
    }
    const idempotencyKey = cleanString(
        input?.idempotencyKey,
        128,
        'idempotencyKey',
        { required: true }
    );
    const details = input?.details || {};
    const paymentMethod = details.paymentMethod === 'cash' || !details.paymentMethod
        ? 'cash'
        : 'payment_link';
    const orderType = details.orderType === 'dine-in'
        ? 'dine_in'
        : details.orderType || 'pickup';
    const transcript = (Array.isArray(input?.transcript) ? input.transcript : [])
        .slice(-100)
        .map((message) => ({
            role: ['customer', 'assistant', 'user', 'bot', 'system'].includes(message?.role)
                ? message.role
                : 'system',
            content: cleanString(message?.content, 4000, 'transcript.content'),
            createdAt: message?.createdAt || null,
        }));
    const provider = cleanString(
        input?.providerMetadata?.provider || integration.provider,
        60,
        'provider'
    );

    const result = await createCanonicalOrder({
        orgId,
        locationId,
        catalogSlug,
        catalogRevision: String(catalogRevision),
        source: channel,
        idempotencyKey,
        locale: input?.locale || routing.locale || 'es',
        items: (Array.isArray(input?.cart) ? input.cart : []).map((item) => ({
            productId: item.productId,
            ...(item.quantityScaled === undefined ? { quantity: item.quantity } : { quantityScaled: item.quantityScaled, saleUnit: item.saleUnit }),
            modifierIds: Array.isArray(item.modifierIds) ? item.modifierIds : [],
            notes: item.notes || '',
        })),
        customer: {
            name: details.customerName || input?.customer?.name || '',
            phone: details.customerPhone || input?.customer?.phone || '',
            email: details.customerEmail || input?.customer?.email || '',
            marketingConsent: details.marketingConsent === true,
        },
        fulfillment: {
            deliveryZoneId: details.deliveryZoneId || '',
            type: orderType,
            tableId: details.tableId || '',
            reservationId: details.reservationId || '',
            address: details.deliveryAddress || '',
            notes: details.notes || '',
        },
        quoteId: details.quote?.quoteId || '',
        quoteToken: details.quote?.quoteToken || '',
        payment: {
            method: paymentMethod,
            handoffProvider: details.paymentMethod === 'mercado_pago'
                ? 'mercado_pago'
                : details.paymentMethod === 'paypal'
                    ? 'paypal'
                    : '',
        },
    }, {
        db,
        now: options.now,
        requestId: options.requestId,
        actor: { uid: null, role: null, kind: 'channel' },
        channelContext: {
            channelIntegrationId: cleanString(integration.id, 128, 'integration.id'),
            channelConversationId: cleanString(
                input?.conversationId,
                160,
                'conversationId'
            ),
            channelCustomerId: cleanString(
                input?.externalConversationId,
                200,
                'externalConversationId'
            ),
            providerMetadata: provider ? { provider } : {},
            conversationTranscript: transcript,
        },
    });

    return {
        handled: true,
        ...result,
    };
}

export async function transitionCanonicalOrder(input, options = {}) {
    const db = options.db || getAdminDb();
    const orderId = cleanIdentifier(input?.orderId, 'orderId');
    const nextStatus = cleanString(input?.status, 30, 'status', { required: true });
    if (!ORDER_STATUSES.has(nextStatus) || nextStatus === 'pending') {
        orderError(400, 'invalid_status', 'The requested order status is invalid');
    }

    const expectedOrgId = cleanIdentifier(input?.orgId, 'orgId');
    const expectedLocationId = cleanIdentifier(input?.locationId, 'locationId');
    const orderRef = db.collection('orders').doc(orderId);
    const locationRef = db.collection('locations').doc(expectedLocationId);
    const eventRef = db.collection('orderEvents').doc(
        orderEventDocumentId(orderId, 'status', `${nextStatus}:${options.requestId || ''}`)
    );
    const outboxRef = db.collection('notificationOutbox').doc(
        orderEventDocumentId(orderId, 'order.status_changed', nextStatus)
    );

    return db.runTransaction(async (transaction) => {
        const [orderSnapshot, locationSnapshot, organizationSnapshot] = await Promise.all([
            transaction.get(orderRef),
            transaction.get(locationRef),
            transaction.get(db.collection('organizations').doc(expectedOrgId)),
        ]);
        if (!orderSnapshot.exists) {
            orderError(404, 'order_not_found', 'Order not found');
        }
        if (
            !locationSnapshot.exists ||
            locationSnapshot.data()?.orgId !== expectedOrgId
        ) {
            orderError(404, 'order_not_found', 'Order not found');
        }

        const order = orderSnapshot.data();
        if (order.orgId !== expectedOrgId || order.locationId !== expectedLocationId) {
            orderError(404, 'order_not_found', 'Order not found');
        }
        const expectedLegacyRestaurantId =
            locationSnapshot.data()?.legacyRestaurantId || expectedLocationId;

        const previousStatus = normalizeStatus(order.status);
        if (order.pendingAmendment?.status === 'proposed' && !['cancelled', 'rejected'].includes(nextStatus)) orderError(409, 'amendment_requires_review', 'The customer must review the proposed basket before fulfillment');
        const profile = normalizeBusinessProfile(locationSnapshot.data(), organizationSnapshot.data() || {});
        const retailTransition = profile.capabilities.retailPayments && !profile.capabilities.kitchen &&
            ((previousStatus === 'pending' && nextStatus === 'completed') || (previousStatus === 'accepted' && ['ready', 'completed'].includes(nextStatus))) &&
            (FULL_ORDER_WORKFLOW_ROLES.has(options.actor?.role) || options.actor?.role === 'cashier');
        if (nextStatus === 'cancelled') {
            const accountId = sha256(`${expectedOrgId}|${expectedLocationId}|${orderId}`);
            const account = (await transaction.get(db.collection('retailOrderAccounts').doc(accountId))).data() || {};
            if (Number(account.paidMinor || 0) > Number(account.refundedMinor || 0) || Number(account.creditNotesMinor || 0) > 0 || Object.keys(account.returnedQuantities || {}).length > 0 || (account.customerId && Number(account.balanceMinor || 0) > 0)) orderError(409, 'payment_requires_refund', 'Resolve the payment or customer credit before cancelling this order');
        }
        if (previousStatus === nextStatus) {
            if (!canActorManageOrderStatus(options.actor)) {
                orderError(
                    403,
                    'access_forbidden',
                    'Your role cannot manage order status'
                );
            }
            return {
                changed: false,
                replayed: true,
                order: serializeOrderForResponse(orderId, order),
            };
        }
        if (!retailTransition && !canActorTransitionOrder(
            options.actor,
            previousStatus,
            nextStatus
        )) {
            orderError(
                403,
                'access_forbidden',
                'Your role cannot perform this order transition'
            );
        }
        if (!retailTransition && !STATUS_TRANSITIONS[previousStatus]?.has(nextStatus)) {
            orderError(
                409,
                'invalid_status_transition',
                `Order cannot move from ${previousStatus} to ${nextStatus}`
            );
        }

        const items = Array.isArray(order.items)
            ? order.items
            : Array.isArray(order.legacyItems)
                ? order.legacyItems
                : [];
        const inventoryDirection = (nextStatus === 'accepted' || (previousStatus === 'pending' && retailTransition))
            ? 'decrement'
            : nextStatus === 'cancelled' &&
                ['accepted', 'preparing', 'ready'].includes(previousStatus)
                ? 'restore'
                : '';
        if (inventoryDirection === 'restore' && items.length && !Array.isArray(order.productInventoryMovements)) {
            orderError(409, 'legacy_inventory_reconciliation_required', 'This accepted order predates exact product stock records. Reconcile physical inventory and request an audited migration review before cancelling it');
        }
        const orderCurrency = inventoryDirection
            ? currencyCode(order.currency)
            : '';
        const productQuantities = new Map();
        if (inventoryDirection) {
            items.forEach(item => {
                const productId = String(item.productId || '');
                const quantityScaled = Number(item.quantityScaled ?? item.quantity ?? 0);
                const quantityScale = Number(item.quantityScale || 1);
                const saleUnit = item.saleUnit || 'each';
                if (!productId || !Number.isSafeInteger(quantityScaled) || quantityScaled < 1) orderError(409, 'inventory_snapshot_invalid', 'The order contains an invalid sale quantity');
                const prior = productQuantities.get(productId);
                if (prior && (prior.quantityScale !== quantityScale || prior.saleUnit !== saleUnit)) orderError(409, 'inventory_unit_mismatch', 'The same product cannot have different sale units');
                productQuantities.set(productId, { quantityScaled: (prior?.quantityScaled || 0) + quantityScaled, quantityScale, saleUnit, inventoryMode: item.inventoryMode });
            });
        }
        const productInventoryRows = await Promise.all([...productQuantities.entries()].map(async ([productId, quantities]) => {
            const productRef = db.collection('products').doc(productId);
            const canonicalRef = db.collection('organizations').doc(expectedOrgId).collection('catalogItems').doc(productId);
            const recipeRef = db.collection('inventoryRecipes').doc(inventoryRecipeDocumentId(expectedOrgId, expectedLocationId, productId));
            const [productSnapshot, canonicalSnapshot, recipeSnapshot] = await Promise.all([transaction.get(productRef), transaction.get(canonicalRef), transaction.get(recipeRef)]);
            return { productId, ...quantities, quantity: quantities.quantityScaled / quantities.quantityScale, productRef, productSnapshot, canonicalSnapshot, recipeSnapshot };
        }));
        const frozenProductMovements = Array.isArray(order.productInventoryMovements) ? order.productInventoryMovements : [];
        const directStockUpdates = [];
        const inventoryProductUpdates = [];
        const ingredientRequirements = new Map();
        const unmappedProductIds = [];
        let recipeComponentCount = 0;
        for (const row of productInventoryRows) {
            const canonical = row.canonicalSnapshot.data() || {};
            if (row.canonicalSnapshot.exists && canonical.orgId !== expectedOrgId) orderError(409, 'inventory_scope_invalid', 'Catalog item belongs to another organization');
            const frozen = frozenProductMovements.find(movement => movement.productId === row.productId);
            const inventoryMode = row.inventoryMode || canonical.inventoryMode;
            const isDirect = inventoryDirection === 'restore' ? frozen?.kind === 'direct' : inventoryMode === 'direct';
            if (isDirect) {
                const stockRef = db.collection('inventoryStocks').doc(directStockDocumentId(expectedOrgId, expectedLocationId, row.productId));
                const stockSnapshot = await transaction.get(stockRef);
                if (!stockSnapshot.exists) orderError(409, 'insufficient_inventory', 'The product has no received stock');
                const saleUnit = inventoryDirection === 'restore' ? frozen.saleUnit : row.saleUnit;
                const prior = validateDirectStock(stockSnapshot.data(), { orgId: expectedOrgId, locationId: expectedLocationId, productId: row.productId, saleUnit, currency: orderCurrency });
                const consumed = inventoryDirection === 'restore' ? frozen.quantityScaled : row.quantityScaled;
                const quantityScaled = prior.quantityScaled + (inventoryDirection === 'restore' ? consumed : -consumed);
                if (quantityScaled < 0) orderError(409, 'insufficient_inventory', 'A product is out of stock');
                const valueMinor = inventoryDirection === 'restore' ? frozen.valueMinor : integerRatio(prior.inventoryValueMinor, consumed, prior.quantityScaled);
                const stockData = stockSnapshot.data();
                const lotUpdate = inventoryDirection === 'restore'
                    ? restoreDirectStockLots(stockData, frozen.lotAllocations || [], consumed)
                    : consumeDirectStockLots(stockData, consumed, inventoryEligibilityInstant(order.fulfillment, options.now));
                const inventoryValueMinor = prior.inventoryValueMinor + (inventoryDirection === 'restore' ? valueMinor : -valueMinor);
                if (!Number.isSafeInteger(quantityScaled) || !Number.isSafeInteger(inventoryValueMinor) || inventoryValueMinor < 0) orderError(409, 'inventory_invalid', 'Invalid inventory quantity or value');
                const acceptanceLedgerId = sha256(`${orderId}:${row.productId}:direct:decrement`);
                directStockUpdates.push({ kind: 'direct', resourceId: stockRef.id, productId: row.productId, saleUnit, quantityScale: row.quantityScale, stockRef, quantityScaled, consumedQuantityScaled: consumed, valueMinor, inventoryValueMinor, ...lotUpdate, costKnown: stockSnapshot.data().costKnown ?? Object.hasOwn(stockSnapshot.data(), 'inventoryValueMinor'), acceptanceLedgerId, ledgerId: inventoryDirection === 'restore' ? sha256(`${orderId}:${row.productId}:direct:restore`) : acceptanceLedgerId });
                continue;
            }
            if (row.productSnapshot.exists) {
                const product = row.productSnapshot.data() || {};
                const scopedRestaurantIdIsCompatible =
                    !product.restaurantId ||
                    product.restaurantId === expectedLocationId ||
                    product.restaurantId === expectedLegacyRestaurantId;
                const hasFullScope =
                    product.orgId === expectedOrgId &&
                    product.locationId === expectedLocationId;
                if (hasFullScope && !scopedRestaurantIdIsCompatible) {
                    orderError(
                        409,
                        'inventory_scope_invalid',
                        'Product inventory scope is invalid'
                    );
                }
                const belongsToLocation =
                    (
                        hasFullScope &&
                        scopedRestaurantIdIsCompatible
                    ) ||
                    (
                        (!product.orgId || product.orgId === expectedOrgId) &&
                        (
                            product.restaurantId === expectedLocationId ||
                            product.restaurantId === expectedLegacyRestaurantId
                        )
                    );
                if (belongsToLocation && (inventoryDirection === 'restore' ? frozen?.kind === 'legacy_product' : product.trackInventory === true)) {
                    const previousQuantity = Number(product.stockQuantity || 0);
                    if (
                        !Number.isSafeInteger(previousQuantity) ||
                        previousQuantity < 0
                    ) {
                        orderError(
                            409,
                            'inventory_invalid',
                            'Product inventory is invalid'
                        );
                    }
                    const quantityDelta = inventoryDirection === 'decrement'
                        ? -row.quantity
                        : frozen.quantityScaled;
                    const stockQuantity = previousQuantity + quantityDelta;
                    if (
                        !Number.isSafeInteger(stockQuantity) ||
                        stockQuantity < 0
                    ) {
                        orderError(
                            409,
                            'insufficient_inventory',
                            'A product is out of stock'
                        );
                    }
                    const previousValueMinor = safeInteger(product.inventoryValueMinor || 0, 'inventoryValueMinor');
                    const consumedQuantity = inventoryDirection === 'restore' ? frozen.quantityScaled : row.quantity;
                    const valueMinor = inventoryDirection === 'restore' ? frozen.valueMinor : integerRatio(previousValueMinor, consumedQuantity, previousQuantity);
                    inventoryProductUpdates.push({
                        kind: 'legacy_product', resourceId: row.productRef.id, productId: row.productId,
                        productRef: row.productRef, stockQuantity, consumedQuantityScaled: consumedQuantity, quantityScale: 1, saleUnit: 'each', valueMinor, costKnown: Object.hasOwn(product, 'inventoryValueMinor'),
                        inventoryValueMinor: previousValueMinor + (inventoryDirection === 'restore' ? valueMinor : -valueMinor),
                        acceptanceLedgerId: sha256(`${orderId}:${row.productId}:legacy:decrement`),
                    });
                }
            }

            if (inventoryDirection !== 'decrement') continue;
            if (row.canonicalSnapshot.exists && inventoryMode === 'untracked') continue;
            if (!Number.isSafeInteger(row.quantity)) orderError(409, 'recipe_quantity_unsupported', 'Weighted products require direct stock tracking');
            const recipe = normalizeInventoryRecipe(
                row.recipeSnapshot,
                {
                    orgId: expectedOrgId,
                    locationId: expectedLocationId,
                    productId: row.productId,
                    orderQuantity: row.quantity,
                }
            );
            if (!recipe) {
                unmappedProductIds.push(row.productId);
                continue;
            }
            recipeComponentCount += recipe.items.length;
            if (recipeComponentCount > MAX_RECIPE_COMPONENTS) {
                orderError(
                    409,
                    'inventory_recipe_too_complex',
                    'The order contains too many recipe ingredient components'
                );
            }
            for (const recipeItem of recipe.items) {
                const existing = ingredientRequirements.get(
                    recipeItem.ingredientId
                );
                if (
                    existing &&
                    (
                        existing.canonicalUnit !== recipeItem.canonicalUnit ||
                        existing.quantityScale !== recipeItem.quantityScale
                    )
                ) {
                    orderError(
                        409,
                        'inventory_unit_mismatch',
                        'Recipes use conflicting units for an ingredient'
                    );
                }
                const quantityScaled =
                    Number(existing?.quantityScaled || 0) +
                    recipeItem.quantityScaled;
                if (
                    !Number.isSafeInteger(quantityScaled) ||
                    quantityScaled > MAX_INGREDIENT_QUANTITY_SCALED
                ) {
                    orderError(
                        409,
                        'inventory_quantity_overflow',
                        'Order ingredient quantity exceeds the supported range'
                    );
                }
                ingredientRequirements.set(recipeItem.ingredientId, {
                    ingredientId: recipeItem.ingredientId,
                    canonicalUnit: recipeItem.canonicalUnit,
                    quantityScale: recipeItem.quantityScale,
                    currency: orderCurrency,
                    quantityScaled,
                    acceptanceLedgerId: ingredientInventoryDocumentId(
                        orderId,
                        recipeItem.ingredientId,
                        'decrement'
                    ),
                    recipeSources: [
                        ...(existing?.recipeSources || []),
                        recipeItem.source,
                    ],
                });
            }
        }

        if (ingredientRequirements.size > MAX_INGREDIENT_MOVEMENTS) {
            orderError(
                409,
                'inventory_recipe_too_complex',
                'The order contains too many unique recipe ingredients'
            );
        }
        const ingredientMovements = inventoryDirection === 'decrement'
            ? [...ingredientRequirements.values()].sort((left, right) =>
                left.ingredientId.localeCompare(right.ingredientId)
            )
            : inventoryDirection === 'restore'
                ? normalizeStoredIngredientMovements(
                    order.ingredientInventoryMovements,
                    {
                        orderId,
                        currency: orderCurrency,
                    }
                )
                : [];
        const ingredientStockUpdates = await Promise.all(
            ingredientMovements.map(async (movement) => {
                const stockRef = db.collection('inventoryStocks').doc(
                    ingredientStockDocumentId(
                        expectedOrgId,
                        expectedLocationId,
                        movement.ingredientId
                    )
                );
                const stockSnapshot = await transaction.get(stockRef);
                const previousQuantityScaled = ingredientStockQuantity(
                    stockSnapshot,
                    movement,
                    {
                        orgId: expectedOrgId,
                        locationId: expectedLocationId,
                        currency: orderCurrency,
                        missingCode: inventoryDirection === 'decrement'
                            ? 'insufficient_ingredient_inventory'
                            : 'ingredient_inventory_missing',
                    }
                );
                const quantityScaled = inventoryDirection === 'decrement'
                    ? previousQuantityScaled - movement.quantityScaled
                    : previousQuantityScaled + movement.quantityScaled;
                if (quantityScaled < 0) {
                    orderError(
                        409,
                        'insufficient_ingredient_inventory',
                        'An ingredient does not have enough stock'
                    );
                }
                if (
                    !Number.isSafeInteger(quantityScaled) ||
                    quantityScaled > MAX_INGREDIENT_QUANTITY_SCALED
                ) {
                    orderError(
                        409,
                        'inventory_quantity_overflow',
                        'Ingredient inventory exceeds the supported range'
                    );
                }
                const previousValueMinor = safeInteger(stockSnapshot.data()?.inventoryValueMinor || 0, 'inventoryValueMinor');
                const valueMinor = inventoryDirection === 'restore' ? Number(movement.valueMinor || 0) : integerRatio(previousValueMinor, movement.quantityScaled, previousQuantityScaled);
                const inventoryValueMinor = previousValueMinor + (inventoryDirection === 'restore' ? valueMinor : -valueMinor);
                if (!Number.isSafeInteger(inventoryValueMinor) || inventoryValueMinor < 0) orderError(409, 'inventory_invalid', 'Invalid ingredient stock value');
                return {
                    ...movement,
                    stockRef,
                    valueMinor, inventoryValueMinor, costKnown: stockSnapshot.data().costKnown ?? Object.hasOwn(stockSnapshot.data(), 'inventoryValueMinor'),
                    movementQuantityScaled: movement.quantityScaled,
                    previousQuantityScaled,
                    quantityScaled,
                    ledgerRef: db.collection('inventoryLedger').doc(
                        ingredientInventoryDocumentId(
                            orderId,
                            movement.ingredientId,
                            inventoryDirection
                        )
                    ),
                };
            })
        );

        const timestamp = FieldValue.serverTimestamp();
        const actor = options.actor || {};
        const update = {
            status: nextStatus,
            updatedAt: timestamp,
            updatedBy: actor.uid || null,
        };
        if (nextStatus === 'accepted') update.acceptedAt = timestamp;
        if (nextStatus === 'preparing') update.preparingAt = timestamp;
        if (nextStatus === 'ready') update.readyAt = timestamp;
        if (nextStatus === 'completed') {
            update.completedAt = timestamp;
            update.deliveredAt = timestamp;
        }
        if (nextStatus === 'cancelled') update.cancelledAt = timestamp;
        if (nextStatus === 'rejected') update.rejectedAt = timestamp;
        if (inventoryDirection === 'decrement') {
            update.ingredientInventoryMovements = ingredientStockUpdates.map(
                (movement) => ({
                    ingredientId: movement.ingredientId,
                    canonicalUnit: movement.canonicalUnit,
                    quantityScale: movement.quantityScale,
                    currency: movement.currency,
                    quantityScaled: movement.movementQuantityScaled,
                    valueMinor: movement.valueMinor,
                    costKnown: movement.costKnown,
                    acceptanceLedgerId: movement.acceptanceLedgerId,
                    recipeSources: movement.recipeSources,
                })
            );
            update.ingredientInventoryStatus = ingredientMovements.length
                ? 'applied'
                : 'not_required';
            update.ingredientInventoryUnmappedProductIds = [
                ...new Set(unmappedProductIds),
            ].sort();
            update.ingredientInventoryAppliedAt = timestamp;
            update.productInventoryMovements = [...directStockUpdates, ...inventoryProductUpdates].map(movement => ({ kind: movement.kind, resourceId: movement.resourceId, productId: movement.productId, saleUnit: movement.saleUnit, quantityScale: movement.quantityScale, quantityScaled: movement.consumedQuantityScaled, valueMinor: movement.valueMinor, lotAllocations: movement.lotAllocations || [], costKnown: movement.costKnown, acceptanceLedgerId: movement.acceptanceLedgerId }));
            update.inventoryMovements = [...update.productInventoryMovements, ...update.ingredientInventoryMovements.map(movement => ({ kind: 'ingredient', resourceId: ingredientStockDocumentId(expectedOrgId, expectedLocationId, movement.ingredientId), ...movement }))];
            const costed = new Set(update.productInventoryMovements.filter(movement => movement.costKnown).map(movement => movement.productId));
            const recipeCosts = new Map();
            update.ingredientInventoryMovements.forEach(movement => movement.recipeSources.forEach(source => recipeCosts.set(source.productId, (recipeCosts.get(source.productId) ?? true) && movement.costKnown)));
            recipeCosts.forEach((known, productId) => { if (known) costed.add(productId); });
            update.costedProductIds = [...costed].sort();
            update.costCoverage = costed.size === productQuantities.size ? 'complete' : costed.size ? 'partial' : 'untracked';
            update.totalCostMinor = update.inventoryMovements.reduce((sum, movement) => safeAdd(sum, movement.valueMinor, 'order cost'), 0);
        }
        if (inventoryDirection === 'restore') {
            update.ingredientInventoryStatus = ingredientMovements.length
                ? 'reversed'
                : 'not_required';
            update.ingredientInventoryReversedAt = timestamp;
        }

        transaction.update(orderRef, update);
        transaction.set(eventRef, {
            orderId,
            orgId: expectedOrgId,
            locationId: expectedLocationId,
            type: 'order.status_changed',
            fromStatus: previousStatus,
            toStatus: nextStatus,
            actor: {
                uid: actor.uid || null,
                role: actor.role || null,
                kind: actor.kind || 'user',
            },
            requestId: options.requestId || null,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        transaction.set(outboxRef, {
            eventId: outboxRef.id,
            orderId,
            orgId: expectedOrgId,
            locationId: expectedLocationId,
            type: 'order.status_changed',
            fromStatus: previousStatus,
            toStatus: nextStatus,
            status: 'pending',
            attempts: 0,
            nextAttemptAt: new Date(),
            leaseUntil: null,
            createdAt: timestamp,
            updatedAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });

        if (inventoryDirection) {
            [...directStockUpdates, ...inventoryProductUpdates].forEach(movement => {
                const legacy = movement.kind === 'legacy_product';
                const ledgerId = inventoryDirection === 'restore' ? sha256(`${orderId}:${movement.productId}:${legacy ? 'legacy' : 'direct'}:restore`) : movement.acceptanceLedgerId;
                const delta = (inventoryDirection === 'restore' ? 1 : -1) * movement.consumedQuantityScaled;
                transaction.update(legacy ? movement.productRef : movement.stockRef, {
                    ...(legacy ? { stockQuantity: movement.stockQuantity } : { quantityScaled: movement.quantityScaled, lots: movement.lots }),
                    inventoryValueMinor: movement.inventoryValueMinor, updatedAt: timestamp,
                });
                transaction.set(db.collection('inventoryLedger').doc(ledgerId), {
                    orgId: expectedOrgId, locationId: expectedLocationId, orderId, entityType: 'product', productId: movement.productId,
                    quantityDelta: delta / movement.quantityScale, quantityDeltaScaled: delta, quantityScale: movement.quantityScale,
                    inventoryValueDeltaMinor: (inventoryDirection === 'restore' ? 1 : -1) * movement.valueMinor,
                    lotAllocations: movement.lotAllocations || [],
                    inventoryValueMinor: movement.inventoryValueMinor, reason: inventoryDirection === 'restore' ? 'order_cancelled' : 'order_accepted',
                    compensatesLedgerId: inventoryDirection === 'restore' ? movement.acceptanceLedgerId : null,
                    createdAt: timestamp, createdBy: actor.uid || null, schemaVersion: 1,
                });
            });
            ingredientStockUpdates.forEach((movement) => {
                transaction.update(movement.stockRef, {
                    quantityScaled: movement.quantityScaled,
                    inventoryValueMinor: movement.inventoryValueMinor,
                    updatedAt: timestamp,
                    lastOrderMovementAt: timestamp,
                });
                transaction.set(movement.ledgerRef, {
                    orgId: expectedOrgId,
                    locationId: expectedLocationId,
                    orderId,
                    entityType: 'ingredient',
                    ingredientId: movement.ingredientId,
                    reason: inventoryDirection === 'decrement'
                        ? 'order_accepted'
                        : 'order_cancelled',
                    quantityDeltaScaled: inventoryDirection === 'decrement'
                        ? -movement.movementQuantityScaled
                        : movement.movementQuantityScaled,
                    previousQuantityScaled: movement.previousQuantityScaled,
                    quantityScaled: movement.quantityScaled,
                    inventoryValueDeltaMinor: (inventoryDirection === 'restore' ? 1 : -1) * movement.valueMinor,
                    inventoryValueMinor: movement.inventoryValueMinor,
                    canonicalUnit: movement.canonicalUnit,
                    quantityScale: movement.quantityScale,
                    currency: movement.currency,
                    recipeSources: movement.recipeSources,
                    compensatesLedgerId: inventoryDirection === 'restore'
                        ? movement.acceptanceLedgerId
                        : null,
                    source: 'order_status_transition',
                    createdAt: timestamp,
                    createdBy: actor.uid || null,
                    schemaVersion: SCHEMA_VERSION,
                });
            });
        }

        return {
            changed: true,
            replayed: false,
            order: serializeOrderForResponse(orderId, {
                ...order,
                ...update,
                status: nextStatus,
                updatedAt: new Date(),
            }),
        };
    });
}

export async function getOrderStatusByToken(orderIdInput, token, options = {}) {
    const db = options.db || getAdminDb();
    const orderId = cleanIdentifier(orderIdInput, 'orderId');
    const suppliedToken = cleanString(token, 256, 'trackingToken', { required: true });
    const snapshot = await db.collection('orders').doc(orderId).get();

    if (!snapshot.exists ||
        !trackingHashEquals(snapshot.data()?.trackingTokenHash, suppliedToken)) {
        orderError(404, 'order_not_found', 'Order not found');
    }

    return serializePublicOrderStatus(orderId, snapshot.data());
}

export function serializeOrderForResponse(orderId, order) {
    const currency = currencyCode(order.currency || 'USD');
    return {
        id: orderId,
        orgId: order.orgId,
        locationId: order.locationId,
        schemaVersion: Number(order.schemaVersion || SCHEMA_VERSION),
        source: order.source || order.sourceChannel || 'web',
        status: normalizeStatus(order.status),
        paymentStatus: order.paymentStatus || 'not_required',
        currency,
        timezone: order.timezone || 'UTC',
        locale: order.locale || 'en',
        catalogSlug: String(order.catalogSlug || ''),
        catalogRevision: String(order.catalogRevision || ''),
        items: (Array.isArray(order.items) ? order.items : []).map((item) => ({
            productId: item.productId,
            name: item.name,
            quantity: Number(item.quantity || 0),
            lineId: item.lineId || '',
            quantityScaled: Number(item.quantityScaled ?? item.quantity ?? 0),
            quantityScale: Number(item.quantityScale || 1),
            saleUnit: item.saleUnit || 'each',
            sku: item.sku || '', barcode: item.barcode || '',
            unitPriceMinor: Number(item.unitPriceMinor || 0),
            modifiersMinor: Number(item.modifiersMinor || 0),
            lineTotalMinor: Number(item.lineTotalMinor || 0),
            modifierIds: Array.isArray(item.modifierIds) ? item.modifierIds : [],
            modifiers: (Array.isArray(item.modifiers) ? item.modifiers : []).map(
                (modifier) => ({
                    id: modifier.id,
                    name: modifier.name,
                    priceMinor: Number(modifier.priceMinor || 0),
                })
            ),
        })),
        subtotalMinor: Number(order.subtotalMinor || 0),
        taxMinor: Number(order.taxMinor || 0),
        deliveryFeeMinor: Number(order.deliveryFeeMinor || 0),
        totalCostMinor: Number(order.totalCostMinor || 0),
        totalMinor: Number(
            order.totalMinor ??
            majorToMinorUnits(Number(order.total || 0), currency, {
                maximum: MAX_TOTAL_MINOR,
            })
        ),
        fulfillment: {
            type: (order.fulfillment?.type || order.orderType) === 'dine-in'
                ? 'dine_in'
                : order.fulfillment?.type || order.orderType || 'pickup',
            ...(order.fulfillment?.requestedAt ? { requestedAt: order.fulfillment.requestedAt } : {}),
            ...(order.fulfillment?.requestedDate ? { requestedDate: order.fulfillment.requestedDate, windowId: order.fulfillment.windowId } : {}),
            ...(
                order.fulfillment?.tableId || order.tableId
                    ? { tableId: order.fulfillment?.tableId || order.tableId }
                    : {}
            ),
        },
        fulfillmentWindow: order.fulfillmentWindow || null,
        createdAt: timestampToIso(order.createdAt),
        updatedAt: timestampToIso(order.updatedAt),
    };
}

export function serializePublicOrderStatus(orderId, order) {
    const safeOrder = serializeOrderForResponse(orderId, order);
    return {
        id: safeOrder.id,
        shortId: safeOrder.id.slice(0, 8).toUpperCase(),
        status: safeOrder.status,
        paymentStatus: safeOrder.paymentStatus,
        currency: safeOrder.currency,
        timezone: safeOrder.timezone,
        items: safeOrder.items.map((item) => ({
            name: item.name,
            quantity: item.quantity,
            quantityScaled: item.quantityScaled,
            quantityScale: item.quantityScale,
            saleUnit: item.saleUnit,
            lineTotalMinor: item.lineTotalMinor,
        })),
        subtotalMinor: safeOrder.subtotalMinor,
        taxMinor: safeOrder.taxMinor,
        deliveryFeeMinor: safeOrder.deliveryFeeMinor,
        totalMinor: safeOrder.totalMinor,
        fulfillment: safeOrder.fulfillment,
        fulfillmentWindow: safeOrder.fulfillmentWindow,
        createdAt: safeOrder.createdAt,
        updatedAt: safeOrder.updatedAt,
    };
}

export function sanitizePublicCatalog(slugInput, catalog) {
    const slug = cleanSlug(slugInput);
    if (!catalog || catalog.published !== true) {
        orderError(404, 'catalog_not_found', 'Published location not found');
    }

    const currency = currencyCode(catalog.currency);
    const hours = normalizeBusinessHours(catalog.businessHours);
    if (!hours.valid) {
        orderError(
            409,
            'catalog_invalid',
            'The published business hours are invalid'
        );
    }
    const fulfillmentMethods = normalizeFulfillmentMethods(
        catalog.fulfillmentMethods
    );
    const items = (Array.isArray(catalog.items) ? catalog.items : [])
        .filter((item) => item && item.available !== false && item.id)
        .slice(0, 500)
        .map((item) => {
            const schedule = normalizedCatalogSchedule(item.schedule);
            return {
                id: cleanString(item.id, 128, 'item.id'),
                name: cleanString(item.name, 160, 'item.name'),
                description: cleanString(item.description, 1000, 'item.description'),
                imageUrl: isHttpsUrl(item.imageUrl) ? item.imageUrl : '',
                categoryId: cleanString(item.categoryId, 128, 'item.categoryId'),
                priceMinor: parseCatalogPriceMinor(
                    item,
                    `item ${item.id}`,
                    currency
                ),
                available: true,
                ...normalizeRetailItem(item),
                ...(schedule !== null ? {
                    schedule: schedule.map((window) => ({
                        days: window.days,
                        start: window.start,
                        end: window.end,
                    })),
                } : {}),
                modifiers: (Array.isArray(item.modifiers) ? item.modifiers : [])
                    .filter((modifier) =>
                        modifier &&
                        modifier.available !== false &&
                        modifier.id
                    )
                    .slice(0, 100)
                    .map((modifier) => ({
                        id: cleanString(modifier.id, 128, 'modifier.id'),
                        name: cleanString(modifier.name, 160, 'modifier.name'),
                        priceMinor: parseCatalogPriceMinor(
                            modifier,
                            `modifier ${modifier.id}`,
                            currency
                        ),
                        available: true,
                    })),
            };
        });

    return {
        slug,
        orgId: cleanIdentifier(catalog.orgId, 'catalog.orgId'),
        locationId: cleanIdentifier(catalog.locationId, 'catalog.locationId'),
        published: true,
        revision: cleanString(
            String(catalog.revision || ''),
            120,
            'catalog.revision',
            { required: true }
        ),
        locale: cleanLocale(catalog.locale || 'en'),
        currency,
        timezone: timezoneName(catalog.timezone || 'UTC'),
        taxMode: ['exclusive', 'inclusive', 'none'].includes(catalog.taxMode)
            ? catalog.taxMode
            : 'none',
        taxRateBps: safeInteger(catalog.taxRateBps || 0, 'catalog.taxRateBps', {
            minimum: 0,
            maximum: 100_000,
        }),
        businessHours: hours.hours,
        ...normalizeBusinessProfile(catalog),
        deliveryPolicy: normalizeDeliveryPolicy(catalog.deliveryPolicy),
        ...(catalog.pageCount ? { pagination: { pageCount: catalog.pageCount, totalItems: catalog.totalItems, nextCursor: catalog.pageCount > 1 ? '1' : null, pageSize: 100 } } : {}),
        fulfillmentMethods,
        location: {
            name: cleanString(catalog.location?.name, 160, 'location.name'),
            description: cleanString(
                catalog.location?.description,
                1000,
                'location.description'
            ),
            address: cleanString(catalog.location?.address, 500, 'location.address'),
            phone: cleanString(catalog.location?.phone, 32, 'location.phone'),
            logoUrl: isHttpsUrl(catalog.location?.logoUrl) ? catalog.location.logoUrl : '',
            primaryColor: /^#[a-f0-9]{6}$/i.test(catalog.location?.primaryColor || '')
                ? catalog.location.primaryColor
                : '',
        },
        paymentHandoffs: (Array.isArray(catalog.paymentHandoffs)
            ? catalog.paymentHandoffs
            : [])
            .filter((handoff) =>
                handoff?.enabled !== false &&
                cleanString(handoff?.provider, 60, 'paymentHandoff.provider')
            )
            .slice(0, 10)
            .map((handoff) => ({
                provider: cleanString(handoff.provider, 60, 'paymentHandoff.provider'),
                label: cleanString(handoff.label, 120, 'paymentHandoff.label'),
                enabled: true,
            })),
        items,
    };
}

export const __test__ = {
    buildOrderSnapshot,
    catalogScheduleAllows,
    customerIdentityDocumentId,
    customerIdentityValues,
    ingredientStockDocumentId,
    idempotencyDocumentId,
    inventoryRecipeDocumentId,
    normalizeStatus,
    STATUS_TRANSITIONS,
    trackingHashEquals,
    validateCommand,
};

function quoteCommandHash(command) {
    const { quoteId: _quoteId, quoteToken: _quoteToken, ...bound } = command;
    return sha256(JSON.stringify(bound));
}
function quoteSnapshotHash(snapshot) {
    const { paymentLink: _link, ...bound } = snapshot;
    return sha256(JSON.stringify(bound));
}

export async function createCanonicalQuote(input, options = {}) {
    const db = options.db || getAdminDb();
    const command = validateCommand(input);
    const now = options.now || new Date();
    const quoteRef = db.collection('orderQuotes').doc();
    const quoteToken = createTrackingToken();
    return db.runTransaction(async transaction => {
        const refs = [db.collection('organizations').doc(command.orgId), db.collection('locations').doc(command.locationId), db.collection('publicCatalogs').doc(command.catalogSlug), db.collection('locationPrivateSettings').doc(command.locationId)];
        const [organizationSnapshot, locationSnapshot, catalogSnapshot, privateSnapshot] = await Promise.all(refs.map(ref => transaction.get(ref)));
        const organization = organizationSnapshot.data() || {}, locationData = locationSnapshot.data() || {};
        if (!organizationAcceptsOrders(organization) || !locationSnapshot.exists || locationData.orgId !== command.orgId || !catalogSnapshot.exists) orderError(409, 'catalog_unavailable', 'This location is not accepting orders');
        if (resolveTenantOrderRouting(organization, now).mode !== ORDER_ROUTING_MODES.CANONICAL) orderError(503, 'order_routing_paused', 'Ordering is temporarily unavailable');
        const privateSettings = privateSnapshot.data() || {};
        if (privateSnapshot.exists && (privateSettings.orgId !== command.orgId || privateSettings.locationId !== command.locationId)) orderError(409, 'catalog_invalid', 'Invalid location settings');
        const catalog = await loadPublishedCatalogItems(catalogSnapshot.data(), { db, transaction, productIds: command.items.map(item => item.productId) });
        const snapshot = buildOrderSnapshot(command, { ...catalog, paymentHandoffs: privateSettings.paymentHandoffs || [] }, { ...locationData, businessType: locationData.businessType || organization.businessType }, now, organization);
        await assertDirectStockForOrder(snapshot, command, { db, transaction, now });
        const expiresAt = new Date(now.getTime() + 5 * 60_000);
        transaction.set(quoteRef, { orgId: command.orgId, locationId: command.locationId, tokenHash: hashTrackingToken(quoteToken), commandHash: quoteCommandHash(command), snapshotHash: quoteSnapshotHash(snapshot), expiresAt, createdAt: now, schemaVersion: 1 });
        const { paymentLink: _paymentLink, ...publicSnapshot } = snapshot;
        return { quoteId: quoteRef.id, quoteToken, expiresAt: expiresAt.toISOString(), catalogRevision: command.catalogRevision, ...publicSnapshot };
    });
}

// Shared by pending-order amendments: all authoritative reads and validation
// finish before the caller writes its proposal or approval transaction.
export async function prepareQuotedOrderSnapshot(transaction, { db, input, now = new Date() }) {
    const command = validateCommand(input);
    if (!command.quoteId || !command.quoteToken) orderError(400, 'invalid_quote', 'A complete quote receipt is required');
    const refs = [db.collection('organizations').doc(command.orgId), db.collection('locations').doc(command.locationId), db.collection('publicCatalogs').doc(command.catalogSlug), db.collection('locationPrivateSettings').doc(command.locationId), db.collection('orderQuotes').doc(command.quoteId)];
    const [organizationSnapshot, locationSnapshot, catalogSnapshot, privateSnapshot, quoteSnapshot] = await Promise.all(refs.map(ref => transaction.get(ref)));
    const organization = organizationSnapshot.data() || {}, location = locationSnapshot.data() || {}, quote = quoteSnapshot.data() || {};
    if (!organizationAcceptsOrders(organization) || !locationSnapshot.exists || location.orgId !== command.orgId || !catalogSnapshot.exists) orderError(409, 'catalog_unavailable', 'This location is not accepting orders');
    if (resolveTenantOrderRouting(organization, now).mode !== ORDER_ROUTING_MODES.CANONICAL) orderError(503, 'order_routing_paused', 'Ordering is temporarily unavailable');
    if (!quoteSnapshot.exists || quote.orgId !== command.orgId || quote.locationId !== command.locationId || !trackingHashEquals(quote.tokenHash, command.quoteToken)) orderError(409, 'quote_invalid', 'Request a new quote before ordering');
    const expires = quote.expiresAt?.toDate ? quote.expiresAt.toDate() : new Date(quote.expiresAt);
    if (!Number.isFinite(expires.getTime()) || expires.getTime() <= now.getTime()) orderError(409, 'quote_expired', 'Your quote expired; review a new quote');
    const privateSettings = privateSnapshot.data() || {};
    if (privateSnapshot.exists && (privateSettings.orgId !== command.orgId || privateSettings.locationId !== command.locationId)) orderError(409, 'catalog_invalid', 'Invalid location settings');
    const catalog = await loadPublishedCatalogItems(catalogSnapshot.data(), { db, transaction, productIds: command.items.map(item => item.productId) });
    const snapshot = buildOrderSnapshot(command, { ...catalog, paymentHandoffs: privateSettings.paymentHandoffs || [] }, location, now, organization);
    await assertDirectStockForOrder(snapshot, command, { db, transaction, now });
    if (quote.commandHash !== quoteCommandHash(command) || quote.snapshotHash !== quoteSnapshotHash(snapshot)) orderError(409, 'quote_changed', 'The basket or price changed; review a new quote');
    return { command, snapshot, location, quote };
}

export function pendingOrderQuoteUpdate(command, snapshot) {
    return {
        items: snapshot.items, currency: snapshot.currency, timezone: snapshot.timezone, locale: snapshot.locale,
        subtotalMinor: snapshot.subtotalMinor, taxMinor: snapshot.taxMinor, deliveryFeeMinor: snapshot.deliveryFeeMinor,
        totalMinor: snapshot.totalMinor, total: minorToMajorUnits(snapshot.totalMinor, snapshot.currency),
        paymentStatus: snapshot.paymentStatus, paymentMethod: legacyPaymentMethod(command.payment), paymentHandoffProvider: command.payment.handoffProvider || null,
        fulfillment: command.fulfillment, orderType: legacyOrderType(command.fulfillment.type), deliveryAddress: command.fulfillment.address || '', notes: command.fulfillment.notes || '',
        fulfillmentWindow: snapshot.fulfillmentWindow, fulfillmentPolicyHash: snapshot.fulfillmentPolicyHash,
        catalogSlug: command.catalogSlug, catalogRevision: command.catalogRevision, quoteId: command.quoteId,
        catalogSnapshot: { slug: command.catalogSlug, revision: command.catalogRevision, currency: snapshot.currency, timezone: snapshot.timezone, taxMode: snapshot.taxMode, taxRateBps: snapshot.taxRateBps },
        legacyItems: snapshot.items.map(item => ({ productId: item.productId, name: item.name, quantity: item.quantity, price: minorToMajorUnits(item.unitPriceMinor, snapshot.currency) })),
    };
}

async function assertDirectStockForOrder(snapshot, command, { db, transaction, now = new Date() }) {
    const quantities = new Map();
    snapshot.items.filter(item => item.inventoryMode === 'direct').forEach(item => {
        const current = quantities.get(item.productId);
        quantities.set(item.productId, { ...item, quantityScaled: (current?.quantityScaled || 0) + item.quantityScaled });
    });
    await Promise.all([...quantities.values()].map(async item => {
        const ref = db.collection('inventoryStocks').doc(directStockDocumentId(command.orgId, command.locationId, item.productId));
        const stockSnapshot = await transaction.get(ref);
        if (!stockSnapshot.exists) orderError(409, 'insufficient_inventory', `${item.name} is out of stock`);
        const stock = validateDirectStock(stockSnapshot.data(), { orgId: command.orgId, locationId: command.locationId, productId: item.productId, saleUnit: item.saleUnit, currency: snapshot.currency });
        if (stock.quantityScaled < item.quantityScaled || availableDirectQuantityScaled(stockSnapshot.data(), inventoryEligibilityInstant(command.fulfillment, now)) < item.quantityScaled) orderError(409, 'insufficient_inventory', `${item.name} does not have enough available stock`);
    }));
}
