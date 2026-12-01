import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { evaluateActivationReadiness } from '../api/v1/organizations/[orgId]/locations/[locationId]/readiness.js';

const read = (file) =>
  readFile(new URL(`../${file}`, import.meta.url), 'utf8');

function completeFixture(overrides = {}) {
  return {
    organization: {
      id: 'org-1',
      name: 'Global Kitchen',
      status: 'active',
      homeRegion: 'nam5',
      defaultLocale: 'en',
      defaultCurrency: 'USD',
    },
    location: {
      id: 'loc-1',
      orgId: 'org-1',
      name: 'Centro',
      slug: 'global-kitchen-centro',
      country: 'MX',
      locale: 'es',
      currency: 'MXN',
      timezone: 'America/Mexico_City',
      publishState: 'published',
    },
    catalog: {
      orgId: 'org-1',
      locationId: 'loc-1',
      published: true,
      revision: 'catalog-v1',
      items: [{ id: 'taco-1' }],
      paymentHandoffs: [{
        provider: 'paypal',
        enabled: true,
      }],
    },
    profile: {
      phone: '+52 55 5555 5555',
      businessHours: {
        monday: '09:00 - 18:00',
        tuesday: '09:00 - 18:00',
        wednesday: '09:00 - 18:00',
        thursday: '09:00 - 18:00',
        friday: '09:00 - 20:00',
        saturday: '10:00 - 20:00',
        sunday: 'Closed',
      },
    },
    config: {
      orderTypes: {
        dineIn: true,
        pickup: true,
        delivery: false,
      },
    },
    privateSettings: {
      orgId: 'org-1',
      locationId: 'loc-1',
      paymentHandoffs: [{
        provider: 'paypal',
        enabled: true,
        url: 'https://payments.example/restaurant',
      }],
    },
    invitations: [{
      orgId: 'org-1',
      role: 'cashier',
      status: 'pending',
      expiresAt: new Date(Date.now() + 60_000),
    }],
    integrations: [{
      orgId: 'org-1',
      locationId: 'loc-1',
      channel: 'whatsapp',
      status: 'active',
      webhookSecretHash: 'hash',
      lastVerificationResult: { ok: true },
    }],
    orders: [{
      orgId: 'org-1',
      locationId: 'loc-1',
      source: 'dashboard',
      schemaVersion: 1,
      status: 'pending',
      customer: { phone: 'should-never-be-returned' },
    }],
    ...overrides,
  };
}

test('publishing essentials pass while optional recommendations remain separate and privacy-safe', () => {
  const result = evaluateActivationReadiness(completeFixture());

  assert.equal(result.summary.completed, 10);
  assert.equal(result.summary.total, 10);
  assert.equal(result.summary.blockersCompleted, 4);
  assert.equal(result.summary.blockersTotal, 4);
  assert.equal(result.canPublish, true);
  assert.deepEqual(result.publishBlockers, []);
  assert.deepEqual(result.recommendations, []);
  assert.equal(
    result.checks.find((check) => check.id === 'payment_handoff')?.status,
    'complete',
  );
  assert.deepEqual(
    result.checks.find((check) => check.id === 'payment_handoff')?.evidence,
    { providers: ['paypal'] },
  );

  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /payments\.example|should-never-be-returned/);
  assert.doesNotMatch(serialized, /webhookSecretHash|customer|token/i);
});

test('optional integrations never block an otherwise complete location', () => {
  const result = evaluateActivationReadiness(completeFixture({
    privateSettings: {},
    invitations: [],
    integrations: [],
    orders: [],
  }));

  assert.equal(result.canPublish, true);
  assert.equal(result.publishBlockers.length, 0);
  assert.deepEqual(
    result.recommendations.map((check) => check.id).sort(),
    ['canonical_test_order', 'channel_verification', 'payment_handoff', 'staff_invitation'],
  );
});

