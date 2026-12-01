import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    currencyFractionDigits,
    formatMinorCurrency,
    majorToMinorUnits,
    minorToMajorUnits,
    minorUnitsToDecimalString,
} from '../api/_currency.js';
import { __test__ as orderCore, sanitizePublicCatalog } from '../api/_orderCore.js';
import { __test__ as catalogCore } from '../api/_catalogCore.js';
import { buildDailyAggregateDocuments } from '../api/_reportingCore.js';
import { __test__ as crmCore } from '../api/_crmCore.js';

const TEST_BUSINESS_HOURS = {
    sunday: [{ start: '00:00', end: '23:59' }],
    monday: [{ start: '00:00', end: '23:59' }],
    tuesday: [{ start: '00:00', end: '23:59' }],
    wednesday: [{ start: '00:00', end: '23:59' }],
    thursday: [{ start: '00:00', end: '23:59' }],
    friday: [{ start: '00:00', end: '23:59' }],
    saturday: [{ start: '00:00', end: '23:59' }],
};

test('currency exponents cover zero, two, and three decimal currencies', () => {
    assert.equal(currencyFractionDigits('USD'), 2);
    assert.equal(currencyFractionDigits('JPY'), 0);
    assert.equal(currencyFractionDigits('KRW'), 0);
    assert.equal(currencyFractionDigits('KWD'), 3);
    assert.equal(currencyFractionDigits('BHD'), 3);
    if (typeof Intl.supportedValuesOf === 'function') {
        assert.throws(() => currencyFractionDigits('ZZZ'), /not supported/);
    }
});

test('major-to-minor conversion rounds decimal input deterministically', () => {
    assert.equal(majorToMinorUnits('1.005', 'USD'), 101);
    assert.equal(majorToMinorUnits('1.5', 'JPY'), 2);
    assert.equal(majorToMinorUnits('1.2345', 'KWD'), 1235);
    assert.equal(majorToMinorUnits('-1.005', 'USD'), -101);
    assert.equal(minorToMajorUnits(1235, 'KWD'), 1.235);
    assert.equal(minorUnitsToDecimalString(1250, 'JPY'), '1250');
    assert.equal(minorUnitsToDecimalString(1235, 'BHD'), '1.235');
    assert.throws(
        () => majorToMinorUnits('9007199254740992', 'USD'),
        /outside the supported range/
    );
});

test('currency formatting respects the resolved currency exponent', () => {
    assert.match(formatMinorCurrency(1250, 'JPY', 'ja-JP'), /1,250/);
    assert.match(formatMinorCurrency(1235, 'KWD', 'en'), /1\.235/);
});

test('canonical order snapshots convert legacy major prices with catalog currency', () => {
    const command = {
        orgId: 'org-1',
        locationId: 'location-1',
        catalogRevision: 'rev-1',
        locale: 'ja',
        items: [{ productId: 'ramen', quantity: 2, modifierIds: [] }],
        fulfillment: { type: 'pickup' },
        payment: { method: 'cash', handoffProvider: '' },
    };
    const catalog = {
        published: true,
        orgId: 'org-1',
        locationId: 'location-1',
        revision: 'rev-1',
        currency: 'JPY',
        timezone: 'Asia/Tokyo',
        taxMode: 'none',
        taxRateBps: 0,
        fulfillmentMethods: ['pickup'],
        businessHours: TEST_BUSINESS_HOURS,
        items: [{
            id: 'ramen',
            name: 'Ramen',
            price: 1250,
            modifiers: [],
        }],
    };
    const snapshot = orderCore.buildOrderSnapshot(command, catalog, {
        orgId: 'org-1',
        currency: 'JPY',
        timezone: 'Asia/Tokyo',
    });
    assert.equal(snapshot.items[0].unitPriceMinor, 1250);
    assert.equal(snapshot.items[0].price, 1250);
    assert.equal(snapshot.totalMinor, 2500);
});

test('public catalog legacy prices use its authoritative currency exponent', () => {
    const catalog = sanitizePublicCatalog('kuwait-menu', {
        published: true,
        orgId: 'org-1',
        locationId: 'location-1',
        revision: 'rev-1',
        locale: 'ar',
        currency: 'KWD',
        timezone: 'Asia/Kuwait',
        items: [{
            id: 'dish',
            name: 'Dish',
            price: 1.2345,
            modifiers: [],
        }],
        location: { name: 'Kuwait Kitchen' },
    });
    assert.equal(catalog.items[0].priceMinor, 1235);
});

