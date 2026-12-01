import { getAdminDb } from '../../../../../_firebaseAdmin.js';
import {
    EnterpriseApiError,
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    sendJson,
} from '../../../../../_enterpriseApi.js';
import {
    authenticateVerifiedUser,
    authorizeOrganization,
} from '../../../../../_enterpriseTenancy.js';
import { listCatalogWorkspace } from '../../../../../_catalogCore.js';
import { emitProductTelemetry } from '../../../../../_productTelemetry.js';
import { normalizeBusinessProfile } from '../../../../../../shared/businessProfiles.js';

const MANAGEMENT_ROLES = ['org_owner', 'org_admin'];
const BUSINESS_DAYS = [
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
    'sunday',
];
const SUCCESSFUL_ORDER_STATUSES = new Set([
    'pending',
    'accepted',
    'preparing',
    'ready',
    'completed',
]);
const FULFILLMENT_METHODS = new Set(['dine_in', 'pickup', 'delivery']);
const CHANNELS = new Set(['whatsapp', 'telegram']);

function routeParam(req, key) {
    if (typeof req.query?.[key] === 'string') return req.query[key];
    const parts = new URL(req.url || '/', 'https://ordenai.cloud')
        .pathname
        .split('/')
        .filter(Boolean);
    const marker = key === 'orgId' ? 'organizations' : 'locations';
    const index = parts.indexOf(marker);
    return index >= 0 ? decodeURIComponent(parts[index + 1] || '') : '';
}

function cleanIdentifier(value, field) {
    const identifier = String(value || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(identifier)) {
        throw new EnterpriseApiError(
            400,
            'invalid_scope',
            `${field} is invalid`
        );
    }
    return identifier;
}

function validLocale(value) {
    return /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/.test(String(value || ''));
}

function validCurrency(value) {
    return /^[A-Z]{3}$/.test(String(value || ''));
}

function validCountry(value) {
    return /^[A-Z]{2}$/.test(String(value || ''));
}

function validTimezone(value) {
    try {
        new Intl.DateTimeFormat('en', { timeZone: String(value || '') }).format();
        return Boolean(value);
    } catch {
        return false;
    }
}

function timestampMillis(value) {
    const date = value?.toDate?.() ||
        (value instanceof Date ? value : new Date(value || 0));
    const time = date.getTime();
    return Number.isFinite(time) ? time : 0;
}

function configuredHours(location, profile) {
    const schedule = location?.hours || profile?.businessHours;
    if (Array.isArray(schedule)) {
        const days = new Set(
            schedule
                .filter((entry) =>
                    entry &&
                    typeof entry === 'object' &&
                    (
                        entry.closed === true ||
                        (String(entry.opens || entry.open || '').trim() &&
                            String(entry.closes || entry.close || '').trim())
                    )
                )
                .map((entry) => String(entry.day || '').trim().toLowerCase())
                .filter(Boolean)
        );
        return days.size;
    }
    if (!schedule || typeof schedule !== 'object') return 0;
    return BUSINESS_DAYS.filter((day) => {
        const value = schedule[day];
        if (typeof value === 'string') {
            const normalized = value.trim();
            return /^closed$/i.test(normalized) ||
                /(?:\d{1,2}:\d{2})(?:\s*[ap]\.?m\.?)?\s*[-–—]\s*(?:\d{1,2}:\d{2})(?:\s*[ap]\.?m\.?)?/i
                    .test(normalized);
        }
        return value?.closed === true ||
            Boolean(
                String(value?.opens || value?.open || '').trim() &&
                String(value?.closes || value?.close || '').trim()
            );
    }).length;
}

function normalizeFulfillment(value) {
    const normalized = String(value || '')
        .trim()
        .toLowerCase()
        .replaceAll('-', '_');
    if (normalized === 'dinein') return 'dine_in';
    return normalized;
}

