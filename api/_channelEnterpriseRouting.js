import { httpError } from './_ownerAuth.js';
import { requireEnterpriseActor } from './_enterpriseApi.js';

const IDENTIFIER_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function requiredIdentifier(value, field) {
    const normalized = String(value || '').trim();
    if (!IDENTIFIER_PATTERN.test(normalized)) {
        throw httpError(
            409,
            `Channel ${field} is not configured`,
            'channel_enterprise_routing_invalid'
        );
    }
    return normalized;
}

/**
 * Resolve channel routing only from server-owned tenant and published catalog
 * records. Connect requests may identify the legacy restaurant, but they may
 * never choose their own organization, location, slug, or catalog revision.
 */
export async function resolveEnterpriseChannelScope(db, locationSelectorInput) {
    const locationSelector = requiredIdentifier(
        locationSelectorInput,
        'locationId'
    );
    let locationSnapshot = await db.collection('locations')
        .doc(locationSelector)
        .get();

    if (!locationSnapshot.exists) {
        const legacyLocations = await db.collection('locations')
            .where('legacyRestaurantId', '==', locationSelector)
            .limit(2)
            .get();
        if (legacyLocations.docs.length > 1) {
            throw httpError(
                409,
                'Select a location before connecting this channel',
                'channel_location_ambiguous'
            );
        }
        locationSnapshot = legacyLocations.docs[0] || locationSnapshot;
    }

    if (!locationSnapshot.exists) {
        throw httpError(
            409,
            'Create an organization location before connecting this channel',
            'channel_enterprise_location_required'
        );
    }

    const location = locationSnapshot.data() || {};
    const locationId = requiredIdentifier(locationSnapshot.id, 'locationId');
    const orgId = requiredIdentifier(location.orgId, 'orgId');
    const organizationSnapshot = await db
        .collection('organizations')
        .doc(orgId)
        .get();
    if (!organizationSnapshot.exists) {
        throw httpError(
            404,
            'Organization not found',
            'channel_organization_not_found'
        );
    }
    const organizationStatus = organizationSnapshot.data()?.status || 'active';
    if (organizationStatus !== 'active') {
        throw httpError(
            403,
            organizationStatus === 'suspended'
                ? 'Organization channel access is suspended'
                : 'Organization channel access is inactive',
            organizationStatus === 'suspended'
                ? 'channel_organization_suspended'
                : 'channel_organization_inactive'
        );
    }
    if (
        location.legacyRestaurantId &&
        location.legacyRestaurantId !== locationSelector &&
        locationId !== locationSelector
    ) {
        throw httpError(
            409,
            'The requested location scope is invalid',
            'channel_location_scope_invalid'
        );
    }
    return Object.freeze({
        orgId,
        locationId,
        legacyRestaurantId: requiredIdentifier(
            location.legacyRestaurantId || locationId,
            'legacyRestaurantId'
        ),
        location,
    });
}

export async function authorizeEnterpriseChannelScope(
    req,
    db,
    locationSelector,
    options = {}
) {
    const scope = await resolveEnterpriseChannelScope(db, locationSelector);
    if (
        options.requestedOrgId &&
        String(options.requestedOrgId) !== scope.orgId
    ) {
        throw httpError(
            403,
            'The requested organization does not own this location',
            'channel_organization_scope_invalid'
        );
    }
    const actor = await requireEnterpriseActor(req, {
        db,
        orgId: scope.orgId,
        locationId: scope.locationId,
        roles: options.roles || [
            'org_owner',
            'org_admin',
            'location_manager',
        ],
    });
    return { ...scope, actor };
}

export async function resolveEnterpriseChannelRouting(db, locationSelectorInput) {
    const scope = await resolveEnterpriseChannelScope(db, locationSelectorInput);
    const {
        orgId,
        locationId,
        location,
    } = scope;
    const catalogSlug = String(location.slug || '').trim().toLowerCase();
    if (!SLUG_PATTERN.test(catalogSlug) || catalogSlug.length > 120) {
        throw httpError(
            409,
            'Publish this location catalog before connecting the channel',
            'channel_catalog_required'
        );
    }

    const catalogSnapshot = await db.collection('publicCatalogs').doc(catalogSlug).get();
    if (!catalogSnapshot.exists) {
        throw httpError(
            409,
            'Publish this location catalog before connecting the channel',
            'channel_catalog_required'
        );
    }
    const catalog = catalogSnapshot.data() || {};
    const catalogRevision = String(catalog.revision || '').trim();
    const routingMatches =
        catalog.published === true &&
        location.publishState === 'published' &&
        catalog.orgId === orgId &&
        catalog.locationId === locationId &&
        catalogRevision.length > 0 &&
        catalogRevision.length <= 120;
    if (!routingMatches) {
        throw httpError(
            409,
            'The published catalog does not match this organization location',
            'channel_catalog_routing_invalid'
        );
    }

    return Object.freeze({
        orgId,
        locationId,
        catalogSlug,
        catalogRevision,
    });
}
