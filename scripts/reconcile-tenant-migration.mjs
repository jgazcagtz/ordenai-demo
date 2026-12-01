import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getAdminDb } from '../api/_firebaseAdmin.js';

const COLLECTIONS = Object.freeze([
    'categories',
    'products',
    'orders',
    'customers',
    'tables',
    'reservations',
    'expenses',
    'notifications',
    'channelIntegrations',
]);
const IDENTIFIER = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const DEFAULT_LIMIT = 5_000;
const MAX_LIMIT = 20_000;

export function parseReconciliationArguments(argv) {
    const values = new Map();
    let json = false;
    for (const argument of argv) {
        if (argument === '--json') {
            json = true;
            continue;
        }
        if (argument === '--apply' || argument.startsWith('--apply=')) {
            throw new Error('This command is read-only; apply mode is not supported');
        }
        const match = argument.match(/^--(org|location|limit)=(.+)$/);
        if (!match) throw new Error('Unsupported command-line argument');
        values.set(match[1], match[2]);
    }
    const orgId = String(values.get('org') || '').trim();
    const locationId = String(values.get('location') || '').trim();
    const limit = Number(values.get('limit') || DEFAULT_LIMIT);
    if (!IDENTIFIER.test(orgId) || !IDENTIFIER.test(locationId)) {
        throw new Error('Valid --org and --location values are required');
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
        throw new Error(`--limit must be an integer between 1 and ${MAX_LIMIT}`);
    }
    return { orgId, locationId, limit, json };
}

function sha256(value) {
    return createHash('sha256').update(String(value)).digest('hex');
}

function timestampValue(value) {
    if (value?.toDate instanceof Function) {
        return value.toDate().toISOString();
    }
    if (value instanceof Date) return value.toISOString();
    if (value === null || value === undefined) return null;
    return value;
}

function stableValue(value) {
    const timestamp = timestampValue(value);
    if (timestamp !== value) return timestamp;
    if (Array.isArray(value)) return value.map(stableValue);
    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.keys(value)
                .sort()
                .map((key) => [key, stableValue(value[key])])
        );
    }
    return value;
}

function normalizedMinor(value, fallbackMajor) {
    const candidate = Number(value);
    if (Number.isSafeInteger(candidate)) return candidate;
    const major = Number(fallbackMajor || 0);
    return Number.isFinite(major) ? Math.round(major * 100) : 0;
}

function baseProjection(id, data) {
    return {
        id,
        orgId: data.orgId || null,
        locationId: data.locationId || null,
        restaurantId: data.restaurantId || null,
        schemaVersion: Number(data.schemaVersion || 0),
    };
}

export function evidenceProjection(collectionName, id, data = {}) {
    const base = baseProjection(id, data);
    if (collectionName === 'orders') {
        return {
            ...base,
            status: data.status || null,
            source: data.source || data.sourceChannel || null,
            currency: data.currency || null,
            totalMinor: normalizedMinor(data.totalMinor, data.total),
            itemLines: (Array.isArray(data.items) ? data.items : [])
                .slice(0, 500)
                .map((item) => ({
                    productId: item.productId || null,
                    quantity: Number(item.quantity || 0),
                    lineTotalMinor: normalizedMinor(item.lineTotalMinor, item.total),
                })),
        };
    }
    if (collectionName === 'customers') {
        return {
            ...base,
            totalOrders: Number(data.totalOrders || 0),
            totalSpentMinor: normalizedMinor(data.totalSpentMinor, data.totalSpent),
            currency: data.currency || null,
            consentStatus: data.consentStatus || null,
            suppressed: data.suppressed === true,
            privacyStatus: data.privacyStatus || null,
        };
    }
    if (collectionName === 'products') {
        return {
            ...base,
            categoryId: data.categoryId || data.category || null,
            priceMinor: normalizedMinor(data.priceMinor, data.price),
            stockQuantity: Number(data.stockQuantity || 0),
            available: data.available !== false,
        };
    }
    if (collectionName === 'reservations') {
        return {
            ...base,
            status: data.status || null,
            date: data.date || null,
            time: data.time || null,
            guests: Number(data.guests || 0),
            tableId: data.tableId || null,
        };
    }
    if (collectionName === 'expenses') {
        return {
            ...base,
            category: data.category || null,
            currency: data.currency || null,
            amountMinor: normalizedMinor(data.amountMinor, data.amount),
            date: data.date || null,
        };
    }
    if (collectionName === 'tables') {
        return {
            ...base,
            status: data.status || null,
            capacity: Number(data.capacity || 0),
            stationId: data.stationId || null,
        };
    }
    if (collectionName === 'notifications') {
        return {
            ...base,
            type: data.type || null,
            status: data.status || null,
            read: data.read === true,
        };
    }
    if (collectionName === 'channelIntegrations') {
        return {
            ...base,
            channel: data.channel || data.provider || null,
            enabled: data.enabled !== false,
            routingConfigured: Boolean(
                data.enterpriseRouting?.orgId &&
                data.enterpriseRouting?.locationId &&
                data.enterpriseRouting?.catalogSlug &&
                data.enterpriseRouting?.catalogRevision
            ),
        };
    }
    return {
        ...base,
        active: data.active !== false,
        status: data.status || null,
    };
}