function configuredFulfillment(location, config, catalog) {
    const configured = new Set();
    const candidates = [
        ...(Array.isArray(location?.fulfillmentMethods)
            ? location.fulfillmentMethods
            : []),
        ...(Array.isArray(catalog?.fulfillmentMethods)
            ? catalog.fulfillmentMethods
            : []),
    ];
    for (const candidate of candidates) {
        const normalized = normalizeFulfillment(candidate);
        if (FULFILLMENT_METHODS.has(normalized)) configured.add(normalized);
    }
    const orderTypes = config?.orderTypes || {};
    if (orderTypes.dineIn === true) configured.add('dine_in');
    if (orderTypes.pickup === true) configured.add('pickup');
    if (orderTypes.delivery === true) configured.add('delivery');
    return [...configured].sort();
}

function configuredContactMethods(location, profile, config) {
    const publicProfile = location?.publicProfile &&
        typeof location.publicProfile === 'object'
        ? location.publicProfile
        : {};
    const methods = [];
    const phone = String(
        publicProfile.phone ||
        location?.publicPhone ||
        profile?.phone ||
        config?.restaurantPhone ||
        ''
    ).trim();
    const email = String(
        publicProfile.email ||
        location?.publicEmail ||
        profile?.email ||
        config?.restaurantEmail ||
        ''
    ).trim().toLowerCase();
    if (/^\+?[0-9()\s.-]{7,32}$/.test(phone)) methods.push('phone');
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254) {
        methods.push('email');
    }
    return methods;
}

function safeProvider(value) {
    const provider = String(value || '').trim().toLowerCase();
    return /^[a-z0-9][a-z0-9_-]{0,39}$/.test(provider) ? provider : '';
}

function configuredPaymentHandoffs(privateSettings, orgId, locationId) {
    const providers = new Set();
    if (
        privateSettings?.orgId !== orgId ||
        privateSettings?.locationId !== locationId
    ) {
        return [];
    }
    for (const handoff of (
        Array.isArray(privateSettings?.paymentHandoffs)
            ? privateSettings.paymentHandoffs
            : []
    )) {
        const provider = safeProvider(handoff?.provider);
        if (
            provider &&
            handoff?.enabled !== false &&
            (() => {
                try {
                    const url = new URL(String(handoff?.url || ''));
                    return url.protocol === 'https:' &&
                        Boolean(url.hostname) &&
                        !url.username &&
                        !url.password;
                } catch {
                    return false;
                }
            })()
        ) {
            providers.add(provider);
        }
    }
    return [...providers].sort();
}

function activeInvitations(invitations, orgId, now) {
    return invitations.filter((invitation) => {
        if (invitation?.orgId && invitation.orgId !== orgId) return false;
        if (invitation?.role === 'org_owner') return false;
        if (invitation?.status === 'accepted') return true;
        return invitation?.status === 'pending' &&
            timestampMillis(invitation.expiresAt) > now;
    }).length;
}

function verifiedChannels(integrations, orgId, locationIds) {
    const channels = new Set();
    for (const integration of integrations) {
        const integrationLocationId =
            integration?.locationId || integration?.restaurantId;
        const channel = String(integration?.channel || '').toLowerCase();
        if (
            !locationIds.has(integrationLocationId) ||
            (integration?.orgId && integration.orgId !== orgId) ||
            !CHANNELS.has(channel) ||
            integration?.status !== 'active' ||
            integration?.lastVerificationResult?.ok !== true ||
            !integration?.webhookSecretHash
        ) {
            continue;
        }
        channels.add(channel);
    }
    return [...channels].sort();
}

function successfulCanonicalOrders(orders, orgId, locationId) {
    return orders.filter((order) =>
        order?.orgId === orgId &&
        order?.locationId === locationId &&
        order?.source === 'dashboard' &&
        Number(order?.schemaVersion || 0) >= 1 &&
        SUCCESSFUL_ORDER_STATUSES.has(order?.status)
    ).length;
}

function readinessCheck(id, kind, complete, evidence) {
    return {
        id,
        kind,
        status: complete ? 'complete' : 'action_required',
        evidence,
    };
}

