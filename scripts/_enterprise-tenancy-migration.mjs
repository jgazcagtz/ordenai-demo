import { createHash } from 'node:crypto';

export const OPERATIONAL_COLLECTIONS = Object.freeze([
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

export const MIGRATION_SCHEMA_VERSION = 1;
export const MIGRATION_MAX_LIMIT = 5_000;
export const MIGRATION_TRANSACTION_SIZE = 200;

const IDENTIFIER = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/;
const LOCALE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;

function sha256(value) {
    return createHash('sha256').update(String(value)).digest('hex');
}

function stableJson(value) {
    if (Array.isArray(value)) return value.map(stableJson);
    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.keys(value)
                .sort()
                .map((key) => [key, stableJson(value[key])])
        );
    }
    return value;
}

function value(data, ...names) {
    for (const name of names) {
        const candidate = String(data?.[name] || '').trim();
        if (candidate) return candidate;
    }
    return '';
}

function validTimezone(timezone) {
    try {
        new Intl.DateTimeFormat('en', { timeZone: timezone }).format();
        return true;
    } catch {
        return false;
    }
}

function missing(valueToCheck) {
    return valueToCheck === undefined ||
        valueToCheck === null ||
        valueToCheck === '';
}

function patchTenantFields(data, orgId, locationId) {
    const patch = {};
    if (missing(data.orgId)) patch.orgId = orgId;
    if (missing(data.locationId)) patch.locationId = locationId;
    if (Number(data.schemaVersion || 0) < MIGRATION_SCHEMA_VERSION) {
        patch.schemaVersion = MIGRATION_SCHEMA_VERSION;
    }
    return patch;
}

function hasKeys(object) {
    return Object.keys(object).length > 0;
}

function addConflict(conflicts, code) {
    if (!conflicts.includes(code)) conflicts.push(code);
}

function validateScopedDocument(data, ownerUid, orgId, locationId) {
    if (data.restaurantId !== ownerUid) return 'legacy_scope_changed';
    if (!missing(data.orgId) && data.orgId !== orgId) return 'org_scope_conflict';
    if (!missing(data.locationId) && data.locationId !== locationId) {
        return 'location_scope_conflict';
    }
    return null;
}

function proposedConfiguration(input, existing, config) {
    const organization = existing.organization || {};
    const location = existing.location || {};
    const organizationName = value(organization, 'name') || value(
        { explicit: input.organizationName },
        'explicit'
    ) ||
        value(config, 'organizationName', 'businessName', 'restaurantName', 'name');
    const locationName = value(location, 'name') || value(
        { explicit: input.locationName },
        'explicit'
    ) || organizationName;
    return {
        organizationName,
        locationName,
        slug: (
            value(location, 'slug') ||
            value({ explicit: input.slug }, 'explicit') ||
            value(config, 'publicSlug')
        ).toLowerCase(),
        homeRegion:
            value(organization, 'homeRegion') ||
            value({ explicit: input.homeRegion }, 'explicit'),
        country: (
            value(location, 'country') ||
            value({ explicit: input.country }, 'explicit') ||
            value(config, 'country')
        ).toUpperCase(),
        timezone:
            value(location, 'timezone') ||
            value({ explicit: input.timezone }, 'explicit') ||
            value(config, 'timezone'),
        currency: (
            value(location, 'currency') ||
            value(organization, 'defaultCurrency') ||
            value({ explicit: input.currency }, 'explicit') ||
            value(config, 'currencyCode', 'currency')
        ).toUpperCase(),
        locale:
            value(location, 'locale') ||
            value(organization, 'defaultLocale') ||
            value({ explicit: input.locale }, 'explicit') ||
            value(config, 'defaultLanguage', 'locale'),
    };
}

