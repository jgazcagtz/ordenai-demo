import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeBusinessProfile, assertLocationCapability } from '../shared/businessProfiles.js';
import { saveBusinessProfile } from '../api/v1/organizations/[orgId]/locations/[locationId]/business-profile.js';
import { CommerceDb } from './helpers/commerce-db.mjs';

test('legacy businesses retain restaurant operations and retail capabilities are derived', () => {
    assert.equal(normalizeBusinessProfile().capabilities.kitchen, true);
    const packaged = normalizeBusinessProfile({ businessType: 'retail_packaged', capabilities: { kitchen: true } });
    assert.equal(packaged.capabilities.kitchen, false);
    assert.equal(packaged.capabilities.retailPayments, true);
    assert.equal(packaged.capabilities.weightedProducts, false);
    assert.equal(normalizeBusinessProfile({ businessType: 'retail_weighted' }).capabilities.weightedProducts, true);
    assert.equal(normalizeBusinessProfile({}, { businessType: 'florist' }).businessType, 'florist');
});

test('business profiles reject unsupported privilege-like capabilities and preserve opt-outs', () => {
    assert.throws(() => normalizeBusinessProfile({ businessType: 'retail_packaged', capabilityOverrides: { kitchen: true } }), error => error.code === 'invalid_business_profile');
    assert.throws(() => normalizeBusinessProfile({ capabilityOverrides: { platformAdmin: true } }), error => error.code === 'invalid_business_profile');
    assert.throws(() => normalizeBusinessProfile({ businessType: 'arbitrary' }), error => error.code === 'invalid_business_profile');
    assert.equal(normalizeBusinessProfile({ capabilityOverrides: { delivery: false } }).capabilities.delivery, false);
    assert.throws(() => assertLocationCapability({ businessType: 'services' }, 'orders'), error => error.statusCode === 403 && error.code === 'business_capability_disabled');
    assert.equal(assertLocationCapability({ businessType: 'services' }, 'serviceRequests').capabilities.serviceRequests, true);
});

test('changing a scoped business profile pauses its public catalog atomically', async () => {
    const db = new CommerceDb();
    db.write('locations/shop', { orgId: 'org', slug: 'shop', businessType: 'restaurant', publishState: 'published' });
    db.write('publicCatalogs/shop', { orgId: 'org', locationId: 'shop', published: true });
    await saveBusinessProfile(db, 'org', 'shop', { businessType: 'retail_packaged' }, { uid: 'owner', role: 'org_owner' });
    assert.equal(db.read('locations/shop').businessType, 'retail_packaged');
    assert.equal(db.read('locations/shop').publishState, 'draft');
    assert.equal(db.read('publicCatalogs/shop').published, false);
    assert.equal(db.rows('auditEvents').length, 1);
    await assert.rejects(saveBusinessProfile(db, 'other-org', 'shop', { businessType: 'services' }, { uid: 'other-owner', role: 'org_owner' }), error => error.code === 'location_not_found');
    assert.equal(db.read('locations/shop').businessType, 'retail_packaged');
});
