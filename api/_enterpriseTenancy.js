import { normalizeBusinessProfile } from '../shared/businessProfiles.js';
import {
    createHash,
    randomBytes,
    timingSafeEqual,
} from 'node:crypto';
import { FieldValue, getAdminAuth, getAdminDb } from './_firebaseAdmin.js';
import {
    EnterpriseApiError,
    assertPrivilegedMfa,
    hasTotpMfa,
} from './_enterpriseApi.js';

const SCHEMA_VERSION = 1;
const DEFAULT_INVITE_HOURS = 72;
const MAX_INVITE_HOURS = 168;
const ORGANIZATION_ROLES = new Set([
    'org_owner',
    'org_admin',
    'location_manager',
    'cashier',
    'server',
    'kitchen',
    'analyst',
]);
const INVITABLE_ROLES = new Set([
    'org_admin',
    'location_manager',
    'cashier',
    'server',
    'kitchen',
    'analyst',
]);
const MEMBERSHIP_UPDATE_STATUSES = new Set(['active', 'suspended', 'revoked']);
const TAX_MODES = new Set(['none', 'exclusive', 'inclusive']);
const ROLE_RANK = Object.freeze({
    analyst: 10,
    kitchen: 20,
    server: 30,
    cashier: 40,
    location_manager: 50,
    org_admin: 90,
    org_owner: 100,
    platform_admin: 1000,
});

function tenancyError(statusCode, code, message) {
    throw new EnterpriseApiError(statusCode, code, message);
}

function cleanString(value, maxLength, field, { required = false } = {}) {
    const result = typeof value === 'string' ? value.trim() : '';
    if (required && !result) {
        tenancyError(400, 'invalid_tenancy_request', `${field} is required`);
    }
    if (result.length > maxLength) {
        tenancyError(
            400,
            'invalid_tenancy_request',
            `${field} must be at most ${maxLength} characters`
        );
    }
    return result;
}

function cleanIdentifier(value, field) {
    const id = cleanString(value, 128, field, { required: true });
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(id)) {
        tenancyError(400, 'invalid_tenancy_request', `${field} is invalid`);
    }
    return id;
}

function cleanSlug(value) {
    const slug = cleanString(value, 120, 'slug', { required: true }).toLowerCase();
    if (!/^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/.test(slug)) {
        tenancyError(400, 'invalid_tenancy_request', 'slug is invalid');
    }
    return slug;
}

function cleanEmail(value) {
    const email = cleanString(value, 254, 'email', { required: true }).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        tenancyError(400, 'invalid_tenancy_request', 'email is invalid');
    }
    return email;
}

function cleanLocale(value) {
    const locale = cleanString(value || 'en', 20, 'locale');
    if (!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/.test(locale)) {
        tenancyError(400, 'invalid_tenancy_request', 'locale is invalid');
    }
    return locale;
}

function cleanCurrency(value) {
    const currency = cleanString(value, 3, 'currency', { required: true }).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
        tenancyError(400, 'invalid_tenancy_request', 'currency is invalid');
    }
    return currency;
}

function cleanCountry(value) {
    const country = cleanString(value, 2, 'country', { required: true }).toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) {
        tenancyError(400, 'invalid_tenancy_request', 'country is invalid');
    }
    return country;
}

function cleanTimezone(value) {
    const timezone = cleanString(value, 80, 'timezone', { required: true });
    try {
        new Intl.DateTimeFormat('en', { timeZone: timezone }).format();
    } catch {
        tenancyError(400, 'invalid_tenancy_request', 'timezone is invalid');
    }
    return timezone;
}

function cleanLocationIds(value) {
    if (!Array.isArray(value)) {
        tenancyError(400, 'invalid_tenancy_request', 'locationIds must be an array');
    }
    const result = [...new Set(
        value.map((locationId) => cleanIdentifier(locationId, 'locationIds'))
    )];
    if (result.length < 1 || result.length > 50) {
        tenancyError(
            400,
            'invalid_tenancy_request',
            'locationIds must contain between 1 and 50 locations'
        );
    }
    return result;
}

