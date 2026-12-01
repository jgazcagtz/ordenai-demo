import { FieldValue, getAdminDb } from './_firebaseAdmin.js';
import { EnterpriseApiError } from './_enterpriseApi.js';

const SCHEMA_VERSION = 1;
const MAX_PAYMENT_HANDOFFS = 10;
const PAYMENT_SETTINGS_ROLES = new Set([
    'org_owner',
    'org_admin',
    'location_manager',
]);

function settingsError(statusCode, code, message) {
    throw new EnterpriseApiError(statusCode, code, message);
}
function cleanIdentifier(value, field) {
    const identifier = String(value || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(identifier)) {
        settingsError(400, 'invalid_location_settings', `${field} is invalid`);
    }
    return identifier;
}

function cleanString(value, maxLength, field, { required = false } = {}) {
    const result = typeof value === 'string' ? value.trim() : '';
    if (required && !result) {
        settingsError(
            400,
            'invalid_location_settings',
            `${field} is required`
        );
    }
    if (result.length > maxLength) {
        settingsError(
            400,
            'invalid_location_settings',
            `${field} is too long`
        );
    }
    return result;
}

function cleanProvider(value, field) {
    const provider = cleanString(value, 40, field, { required: true })
        .toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(provider)) {
        settingsError(
            400,
            'invalid_location_settings',
            `${field} is invalid`
        );
    }
    return provider;
}

function cleanHttpsUrl(value, field, { required = true } = {}) {
    const raw = cleanString(value, 2000, field, { required });
    if (!raw) return '';
    try {
        const parsed = new URL(raw);
        if (
            parsed.protocol !== 'https:' ||
            !parsed.hostname ||
            parsed.username ||
            parsed.password
        ) {
            throw new Error('invalid payment URL');
        }
        return parsed.toString();
    } catch {
        settingsError(
            400,
            'invalid_location_settings',
            `${field} must be an HTTPS URL without embedded credentials`
        );
    }
}

export function normalizePaymentHandoffs(value) {
    if (!Array.isArray(value) || value.length > MAX_PAYMENT_HANDOFFS) {
        settingsError(
            400,
            'invalid_location_settings',
            `paymentHandoffs must contain at most ${MAX_PAYMENT_HANDOFFS} entries`
        );
    }
    const handoffs = value.map((handoff, index) => {
        if (!handoff || typeof handoff !== 'object' || Array.isArray(handoff)) {
            settingsError(
                400,
                'invalid_location_settings',
                `paymentHandoffs[${index}] is invalid`
            );
        }
        const enabled = handoff.enabled !== false;
        return {
            provider: cleanProvider(
                handoff.provider,
                `paymentHandoffs[${index}].provider`
            ),
            label: cleanString(
                handoff.label,
                120,
                `paymentHandoffs[${index}].label`,
                { required: true }
            ),
            url: cleanHttpsUrl(
                handoff.url,
                `paymentHandoffs[${index}].url`,
                { required: enabled }
            ),
            enabled,
        };
    });
    if (new Set(handoffs.map((handoff) => handoff.provider)).size !== handoffs.length) {
        settingsError(
            400,
            'invalid_location_settings',
            'Payment handoff providers must be unique'
        );
    }
    return handoffs;
}

export function publicPaymentHandoffMetadata(value) {
    return normalizePaymentHandoffs(value)
        .filter((handoff) => handoff.enabled && handoff.url)
        .map(({ provider, label }) => ({
            provider,
            label,
            enabled: true,
        }));
}

function assertLocationScope(
    organizationSnapshot,
    locationSnapshot,
    orgId,
    locationId
) {
    if (!organizationSnapshot.exists || !locationSnapshot.exists) {
        settingsError(404, 'location_not_found', 'Location not found');
    }
    const location = locationSnapshot.data() || {};
    if (locationSnapshot.id !== locationId || location.orgId !== orgId) {
        settingsError(403, 'location_scope_forbidden', 'Location scope is invalid');
    }
    return location;
}

function assertPaymentSettingsActor(actor) {
    if (!actor?.uid || !PAYMENT_SETTINGS_ROLES.has(actor.role)) {
        settingsError(
            403,
            'access_forbidden',
            'You cannot manage this location payment configuration'
        );
    }
}

