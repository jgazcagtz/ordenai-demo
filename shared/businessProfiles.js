export const BUSINESS_TYPES = Object.freeze([
    'restaurant', 'retail_packaged', 'retail_weighted', 'florist', 'services',
]);

const BASE_CAPABILITIES = Object.freeze({
    orders: true,
    kitchen: false,
    tables: false,
    reservations: false,
    inventory: true,
    weightedProducts: false,
    retailPayments: true,
    pickup: true,
    delivery: true,
    serviceRequests: false,
});

const PROFILES = Object.freeze({
    restaurant: { ...BASE_CAPABILITIES, kitchen: true, tables: true, reservations: true },
    retail_packaged: { ...BASE_CAPABILITIES },
    retail_weighted: { ...BASE_CAPABILITIES, weightedProducts: true },
    florist: { ...BASE_CAPABILITIES },
    services: {
        ...BASE_CAPABILITIES, orders: false, inventory: false, pickup: false,
        delivery: false, retailPayments: false, serviceRequests: true,
    },
});

export class BusinessProfileError extends Error {
    constructor(message, statusCode = 400, code = 'invalid_business_profile') {
        super(message);
        this.name = 'BusinessProfileError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

function invalidProfile(message) {
    throw new BusinessProfileError(message);
}

/** Capabilities are derived from a supported profile, never trusted from a client. */
export function normalizeBusinessProfile(input = {}, fallback = {}) {
    const source = typeof input === 'string' ? { businessType: input } : input || {};
    const inherited = typeof fallback === 'string' ? { businessType: fallback } : fallback || {};
    const businessType = source.businessType || inherited.businessType || 'restaurant';
    if (!BUSINESS_TYPES.includes(businessType)) invalidProfile('Unsupported business type');
    const overrides = source.capabilityOverrides ??
        ((!source.businessType || source.businessType === inherited.businessType) ? inherited.capabilityOverrides : undefined) ?? {};
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
        invalidProfile('Capability overrides must be an object');
    }
    const capabilities = { ...PROFILES[businessType] };
    for (const [key, enabled] of Object.entries(overrides)) {
        if (!Object.hasOwn(capabilities, key) || typeof enabled !== 'boolean') {
            invalidProfile('Unknown or invalid business capability');
        }
        if (enabled && !PROFILES[businessType][key]) {
            invalidProfile('This business type does not support that capability');
        }
        capabilities[key] = enabled;
    }
    return { businessType, capabilities };
}

export function assertLocationCapability(location, capability, organization = {}) {
    const profile = normalizeBusinessProfile(location, organization);
    if (!Object.hasOwn(profile.capabilities, capability) || !profile.capabilities[capability]) {
        throw new BusinessProfileError('This business does not support this operation', 403, 'business_capability_disabled');
    }
    return profile;
}