function cleanTax(input) {
    const taxMode = cleanString(input?.taxMode || 'none', 20, 'taxMode');
    if (!TAX_MODES.has(taxMode)) {
        tenancyError(400, 'invalid_tenancy_request', 'taxMode is invalid');
    }
    const taxRateBps = Number(input?.taxRateBps || 0);
    if (!Number.isSafeInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 10_000) {
        tenancyError(
            400,
            'invalid_tenancy_request',
            'taxRateBps must be an integer between 0 and 10000'
        );
    }
    if (taxMode === 'none' && taxRateBps !== 0) {
        tenancyError(400, 'invalid_tenancy_request', 'taxRateBps must be 0 for taxMode none');
    }
    return { taxMode, taxRateBps };
}

function locationMatchesCreationInput(data, input) {
    return data?.orgId === input.orgId &&
        data?.name === input.name &&
        data?.slug === input.slug &&
        data?.country === input.country &&
        data?.timezone === input.timezone &&
        data?.currency === input.currency &&
        data?.locale === input.locale &&
        (data?.taxMode || 'none') === input.taxMode &&
        Number(data?.taxRateBps || 0) === input.taxRateBps;
}

function normalizedHeader(req, name) {
    const value = req.headers?.[name] ?? req.headers?.[name.toLowerCase()];
    return Array.isArray(value) ? value[0] : String(value || '');
}

function sha256(value) {
    return createHash('sha256').update(String(value)).digest('hex');
}

function tokenMatches(storedHash, suppliedToken) {
    if (!/^[a-f0-9]{64}$/i.test(String(storedHash || ''))) return false;
    const suppliedHash = sha256(suppliedToken);
    return timingSafeEqual(
        Buffer.from(storedHash, 'hex'),
        Buffer.from(suppliedHash, 'hex')
    );
}

function timestampToIso(value) {
    const date = value?.toDate?.() || (value instanceof Date ? value : null);
    return date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function serializeLocation(id, data) {
    return {
        ...normalizeBusinessProfile(data),
        capabilityOverrides: data.capabilityOverrides || {},
        id,
        orgId: data.orgId,
        name: data.name || '',
        slug: data.slug || '',
        country: data.country || '',
        timezone: data.timezone || 'UTC',
        currency: data.currency || 'USD',
        locale: data.locale || 'en',
        taxMode: data.taxMode || 'none',
        taxRateBps: Number(data.taxRateBps || 0),
        publishState: data.publishState || 'draft',
        schemaVersion: Number(data.schemaVersion || 0),
    };
}

function serializeMembership(id, data) {
    return {
        userId: id,
        orgId: data.orgId,
        role: data.role,
        status: data.status,
        locationIds: Array.isArray(data.locationIds) ? data.locationIds : [],
        invitedBy: data.invitedBy || null,
        invitedAt: timestampToIso(data.invitedAt),
        activatedAt: timestampToIso(data.activatedAt),
        updatedAt: timestampToIso(data.updatedAt),
    };
}

export async function authenticateVerifiedUser(req) {
    const authorization = normalizedHeader(req, 'authorization');
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) tenancyError(401, 'auth_required', 'Authentication is required');

    let decoded;
    try {
        decoded = await getAdminAuth().verifyIdToken(match[1]);
    } catch {
        tenancyError(401, 'auth_invalid', 'Authentication failed');
    }
    if (!decoded?.uid) tenancyError(401, 'auth_invalid', 'Authentication failed');
    if (decoded.email_verified !== true || !decoded.email) {
        tenancyError(403, 'email_verification_required', 'Verify your email before continuing');
    }

    return {
        uid: decoded.uid,
        email: cleanEmail(decoded.email),
        emailVerified: true,
        platformAdmin: decoded.platformAdmin === true,
        mfaSatisfied: hasTotpMfa(decoded),
        decodedToken: decoded,
    };
}