export async function readLocationPaymentHandoffs(input, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const [organizationSnapshot, locationSnapshot, settingsSnapshot] =
        await Promise.all([
            db.collection('organizations').doc(orgId).get(),
            db.collection('locations').doc(locationId).get(),
            db.collection('locationPrivateSettings').doc(locationId).get(),
        ]);
    assertLocationScope(
        organizationSnapshot,
        locationSnapshot,
        orgId,
        locationId
    );
    const settings = settingsSnapshot.exists
        ? settingsSnapshot.data() || {}
        : {};
    if (
        settingsSnapshot.exists &&
        (settings.orgId !== orgId || settings.locationId !== locationId)
    ) {
        settingsError(
            409,
            'location_settings_conflict',
            'Location settings could not be read safely'
        );
    }
    return {
        orgId,
        locationId,
        paymentHandoffs: normalizePaymentHandoffs(
            Array.isArray(settings.paymentHandoffs)
                ? settings.paymentHandoffs
                : []
        ),
    };
}

export async function saveLocationPaymentHandoffs(
    input,
    actor,
    options = {}
) {
    assertPaymentSettingsActor(actor);
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const paymentHandoffs = normalizePaymentHandoffs(input?.paymentHandoffs);
    const publicMetadata = publicPaymentHandoffMetadata(paymentHandoffs);
    const organizationRef = db.collection('organizations').doc(orgId);
    const locationRef = db.collection('locations').doc(locationId);
    const privateSettingsRef = db
        .collection('locationPrivateSettings')
        .doc(locationId);
    const auditRef = db.collection('auditEvents').doc();

    return db.runTransaction(async (transaction) => {
        const [organizationSnapshot, locationSnapshot, settingsSnapshot] =
            await Promise.all([
                transaction.get(organizationRef),
                transaction.get(locationRef),
                transaction.get(privateSettingsRef),
            ]);
        const location = assertLocationScope(
            organizationSnapshot,
            locationSnapshot,
            orgId,
            locationId
        );
        const current = settingsSnapshot.exists
            ? settingsSnapshot.data() || {}
            : {};
        if (
            settingsSnapshot.exists &&
            (current.orgId !== orgId || current.locationId !== locationId)
        ) {
            settingsError(
                409,
                'location_settings_conflict',
                'Location settings could not be updated safely'
            );
        }

        const slug = cleanString(location.slug, 120, 'location.slug');
        const publicRef = slug
            ? db.collection('publicCatalogs').doc(slug)
            : null;
        const publicSnapshot = publicRef
            ? await transaction.get(publicRef)
            : null;
        if (
            publicSnapshot?.exists &&
            (
                publicSnapshot.data()?.orgId !== orgId ||
                publicSnapshot.data()?.locationId !== locationId
            )
        ) {
            settingsError(
                409,
                'location_settings_conflict',
                'Published payment metadata could not be updated safely'
            );
        }

        const timestamp = FieldValue.serverTimestamp();
        transaction.set(privateSettingsRef, {
            orgId,
            locationId,
            paymentHandoffs,
            schemaVersion: SCHEMA_VERSION,
            createdAt: current.createdAt || timestamp,
            createdBy: current.createdBy || actor.uid,
            updatedAt: timestamp,
            updatedBy: actor.uid,
        }, { merge: true });
        if (publicSnapshot?.exists) {
            transaction.update(publicRef, {
                paymentHandoffs: publicMetadata,
                paymentMetadataUpdatedAt: timestamp,
                updatedAt: timestamp,
            });
        }
        transaction.set(auditRef, {
            orgId,
            locationId,
            type: 'location.payment_handoffs_updated',
            actorUid: actor.uid,
            actorRole: actor.role,
            providers: paymentHandoffs.map((handoff) => ({
                provider: handoff.provider,
                enabled: handoff.enabled,
            })),
            publicMetadataSynchronized: publicSnapshot?.exists === true,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });

        return {
            saved: true,
            publicMetadataSynchronized: publicSnapshot?.exists === true,
            settings: {
                orgId,
                locationId,
                paymentHandoffs,
            },
        };
    });
}
