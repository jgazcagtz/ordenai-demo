import { createHash } from 'node:crypto';

const EVENTS = new Set([
    'sandbox_session_created',
    'workspace_bootstrap_completed',
    'demo_draft_imported',
    'readiness_evaluated',
    'catalog_publication_changed',
    'order_created',
    'reservation_created',
    'ai_request_completed',
    'ai_schema_failure',
]);

const DETAIL_KEYS = new Set([
    'success',
    'created',
    'replayed',
    'published',
    'source',
    'mode',
    'provider',
    'durationMs',
    'productCount',
    'categoryCount',
    'blockerCount',
    'recommendationCount',
    'canPublish',
    'warningCount',
]);

function boundedDetail(value) {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) {
        return Math.max(-1_000_000_000, Math.min(1_000_000_000, Math.round(value)));
    }
    if (typeof value === 'string' && /^[a-z0-9_.:-]{1,64}$/i.test(value)) {
        return value;
    }
    return undefined;
}

function scopeHash(orgId, locationId) {
    const scope = `${String(orgId || '')}:${String(locationId || '')}`;
    if (scope === ':') return undefined;
    return createHash('sha256')
        .update(`ordenai-telemetry-v1:${scope}`)
        .digest('hex')
        .slice(0, 20);
}

export function emitProductTelemetry(event, scope = {}, details = {}) {
    if (!EVENTS.has(event)) return;
    const safeDetails = Object.fromEntries(
        Object.entries(details).flatMap(([key, value]) => {
            if (!DETAIL_KEYS.has(key)) return [];
            const safe = boundedDetail(value);
            return safe === undefined ? [] : [[key, safe]];
        })
    );
    const hashedScope = scopeHash(scope.orgId, scope.locationId);
    console.info(JSON.stringify({
        level: 'info',
        event,
        ...(hashedScope ? { scopeHash: hashedScope } : {}),
        ...safeDetails,
    }));
}

export const __test__ = { boundedDetail, scopeHash };
