import { FieldValue, getAdminDb } from '../../../../../_firebaseAdmin.js';
import {
    EnterpriseApiError, enforceRateLimit, handleEnterpriseError,
    prepareEnterpriseRequest, readJsonBody, requireEnterpriseActor, sendJson,
} from '../../../../../_enterpriseApi.js';
import { normalizeBusinessProfile } from '../../../../../../shared/businessProfiles.js';

export async function saveBusinessProfile(db, orgId, locationId, input, actor) {
    const profile = normalizeBusinessProfile(input);
    const locationRef = db.collection('locations').doc(locationId);
    const auditRef = db.collection('auditEvents').doc();
    return db.runTransaction(async (transaction) => {
        const locationSnapshot = await transaction.get(locationRef);
        const location = locationSnapshot.data() || {};
        if (!locationSnapshot.exists || location.orgId !== orgId) {
            throw new EnterpriseApiError(404, 'location_not_found', 'Location not found');
        }
        const publicRef = location.slug ? db.collection('publicCatalogs').doc(location.slug) : null;
        const publicSnapshot = publicRef ? await transaction.get(publicRef) : null;
        if (publicSnapshot?.exists && (publicSnapshot.data()?.orgId !== orgId || publicSnapshot.data()?.locationId !== locationId)) {
            throw new EnterpriseApiError(409, 'catalog_scope_conflict', 'Catalog scope is invalid');
        }
        const timestamp = FieldValue.serverTimestamp();
        transaction.update(locationRef, {
            businessType: profile.businessType,
            capabilityOverrides: input.capabilityOverrides || {},
            publishState: 'draft',
            updatedAt: timestamp,
        });
        if (publicSnapshot?.exists) transaction.update(publicRef, { published: false, updatedAt: timestamp });
        transaction.set(auditRef, {
            type: 'location.business_profile_updated', orgId, locationId,
            businessType: profile.businessType, actorUid: actor.uid,
            actorRole: actor.role, createdAt: timestamp, schemaVersion: 1,
        });
        return { ...profile, publishState: 'draft' };
    });
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['PUT'] });
    if (!prepared.ok) return;
    try {
        const db = getAdminDb();
        const segments = new URL(req.url || '/', 'https://ordenai.cloud').pathname.split('/');
        const orgId = req.query?.orgId || segments[segments.indexOf('organizations') + 1];
        const locationId = req.query?.locationId || segments[segments.indexOf('locations') + 1];
        const actor = await requireEnterpriseActor(req, { db, orgId, locationId, roles: ['org_owner', 'org_admin'] });
        await enforceRateLimit({ db, scope: 'business_profile_update', subject: `${actor.uid}:${orgId}:${locationId}`, limit: 10 });
        const input = await readJsonBody(req, { maxBytes: 8 * 1024 });
        const result = await saveBusinessProfile(db, orgId, locationId, input, actor);
        sendJson(res, 200, { ok: true, ...result, requestId: prepared.requestId });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