test('catalog migration uses location currency and fails closed without one', () => {
    const row = (id, price) => ({
        id,
        data: () => ({
            id,
            name: id,
            price,
            modifiers: [],
        }),
    });
    assert.equal(
        catalogCore.buildItems([], [row('yen', 1250)], {
            locationCurrency: 'JPY',
        })[0].priceMinor,
        1250
    );
    assert.equal(
        catalogCore.buildItems([], [row('dinar', 1.2345)], {
            locationCurrency: 'KWD',
        })[0].priceMinor,
        1235
    );
    assert.throws(
        () => catalogCore.buildItems([], [row('unscoped', 1.23)]),
        (error) => error?.code === 'catalog_currency_invalid'
    );
});

test('daily reports migrate legacy major values using each record currency', () => {
    const createdAt = new Date('2026-07-26T12:00:00.000Z');
    const documents = buildDailyAggregateDocuments({
        orgId: 'org-1',
        locationId: 'location-1',
        timezone: 'UTC',
        currency: 'JPY',
        startDate: '2026-07-26',
        endDate: '2026-07-26',
        orders: [
            {
                orgId: 'org-1',
                locationId: 'location-1',
                status: 'completed',
                currency: 'JPY',
                total: 1250,
                createdAt,
                items: [{ productId: 'jp', name: 'JP', quantity: 1, price: 1250 }],
            },
            {
                orgId: 'org-1',
                locationId: 'location-1',
                status: 'completed',
                currency: 'KWD',
                total: 1.2345,
                createdAt,
                items: [{ productId: 'kw', name: 'KW', quantity: 1, price: 1.2345 }],
            },
        ],
        expenses: [],
    });
    assert.equal(
        documents.find((entry) => entry.currency === 'JPY').revenueMinor,
        1250
    );
    assert.equal(
        documents.find((entry) => entry.currency === 'KWD').revenueMinor,
        1235
    );
});

test('CRM compatibility projections use stored currency exponents', () => {
    const yen = crmCore.serializeCustomer('customer-jp', {
        orgId: 'org-1',
        locationId: 'location-1',
        totalSpent: 1250,
        currency: 'JPY',
    });
    assert.equal(yen.totalSpentMinor, 1250);
    assert.equal(yen.totalSpent, 1250);

    const dinar = crmCore.serializeCustomer('customer-kw', {
        orgId: 'org-1',
        locationId: 'location-1',
        totalSpent: 1.2345,
        currency: 'KWD',
    });
    assert.equal(dinar.totalSpentMinor, 1235);
    assert.equal(dinar.totalSpent, 1.235);

    const legacy = crmCore.serializeCustomer('legacy', { totalSpent: 1.23 });
    assert.equal(legacy.totalSpentMinor, 123);
    assert.equal(legacy.currency, '');
    assert.throws(
        () => crmCore.serializeCustomer('invalid', {
            orgId: 'org-1',
            locationId: 'location-1',
            totalSpent: 1.23,
        }),
        /require a currency/
    );
});

test('listed authoritative paths do not hardcode a two-decimal divisor', async () => {
    const paths = [
        '../api/menu/[slug].js',
        '../src/pages/PublicMenu.tsx',
        '../src/components/catalog/CatalogPublishingPanel.tsx',
        '../src/pages/ReportsPage.tsx',
        '../src/components/Chatbot.tsx',
    ];
    for (const path of paths) {
        const source = await readFile(new URL(path, import.meta.url), 'utf8');
        assert.doesNotMatch(source, /\/\s*100/);
    }
});

test('live owner AI and customer projections contain no dollar or two-decimal assumptions', async () => {
    for (const path of [
        '../api/_aiCerebrasAdapter.js',
        '../api/_aiDeepseekAdapter.js',
        '../src/services/agents/index.ts',
    ]) {
        const source = await readFile(new URL(path, import.meta.url), 'utf8');
        assert.doesNotMatch(source, /Revenue:\s*\$\$\{/);
        assert.doesNotMatch(source, /revenue,\s*\$\$/);
    }
    for (const path of [
        '../api/_crmCore.js',
        '../api/_privacyOperations.js',
        '../src/services/customers.ts',
    ]) {
        const source = await readFile(new URL(path, import.meta.url), 'utf8');
        assert.doesNotMatch(source, /\/\s*100/);
        assert.doesNotMatch(source, /\*\s*100/);
    }
});

test('legacy browser notification writers are retired', async () => {
    const chatbot = await readFile(
        new URL('../src/components/Chatbot.tsx', import.meta.url),
        'utf8'
    );
    await assert.rejects(
        readFile(
            new URL('../src/services/notifications.ts', import.meta.url),
            'utf8'
        ),
        (error) => error?.code === 'ENOENT'
    );
    assert.doesNotMatch(chatbot, /notifyNewOrder/);
    assert.doesNotMatch(chatbot, /notifyNewReservation/);
});
