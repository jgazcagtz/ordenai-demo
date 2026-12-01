import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('trainer and agent menu tools consume the canonical scoped catalog', async () => {
  const [trainer, agentTools] = await Promise.all([
    read('src/components/WebsiteTrainer.tsx'),
    read('src/services/agentTools.ts'),
  ]);

  assert.match(trainer, /getCatalogWorkspace\(\{\s*orgId,\s*locationId,/);
  assert.match(trainer, /workspace\.items\.map\(\(item\) => item\.effective\)/);
  assert.match(trainer, /formatMinorCurrency\(\s*product\.priceMinor,\s*product\.currency/);
  assert.doesNotMatch(trainer, /getProducts\(|getCategories\(/);
  assert.doesNotMatch(trainer, /services\/products|services\/categories/);

  assert.match(agentTools, /const workspace = await getCatalogWorkspace\(scope\)/);
  assert.match(agentTools, /workspace\.items\.map\(\(\{ effective \}\)/);
  assert.match(agentTools, /priceMinor: effective\.priceMinor/);
  assert.match(agentTools, /formattedPrice: formatMinorCurrency/);
  assert.match(agentTools, /new Map<string, number>\(\)/);
  assert.doesNotMatch(agentTools, /from '\.\/products'|from '\.\/categories'/);
});

test('management agents are gated by the active organization membership role', async () => {
  const [agents, launcher, layout, dashboard] = await Promise.all([
    read('src/services/agents/index.ts'),
    read('src/components/AgentLauncher.tsx'),
    read('src/components/DashboardLayout.tsx'),
    read('src/pages/DashboardHome.tsx'),
  ]);

  assert.match(
    agents,
    /'org_owner',\s*'org_admin',\s*'location_manager',/,
  );
  assert.match(agents, /canAccessManagementAgents/);
  assert.match(launcher, /role: OrganizationRole \| null/);
  assert.match(launcher, /if \(!canAccessManagementAgents\(role\)\) return null/);
  assert.match(layout, /<AgentLauncher[\s\S]*?role=\{role\}/);
  assert.match(
    dashboard,
    /\{canAccessManagementAgents\(role\) && \([\s\S]*?<React\.Suspense[\s\S]*?<AgentWidget/,
  );
});

test('specials and expenses follow location timezone, locale, and currency', async () => {
  const [specials, dashboard, expenses, aiService] = await Promise.all([
    read('src/components/Dashboard/DailySpecialsWidget.tsx'),
    read('src/pages/DashboardHome.tsx'),
    read('src/pages/ExpensesPage.tsx'),
    read('src/services/aiService.ts'),
  ]);

  assert.match(
    specials,
    /new Intl\.DateTimeFormat\(locale \|\| 'en', \{[\s\S]*?weekday: 'long',[\s\S]*?timeZone/,
  );
  assert.match(
    specials,
    /formatMajorCurrency\(s\.originalPrice, currency, locale\)/,
  );
  assert.match(
    specials,
    /formatMajorCurrency\(s\.suggestedPrice, currency, locale\)/,
  );
  assert.match(dashboard, /currency=\{locationCurrency\}/);
  assert.match(dashboard, /locale=\{displayLocale\}/);
  assert.match(dashboard, /timeZone=\{locationTimeZone\}/);

  assert.match(
    expenses,
    /dateKeyInTimeZone\(new Date\(\), locationTimeZone\)/,
  );
  assert.match(expenses, /new Date\(Date\.UTC\(year, month, 0\)\)/);
  assert.match(expenses, /expense\.currency === currency/);
  assert.match(expenses, /expense\.currency !== currency/);
  assert.match(expenses, /step=\{currencyInputStep\(currency\)\}/);
  assert.match(
    expenses,
    /<ExpensesWorkspace key=\{`\$\{orgId\}:\$\{locationId\}`\} \/>/,
  );
  assert.match(aiService, /currency\?: string;\s*timeZone\?: string;/);
});