export async function authorizeOrganization(actor, orgIdInput, {
    db = getAdminDb(),
    roles,
} = {}) {
    const orgId = cleanIdentifier(orgIdInput, 'orgId');
    if (actor?.platformAdmin === true) {
        assertPrivilegedMfa(actor.decodedToken, 'platform_admin');
        return { ...actor, orgId, role: 'platform_admin' };
    }
    if (!actor?.uid) tenancyError(401, 'auth_required', 'Authentication is required');

    const organizationRef = db.collection('organizations').doc(orgId);
    const membershipRef = organizationRef
        .collection('members')
        .doc(actor.uid);
    const [organizationSnapshot, membershipSnapshot] = await Promise.all([
        organizationRef.get(),
        membershipRef.get(),
    ]);
    if (!organizationSnapshot.exists) {
        tenancyError(404, 'organization_not_found', 'Organization not found');
    }
    const organizationStatus = organizationSnapshot.data()?.status || 'active';
    if (organizationStatus !== 'active') {
        tenancyError(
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
        if (membership.status !== 'active' ||
            !ORGANIZATION_ROLES.has(membership.role) ||
            (roles?.length && !roles.includes(membership.role))) {
            tenancyError(403, 'access_forbidden', 'You do not have organization access');
        }
        assertPrivilegedMfa(actor.decodedToken, membership.role);
        return { ...actor, orgId, role: membership.role };
    }

    tenancyError(403, 'access_forbidden', 'You do not have organization access');
}

export async function bootstrapPilotOrganization(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const automaticActivationEnabled = options.autoActivationEnabled ??
        process.env.ORDENAI_AUTO_ACTIVATION_ENABLED !== 'false';
    if (!actor?.uid || actor.emailVerified !== true) {
        tenancyError(403, 'email_verification_required', 'Verify your email before continuing');
    }

    const orgId = cleanIdentifier(actor.uid, 'userId');
    const locationId = orgId;
    const slug = cleanSlug(input?.slug);
    const organizationName = cleanString(
        input?.organizationName,
        160,
        'organizationName',
        { required: true }
    );
    const locationName = cleanString(
        input?.locationName || organizationName,
        160,
        'locationName',
        { required: true }
    );
    const country = cleanCountry(input?.country);
    const timezone = cleanTimezone(input?.timezone);
    const currency = cleanCurrency(input?.currency);
    const locale = cleanLocale(input?.locale || 'en');
    const businessProfile = normalizeBusinessProfile(input);
    const orgRef = db.collection('organizations').doc(orgId);
    const locationRef = db.collection('locations').doc(locationId);
    const membershipRef = orgRef.collection('members').doc(actor.uid);
    const userRef = db.collection('users').doc(actor.uid);
    const slugRef = db.collection('locationSlugs').doc(slug);
    const auditRef = db.collection('auditEvents').doc();

    return db.runTransaction(async (transaction) => {
        const [
            orgSnapshot,
            locationSnapshot,
            membershipSnapshot,
            slugSnapshot,
        ] = await Promise.all([
            transaction.get(orgRef),
            transaction.get(locationRef),
            transaction.get(membershipRef),
            transaction.get(slugRef),
        ]);

        if (orgSnapshot.exists) {
            const organization = orgSnapshot.data();
            if (organization.legacyOwnerUid !== actor.uid && orgId !== actor.uid) {
                tenancyError(409, 'organization_conflict', 'Organization bootstrap conflict');
            }
            const existingStatus = String(organization.status || 'active');
            const shouldActivateLegacyOrganization = existingStatus === 'pilot_pending';
            if (shouldActivateLegacyOrganization && !automaticActivationEnabled) {
                tenancyError(
                    503,
                    'automatic_activation_paused',
                    'New workspace activation is temporarily paused. Please retry later.'
                );
            }
            if (shouldActivateLegacyOrganization) {
                const timestamp = FieldValue.serverTimestamp();
                transaction.update(orgRef, {
                    status: 'active',
                    updatedAt: timestamp,
                    statusMigratedAt: timestamp,
                    statusMigration: 'self_service_activation_v1',
                });
                transaction.set(auditRef, {
                    orgId,
                    locationId,
                    type: 'organization.status_migrated',
                    previousStatus: existingStatus,
                    nextStatus: 'active',
                    actorUid: actor.uid,
                    createdAt: timestamp,
                    schemaVersion: SCHEMA_VERSION,
                });
            }
            transaction.set(userRef, {
                uid: actor.uid,
                email: actor.email,
                accountType: 'business',
                onboardingStatus: 'workspace_active',
                requiresEmailVerification: false,
                updatedAt: FieldValue.serverTimestamp(),
                schemaVersion: SCHEMA_VERSION,
            }, { merge: true });
            return {
                created: false,
                replayed: true,
                organization: {
                    id: orgId,
                    name: organization.name || organizationName,
                    status: shouldActivateLegacyOrganization
                        ? 'active'
                        : existingStatus,
                },
                location: locationSnapshot.exists
                    ? serializeLocation(locationId, locationSnapshot.data())
                    : null,
                membership: membershipSnapshot.exists
                    ? serializeMembership(actor.uid, membershipSnapshot.data())
                    : null,
            };
        }
        if (!automaticActivationEnabled) {
            tenancyError(
                503,
                'automatic_activation_paused',
                'New workspace activation is temporarily paused. Please retry later.'
            );
        }
        if (slugSnapshot.exists && slugSnapshot.data()?.locationId !== locationId) {
            tenancyError(409, 'slug_unavailable', 'This location URL is already in use');
        }

        const timestamp = FieldValue.serverTimestamp();
        const homeRegion = cleanString(
            process.env.FIRESTORE_REGION || 'existing-firestore-region',
            80,
            'homeRegion'
        );
        const organization = {
            businessType: businessProfile.businessType,
            capabilityOverrides: input?.capabilityOverrides || {},
            name: organizationName,
            status: 'active',
            homeRegion,
            defaultLocale: locale,
            defaultCurrency: currency,
            legacyOwnerUid: actor.uid,
            schemaVersion: SCHEMA_VERSION,
            createdAt: timestamp,
            updatedAt: timestamp,
        };
        const location = {
            orgId,
            name: locationName,
            businessType: businessProfile.businessType,
            capabilityOverrides: input?.capabilityOverrides || {},
            slug,
            country,
            timezone,
            currency,
            locale,
            taxMode: 'none',
            taxRateBps: 0,
            publishState: 'draft',
            legacyRestaurantId: actor.uid,
            legacyOwnerUid: actor.uid,
            schemaVersion: SCHEMA_VERSION,
            createdAt: timestamp,
            updatedAt: timestamp,
        };
        const membership = {
            orgId,
            userId: actor.uid,
            role: 'org_owner',
            locationIds: ['*'],
            status: 'active',
            activatedAt: timestamp,
            updatedAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        };

        transaction.set(orgRef, organization);
        transaction.set(locationRef, location);
        transaction.set(membershipRef, membership);
        transaction.set(userRef, {
            uid: actor.uid,
            email: actor.email,
            displayName: '',
            accountType: 'business',
            onboardingStatus: 'workspace_active',
            requiresEmailVerification: false,
            createdAt: timestamp,
            updatedAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        }, { merge: true });
        transaction.set(slugRef, {
            orgId,
            locationId,
            slug,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        transaction.set(auditRef, {
            orgId,
            locationId,
            type: 'organization.bootstrap',
            actorUid: actor.uid,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });

        return {
            created: true,
            replayed: false,
            organization: {
                id: orgId,
                name: organizationName,
                status: 'active',
            },
            location: serializeLocation(locationId, location),
            membership: serializeMembership(actor.uid, membership),
        };
    });
}

export async function listOrganizationLocations(orgIdInput, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(orgIdInput, 'orgId');
    const snapshot = await db.collection('locations')
        .where('orgId', '==', orgId)
        .limit(250)
        .get();
    return snapshot.docs
        .map((doc) => serializeLocation(doc.id, doc.data()))
        .sort((left, right) => left.name.localeCompare(right.name));
}

export async function createOrganizationLocation(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const platformActor = actor?.role === 'platform_admin' &&
        actor?.platformAdmin === true;
    const organizationActor = ['org_owner', 'org_admin'].includes(actor?.role) &&
        actor?.orgId === orgId;
    if (!actor?.uid || (!platformActor && !organizationActor)) {
        tenancyError(403, 'access_forbidden', 'You cannot create organization locations');
    }
    const name = cleanString(input?.name, 160, 'name', { required: true });
    const slug = cleanSlug(input?.slug);
    const country = cleanCountry(input?.country);
    const timezone = cleanTimezone(input?.timezone);
    const currency = cleanCurrency(input?.currency);
    const locale = cleanLocale(input?.locale || 'en');
    const { taxMode, taxRateBps } = cleanTax(input);
    const orgRef = db.collection('organizations').doc(orgId);
    const locationRef = db.collection('locations').doc();
    const slugRef = db.collection('locationSlugs').doc(slug);
    const auditRef = db.collection('auditEvents').doc();

    return db.runTransaction(async (transaction) => {
        const [organizationSnapshot, slugSnapshot] = await Promise.all([
            transaction.get(orgRef),
            transaction.get(slugRef),
        ]);
        if (!organizationSnapshot.exists) {
            tenancyError(404, 'organization_not_found', 'Organization not found');
        }
        if (slugSnapshot.exists) {
            const reservation = slugSnapshot.data();
            if (reservation.orgId !== orgId || !reservation.locationId) {
                tenancyError(409, 'slug_unavailable', 'This location URL is already in use');
            }
            const existingLocationRef = db.collection('locations').doc(reservation.locationId);
            const existingLocationSnapshot = await transaction.get(existingLocationRef);
            if (!existingLocationSnapshot.exists ||
                existingLocationSnapshot.data()?.orgId !== orgId) {
                tenancyError(409, 'slug_unavailable', 'This location URL is already in use');
            }
            if (!locationMatchesCreationInput(existingLocationSnapshot.data(), {
                orgId,
                name,
                slug,
                country,
                timezone,
                currency,
                locale,
                taxMode,
                taxRateBps,
            })) {
                tenancyError(409, 'slug_unavailable', 'This location URL is already in use');
            }
            return {
                created: false,
                replayed: true,
                location: serializeLocation(
                    existingLocationSnapshot.id,
                    existingLocationSnapshot.data()
                ),
            };
        }

        const timestamp = FieldValue.serverTimestamp();
        const businessProfile = normalizeBusinessProfile(input, organizationSnapshot.data());
        const location = {
            orgId,
            name,
            businessType: businessProfile.businessType,
            capabilityOverrides: input?.capabilityOverrides ?? organizationSnapshot.data()?.capabilityOverrides ?? {},
            slug,
            country,
            timezone,
            currency,
            locale,
            taxMode,
            taxRateBps,
            publishState: 'draft',
            schemaVersion: SCHEMA_VERSION,
            createdAt: timestamp,
            updatedAt: timestamp,
        };
        transaction.set(locationRef, location);
        transaction.set(slugRef, {
            orgId,
            locationId: locationRef.id,
            slug,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        transaction.set(auditRef, {
            orgId,
            locationId: locationRef.id,
            type: 'location.created',
            actorUid: actor.uid,
            actorRole: actor.role,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        return {
            created: true,
            replayed: false,
            location: serializeLocation(locationRef.id, location),
        };
    });
}

export async function listOrganizationMemberships(orgIdInput, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(orgIdInput, 'orgId');
    const snapshot = await db.collection('organizations')
        .doc(orgId)
        .collection('members')
        .limit(500)
        .get();
    return snapshot.docs
        .map((doc) => serializeMembership(doc.id, doc.data()))
        .sort((left, right) => left.userId.localeCompare(right.userId));
}

export async function updateOrganizationMembership(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const userId = cleanIdentifier(input?.userId, 'userId');
    const platformActor = actor?.role === 'platform_admin' &&
        actor?.platformAdmin === true;
    const organizationActor = ['org_owner', 'org_admin'].includes(actor?.role) &&
        actor?.orgId === orgId;
    if (!actor?.uid || (!platformActor && !organizationActor)) {
        tenancyError(403, 'access_forbidden', 'You cannot manage organization memberships');
    }
    const requestedRole = input?.role === undefined
        ? null
        : cleanString(input.role, 40, 'role', { required: true });
    if (requestedRole && !ORGANIZATION_ROLES.has(requestedRole)) {
        tenancyError(400, 'invalid_membership', 'role is invalid');
    }
    const requestedStatus = input?.status === undefined
        ? null
        : cleanString(input.status, 20, 'status', { required: true });
    if (requestedStatus && !MEMBERSHIP_UPDATE_STATUSES.has(requestedStatus)) {
        tenancyError(400, 'invalid_membership', 'status is invalid');
    }
    if (!requestedRole && !requestedStatus && input?.locationIds === undefined) {
        tenancyError(400, 'invalid_membership', 'At least one membership change is required');
    }

    const orgRef = db.collection('organizations').doc(orgId);
    const membershipRef = orgRef.collection('members').doc(userId);
    const auditRef = db.collection('auditEvents').doc();

    return db.runTransaction(async (transaction) => {
        const membershipSnapshot = await transaction.get(membershipRef);
        if (!membershipSnapshot.exists) {
            tenancyError(404, 'membership_not_found', 'Membership not found');
        }
        const current = membershipSnapshot.data();
        if (current.orgId !== orgId || current.userId !== userId) {
            tenancyError(409, 'membership_invalid', 'Membership tenant scope is invalid');
        }
        if (['invited', 'revoked'].includes(current.status)) {
            tenancyError(
                409,
                'membership_transition_invalid',
                current.status === 'invited'
                    ? 'Invitation acceptance is required before membership changes'
                    : 'A revoked membership requires a new invitation'
            );
        }

        const nextRole = requestedRole || current.role;
        const nextStatus = requestedStatus || current.status;
        if (actor.uid === userId &&
            (ROLE_RANK[nextRole] || 0) > (ROLE_RANK[current.role] || 0)) {
            tenancyError(403, 'self_elevation_forbidden', 'You cannot elevate your own role');
        }
        if (actor.role === 'org_admin' &&
            (
                ['org_owner', 'org_admin'].includes(current.role) ||
                ['org_owner', 'org_admin'].includes(nextRole)
            )) {
            tenancyError(403, 'access_forbidden', 'Only an owner can manage privileged roles');
        }

        let nextLocationIds;
        if (['org_owner', 'org_admin'].includes(nextRole)) {
            nextLocationIds = ['*'];
        } else if (input?.locationIds !== undefined) {
            nextLocationIds = cleanLocationIds(input.locationIds);
        } else {
            nextLocationIds = (Array.isArray(current.locationIds)
                ? current.locationIds
                : []).filter((locationId) => locationId !== '*');
            if (nextLocationIds.length < 1) {
                tenancyError(
                    400,
                    'invalid_membership',
                    'locationIds are required when assigning a location role'
                );
            }
        }

        const locationRefs = nextLocationIds.includes('*')
            ? []
            : nextLocationIds.map((locationId) => db.collection('locations').doc(locationId));
        const ownerQuery = current.role === 'org_owner' &&
            current.status === 'active' &&
            (nextRole !== 'org_owner' || nextStatus !== 'active')
            ? orgRef.collection('members').where('role', '==', 'org_owner')
            : null;
        const [ownerSnapshot, ...locationSnapshots] = await Promise.all([
            ownerQuery ? transaction.get(ownerQuery) : Promise.resolve(null),
            ...locationRefs.map((locationRef) => transaction.get(locationRef)),
        ]);
        if (ownerSnapshot) {
            const activeOwnerCount = ownerSnapshot.docs.filter(
                (doc) => doc.data()?.status === 'active'
            ).length;
            if (activeOwnerCount <= 1) {
                tenancyError(
                    409,
                    'last_owner_required',
                    'The organization must retain at least one active owner'
                );
            }
        }
        locationSnapshots.forEach((snapshot, index) => {
            if (!snapshot.exists || snapshot.data()?.orgId !== orgId) {
                tenancyError(
                    400,
                    'invalid_membership',
                    `Location ${nextLocationIds[index]} is not part of this organization`
                );
            }
        });

        const timestamp = FieldValue.serverTimestamp();
        const update = {
            role: nextRole,
            status: nextStatus,
            locationIds: nextLocationIds,
            updatedAt: timestamp,
            updatedBy: actor.uid,
        };
        transaction.update(membershipRef, update);
        transaction.set(auditRef, {
            orgId,
            type: 'membership.updated',
            targetUserId: userId,
            actorUid: actor.uid,
            actorRole: actor.role,
            before: {
                role: current.role,
                status: current.status,
                locationIds: Array.isArray(current.locationIds)
                    ? current.locationIds
                    : [],
            },
            after: {
                role: nextRole,
                status: nextStatus,
                locationIds: nextLocationIds,
            },
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        return {
            changed: current.role !== nextRole ||
                current.status !== nextStatus ||
                JSON.stringify(current.locationIds || []) !== JSON.stringify(nextLocationIds),
            membership: serializeMembership(userId, {
                ...current,
                ...update,
            }),
        };
    });
}

export async function setOrganizationOperationalStatus(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    if (actor?.platformAdmin !== true || actor?.role !== 'platform_admin') {
        tenancyError(403, 'platform_admin_required', 'Platform administrator access is required');
    }
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const status = cleanString(input?.status, 20, 'status', { required: true });
    if (!['active', 'suspended'].includes(status)) {
        tenancyError(400, 'invalid_organization_status', 'status must be active or suspended');
    }
    const reason = cleanString(input?.reason, 500, 'reason');
    if (status === 'suspended' && !reason) {
        tenancyError(400, 'invalid_organization_status', 'A suspension reason is required');
    }

    const orgRef = db.collection('organizations').doc(orgId);
    const auditRef = db.collection('auditEvents').doc();
    return db.runTransaction(async (transaction) => {
        const organizationSnapshot = await transaction.get(orgRef);
        if (!organizationSnapshot.exists) {
            tenancyError(404, 'organization_not_found', 'Organization not found');
        }
        const organization = organizationSnapshot.data();
        if (organization.status === status) {
            return {
                changed: false,
                organization: {
                    id: orgId,
                    status,
                    updatedAt: timestampToIso(organization.updatedAt),
                },
            };
        }

        const timestamp = FieldValue.serverTimestamp();
        const update = {
            status,
            statusReason: reason || null,
            updatedAt: timestamp,
            updatedBy: actor.uid,
            ...(status === 'active'
                ? {
                    activatedAt: timestamp,
                    activatedBy: actor.uid,
                    suspendedAt: null,
                    suspendedBy: null,
                }
                : {
                    suspendedAt: timestamp,
                    suspendedBy: actor.uid,
                }),
        };
        transaction.update(orgRef, update);
        transaction.set(auditRef, {
            orgId,
            type: status === 'active'
                ? 'organization.activated'
                : 'organization.suspended',
            fromStatus: organization.status || null,
            toStatus: status,
            reason: reason || null,
            actorUid: actor.uid,
            actorRole: 'platform_admin',
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        return {
            changed: true,
            organization: {
                id: orgId,
                status,
                updatedAt: new Date().toISOString(),
            },
        };
    });
}

// New callers use the lifecycle-neutral name. Keep the previous export until
// every deployed client and migration worker has rolled forward.
export const bootstrapOrganization = bootstrapPilotOrganization;

// Compatibility alias for existing server imports during the operational-status
// migration. New code must use setOrganizationOperationalStatus.
export const setOrganizationPilotStatus = setOrganizationOperationalStatus;

export async function createOrganizationInvitation(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const email = cleanEmail(input?.email);
    const role = cleanString(input?.role, 40, 'role', { required: true });
    if (!INVITABLE_ROLES.has(role)) {
        tenancyError(400, 'invalid_invitation', 'role is not invitational');
    }
    if (actor?.role === 'org_admin' && role === 'org_admin') {
        tenancyError(403, 'access_forbidden', 'Only an owner can invite an organization admin');
    }

    const locationIds = ['org_admin'].includes(role)
        ? ['*']
        : cleanLocationIds(input?.locationIds);
    const hours = input?.expiresInHours === undefined
        ? DEFAULT_INVITE_HOURS
        : Number(input.expiresInHours);
    if (!Number.isSafeInteger(hours) || hours < 1 || hours > MAX_INVITE_HOURS) {
        tenancyError(
            400,
            'invalid_invitation',
            `expiresInHours must be between 1 and ${MAX_INVITE_HOURS}`
        );
    }

    const invitationId = sha256(`${orgId}:${email}`);
    const token = randomBytes(32).toString('base64url');
    const tokenHash = sha256(token);
    const orgRef = db.collection('organizations').doc(orgId);
    const invitationRef = orgRef.collection('invitations').doc(invitationId);
    const locationRefs = locationIds.includes('*')
        ? []
        : locationIds.map((locationId) => db.collection('locations').doc(locationId));
    const auditRef = db.collection('auditEvents').doc();
    const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);

    return db.runTransaction(async (transaction) => {
        const [
            orgSnapshot,
            invitationSnapshot,
            ...locationSnapshots
        ] = await Promise.all([
            transaction.get(orgRef),
            transaction.get(invitationRef),
            ...locationRefs.map((locationRef) => transaction.get(locationRef)),
        ]);
        if (!orgSnapshot.exists) {
            tenancyError(404, 'organization_not_found', 'Organization not found');
        }
        if (invitationSnapshot.exists) {
            const existing = invitationSnapshot.data();
            const existingExpiry = existing.expiresAt?.toDate?.() ||
                (existing.expiresAt instanceof Date ? existing.expiresAt : new Date(0));
            if (existing.status === 'pending' && existingExpiry.getTime() > Date.now()) {
                tenancyError(409, 'invitation_pending', 'An active invitation already exists');
            }
        }
        locationSnapshots.forEach((snapshot, index) => {
            if (!snapshot.exists || snapshot.data()?.orgId !== orgId) {
                tenancyError(
                    400,
                    'invalid_invitation',
                    `Location ${locationIds[index]} is not part of this organization`
                );
            }
        });

        const timestamp = FieldValue.serverTimestamp();
        transaction.set(invitationRef, {
            orgId,
            email,
            role,
            locationIds,
            status: 'pending',
            tokenHash,
            tokenVersion: 1,
            invitedBy: actor.uid,
            createdAt: timestamp,
            updatedAt: timestamp,
            expiresAt,
            acceptedAt: null,
            acceptedBy: null,
            schemaVersion: SCHEMA_VERSION,
        });
        transaction.set(auditRef, {
            orgId,
            type: 'membership.invited',
            invitationId,
            actorUid: actor.uid,
            role,
            locationIds,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });

        return {
            invitationId,
            token,
            expiresAt: expiresAt.toISOString(),
            invitation: {
                orgId,
                email,
                role,
                locationIds,
                status: 'pending',
            },
        };
    });
}

export async function acceptOrganizationInvitation(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    if (!actor?.uid || actor.emailVerified !== true) {
        tenancyError(403, 'email_verification_required', 'Verify your email before continuing');
    }
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const invitationId = cleanIdentifier(input?.invitationId, 'invitationId');
    const token = cleanString(input?.token, 256, 'token', { required: true });
    if (token.length < 32) {
        tenancyError(404, 'invitation_not_found', 'Invitation not found');
    }

    const organizationRef = db.collection('organizations').doc(orgId);
    const invitationRef = organizationRef
        .collection('invitations')
        .doc(invitationId);
    const membershipRef = organizationRef
        .collection('members')
        .doc(actor.uid);
    const auditRef = db.collection('auditEvents').doc();

    return db.runTransaction(async (transaction) => {
        const [
            organizationSnapshot,
            invitationSnapshot,
            membershipSnapshot,
        ] = await Promise.all([
            transaction.get(organizationRef),
            transaction.get(invitationRef),
            transaction.get(membershipRef),
        ]);
        if (!organizationSnapshot.exists) {
            tenancyError(404, 'organization_not_found', 'Organization not found');
        }
        const organizationStatus = organizationSnapshot.data()?.status || 'active';
        if (organizationStatus !== 'active') {
            tenancyError(
                403,
                organizationStatus === 'suspended'
                    ? 'organization_suspended'
                    : 'organization_inactive',
                organizationStatus === 'suspended'
                    ? 'Organization access is suspended'
                    : 'Organization access is inactive'
            );
        }
        if (!invitationSnapshot.exists) {
            tenancyError(404, 'invitation_not_found', 'Invitation not found');
        }
        const invitation = invitationSnapshot.data();
        const expiresAt = invitation.expiresAt?.toDate?.() ||
            (invitation.expiresAt instanceof Date ? invitation.expiresAt : new Date(0));
        if (invitation.status !== 'pending' ||
            cleanEmail(actor.email) !== invitation.email ||
            !tokenMatches(invitation.tokenHash, token)) {
            tenancyError(404, 'invitation_not_found', 'Invitation not found');
        }
        if (expiresAt.getTime() <= Date.now()) {
            tenancyError(410, 'invitation_expired', 'Invitation has expired');
        }
        if (membershipSnapshot.exists && membershipSnapshot.data()?.status === 'active') {
            tenancyError(409, 'membership_exists', 'An active membership already exists');
        }

        const timestamp = FieldValue.serverTimestamp();
        const membership = {
            orgId,
            userId: actor.uid,
            role: invitation.role,
            locationIds: invitation.locationIds,
            status: 'active',
            invitedBy: invitation.invitedBy,
            invitedAt: invitation.createdAt,
            activatedAt: timestamp,
            updatedAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        };
        transaction.set(membershipRef, membership);
        transaction.update(invitationRef, {
            status: 'accepted',
            tokenHash: null,
            acceptedAt: timestamp,
            acceptedBy: actor.uid,
            updatedAt: timestamp,
        });
        transaction.set(auditRef, {
            orgId,
            type: 'membership.accepted',
            invitationId,
            actorUid: actor.uid,
            role: invitation.role,
            locationIds: invitation.locationIds,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });

        return {
            accepted: true,
            membership: serializeMembership(actor.uid, membership),
        };
    });
}

export const __test__ = {
    cleanSlug,
    serializeLocation,
    serializeMembership,
    sha256,
    tokenMatches,
};
