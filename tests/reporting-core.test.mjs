import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    buildDailyAggregateDocuments,
    localDateForInstant,
    utcInstantForLocalMidnight,
    rebuildDailyAggregates,
    readDailyReports,
} from '../api/_reportingCore.js';
import { CommerceDb } from './helpers/commerce-db.mjs';
import { __test__ as cronTest } from '../api/cron-daily-reports.js';

const scope = {
    orgId: 'org-a',
    locationId: 'loc-a',
    timezone: 'America/Mexico_City',
    currency: 'MXN',
    startDate: '2026-07-25',
    endDate: '2026-07-26',
};

test('daily reports respect local calendar boundaries including DST', () => {
    assert.equal(
        localDateForInstant('2026-07-26T05:30:00.000Z', 'America/Mexico_City'),
        '2026-07-25'
    );
    assert.equal(
        utcInstantForLocalMidnight('2026-03-08', 'America/New_York').toISOString(),
        '2026-03-08T05:00:00.000Z'
    );
    assert.equal(
        utcInstantForLocalMidnight('2026-03-09', 'America/New_York').toISOString(),
        '2026-03-09T04:00:00.000Z'
    );
});

test('aggregates exclude terminal failures and keep currencies separated', () => {
    const documents = buildDailyAggregateDocuments({
        ...scope,
        orders: [
            {
                orgId: 'org-a',
                locationId: 'loc-a',
                createdAt: new Date('2026-07-26T06:30:00.000Z'),
                status: 'completed',
                currency: 'MXN',
                source: 'web',
                totalMinor: 12_500,
                items: [{
                    productId: 'taco',
                    name: 'Taco',
                    quantity: 2,
                    lineTotalMinor: 12_500,
                }],
            },
            {
                orgId: 'org-a',
                locationId: 'loc-a',
                createdAt: new Date('2026-07-26T07:00:00.000Z'),
                status: 'cancelled',
                currency: 'MXN',
                source: 'telegram',
                totalMinor: 99_999,
            },
            {
                orgId: 'org-a',
                locationId: 'loc-a',
                createdAt: new Date('2026-07-26T08:00:00.000Z'),
        status: 'completed',
                currency: 'USD',
                source: 'whatsapp',
                totalMinor: 900,
            },
            {
                orgId: 'org-b',
                locationId: 'loc-a',
                createdAt: new Date('2026-07-26T08:00:00.000Z'),
                status: 'completed',
                currency: 'MXN',
                totalMinor: 77_700,
            },
        ],
        expenses: [
            {
                orgId: 'org-a',
                locationId: 'loc-a',
                date: '2026-07-26',
                currency: 'MXN',
                amountMinor: 2_500,
            },
            {
                orgId: 'org-a',
                locationId: 'loc-a',
                date: '2026-07-26',
                currency: 'USD',
                amountMinor: 200,
            },
            {
                orgId: 'org-a',
                locationId: 'loc-a',
                date: '2026-07-26',
                currency: 'MXN',
                amountMinor: 99_999,
                status: 'voided',
                voided: true,
            },
            {
                orgId: 'org-a',
                locationId: 'loc-a',
                restaurantId: 'attacker-user',
                date: '2026-07-26',
                currency: 'MXN',
                amountMinor: 88_888,
            },
        ],
    });
    assert.equal(documents.length, 2);
    const mxn = documents.find((document) => document.currency === 'MXN');
    const usd = documents.find((document) => document.currency === 'USD');
    assert.deepEqual(
        {
            revenueMinor: mxn.revenueMinor,
            expensesMinor: mxn.expensesMinor,
            profitMinor: mxn.profitMinor,
            orderCount: mxn.orderCount,
            channel: mxn.channels[0],
            product: mxn.products[0],
        },
        {
            revenueMinor: 12_500,
            expensesMinor: 2_500,
            profitMinor: 10_000,
            orderCount: 1,
            channel: { channel: 'web', orderCount: 1, revenueMinor: 12_500 },
            product: {
                productId: 'taco',
                name: 'Taco',
                quantity: 2,
                revenueMinor: 12_500,
            },
        }
    );
    assert.equal(usd.revenueMinor, 900);
    assert.equal(usd.expensesMinor, 200);
    assert.equal(usd.profitMinor, 700);
});

test('materialized report documents are deterministic and idempotent', () => {
    const input = {
        ...scope,
        orders: [{
            orgId: 'org-a',
            locationId: 'loc-a',
            createdAt: new Date('2026-07-26T09:00:00.000Z'),
            status: 'ready',
            currency: 'MXN',
            source: 'dashboard',
            totalMinor: 1_000,
        }],
    };
    assert.deepEqual(
        buildDailyAggregateDocuments(input),
        buildDailyAggregateDocuments(input)
    );
});

test('report routes are bearer-authenticated and role scoped', async () => {
    const route = await readFile(
        new URL('../api/v1/reports/daily.js', import.meta.url),
        'utf8'
    );
    assert.match(route, /requireEnterpriseActor/);
    assert.match(route, /'analyst'/);
    assert.match(route, /REBUILD_ROLES/);
    assert.match(route, /EnterpriseApiError/);
});

test('daily report cron requires a timing-safe bearer secret', () => {
    const previous = process.env.CRON_SECRET;
    process.env.CRON_SECRET = 'cron-secret-value';
    try {
        assert.equal(cronTest.authorizeCron({
            headers: { authorization: 'Bearer cron-secret-value' },
        }), true);
        assert.equal(cronTest.authorizeCron({
            headers: { authorization: 'Bearer wrong' },
        }), false);
        assert.equal(cronTest.previousLocalDate('2026-03-01'), '2026-02-28');
    } finally {
        if (previous === undefined) delete process.env.CRON_SECRET;
        else process.env.CRON_SECRET = previous;
    }
});