function checksum(rows, collectionName) {
    const evidence = rows
        .map((snapshot) => evidenceProjection(
            collectionName,
            snapshot.id,
            snapshot.data() || {}
        ))
        .sort((left, right) => left.id.localeCompare(right.id));
    return sha256(JSON.stringify(stableValue(evidence)));
}

function idChecksum(ids) {
    return sha256([...ids].sort().join('\n'));
}

function totalsByCurrency(rows, amountSelector) {
    const totals = new Map();
    for (const snapshot of rows) {
        const data = snapshot.data() || {};
        const currency = String(data.currency || 'UNSPECIFIED').toUpperCase();
        totals.set(currency, (totals.get(currency) || 0) + amountSelector(data));
    }
    return Object.fromEntries(
        [...totals.entries()].sort(([left], [right]) => left.localeCompare(right))
    );
}

function scopeViolation(data, orgId, locationId, legacyRestaurantId) {
    if (data.restaurantId !== legacyRestaurantId) return true;
    if (data.orgId && data.orgId !== orgId) return true;
    if (data.locationId && data.locationId !== locationId) return true;
    return false;
}

async function collectionEvidence({
    db,
    collectionName,
    orgId,
    locationId,
    legacyRestaurantId,
    limit,
}) {
    const [legacySnapshot, locationSnapshot] = await Promise.all([
        db.collection(collectionName)
            .where('restaurantId', '==', legacyRestaurantId)
            .limit(limit + 1)
            .get(),
        db.collection(collectionName)
            .where('locationId', '==', locationId)
            .limit(limit + 1)
            .get(),
    ]);
    const truncated = (
        legacySnapshot.docs.length > limit ||
        locationSnapshot.docs.length > limit
    );
    const legacyRows = legacySnapshot.docs.slice(0, limit);
    const allLocationRows = locationSnapshot.docs.slice(0, limit);
    const canonicalRows = allLocationRows.filter(
        (snapshot) => snapshot.data()?.orgId === orgId
    );
    const legacyIds = new Set(legacyRows.map((snapshot) => snapshot.id));
    const canonicalIds = new Set(canonicalRows.map((snapshot) => snapshot.id));
    const legacyOnly = [...legacyIds].filter((id) => !canonicalIds.has(id));
    const canonicalOnly = [...canonicalIds].filter((id) => !legacyIds.has(id));
    const union = new Map(
        [...legacyRows, ...canonicalRows].map((snapshot) => [snapshot.id, snapshot])
    );
    const scopeViolationCount = [
        ...legacyRows.filter((snapshot) =>
            scopeViolation(
                snapshot.data() || {},
                orgId,
                locationId,
                legacyRestaurantId
            )
        ),
        ...allLocationRows.filter((snapshot) =>
            snapshot.data()?.orgId !== orgId
        ),
    ].length;
    const missingSchemaVersionCount = [...union.values()]
        .filter((snapshot) => Number(snapshot.data()?.schemaVersion || 0) < 1)
        .length;
    const result = {
        legacyCount: legacyRows.length,
        canonicalCount: canonicalRows.length,
        legacyIdChecksum: idChecksum(legacyIds),
        canonicalIdChecksum: idChecksum(canonicalIds),
        legacyEvidenceChecksum: checksum(legacyRows, collectionName),
        canonicalEvidenceChecksum: checksum(canonicalRows, collectionName),
        legacyOnlyCount: legacyOnly.length,
        legacyOnlyIdChecksum: idChecksum(legacyOnly),
        canonicalOnlyCount: canonicalOnly.length,
        canonicalOnlyIdChecksum: idChecksum(canonicalOnly),
        scopeViolationCount,
        missingSchemaVersionCount,
        truncated,
    };
    if (collectionName === 'orders') {
        result.legacyOrderTotalsMinorByCurrency = totalsByCurrency(
            legacyRows,
            (data) => normalizedMinor(data.totalMinor, data.total)
        );
        result.canonicalOrderTotalsMinorByCurrency = totalsByCurrency(
            canonicalRows,
            (data) => normalizedMinor(data.totalMinor, data.total)
        );
    }
    if (collectionName === 'expenses') {
        result.legacyExpenseTotalsMinorByCurrency = totalsByCurrency(
            legacyRows,
            (data) => normalizedMinor(data.amountMinor, data.amount)
        );
        result.canonicalExpenseTotalsMinorByCurrency = totalsByCurrency(
            canonicalRows,
            (data) => normalizedMinor(data.amountMinor, data.amount)
        );
    }
    result.status = (
        !truncated &&
        result.legacyCount === result.canonicalCount &&
        result.legacyIdChecksum === result.canonicalIdChecksum &&
        result.legacyEvidenceChecksum === result.canonicalEvidenceChecksum &&
        legacyOnly.length === 0 &&
        canonicalOnly.length === 0 &&
        scopeViolationCount === 0 &&
        missingSchemaVersionCount === 0
    ) ? 'pass' : 'mismatch';
    return result;
}