function configurationIssues(configuration) {
    const missingFields = [];
    for (const field of [
        'organizationName',
        'locationName',
        'slug',
        'homeRegion',
        'country',
        'timezone',
        'currency',
        'locale',
    ]) {
        if (!configuration[field]) missingFields.push(field);
    }
    const invalidFields = [];
    if (configuration.slug && !SLUG.test(configuration.slug)) {
        invalidFields.push('slug');
    }
    if (
        configuration.country &&
        !/^[A-Z]{2}$/.test(configuration.country)
    ) {
        invalidFields.push('country');
    }
    if (
        configuration.currency &&
        !/^[A-Z]{3}$/.test(configuration.currency)
    ) {
        invalidFields.push('currency');
    }
    if (configuration.locale && !LOCALE.test(configuration.locale)) {
        invalidFields.push('locale');
    }
    if (
        configuration.timezone &&
        !validTimezone(configuration.timezone)
    ) {
        invalidFields.push('timezone');
    }
    if (
        configuration.homeRegion &&
        (
            configuration.homeRegion === 'existing-firestore-region' ||
            configuration.homeRegion.length > 80
        )
    ) {
        invalidFields.push('homeRegion');
    }
    if (configuration.organizationName.length > 160) {
        invalidFields.push('organizationName');
    }
    if (configuration.locationName.length > 160) {
        invalidFields.push('locationName');
    }
    return { missingFields, invalidFields };
}

