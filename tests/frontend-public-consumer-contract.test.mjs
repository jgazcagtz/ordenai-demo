import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('public ordering client models reservation receipts and calls the canonical API', async () => {
  const service = await read('src/services/publicOrdering.ts');

  assert.match(service, /export interface PublicReservationCommand/);
  assert.match(service, /export interface PublicReservationReceipt/);
  assert.match(
    service,
    /fetch\('\/api\/v1\/public\/reservations',\s*\{[\s\S]*?method: 'POST'/,
  );
  assert.match(service, /'X-Idempotency-Key': idempotencyKey/);
  assert.match(service, /'X-Firebase-AppCheck'/);
  assert.match(service, /trackingToken: string \| null/);
});

test('order replay recovery reuses only a previously received opaque capability', async () => {
  const service = await read('src/services/publicOrdering.ts');
  const reconcileStart = service.indexOf(
    'export function reconcilePublicOrderReceipt',
  );
  const reconcileEnd = service.indexOf(
    'export async function fetchPublicCatalog',
    reconcileStart,
  );
  const reconcile = service.slice(reconcileStart, reconcileEnd);

  assert.ok(reconcileStart > 0 && reconcileEnd > reconcileStart);
  assert.match(service, /window\.sessionStorage/);
  assert.match(reconcile, /isOpaqueTrackingToken\(receipt\.trackingToken\)/);
  assert.match(reconcile, /stored\.orderId !== receipt\.orderId/);
  assert.match(reconcile, /trackingToken: stored\.trackingToken/);
  assert.match(reconcile, /trackingToken: null/);
  assert.doesNotMatch(reconcile, /randomUUID|Math\.random|randomBytes/);
  assert.match(
    service,
    /if \(!orderId\.trim\(\) \|\| !isOpaqueTrackingToken\(trackingToken\)\) return null/,
  );
});

test('public and authenticated agent reservations use canonical APIs without direct writers', async () => {
  const [chatbot, enterpriseApi, reservations] = await Promise.all([
    read('src/components/Chatbot.tsx'),
    read('src/services/enterpriseApi.ts'),
    read('src/services/reservations.ts'),
  ]);

  assert.match(chatbot, /createPublicOrder\(/);
  assert.match(chatbot, /createDashboardOrder\(/);
  assert.match(
    enterpriseApi,
    /export type AuthenticatedOrderContext = Pick<[\s\S]*?'orgId' \| 'locationId' \| 'catalogSlug' \| 'catalogRevision'/,
  );
  assert.match(
    chatbot,
    /authenticatedOrderContext\?: AuthenticatedOrderContext/,
  );
  assert.match(chatbot, /else if \(demoMode\) \{/);
  assert.doesNotMatch(
    chatbot,
    /addDoc\s*\(\s*collection\s*\(\s*db\s*,\s*['"]orders['"]/,
  );
  assert.doesNotMatch(chatbot, /serverTimestamp\(\)/);

  const reservationFlow = chatbot.slice(
    chatbot.indexOf("step === 'reservation_phone'"),
    chatbot.indexOf('// Order status is authorized', chatbot.indexOf("step === 'reservation_phone'")),
  );
  assert.match(
    reservationFlow,
    /publicOrderContext[\s\S]*?\? await createPublicReservation\(/,
  );
  assert.match(
    reservationFlow,
    /: await createDashboardReservation\(/,
  );
  assert.match(reservationFlow, /canonicalReservationContext/);
  assert.doesNotMatch(
    reservationFlow,
    /addReservation\(|notifyNewReservation\(|addDoc\(/,
  );
  assert.doesNotMatch(chatbot, /addReservation|notifyNewReservation/);
  assert.doesNotMatch(
    reservations,
    /export const addReservation/,
  );
});

test('owner preview receives a verified active location catalog context', async () => {
  const page = await read('src/pages/ChatbotPage.tsx');

  assert.match(page, /useRestaurantScope\(\)/);
  assert.match(page, /fetchPublicCatalog\(activeLocationSlug\)/);
  assert.match(page, /catalog\.orgId !== orgId/);
  assert.match(page, /catalog\.locationId !== locationId/);
  assert.match(
    page,
    /usablePublishedCatalog[\s\S]*?publishedCatalog\.orgId === orgId[\s\S]*?publishedCatalog\.locationId === locationId[\s\S]*?publishedCatalog\.slug === activeLocationSlug/,
  );
  assert.match(page, /<CanonicalStorefront[\s\S]*?catalog=\{usablePublishedCatalog\} counter/);
});

test('language and missing-menu initialization avoid synchronous effect state writes', async () => {
  const [chatbot, publicMenu] = await Promise.all([
    read('src/components/Chatbot.tsx'),
    read('src/pages/PublicMenu.tsx'),
  ]);

  assert.doesNotMatch(chatbot, /languageInitializedRef/);
  assert.match(chatbot, /void i18n\.loadLanguages\(currentLanguage\)/);
  assert.match(chatbot, /i18n\.getFixedT\(translationLanguage\)/);
  assert.doesNotMatch(chatbot, /i18n\.changeLanguage\(currentLanguage\)/);
  assert.doesNotMatch(
    publicMenu,
    /if \(!id\) \{[\s\S]*?setError\([\s\S]*?setLoading\(/,
  );
  assert.match(publicMenu, /const missingIdError = !id/);
});