export async function reconcileTenantMigration(input, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = String(input?.orgId || '').trim();
    const locationId = String(input?.locationId || '').trim();
    const limit = Number(input?.limit || DEFAULT_LIMIT);
    if (
        !IDENTIFIER.test(orgId) ||
        !IDENTIFIER.test(locationId) ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > MAX_LIMIT
    ) {
        throw new Error('Invalid reconciliation scope');
    }
    const [organization, location, ownerMemberships] = await Promise.all([
        db.collection('organizations').doc(orgId).get(),
        db.collection('locations').doc(locationId).get(),
        db.collection('organizations')
            .doc(orgId)
            .collection('members')
            .where('role', '==', 'org_owner')
            .limit(20)
            .get(),
    ]);
    if (
        !organization.exists ||
        !location.exists ||
        location.data()?.orgId !== orgId
    ) {
        throw new Error('Tenant scope does not exist');
    }
    const legacyRestaurantId = String(
        location.data()?.legacyRestaurantId || locationId
    );
    if (!IDENTIFIER.test(legacyRestaurantId)) {
        throw new Error('Legacy tenant scope is invalid');
    }

    const entries = [];
    for (const collectionName of COLLECTIONS) {
        entries.push([
            collectionName,
            await collectionEvidence({
                db,
                collectionName,
                orgId,
                locationId,
                legacyRestaurantId,
                limit,
            }),
        ]);
    }
    const collections = Object.fromEntries(entries);
    const mismatches = Object.entries(collections)
        .filter(([, evidence]) => evidence.status !== 'pass')
        .map(([name]) => name);
    const prerequisiteStatus = {
        organizationExists: organization.exists,
        locationExists: location.exists,
        locationBelongsToOrganization: location.data()?.orgId === orgId,
        activeOwnerMembershipExists: ownerMemberships.docs.some(
            (snapshot) => snapshot.data()?.status === 'active'
        ),
        organizationStatus: organization.data()?.status || null,
        locationPublishState: location.data()?.publishState || null,
        schemaVersion: Number(location.data()?.schemaVersion || 0),
    };
    if (
        !prerequisiteStatus.activeOwnerMembershipExists ||
        prerequisiteStatus.schemaVersion < 1
    ) {
        mismatches.unshift('tenantPrerequisites');
    }

    return {
        mode: 'read-only',
        generatedAt: new Date().toISOString(),
        orgId,
        locationId,
        legacyScopeHash: sha256(legacyRestaurantId),
        collectionLimit: limit,
        writesPerformed: 0,
        status: mismatches.length === 0 ? 'pass' : 'mismatch',
        mismatchCount: mismatches.length,
        mismatches,
        prerequisites: prerequisiteStatus,
        collections,
    };
}

export function formatReconciliationReport(report, { json = false } = {}) {
    if (json) return `${JSON.stringify(report, null, 2)}\n`;
    const lines = [
        `Tenant reconciliation ${report.status.toUpperCase()}.`,
        `Scope: ${report.orgId}/${report.locationId}.`,
        `Collections checked: ${Object.keys(report.collections).length}.`,
        `Mismatches: ${report.mismatchCount}. Writes performed: 0.`,
    ];
    for (const name of report.mismatches) lines.push(`MISMATCH ${name}`);
    return `${lines.join('\n')}\n`;
}

async function main() {
    const args = parseReconciliationArguments(process.argv.slice(2));
    const report = await reconcileTenantMigration(args);
    const output = formatReconciliationReport(report, { json: args.json });
    (report.status === 'pass' ? process.stdout : process.stderr).write(output);
    process.exitCode = report.status === 'pass' ? 0 : 2;
}

const isMain = process.argv[1] &&
    pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
    main().catch((error) => {
        process.stderr.write(
            `Tenant reconciliation failed [${error?.code || error?.name || 'Error'}].\n`
        );
        process.exitCode = 1;
    });
}

export const __test__ = {
    COLLECTIONS,
    checksum,
    idChecksum,
    normalizedMinor,
    stableValue,
};
