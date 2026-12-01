import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('enterprise client exposes authenticated organization location methods', async () => {
  const service = await read('src/services/enterpriseApi.ts');

  assert.match(service, /export interface CreateOrganizationLocationInput/);
  assert.match(service, /taxMode: Location\['taxMode'\]/);
  assert.match(service, /taxRateBps: number/);
  assert.match(
    service,
    /export async function listLocations\(orgId: string\)[\s\S]*?\/api\/v1\/organizations\/\$\{encodeURIComponent\(orgId\)\}\/locations/,
  );
  assert.match(
    service,
    /export async function createLocation\([\s\S]*?method: 'POST'/,
  );
});

test('location administration is responsive, validated, and management-only', async () => {
  const [page, routes, navigation] = await Promise.all([
    read('src/pages/LocationsPage.tsx'),
    read('src/pages/OwnerDashboard.tsx'),
    read('src/components/DashboardLayout.tsx'),
  ]);

  assert.match(routes, /lazy\(\(\) => import\('\.\/LocationsPage'\)\)/);
  assert.match(
    routes,
    /path="locations" element=\{gated\(MANAGEMENT, <LocationsPage \/>\)\}/,
  );
  assert.match(
    navigation,
    /id: 'locations'[\s\S]*?path: '\/owner\/locations'[\s\S]*?allowedRoles: management/,
  );
  assert.match(page, /listLocations\(orgId\)/);
  assert.match(page, /createLocation\(orgId, input\)/);
  assert.match(page, /await refresh\(\)/);
  assert.match(page, /new Intl\.DateTimeFormat\('en', \{ timeZone: timezone \}\)/);
  assert.match(page, /Intl\.getCanonicalLocales\(locale\)/);
  assert.match(page, /taxRateBps: taxMode === 'none' \? 0/);
  assert.match(page, /Publishing default/);
  assert.match(page, /Draft/);
  assert.match(page, /sm:grid-cols-2/);
  assert.match(page, /min-h-11/);
  assert.match(page, /<h1/);
});

test('chain benchmarking uses permitted locations and never combines currencies', async () => {
  const [page, component, aiService] = await Promise.all([
    read('src/pages/ChainBenchmarkingPage.tsx'),
    read('src/components/Dashboard/ChainBenchmarking.tsx'),
    read('src/services/aiService.ts'),
  ]);

  assert.match(page, /useOrganization/);
  assert.match(page, /permittedLocations/);
  assert.doesNotMatch(page, /useAuth|user\.uid/);
  assert.match(page, /where\('orgId', '==', orgId\)/);
  assert.match(page, /where\('locationId', '==', location\.id\)/);
  assert.match(page, /where\('restaurantId', '==', location\.id\)/);
  assert.match(page, /EXCLUDED_ORDER_STATUSES = new Set\(\['cancelled', 'rejected'\]\)/);
  assert.match(page, /!EXCLUDED_ORDER_STATUSES\.has\(status\)/);
  assert.match(page, /const currencyGroups = new Map<string, LocationBenchmark\[\]>\(\)/);
  assert.match(page, /does not calculate a cross-currency total/);
  assert.match(page, /sortedCurrencyGroups\.map/);
  assert.match(page, /entries\.length >= 2/);
  assert.match(page, /new Intl\.NumberFormat\(i18n\.language/);
  assert.match(component, /currency: string/);
  assert.match(aiService, /currency: string/);
  assert.doesNotMatch(page, /totalChainRevenue|combinedRevenue|convertedRevenue/);
});

test('owner operational surfaces use location money and calendar semantics', async () => {
  const [orders, dashboard, customers, reservations, dateTime] = await Promise.all([
    read('src/pages/OrdersPage.tsx'),
    read('src/pages/DashboardHome.tsx'),
    read('src/pages/CustomersPage.tsx'),
    read('src/pages/ReservationsPage.tsx'),
    read('src/utils/dateTime.ts'),
  ]);

  for (const source of [orders, dashboard, customers]) {
    assert.match(source, /activeLocation\?\.currency/);
    assert.match(source, /formatMinorCurrency/);
    assert.match(source, /resolveMinorAmount/);
  }
  assert.match(orders, /order\.totalMinor/);
  assert.match(orders, /item\.lineTotalMinor/);
  assert.match(orders, /formatDateTimeInTimeZone/);
  assert.match(orders, /EXCLUDED_REVENUE_STATUSES/);
  assert.match(dashboard, /revenueMinor/);
  assert.match(dashboard, /dateKeyInTimeZone/);
  assert.match(dashboard, /shiftDateKey/);
  assert.match(dashboard, /EXCLUDED_REVENUE_STATUSES/);
  assert.doesNotMatch(dashboard, /\.setHours\(0/);
  assert.match(customers, /customer\.totalSpentMinor/);
  assert.match(customers, /avgSpentMinor/);
  assert.match(dateTime, /timeZone/);
  assert.match(reservations, /date: todayStr/);
  assert.doesNotMatch(
    reservations,
    /date: new Date\(\)\.toISOString\(\)/,
  );
});

test('customer data and legacy Telegram controls are not exposed to operations roles', async () => {
  const [dashboard, routes, navigation, settings, agentPage] =
    await Promise.all([
      read('src/pages/DashboardHome.tsx'),
      read('src/pages/OwnerDashboard.tsx'),
      read('src/components/DashboardLayout.tsx'),
      read('src/pages/SettingsPage.tsx'),
      read('src/pages/ChatbotPage.tsx'),
    ]);

  assert.match(dashboard, /canViewCustomerData/);
  assert.match(
    dashboard,
    /role === 'org_owner'[\s\S]*?role === 'org_admin'[\s\S]*?role === 'location_manager'/,
  );
  assert.match(
    routes,
    /path="customers" element=\{gated\(MENU_MANAGERS, <CustomersPage \/>\)\}/,
  );
  assert.match(
    navigation,
    /id: 'customers'[\s\S]*?allowedRoles: menuManagers/,
  );
  assert.doesNotMatch(settings, /telegramService|Bot Token|Save Telegram Settings/);
  assert.match(settings, /\/owner\/agent\?tab=channels/);
  assert.doesNotMatch(settings, /showLegacyTelegramSettings|telegramConfigs/);
  await assert.rejects(read('src/services/notifications.ts'), { code: 'ENOENT' });
  await assert.rejects(read('src/services/telegramService.ts'), { code: 'ENOENT' });
  assert.match(agentPage, /useSearchParams/);
  assert.match(agentPage, /requestedTab/);
});
