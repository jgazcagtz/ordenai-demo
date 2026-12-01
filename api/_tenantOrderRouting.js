const ORDER_ROUTING_MODES = Object.freeze({
    CANONICAL: 'canonical',
    PAUSED: 'paused',
    LEGACY_CHANNEL_COMPATIBILITY: 'legacy_channel_compatibility',
});

const ORDER_ROUTING_MODE_VALUES = new Set(Object.values(ORDER_ROUTING_MODES));

function timestampMillis(value) {
    if (value?.toMillis instanceof Function) return value.toMillis();
    if (value?.toDate instanceof Function) return value.toDate().getTime();
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'string' || typeof value === 'number') {
        const millis = new Date(value).getTime();
        return Number.isFinite(millis) ? millis : null;
    }
    return null;
}

/**
 * Missing flags retain the canonical path so existing migrated tenants keep
 * working. Invalid, incomplete, or expired rollback flags fail closed.
 */
export function resolveTenantOrderRouting(organization, now = new Date()) {
    const configured = organization?.orderRouting;
    if (configured === undefined || configured === null) {
        return Object.freeze({
            mode: ORDER_ROUTING_MODES.CANONICAL,
            configured: false,
            expired: false,
        });
    }

    const mode = String(configured?.mode || '');
    if (!ORDER_ROUTING_MODE_VALUES.has(mode)) {
        return Object.freeze({
            mode: ORDER_ROUTING_MODES.PAUSED,
            configured: true,
            expired: false,
            invalid: true,
        });
    }

    if (mode !== ORDER_ROUTING_MODES.LEGACY_CHANNEL_COMPATIBILITY) {
        return Object.freeze({
            mode,
            configured: true,
            expired: false,
        });
    }

    const expiresAtMillis = timestampMillis(configured.expiresAt);
    const nowMillis = timestampMillis(now);
    if (
        expiresAtMillis === null ||
        nowMillis === null ||
        expiresAtMillis <= nowMillis
    ) {
        return Object.freeze({
            mode: ORDER_ROUTING_MODES.PAUSED,
            configured: true,
            expired: true,
        });
    }

    return Object.freeze({
        mode,
        configured: true,
        expired: false,
        expiresAt: new Date(expiresAtMillis),
    });
}

export async function getTenantOrderRouting(db, orgId, options = {}) {
    const snapshot = options.organizationSnapshot ||
        await db.collection('organizations').doc(orgId).get();
    if (!snapshot.exists) {
        return Object.freeze({
            mode: ORDER_ROUTING_MODES.PAUSED,
            configured: false,
            expired: false,
            missingOrganization: true,
        });
    }
    return resolveTenantOrderRouting(snapshot.data() || {}, options.now);
}

export {
    ORDER_ROUTING_MODES,
    ORDER_ROUTING_MODE_VALUES,
};