test('reports separate tax, original COGS, purchases, credits and cash without double counting refunds', () => {
    const rows = buildDailyAggregateDocuments({ ...scope,
        orders: [{ ...scope, status: 'completed', createdAt: new Date('2026-07-24T18:00Z'), completedAt: new Date('2026-07-26T18:00Z'), totalMinor: 11600, taxMinor: 1600, totalCostMinor: 3000, costCoverage: 'complete', items: [{ productId: 'apples', name: 'Apples', quantity: 0.5, quantityScaled: 500, quantityScale: 1000, saleUnit: 'kg', lineTotalMinor: 11600 }] },
            { ...scope, status: 'delivered', createdAt: new Date('2026-07-26T18:00Z'), totalMinor: 1000, taxMinor: 0 }],
        expenses: [{ ...scope, date: '2026-07-26', category: 'ingredients', amountMinor: 5000 }, { ...scope, date: '2026-07-26', category: 'rent', amountMinor: 700 }],
        ledger: [{ ...scope, createdAt: new Date('2026-07-26T19:00Z'), collectionMinor: 11600 }, { ...scope, createdAt: new Date('2026-07-26T20:00Z'), creditNoteMinor: 2320, creditNoteTaxMinor: 320, refundMinor: 2320, refundedTaxMinor: 320, restoredCostMinor: 600 }, { ...scope, orgId: 'other-org', createdAt: new Date('2026-07-26T20:00Z'), collectionMinor: 99999 }],
    });
    assert.equal(rows.length, 1);
    const report = rows[0];
    assert.equal(report.grossSalesMinor, 12600);
    assert.equal(report.salesTaxMinor, 1600);
    assert.equal(report.netSalesMinor, 9000);
    assert.equal(report.netCostOfGoodsMinor, 2400);
    assert.equal(report.grossMarginMinor, 6600);
    assert.equal(report.operatingExpensesMinor, 700);
    assert.equal(report.inventoryPurchasesMinor, 5000);
    assert.equal(report.operatingResultMinor, 5900);
    assert.equal(report.netCollectionsMinor, 9280);
    assert.equal(report.costUnknownOrderCount, 1);
    assert.equal(report.legacyDateOrderCount, 1);
    assert.equal(report.products[0].quantity, 0.5);
    assert.equal(report.products[0].saleUnit, 'kg');
});

test('rebuild deduplicates overnight completion sources, preserves later refund dates, and reads current credit balances', async () => {
    const db = new CommerceDb();
    db.write('locations/loc-a', { orgId: 'org-a', timezone: scope.timezone, currency: scope.currency });
    db.write('orders/overnight', { ...scope, createdAt: new Date('2026-07-24T18:00Z'), completedAt: new Date('2026-07-25T18:00Z'), deliveredAt: new Date('2026-07-25T18:00Z'), status: 'completed', totalMinor: 11600, taxMinor: 1600, totalCostMinor: 4000, costCoverage: 'complete' });
    db.write('retailLedger/credit', { ...scope, createdAt: new Date('2026-07-26T18:00Z'), creditNoteMinor: 1160, creditNoteTaxMinor: 160, refundMinor: 0, restoredCostMinor: 400 });
    db.write('retailOrderAccounts/balance', { ...scope, customerId: 'customer-1', balanceMinor: 10440 });
    db.write('retailOrderAccounts/other', { ...scope, locationId: 'other-location', balanceMinor: 99999 });
    const result = await rebuildDailyAggregates(scope, { db });
    assert.equal(result.sourceOrders, 1);
    let report = await readDailyReports(scope, { db, now: new Date('2026-07-27T18:00Z') });
    assert.equal(report.currencies[0].orderCount, 1);
    assert.equal(report.currencies[0].netSalesMinor, 9000);
    assert.equal(report.currencies[0].netCostOfGoodsMinor, 3600);
    assert.equal(report.currencies[0].days[0].grossSalesMinor, 11600);
    assert.equal(report.currencies[0].days[1].netSalesMinor, -1000);
    assert.equal(report.currencies[0].outstandingMinor, 10440);
    assert.equal(report.currencies[0].creditOutstandingMinor, 10440);
    assert.equal(report.outstandingAsOf, '2026-07-27T18:00:00.000Z');
    db.write('retailOrderAccounts/balance', { ...scope, customerId: 'customer-1', balanceMinor: 9440 });
    report = await readDailyReports(scope, { db });
    assert.equal(report.currencies[0].outstandingMinor, 9440);
    const previous = db.rows('dailyReportAggregates').map(row => row.data);
    await rebuildDailyAggregates(scope, { db, now: previous[0].rebuiltAt });
    assert.deepEqual(db.rows('dailyReportAggregates').map(row => row.data), previous);
});

test('old materialized reports explicitly require rebuilding instead of claiming complete cost data', async () => {
    const db = new CommerceDb();
    db.write('locations/loc-a', { orgId: 'org-a', timezone: scope.timezone, currency: scope.currency });
    db.write('dailyReportAggregates/old', { ...scope, localDate: '2026-07-25', schemaVersion: 1, revenueMinor: 5000, orderCount: 2 });
    const report = await readDailyReports(scope, { db });
    assert.equal(report.currencies[0].needsRebuild, true);
    assert.equal(report.currencies[0].revenueMinor, 5000);
});
