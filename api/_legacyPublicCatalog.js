import { getAdminDb } from './_firebaseAdmin.js';
import {
    OrderCoreError,
    organizationAcceptsOrders,
    sanitizePublicCatalog,
} from './_orderCore.js';

function notFound() {
    throw new OrderCoreError(
        404,
        'catalog_not_found',
        'Published location not found'
    );
}

function cleanString(value, maxLength) {
    return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function cleanIdentifier(value) {
    const identifier = cleanString(value, 128);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(identifier)) {
        notFound();
    }
    return identifier;
}

function cleanRouteIdentifier(value) {
    let decoded;
    try {
        decoded = decodeURIComponent(String(value || '').trim());
    } catch {
        notFound();
    }
    if (
        !decoded ||
        decoded.length > 160 ||
        /[\/\\\u0000-\u001f\u007f]/.test(decoded) ||
        decoded.includes('..')
    ) {
        notFound();
    }
    return decoded;
}

function validSlug(value) {
    const slug = cleanString(value, 120).toLowerCase();
    return /^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/.test(slug)
        ? slug
        : '';
}

async function resolveCanonicalCatalog(
    db,
    slug,
    expectedLocationId = null
) {
    if (!slug) return null;
    const catalogSnapshot = await db.collection('publicCatalogs').doc(slug).get();
    if (!catalogSnapshot.exists) return null;

    const catalog = catalogSnapshot.data() || {};
    if (catalog.published !== true) notFound();
    const orgId = cleanIdentifier(catalog.orgId);
    const locationId = cleanIdentifier(catalog.locationId);
    const [organizationSnapshot, locationSnapshot] = await Promise.all([
        db.collection('organizations').doc(orgId).get(),
        db.collection('locations').doc(locationId).get(),
    ]);
    const organization = organizationSnapshot.data() || {};
    const location = locationSnapshot.data() || {};
    if (
        !organizationSnapshot.exists ||
        !organizationAcceptsOrders(organization) ||
        !locationSnapshot.exists ||
        (expectedLocationId && locationId !== expectedLocationId) ||
        location.orgId !== orgId ||
        location.publishState !== 'published' ||
        validSlug(location.slug) !== slug
    ) {
        notFound();
    }

    return {
        created: false,
        replayed: true,
        slug,
        catalog,
        publicCatalog: sanitizePublicCatalog(slug, catalog),
    };
}

async function canonicalSlugCandidates(db, routeIdentifier) {
    const candidates = new Map();
    const addCandidate = (slug, expectedLocationId = null) => {
        if (!slug) return;
        const key = `${slug}:${expectedLocationId || ''}`;
        candidates.set(key, { slug, expectedLocationId });
    };
    const directSlug = validSlug(routeIdentifier);
    addCandidate(directSlug);

    const identifierCandidates = new Set([routeIdentifier]);
    const timestampMatch = routeIdentifier.match(/^(.+)-\d{6,}$/);
    if (timestampMatch?.[1]) identifierCandidates.add(timestampMatch[1]);
    for (const identifier of identifierCandidates) {
        if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(identifier)) {
            continue;
        }
        const locationSnapshot = await db.collection('locations').doc(identifier).get();
        if (locationSnapshot.exists) {
            const slug = validSlug(locationSnapshot.data()?.slug);
            addCandidate(slug, locationSnapshot.id);
        }

        const legacyLocations = await db
            .collection('locations')
            .where('legacyRestaurantId', '==', identifier)
            .limit(2)
            .get();
        if (legacyLocations.docs.length > 1) notFound();
        if (!legacyLocations.empty) {
            const legacyLocation = legacyLocations.docs[0];
            addCandidate(
                validSlug(legacyLocation.data()?.slug),
                legacyLocation.id
            );
        }
    }
    return [...candidates.values()];
}

/**
 * Resolve legacy-compatible menu identifiers without mutating tenancy.
 *
 * Legacy configuration and URL aliases are routing hints only. The request is
 * accepted exclusively when an active organization, published location, and
 * published public catalog already exist with matching canonical scope.
 */
export async function resolveOrBootstrapPublicCatalog(
    identifierInput,
    options = {}
) {
    const db = options.db || getAdminDb();
    const routeIdentifier = cleanRouteIdentifier(identifierInput);
    const candidates = await canonicalSlugCandidates(db, routeIdentifier);
    for (const { slug, expectedLocationId } of candidates) {
        const resolved = await resolveCanonicalCatalog(
            db,
            slug,
            expectedLocationId
        );
        if (resolved) return resolved;
    }
    notFound();
}

export async function prepareLegacyCompatibleOrderInput(input, options = {}) {
    const catalogIdentifier =
        input?.catalogSlug || input?.slug || input?.restaurantId;
    const resolved = await resolveOrBootstrapPublicCatalog(
        catalogIdentifier,
        options
    );
    return {
        ...input,
        orgId: resolved.publicCatalog.orgId,
        locationId: resolved.publicCatalog.locationId,
        catalogSlug: resolved.slug,
        catalogRevision: resolved.publicCatalog.revision,
    };
}
