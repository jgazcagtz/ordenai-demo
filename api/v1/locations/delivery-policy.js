import { FieldValue, getAdminDb } from '../../_firebaseAdmin.js';
import { handleEnterpriseError, prepareEnterpriseRequest, readJsonBody, requireEnterpriseActor, sendJson, enforceRateLimit } from '../../_enterpriseApi.js';
import { normalizeDeliveryPolicy, commerceError } from '../../_commercePrimitives.js';
import { assertLocationCapability } from '../../../shared/businessProfiles.js';
import { fulfillmentWindowFitsHours } from '../../../shared/fulfillmentWindows.js';
import { normalizeBusinessHours } from '../../_locationAvailability.js';

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET', 'PUT'] });
    if (!prepared.ok) return;
    try {
        const db = getAdminDb();
        const params = new URL(req.url || '/', 'https://ordenai.cloud').searchParams;
        const body = req.method === 'PUT' ? await readJsonBody(req, { maxBytes: 32 * 1024 }) : {};
        const orgId = body.orgId || req.query?.orgId || params.get('orgId');
        const locationId = body.locationId || req.query?.locationId || params.get('locationId');
        const actor = await requireEnterpriseActor(req, { db, orgId, locationId, capability: 'orders', roles: ['org_owner', 'org_admin', 'location_manager'] });
        await enforceRateLimit({ db, scope: 'delivery_policy', subject: `${actor.uid}:${locationId}`, limit: 60 });
        const ref = db.collection('locations').doc(locationId);
        const locationSnapshot = await ref.get();
        const location = locationSnapshot.data() || {};
        if (!locationSnapshot.exists || location.orgId !== orgId) commerceError('location_not_found', 'Location not found', 404);
        if (req.method === 'GET') {
            sendJson(res, 200, { ok: true, policy: normalizeDeliveryPolicy(location.deliveryPolicy), requestId: prepared.requestId });
            return;
        }
        const organization = (await db.collection('organizations').doc(orgId).get()).data() || {};
        assertLocationCapability(location, 'orders', organization);
        const policy = normalizeDeliveryPolicy(body.policy);
        await db.runTransaction(async transaction => {
            const [currentSnapshot, organizationSnapshot] = await Promise.all([transaction.get(ref), transaction.get(db.collection('organizations').doc(orgId))]);
            const current = currentSnapshot.data() || {};
            if (!currentSnapshot.exists || current.orgId !== orgId || !organizationSnapshot.exists) commerceError('location_not_found', 'Location not found', 404);
            const profile = assertLocationCapability(current, 'orders', organizationSnapshot.data());
            const hours = normalizeBusinessHours(current.businessHours);
            for (const type of ['pickup', 'delivery']) {
                if (!profile.capabilities[type]) continue;
                for (const window of policy.fulfillmentWindows[type].windows) {
                    if (!hours.valid || hours.configuredDays.size !== 7 || window.daysOfWeek.some(day => !fulfillmentWindowFitsHours(window, day, hours.hours))) commerceError('fulfillment_window_outside_hours', 'Each fulfillment window must fit within the location opening hours');
                }
            }
            const timestamp = FieldValue.serverTimestamp();
            transaction.update(ref, { deliveryPolicy: policy, updatedAt: timestamp });
            transaction.set(db.collection('auditEvents').doc(), { orgId, locationId, type: 'location.delivery_policy_updated', actorUid: actor.uid, createdAt: timestamp });
        });
        sendJson(res, 200, { ok: true, policy, requestId: prepared.requestId });
    } catch (error) { handleEnterpriseError(res, error, prepared.requestId); }
}
