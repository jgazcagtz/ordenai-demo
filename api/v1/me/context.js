import { getAdminDb } from '../../_firebaseAdmin.js';
import {
    handleEnterpriseError,
    prepareEnterpriseRequest,
    sendJson,
} from '../../_enterpriseApi.js';
import { authenticateVerifiedUser } from '../../_enterpriseTenancy.js';
import { normalizeBusinessProfile } from '../../../shared/businessProfiles.js';

function serializeOrganization(id, data) {
    return {
        ...normalizeBusinessProfile(data),
        capabilityOverrides: data?.capabilityOverrides || {},
        id,
        name: String(data?.name || ''),
        status: String(data?.status || 'active'),
        homeRegion: String(data?.homeRegion || ''),
        defaultLocale: String(data?.defaultLocale || 'en'),
        defaultCurrency: String(data?.defaultCurrency || 'USD'),
        schemaVersion: Number(data?.schemaVersion || 0),
    };
}

function serializeMembership(data) {
    return {
        orgId: String(data?.orgId || ''),
        userId: String(data?.userId || ''),
        role: String(data?.role || ''),
        status: String(data?.status || ''),
        locationIds: Array.isArray(data?.locationIds)
            ? data.locationIds.map(String).slice(0, 250)
            : [],
    };
}

function serializeLocation(doc, organization = {}) {
    const data = doc.data() || {};
    return {
        id: doc.id,
        ...normalizeBusinessProfile(data, organization),
        capabilityOverrides: data.capabilityOverrides ?? organization.capabilityOverrides ?? {},
        orgId: String(data.orgId || ''),
        name: String(data.name || ''),
        slug: String(data.slug || ''),
        country: String(data.country || ''),
        timezone: String(data.timezone || 'UTC'),
        currency: String(data.currency || 'USD'),
        locale: String(data.locale || 'en'),
        taxMode: String(data.taxMode || 'none'),
        taxRateBps: Number(data.taxRateBps || 0),
        publishState: String(data.publishState || 'draft'),
        schemaVersion: Number(data.schemaVersion || 0),
    };
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET'] });
    if (!prepared.ok) return;

    try {
        const actor = await authenticateVerifiedUser(req);
        const db = getAdminDb();
        const membershipSnapshot = await db.collectionGroup('members')
            .where('userId', '==', actor.uid)
            .limit(100)
            .get();
        const memberships = membershipSnapshot.docs
            .map((doc) => serializeMembership(doc.data()))
            .filter((membership) =>
                membership.status === 'active' &&
                membership.orgId
            );

        // Migration compatibility for an owner whose default membership has
        // not yet been discovered by the collection-group index.
        if (!memberships.some((membership) => membership.orgId === actor.uid)) {
            const legacyMembership = await db.collection('organizations')
                .doc(actor.uid)
                .collection('members')
                .doc(actor.uid)
                .get();
            if (legacyMembership.exists) {
                const serialized = serializeMembership(legacyMembership.data());
                if (serialized.status === 'active') memberships.push(serialized);
            }
        }

        const uniqueMemberships = [...new Map(
            memberships.map((membership) => [membership.orgId, membership])
        ).values()].slice(0, 50);
        const contexts = await Promise.all(uniqueMemberships.map(async (membership) => {
            const [organization, locations] = await Promise.all([
                db.collection('organizations').doc(membership.orgId).get(),
                db.collection('locations')
                    .where('orgId', '==', membership.orgId)
                    .limit(250)
                    .get(),
            ]);
            if (!organization.exists) return null;
            const permittedLocationIds = new Set(membership.locationIds);
            const hasOrgWideAccess = ['org_owner', 'org_admin'].includes(membership.role) ||
                permittedLocationIds.has('*');
            return {
                organization: serializeOrganization(organization.id, organization.data()),
                membership,
                locations: locations.docs
                    .map((doc) => serializeLocation(doc, organization.data()))
                    .filter((location) =>
                        hasOrgWideAccess || permittedLocationIds.has(location.id)
                    )
                    .sort((left, right) => left.name.localeCompare(right.name)),
            };
        }));

        sendJson(res, 200, {
            ok: true,
            actor: {
                uid: actor.uid,
                email: actor.email,
                platformAdmin: actor.platformAdmin,
            },
            organizations: contexts.filter(Boolean),
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