export function evaluateActivationReadiness({
    organization,
    location,
    catalog,
    profile,
    config,
    privateSettings,
    invitations = [],
    integrations = [],
    orders = [],
    now = Date.now(),
}) {
    const orgId = String(organization?.id || '');
    const locationId = String(location?.id || '');
    const organizationDefaults =
        Boolean(String(organization?.name || '').trim()) &&
        validLocale(organization?.defaultLocale) &&
        validCurrency(organization?.defaultCurrency) &&
        Boolean(String(organization?.homeRegion || '').trim());
    const locationDefaults =
        location?.orgId === orgId &&
        Boolean(String(location?.name || '').trim()) &&
        Boolean(String(location?.slug || '').trim()) &&
        validCountry(location?.country) &&
        validLocale(location?.locale) &&
        validCurrency(location?.currency) &&
        validTimezone(location?.timezone);
    const catalogMatchesTenant =
        catalog?.orgId === orgId &&
        catalog?.locationId === locationId;
    const itemCount = catalogMatchesTenant && Array.isArray(catalog?.items)
        ? catalog.items.length
        : 0;
    const availableItemCount = catalogMatchesTenant && Array.isArray(catalog?.items)
        ? catalog.items.filter((item) =>
            (item?.effective || item)?.available !== false
        ).length
        : 0;
    const { capabilities } = normalizeBusinessProfile(location, organization);
    const catalogReady = !capabilities.orders || (itemCount > 0 && availableItemCount > 0);
    const daysConfigured = configuredHours(location, profile);
    const fulfillmentMethods = configuredFulfillment(location, config, catalog);
    const contactMethods = configuredContactMethods(location, profile, config);
    const paymentHandoffProviders = configuredPaymentHandoffs(
        privateSettings,
        orgId,
        locationId
    );
    const invitationCount = activeInvitations(invitations, orgId, now);
    const locationIds = new Set([
        locationId,
        String(location?.legacyRestaurantId || ''),
    ].filter(Boolean));
    const channels = verifiedChannels(
        integrations,
        orgId,
        locationIds
    );
    const canonicalOrderCount = successfulCanonicalOrders(
        orders,
        orgId,
        locationId
    );

    const checks = [
        readinessCheck('catalog_items', 'blocker', catalogReady, {
            locationPublishState: String(location?.publishState || 'draft'),
            itemCount,
            availableItemCount,
        }),
        readinessCheck('business_hours', 'blocker', daysConfigured === 7, {
            daysConfigured,
        }),
        readinessCheck('fulfillment_methods', 'blocker', !capabilities.orders || fulfillmentMethods.length > 0, {
            methods: fulfillmentMethods,
        }),
        readinessCheck('contact_information', 'blocker', contactMethods.length > 0, {
            methods: contactMethods,
        }),
        readinessCheck('organization_defaults', 'recommendation', organizationDefaults, {
            locale: String(organization?.defaultLocale || ''),
            currency: String(organization?.defaultCurrency || ''),
            homeRegion: String(organization?.homeRegion || ''),
        }),
        readinessCheck('location_defaults', 'recommendation', locationDefaults, {
            country: String(location?.country || ''),
            locale: String(location?.locale || ''),
            currency: String(location?.currency || ''),
            timezone: String(location?.timezone || ''),
        }),
        readinessCheck(
            'payment_handoff',
            'recommendation',
            paymentHandoffProviders.length > 0,
            { providers: paymentHandoffProviders }
        ),
        readinessCheck('staff_invitation', 'recommendation', invitationCount > 0, {
            invitationCount,
        }),
        readinessCheck('channel_verification', 'recommendation', channels.length > 0, {
            channels,
        }),
        readinessCheck('canonical_test_order', 'recommendation', canonicalOrderCount > 0, {
            canonicalOrderCount,
        }),
    ];
    const completed = checks.filter((check) => check.status === 'complete').length;
    const blockerChecks = checks.filter((check) => check.kind === 'blocker');
    const publishBlockers = blockerChecks.filter(
        (check) => check.status !== 'complete'
    );
    const recommendations = checks.filter(
        (check) => check.kind === 'recommendation' &&
            check.status !== 'complete'
    );
    const organizationStatus = String(organization?.status || 'active');
    const canPublish = organizationStatus === 'active' &&
        publishBlockers.length === 0;

    return {
        organization: {
            id: orgId,
            name: String(organization?.name || ''),
            status: organizationStatus,
        },
        location: {
            id: locationId,
            name: String(location?.name || ''),
            slug: String(location?.slug || ''),
        },
        summary: {
            completed,
            total: checks.length,
            blockersCompleted: blockerChecks.length - publishBlockers.length,
            blockersTotal: blockerChecks.length,
            canPublish,
        },
        canPublish,
        publishBlockers,
        recommendations,
        checks,
    };
}