test('cross-tenant, expired, unverified, and non-canonical evidence fails closed', () => {
  const fixture = completeFixture({
    catalog: {
      orgId: 'other-org',
      locationId: 'loc-1',
      published: true,
      revision: 'forged',
      items: [{ id: 'forged' }],
      paymentHandoffs: [{ provider: 'paypal', enabled: true }],
    },
    privateSettings: {
      orgId: 'org-1',
      locationId: 'loc-1',
      paymentHandoffs: [{
        provider: 'paypal',
        enabled: true,
        url: 'http://insecure.example',
      }],
    },
    invitations: [{
      orgId: 'org-1',
      role: 'cashier',
      status: 'pending',
      expiresAt: new Date(Date.now() - 60_000),
    }],
    integrations: [{
      orgId: 'other-org',
      locationId: 'loc-1',
      channel: 'whatsapp',
      status: 'active',
      webhookSecretHash: 'hash',
      lastVerificationResult: { ok: true },
    }],
    orders: [{
      orgId: 'org-1',
      locationId: 'loc-1',
      source: 'web',
      schemaVersion: 1,
      status: 'completed',
    }],
  });
  const result = evaluateActivationReadiness(fixture);
  const status = Object.fromEntries(
    result.checks.map((check) => [check.id, check.status]),
  );

  assert.equal(status.catalog_items, 'action_required');
  assert.equal(status.payment_handoff, 'action_required');
  assert.equal(status.staff_invitation, 'action_required');
  assert.equal(status.channel_verification, 'action_required');
  assert.equal(status.canonical_test_order, 'action_required');
  assert.equal(result.canPublish, false);
});

test('location defaults and hours require structured values', () => {
  const result = evaluateActivationReadiness(completeFixture({
    location: {
      ...completeFixture().location,
      country: 'Mexico',
    },
    profile: {
      businessHours: {
        monday: 'whenever',
        tuesday: '09:00 - 18:00',
        wednesday: '09:00 - 18:00',
        thursday: '09:00 - 18:00',
        friday: '09:00 - 18:00',
        saturday: '10:00 - 20:00',
        sunday: 'Closed',
      },
    },
  }));
  const status = Object.fromEntries(
    result.checks.map((check) => [check.id, check.status]),
  );

  assert.equal(status.location_defaults, 'action_required');
  assert.equal(status.business_hours, 'action_required');
  assert.equal(
    result.checks.find((check) => check.id === 'business_hours')
      ?.evidence.daysConfigured,
    6,
  );
});

test('a public payment label cannot replace an authoritative HTTPS handoff', () => {
  const result = evaluateActivationReadiness(completeFixture({
    privateSettings: {},
    config: {
      ...completeFixture().config,
      paymentMethods: {
        paypal: {
          enabled: true,
          link: 'https://forged-public-config.example/pay',
        },
      },
    },
  }));
  const payment = result.checks.find(
    (check) => check.id === 'payment_handoff',
  );

  assert.equal(payment?.status, 'action_required');
  assert.deepEqual(payment?.evidence, { providers: [] });
});

test('readiness endpoint and UI are scoped, role-aware, accessible, and honest', async () => {
  const [endpoint, client, page, routes, navigation] = await Promise.all([
    read('api/v1/organizations/[orgId]/locations/[locationId]/readiness.js'),
    read('src/services/enterpriseApi.ts'),
    read('src/pages/ActivationPage.tsx'),
    read('src/pages/OwnerDashboard.tsx'),
    read('src/components/DashboardLayout.tsx'),
  ]);

  assert.match(endpoint, /prepareEnterpriseRequest\(req, res, \{ methods: \['GET'\] \}\)/);
  assert.match(endpoint, /authenticateVerifiedUser\(req\)/);
  assert.match(endpoint, /roles: MANAGEMENT_ROLES/);
  assert.match(endpoint, /locationSnapshot\.data\(\)\?\.orgId !== orgId/);
  assert.match(endpoint, /scope: 'activation_readiness'/);
  assert.match(endpoint, /where\('locationId', '==', locationId\)/);
  assert.match(endpoint, /limit\(100\)/);

  assert.match(client, /export async function getActivationReadiness/);
  assert.match(
    client,
    /\/locations\/\$\{encodeURIComponent\(locationId\)\}\/readiness/,
  );
  assert.doesNotMatch(page, /firebase|firestore|collection\(|getDoc\(/);
  assert.match(page, /Opening the link is not payment confirmation/);
  assert.match(page, /never block a restaurant/);
  assert.match(page, /<progress/);
  assert.match(page, /aria-live="polite"/);
  assert.match(page, /min-h-11/);
  assert.doesNotMatch(page, /Pending pilot approval/);

  assert.match(routes, /const ActivationPage = lazy/);
  assert.match(
    routes,
    /path="activation" element=\{gated\(MANAGEMENT, <ActivationPage \/>\)\}/,
  );
  assert.match(
    navigation,
    /path: '\/owner\/activation', allowedRoles: management/,
  );
});