export async function inspectEnterpriseTenancyMigration(input, options = {}) {
    const db = options.db;
    if (!db) throw new Error('Firestore is required');
    const ownerUid = String(input?.ownerUid || '').trim();
    const limit = Number(input?.limit || 500);
    if (!IDENTIFIER.test(ownerUid)) throw new Error('Legacy owner ID is invalid');
    if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > MIGRATION_MAX_LIMIT
    ) {
        throw new Error(`Limit must be between 1 and ${MIGRATION_MAX_LIMIT}`);
    }
    const orgId = ownerUid;
    const locationId = ownerUid;
    const organizationRef = db.collection('organizations').doc(orgId);
    const locationRef = db.collection('locations').doc(locationId);
    const membershipRef = organizationRef.collection('members').doc(ownerUid);
    const configRef = db.collection('chatbotConfigs').doc(ownerUid);
    const [
        organizationSnapshot,
        locationSnapshot,
        membershipSnapshot,
        configSnapshot,
    ] = await Promise.all([
        organizationRef.get(),
        locationRef.get(),
        membershipRef.get(),
        configRef.get(),
    ]);
    const existing = {
        organization: organizationSnapshot.exists
            ? organizationSnapshot.data() || {}
            : null,
        location: locationSnapshot.exists
            ? locationSnapshot.data() || {}
            : null,
        membership: membershipSnapshot.exists
            ? membershipSnapshot.data() || {}
            : null,
    };
    const config = configSnapshot.exists ? configSnapshot.data() || {} : {};
    const proposed = proposedConfiguration(input, existing, config);
    const { missingFields, invalidFields } = configurationIssues(proposed);
    const conflicts = [];

    if (
        existing.organization?.legacyOwnerUid &&
        existing.organization.legacyOwnerUid !== ownerUid
    ) {
        addConflict(conflicts, 'organization_owner_conflict');
    }
    if (
        existing.location?.orgId &&
        existing.location.orgId !== orgId
    ) {
        addConflict(conflicts, 'location_organization_conflict');
    }
    if (
        existing.location?.legacyRestaurantId &&
        existing.location.legacyRestaurantId !== ownerUid
    ) {
        addConflict(conflicts, 'location_legacy_scope_conflict');
    }
    if (
        existing.location?.slug &&
        input.slug &&
        existing.location.slug !== String(input.slug).trim().toLowerCase()
    ) {
        addConflict(conflicts, 'location_slug_conflict');
    }
    const explicitConfigurationChecks = [
        [
            'organization_home_region_conflict',
            existing.organization?.homeRegion,
            input.homeRegion,
            (entry) => String(entry).trim(),
        ],
        [
            'location_country_conflict',
            existing.location?.country,
            input.country,
            (entry) => String(entry).trim().toUpperCase(),
        ],
        [
            'location_timezone_conflict',
            existing.location?.timezone,
            input.timezone,
            (entry) => String(entry).trim(),
        ],
        [
            'location_currency_conflict',
            existing.location?.currency,
            input.currency,
            (entry) => String(entry).trim().toUpperCase(),
        ],
        [
            'location_locale_conflict',
            existing.location?.locale,
            input.locale,
            (entry) => String(entry).trim(),
        ],
    ];
    for (const [
        code,
        existingValue,
        explicitValue,
        normalize,
    ] of explicitConfigurationChecks) {
        if (
            existingValue &&
            explicitValue &&
            normalize(existingValue) !== normalize(explicitValue)
        ) {
            addConflict(conflicts, code);
        }
    }
    if (
        existing.membership?.role &&
        existing.membership.role !== 'org_owner'
    ) {
        addConflict(conflicts, 'owner_membership_role_conflict');
    }
    if (
        existing.membership?.status &&
        existing.membership.status !== 'active'
    ) {
        addConflict(conflicts, 'owner_membership_status_conflict');
    }
    if (
        existing.membership?.orgId &&
        existing.membership.orgId !== orgId
    ) {
        addConflict(conflicts, 'owner_membership_scope_conflict');
    }
    if (
        existing.membership?.userId &&
        existing.membership.userId !== ownerUid
    ) {
        addConflict(conflicts, 'owner_membership_user_conflict');
    }

    let slugSnapshot = null;
    if (proposed.slug && SLUG.test(proposed.slug)) {
        slugSnapshot = await db.collection('locationSlugs').doc(proposed.slug).get();
        if (
            slugSnapshot.exists &&
            (
                slugSnapshot.data()?.orgId !== orgId ||
                slugSnapshot.data()?.locationId !== locationId
            )
        ) {
            addConflict(conflicts, 'public_slug_conflict');
        }
    }

    const operationalWrites = [];
    const collectionEntries = [];
    let truncated = false;
    for (const collectionName of OPERATIONAL_COLLECTIONS) {
        const snapshot = await db.collection(collectionName)
            .where('restaurantId', '==', ownerUid)
            .limit(limit + 1)
            .get();
        const rows = snapshot.docs.slice(0, limit);
        const collectionTruncated = snapshot.docs.length > limit;
        truncated ||= collectionTruncated;
        let backfillCount = 0;
        let conflictCount = 0;
        const signature = [];
        for (const snapshotRow of rows) {
            const data = snapshotRow.data() || {};
            const conflict = validateScopedDocument(
                data,
                ownerUid,
                orgId,
                locationId
            );
            if (conflict) {
                conflictCount += 1;
                addConflict(conflicts, `${collectionName}_${conflict}`);
            }
            const patch = patchTenantFields(data, orgId, locationId);
            if (!conflict && hasKeys(patch)) {
                backfillCount += 1;
                operationalWrites.push({
                    path: `${collectionName}/${snapshotRow.id}`,
                    collectionName,
                    patch,
                });
            }
            signature.push({
                id: snapshotRow.id,
                restaurantId: ownerUid,
                orgId,
                locationId,
                schemaVersion: Math.max(
                    Number(data.schemaVersion || 0),
                    MIGRATION_SCHEMA_VERSION
                ),
            });
        }
        collectionEntries.push([
            collectionName,
            {
                scanned: rows.length,
                truncated: collectionTruncated,
                conflictCount,
                backfillCount,
                idChecksum: sha256(
                    rows.map((row) => row.id).sort().join('\n')
                ),
                desiredStateChecksum: sha256(
                    JSON.stringify(stableJson(signature))
                ),
            },
        ]);
    }

    const coreWrites = [];
    const organizationPatch = {
        schemaVersion: Math.max(
            Number(existing.organization?.schemaVersion || 0),
            MIGRATION_SCHEMA_VERSION
        ),
        name: proposed.organizationName,
        status: existing.organization?.status === 'suspended' ||
            existing.organization?.status === 'closed'
            ? existing.organization.status
            : 'active',
        homeRegion: proposed.homeRegion,
        defaultLocale: proposed.locale,
        defaultCurrency: proposed.currency,
        legacyOwnerUid: ownerUid,
    };
    const locationPatch = {
        schemaVersion: Math.max(
            Number(existing.location?.schemaVersion || 0),
            MIGRATION_SCHEMA_VERSION
        ),
        orgId,
        name: proposed.locationName,
        slug: proposed.slug,
        country: proposed.country,
        timezone: proposed.timezone,
        currency: proposed.currency,
        locale: proposed.locale,
        taxMode: existing.location?.taxMode || 'none',
        taxRateBps: Number(existing.location?.taxRateBps || 0),
        publishState: existing.location?.publishState || 'draft',
        legacyRestaurantId: ownerUid,
        legacyOwnerUid: ownerUid,
    };
    const membershipPatch = {
        schemaVersion: Math.max(
            Number(existing.membership?.schemaVersion || 0),
            MIGRATION_SCHEMA_VERSION
        ),
        orgId,
        userId: ownerUid,
        role: 'org_owner',
        locationIds: existing.membership?.locationIds || ['*'],
        status: 'active',
    };
    const slugPatch = {
        schemaVersion: Math.max(
            Number(slugSnapshot?.data()?.schemaVersion || 0),
            MIGRATION_SCHEMA_VERSION
        ),
        orgId,
        locationId,
        slug: proposed.slug,
    };
    coreWrites.push(
        { path: `organizations/${orgId}`, patch: organizationPatch },
        { path: `locations/${locationId}`, patch: locationPatch },
        {
            path: `organizations/${orgId}/members/${ownerUid}`,
            patch: membershipPatch,
        },
        { path: `locationSlugs/${proposed.slug}`, patch: slugPatch }
    );

    const collections = Object.fromEntries(collectionEntries);
    const planChecksum = sha256(JSON.stringify(stableJson({
        ownerUid,
        orgId,
        locationId,
        proposed,
        collections: Object.fromEntries(
            Object.entries(collections).map(([name, evidence]) => [
                name,
                {
                    scanned: evidence.scanned,
                    truncated: evidence.truncated,
                    idChecksum: evidence.idChecksum,
                    desiredStateChecksum: evidence.desiredStateChecksum,
                },
            ])
        ),
    })));
    const applyReady =
        missingFields.length === 0 &&
        invalidFields.length === 0 &&
        conflicts.length === 0 &&
        !truncated;

    return {
        report: {
            mode: 'dry-run',
            ownerUid,
            orgId,
            locationId,
            proposed,
            existing: {
                organization: organizationSnapshot.exists,
                location: locationSnapshot.exists,
                ownerMembership: membershipSnapshot.exists,
                slugReservation: slugSnapshot?.exists === true,
            },
            collectionLimitPerOwner: limit,
            collections,
            missingFields,
            invalidFields,
            conflicts,
            truncated,
            applyReady,
            planChecksum,
            confirmation: applyReady
                ? `APPLY_ENTERPRISE_TENANCY:${ownerUid}:${planChecksum.slice(0, 12)}`
                : null,
            writesPlanned:
                operationalWrites.length +
                coreWrites.length +
                2,
            writesPerformed: 0,
        },
        operations: {
            coreWrites,
            operationalWrites,
        },
    };
}

export function documentRefFromPath(db, path) {
    const segments = path.split('/');
    let reference = db.collection(segments[0]).doc(segments[1]);
    for (let index = 2; index < segments.length; index += 2) {
        reference = reference
            .collection(segments[index])
            .doc(segments[index + 1]);
    }
    return reference;
}

export function validateCurrentLegacyDocument(
    data,
    ownerUid,
    orgId,
    locationId
) {
    return validateScopedDocument(data, ownerUid, orgId, locationId);
}

export const __test__ = {
    IDENTIFIER,
    configurationIssues,
    patchTenantFields,
    sha256,
    stableJson,
};