function documentData(snapshot) {
    return snapshot?.exists ? { id: snapshot.id, ...(snapshot.data() || {}) } : null;
}

function queryData(snapshot) {
    return (snapshot?.docs || []).map((doc) => ({
        id: doc.id,
        ...(doc.data() || {}),
    }));
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        const orgId = cleanIdentifier(routeParam(req, 'orgId'), 'orgId');
        const locationId = cleanIdentifier(
            routeParam(req, 'locationId'),
            'locationId'
        );
        const user = await authenticateVerifiedUser(req);
        const actor = await authorizeOrganization(user, orgId, {
            db,
            roles: MANAGEMENT_ROLES,
        });
        await enforceRateLimit({
            db,
            scope: 'activation_readiness',
            subject: `${actor.uid}:${orgId}:${locationId}`,
            limit: 60,
        });

        const [organizationSnapshot, locationSnapshot] = await Promise.all([
            db.collection('organizations').doc(orgId).get(),
            db.collection('locations').doc(locationId).get(),
        ]);
        if (
            !organizationSnapshot.exists ||
            !locationSnapshot.exists ||
            locationSnapshot.data()?.orgId !== orgId
        ) {
            throw new EnterpriseApiError(
                404,
                'location_not_found',
                'Location not found'
            );
        }

        const organization = documentData(organizationSnapshot);
        const location = documentData(locationSnapshot);
        const legacyRestaurantId = String(
            location.legacyRestaurantId || locationId
        );
        const [
            catalog,
            profileSnapshot,
            configSnapshot,
            privateSettingsSnapshot,
            invitationSnapshot,
            integrationByRestaurant,
            integrationByLocation,
            orderSnapshot,
        ] = await Promise.all([
            listCatalogWorkspace({ orgId, locationId }, { db }),
            db.collection('restaurantProfiles').doc(locationId).get(),
            db.collection('chatbotConfigs').doc(locationId).get(),
            db.collection('locationPrivateSettings').doc(locationId).get(),
            db.collection('organizations')
                .doc(orgId)
                .collection('invitations')
                .limit(100)
                .get(),
            db.collection('channelIntegrations')
                .where('restaurantId', '==', legacyRestaurantId)
                .limit(50)
                .get(),
            db.collection('channelIntegrations')
                .where('locationId', '==', locationId)
                .limit(50)
                .get(),
            db.collection('orders')
                .where('locationId', '==', locationId)
                .limit(100)
                .get(),
        ]);

        let profile = documentData(profileSnapshot);
        let config = documentData(configSnapshot);
        if (legacyRestaurantId !== locationId && (!profile || !config)) {
            const [legacyProfile, legacyConfig] = await Promise.all([
                profile
                    ? Promise.resolve(null)
                    : db.collection('restaurantProfiles')
                        .doc(legacyRestaurantId)
                        .get(),
                config
                    ? Promise.resolve(null)
                    : db.collection('chatbotConfigs')
                        .doc(legacyRestaurantId)
                        .get(),
            ]);
            profile ||= documentData(legacyProfile);
            config ||= documentData(legacyConfig);
        }

        const integrationsById = new Map(
            [
                ...queryData(integrationByRestaurant),
                ...queryData(integrationByLocation),
            ].map((integration) => [integration.id, integration])
        );
        const readiness = evaluateActivationReadiness({
            organization,
            location,
            catalog,
            profile,
            config,
            privateSettings: documentData(privateSettingsSnapshot),
            invitations: queryData(invitationSnapshot),
            integrations: [...integrationsById.values()],
            orders: queryData(orderSnapshot),
        });
        emitProductTelemetry('readiness_evaluated', { orgId, locationId }, {
            success: true,
            canPublish: readiness.canPublish,
            blockerCount: readiness.publishBlockers.length,
            recommendationCount: readiness.recommendations.length,
        });

        sendJson(res, 200, {
            ok: true,
            ...readiness,
            actorRole: actor.role,
            checkedAt: new Date().toISOString(),
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
