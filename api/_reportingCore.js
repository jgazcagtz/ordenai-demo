import { createHash } from 'node:crypto';
import { getAdminDb } from './_firebaseAdmin.js';
import { majorToMinorUnits, normalizeCurrencyCode } from './_currency.js';

const SCHEMA_VERSION = 2;
const COMMERCE_FIELDS = ['grossSalesMinor', 'salesTaxMinor', 'netSalesMinor', 'costOfGoodsMinor', 'restoredCostMinor', 'netCostOfGoodsMinor', 'grossMarginMinor', 'operatingExpensesMinor', 'inventoryPurchasesMinor', 'operatingResultMinor', 'collectionMinor', 'refundMinor', 'creditNoteMinor', 'creditNoteTaxMinor', 'refundedTaxMinor', 'netCollectionsMinor', 'costUnknownOrderCount', 'legacyDateOrderCount'];
const emptyCommerceFields = () => Object.fromEntries(COMMERCE_FIELDS.map(field => [field, 0]));
const TERMINAL_FAILURES = new Set(['cancelled', 'rejected']);
const REVENUE_STATUSES = new Set(['completed', 'delivered']);
const MAX_REPORT_DAYS = 93;
const MAX_SOURCE_DOCUMENTS = 20_000;
const MAX_MATERIALIZED_DOCUMENTS = 450;

export class ReportingCoreError extends Error {
    constructor(statusCode, code, message) {
        super(message);
        this.name = 'ReportingCoreError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

function reportError(statusCode, code, message) {
    throw new ReportingCoreError(statusCode, code, message);
}

function assertIdentifier(value, field) {
    const normalized = String(value || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(normalized)) {
        reportError(400, 'invalid_scope', `A valid ${field} is required`);
    }
    return normalized;
}

function assertCurrency(value) {
    try {
        return normalizeCurrencyCode(value);
    } catch {
        reportError(422, 'invalid_currency', 'Currency must be an ISO 4217 code');
    }
}

function assertTimeZone(value) {
    const timeZone = String(value || '').trim();
    try {
        new Intl.DateTimeFormat('en', { timeZone }).format(new Date(0));
    } catch {
        reportError(422, 'invalid_timezone', 'Location timezone is invalid');
    }
    return timeZone;
}

function parseLocalDate(value, field = 'date') {
    const text = String(value || '');
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (!match) reportError(400, 'invalid_date', `${field} must use YYYY-MM-DD`);
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
    ) {
        reportError(400, 'invalid_date', `${field} is not a calendar date`);
    }
    return { text, year, month, day };
}

function addLocalDays(localDate, days) {
    const parsed = parseLocalDate(localDate);
    const date = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + days));
    return [
        date.getUTCFullYear(),
        String(date.getUTCMonth() + 1).padStart(2, '0'),
        String(date.getUTCDate()).padStart(2, '0'),
    ].join('-');
}

function enumerateLocalDates(startDate, endDate) {
    parseLocalDate(startDate, 'startDate');
    parseLocalDate(endDate, 'endDate');
    if (startDate > endDate) {
        reportError(400, 'invalid_date_range', 'startDate must not be after endDate');
    }
    const dates = [];
    for (let date = startDate; date <= endDate; date = addLocalDays(date, 1)) {
        dates.push(date);
        if (dates.length > MAX_REPORT_DAYS) {
            reportError(
                400,
                'date_range_too_large',
                `Report ranges are limited to ${MAX_REPORT_DAYS} days`
            );
        }
    }
    return dates;
}

function timestampToDate(value) {
    const date = value?.toDate instanceof Function
        ? value.toDate()
        : value instanceof Date
            ? value
            : new Date(value);
    if (!Number.isFinite(date.getTime())) {
        reportError(422, 'invalid_source_record', 'A source record has an invalid timestamp');
    }
    return date;
}

function localParts(date, timeZone) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
        numberingSystem: 'latn',
    }).formatToParts(date);
    return Object.fromEntries(
        parts
            .filter((part) => part.type !== 'literal')
            .map((part) => [part.type, Number(part.value)])
    );
}

export function localDateForInstant(value, timeZone) {
    const zone = assertTimeZone(timeZone);
    const parts = localParts(timestampToDate(value), zone);
    return [
        parts.year,
        String(parts.month).padStart(2, '0'),
        String(parts.day).padStart(2, '0'),
    ].join('-');
}

export function utcInstantForLocalMidnight(localDate, timeZone) {
    const zone = assertTimeZone(timeZone);
    const parsed = parseLocalDate(localDate);
    const target = Date.UTC(parsed.year, parsed.month - 1, parsed.day);
    let candidate = target;
    for (let iteration = 0; iteration < 5; iteration += 1) {
        const parts = localParts(new Date(candidate), zone);
        const represented = Date.UTC(
            parts.year,
            parts.month - 1,
            parts.day,
            parts.hour,
            parts.minute,
            parts.second
        );
        const adjustment = target - represented;
        candidate += adjustment;
        if (adjustment === 0) break;
    }
    return new Date(candidate);
}

function integerMinor(value, field) {
    const amount = Number(value);
    if (!Number.isSafeInteger(amount)) {
        reportError(422, 'invalid_money', `${field} must be integer minor units`);
    }
    return amount;
}

function legacyMajorToMinor(value, field, currency) {
    const major = Number(value);
    if (!Number.isFinite(major)) {
        reportError(422, 'invalid_money', `${field} must be numeric`);
    }
    try {
        return integerMinor(majorToMinorUnits(major, currency), field);
    } catch {
        reportError(422, 'invalid_money', `${field} could not be converted safely`);
    }
}

function safeAdd(left, right, field) {
    const result = left + right;
    if (!Number.isSafeInteger(result)) {
        reportError(422, 'money_overflow', `${field} exceeds the supported range`);
    }
    return result;
}

function normalizedChannel(value) {
    const channel = String(value || 'unknown')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .slice(0, 40);
    return channel || 'unknown';
}

function orderTotalMinor(order, currency) {
    if (order.totalMinor !== undefined && order.totalMinor !== null) {
        return integerMinor(order.totalMinor, 'order.totalMinor');
    }
    return legacyMajorToMinor(order.total || 0, 'order.total', currency);
}

function itemLineMinor(item, currency) {
    if (item.lineTotalMinor !== undefined && item.lineTotalMinor !== null) {
        return integerMinor(item.lineTotalMinor, 'item.lineTotalMinor');
    }
    const quantity = Number.isSafeInteger(Number(item.quantity))
        ? Number(item.quantity)
        : 1;
    if (item.unitPriceMinor !== undefined && item.unitPriceMinor !== null) {
        return integerMinor(item.unitPriceMinor, 'item.unitPriceMinor') * quantity;
    }
    return legacyMajorToMinor(item.price || 0, 'item.price', currency) * quantity;
}

function deterministicDocumentId(orgId, locationId, date, currency) {
    return createHash('sha256')
        .update(`${orgId}\u0000${locationId}\u0000${date}\u0000${currency}`)
        .digest('hex')
        .slice(0, 40);
}

function newAggregate({ orgId, locationId, date, timezone, currency }) {
    return {
        id: deterministicDocumentId(orgId, locationId, date, currency),
        orgId,
        locationId,
        localDate: date,
        timezone,
        currency,
        revenueMinor: 0,
        expensesMinor: 0,
        profitMinor: 0,
        orderCount: 0,
        ...emptyCommerceFields(),
        channels: {},
        products: {},
        schemaVersion: SCHEMA_VERSION,
    };
}

function getAggregate(map, scope) {
    const key = `${scope.date}\u0000${scope.currency}`;
    if (!map.has(key)) map.set(key, newAggregate(scope));
    return map.get(key);
}

export function buildDailyAggregateDocuments({
    orgId,
    locationId,
    legacyRestaurantId = '',
    timezone,
    currency,
    startDate,
    endDate,
    orders = [],
    expenses = [],
    ledger = [],
}) {
    const safeOrgId = assertIdentifier(orgId, 'organization');
    const safeLocationId = assertIdentifier(locationId, 'location');
    const safeTimezone = assertTimeZone(timezone);
    const locationCurrency = assertCurrency(currency);
    const allowedRestaurantIds = new Set([
        safeLocationId,
        String(legacyRestaurantId || safeLocationId),
    ]);
    const dateSet = new Set(enumerateLocalDates(startDate, endDate));
    const aggregates = new Map();

    for (const order of orders) {
        if (
            order.orgId !== safeOrgId ||
            order.locationId !== safeLocationId ||
            TERMINAL_FAILURES.has(String(order.status || '').toLowerCase()) ||
            !REVENUE_STATUSES.has(String(order.status || '').toLowerCase())
        ) {
            continue;
        }
        const completionTime = order.completedAt || order.deliveredAt;
        const date = localDateForInstant(completionTime || order.createdAt, safeTimezone);
        if (!dateSet.has(date)) continue;
        const orderCurrency = assertCurrency(order.currency || locationCurrency);
        const aggregate = getAggregate(aggregates, {
            orgId: safeOrgId,
            locationId: safeLocationId,
            date,
            timezone: safeTimezone,
            currency: orderCurrency,
        });
        const totalMinor = orderTotalMinor(order, orderCurrency);
        aggregate.revenueMinor = safeAdd(
            aggregate.revenueMinor,
            totalMinor,
            'daily revenue'
        );
        aggregate.orderCount += 1;
        aggregate.legacyDateOrderCount += completionTime ? 0 : 1;
        aggregate.grossSalesMinor = safeAdd(aggregate.grossSalesMinor, totalMinor, 'gross sales');
        aggregate.salesTaxMinor = safeAdd(aggregate.salesTaxMinor, integerMinor(order.taxMinor || 0, 'order.taxMinor'), 'sales tax');
        aggregate.costOfGoodsMinor = safeAdd(aggregate.costOfGoodsMinor, integerMinor(order.totalCostMinor || 0, 'order.totalCostMinor'), 'cost of goods');
        aggregate.costUnknownOrderCount += order.costCoverage === 'complete' ? 0 : 1;

        const channel = normalizedChannel(order.source || order.sourceChannel);
        const channelAggregate = aggregate.channels[channel] || {
            orderCount: 0,
            revenueMinor: 0,
        };
        channelAggregate.orderCount += 1;
        channelAggregate.revenueMinor = safeAdd(
            channelAggregate.revenueMinor,
            totalMinor,
            'channel revenue'
        );
        aggregate.channels[channel] = channelAggregate;

        for (const item of Array.isArray(order.items) ? order.items : []) {
            const productId = String(item.productId || item.name || 'unknown').slice(0, 160);
            const product = aggregate.products[productId] || {
                productId,
                name: String(item.name || 'Unnamed item').slice(0, 240),
                quantity: 0,
                revenueMinor: 0,
            };
            const quantity = Number.isSafeInteger(item.quantityScaled) && Number.isSafeInteger(item.quantityScale) && item.quantityScale > 0
                ? item.quantityScaled / item.quantityScale
                : Number.isFinite(Number(item.quantity)) ? Number(item.quantity) : 1;
            if (item.saleUnit) product.saleUnit = String(item.saleUnit);
            product.quantity += quantity;
            product.revenueMinor = safeAdd(
                product.revenueMinor,
                itemLineMinor(item, orderCurrency),
                'product revenue'
            );
            aggregate.products[productId] = product;
        }
    }

    for (const expense of expenses) {
        if (
            expense.orgId !== safeOrgId ||
            expense.locationId !== safeLocationId ||
            (
                expense.restaurantId &&
                !allowedRestaurantIds.has(String(expense.restaurantId))
            ) ||
            expense.status === 'voided' ||
            expense.voided === true
        ) {
            continue;
        }
        const date = parseLocalDate(expense.date, 'expense.date').text;
        if (!dateSet.has(date)) continue;
        const expenseCurrency = assertCurrency(expense.currency || locationCurrency);
        const aggregate = getAggregate(aggregates, {
            orgId: safeOrgId,
            locationId: safeLocationId,
            date,
            timezone: safeTimezone,
            currency: expenseCurrency,
        });
        const amountMinor = expense.amountMinor !== undefined
            ? integerMinor(expense.amountMinor, 'expense.amountMinor')
            : legacyMajorToMinor(
                expense.amount || 0,
                'expense.amount',
                expenseCurrency
            );
        aggregate.expensesMinor = safeAdd(
            aggregate.expensesMinor,
            amountMinor,
            'daily expenses'
        );
        const expenseField = expense.category === 'ingredients' ? 'inventoryPurchasesMinor' : 'operatingExpensesMinor';
        aggregate[expenseField] = safeAdd(aggregate[expenseField], amountMinor, expenseField);
    }

    for (const entry of ledger) {
        if (entry.orgId !== safeOrgId || entry.locationId !== safeLocationId) continue;
        const date = localDateForInstant(entry.createdAt, safeTimezone);
        if (!dateSet.has(date)) continue;
        const aggregate = getAggregate(aggregates, { orgId: safeOrgId, locationId: safeLocationId, date, timezone: safeTimezone, currency: assertCurrency(entry.currency || locationCurrency) });
        for (const field of ['collectionMinor', 'refundMinor', 'creditNoteMinor', 'creditNoteTaxMinor', 'refundedTaxMinor', 'restoredCostMinor']) {
            aggregate[field] = safeAdd(aggregate[field], integerMinor(entry[field] || 0, `ledger.${field}`), field);
        }
    }

    return [...aggregates.values()]
        .map((aggregate) => ({
            ...aggregate,
            netSalesMinor: safeAdd(safeAdd(aggregate.grossSalesMinor, -aggregate.salesTaxMinor, 'sales excluding tax'), -(aggregate.creditNoteMinor - aggregate.creditNoteTaxMinor), 'net sales'),
            netCostOfGoodsMinor: safeAdd(aggregate.costOfGoodsMinor, -aggregate.restoredCostMinor, 'net cost of goods'),
            grossMarginMinor: safeAdd(safeAdd(aggregate.grossSalesMinor, -aggregate.salesTaxMinor, 'sales excluding tax'), -(aggregate.creditNoteMinor - aggregate.creditNoteTaxMinor) - aggregate.costOfGoodsMinor + aggregate.restoredCostMinor, 'gross margin'),
            operatingResultMinor: safeAdd(safeAdd(aggregate.grossSalesMinor, -aggregate.salesTaxMinor, 'sales excluding tax'), -(aggregate.creditNoteMinor - aggregate.creditNoteTaxMinor) - aggregate.costOfGoodsMinor + aggregate.restoredCostMinor - aggregate.operatingExpensesMinor, 'operating result'),
            netCollectionsMinor: safeAdd(aggregate.collectionMinor, -aggregate.refundMinor, 'net collections'),
            profitMinor: safeAdd(
                aggregate.revenueMinor,
                -aggregate.expensesMinor,
                'daily profit'
            ),
            channels: Object.entries(aggregate.channels)
                .sort(([left], [right]) => left.localeCompare(right))
                .map(([channel, values]) => ({ channel, ...values })),
            products: Object.values(aggregate.products)
                .sort((left, right) => (
                    right.revenueMinor - left.revenueMinor ||
                    left.name.localeCompare(right.name)
                )),
        }))
        .sort((left, right) => (
            left.localDate.localeCompare(right.localDate) ||
            left.currency.localeCompare(right.currency)
        ));
}

async function loadLocation(db, orgId, locationId) {
    const snapshot = await db.collection('locations').doc(locationId).get();
    const location = snapshot.data() || {};
    if (!snapshot.exists || location.orgId !== orgId) {
        reportError(404, 'location_not_found', 'Location was not found');
    }
    return {
        timezone: assertTimeZone(location.timezone),
        currency: assertCurrency(location.currency),
        legacyRestaurantId: String(
            location.legacyRestaurantId || locationId
        ),
    };
}

async function loadSourceDocuments(query, name) {
    const snapshot = await query.limit(MAX_SOURCE_DOCUMENTS + 1).get();
    if (snapshot.size > MAX_SOURCE_DOCUMENTS) {
        reportError(
            409,
            'report_source_too_large',
            `${name} exceed the bounded rebuild limit; rebuild a smaller date range`
        );
    }
    return snapshot.docs.map((document) => ({
        id: document.id,
        ...document.data(),
    }));
}

export async function rebuildDailyAggregates({
    orgId,
    locationId,
    startDate,
    endDate,
}, {
    db = getAdminDb(),
    now = new Date(),
} = {}) {
    const safeOrgId = assertIdentifier(orgId, 'organization');
    const safeLocationId = assertIdentifier(locationId, 'location');
    enumerateLocalDates(startDate, endDate);
    const location = await loadLocation(db, safeOrgId, safeLocationId);
    const startInstant = utcInstantForLocalMidnight(startDate, location.timezone);
    const endInstant = utcInstantForLocalMidnight(
        addLocalDays(endDate, 1),
        location.timezone
    );

    const [orderSources, expenses, ledger, existingSnapshot] = await Promise.all([
        Promise.all(['createdAt', 'completedAt', 'deliveredAt'].map(field => loadSourceDocuments(
            db.collection('orders').where('orgId', '==', safeOrgId).where('locationId', '==', safeLocationId)
                .where(field, '>=', startInstant).where(field, '<', endInstant), 'Orders'
        ))),
        loadSourceDocuments(
            db.collection('expenses')
                .where('orgId', '==', safeOrgId)
                .where('locationId', '==', safeLocationId)
                .where('date', '>=', startDate)
                .where('date', '<=', endDate),
            'Expenses'
        ),
        loadSourceDocuments(db.collection('retailLedger').where('orgId', '==', safeOrgId).where('locationId', '==', safeLocationId)
            .where('createdAt', '>=', startInstant).where('createdAt', '<', endInstant).orderBy('createdAt', 'desc'), 'Financial events'),
        db.collection('dailyReportAggregates')
            .where('orgId', '==', safeOrgId)
            .where('locationId', '==', safeLocationId)
            .where('localDate', '>=', startDate)
            .where('localDate', '<=', endDate)
            .get(),
    ]);

    const orders = [...new Map(orderSources.flat().map(order => [order.id, order])).values()];
    if (orders.length > MAX_SOURCE_DOCUMENTS) reportError(409, 'report_source_too_large', 'Orders exceed the bounded rebuild limit; rebuild a smaller date range');

    const documents = buildDailyAggregateDocuments({
        orgId: safeOrgId,
        locationId: safeLocationId,
        ...location,
        startDate,
        endDate,
        orders,
        expenses,
        ledger,
    });
    if (existingSnapshot.size + documents.length > MAX_MATERIALIZED_DOCUMENTS) {
        reportError(
            409,
            'report_output_too_large',
            'The rebuild would exceed the atomic materialization limit'
        );
    }

    const batch = db.batch();
    for (const existing of existingSnapshot.docs) batch.delete(existing.ref);
    for (const document of documents) {
        const { id, ...data } = document;
        batch.set(db.collection('dailyReportAggregates').doc(id), {
            ...data,
            rebuiltAt: now,
        });
    }
    if (existingSnapshot.size || documents.length) await batch.commit();

    return {
        orgId: safeOrgId,
        locationId: safeLocationId,
        startDate,
        endDate,
        timezone: location.timezone,
        sourceOrders: orders.length,
        sourceExpenses: expenses.length,
        sourceFinancialEvents: ledger.length,
        materialized: documents.length,
        replaced: existingSnapshot.size,
    };
}

function mergeCurrencyReports(documents) {
    const reports = new Map();
    for (const document of documents) {
        const data = document.data ? document.data() : document;
        const currency = assertCurrency(data.currency);
        const report = reports.get(currency) || {
            currency,
            revenueMinor: 0,
            expensesMinor: 0,
            profitMinor: 0,
            orderCount: 0,
            ...emptyCommerceFields(),
            schemaVersion: SCHEMA_VERSION,
            needsRebuild: false,
            days: [],
            channels: new Map(),
            products: new Map(),
        };
        report.revenueMinor = safeAdd(
            report.revenueMinor,
            integerMinor(data.revenueMinor || 0, 'revenueMinor'),
            'report revenue'
        );
        report.expensesMinor = safeAdd(
            report.expensesMinor,
            integerMinor(data.expensesMinor || 0, 'expensesMinor'),
            'report expenses'
        );
        report.profitMinor = safeAdd(
            report.profitMinor,
            integerMinor(data.profitMinor || 0, 'profitMinor'),
            'report profit'
        );
        report.orderCount += Number(data.orderCount || 0);
        report.needsRebuild ||= data.schemaVersion !== SCHEMA_VERSION;
        for (const field of COMMERCE_FIELDS) report[field] = safeAdd(report[field], integerMinor(data[field] || 0, field), field);
        report.days.push({
            date: data.localDate,
            revenueMinor: data.revenueMinor || 0,
            expensesMinor: data.expensesMinor || 0,
            profitMinor: data.profitMinor || 0,
            orderCount: data.orderCount || 0,
            ...Object.fromEntries(COMMERCE_FIELDS.map(field => [field, data[field] || 0])),
        });
        for (const channel of Array.isArray(data.channels) ? data.channels : []) {
            const current = report.channels.get(channel.channel) || {
                channel: channel.channel,
                orderCount: 0,
                revenueMinor: 0,
            };
            current.orderCount += Number(channel.orderCount || 0);
            current.revenueMinor = safeAdd(
                current.revenueMinor,
                integerMinor(channel.revenueMinor || 0, 'channel.revenueMinor'),
                'report channel revenue'
            );
            report.channels.set(channel.channel, current);
        }
        for (const product of Array.isArray(data.products) ? data.products : []) {
            const current = report.products.get(product.productId) || {
                productId: product.productId,
                name: product.name,
                quantity: 0,
                revenueMinor: 0,
            };
            current.quantity += Number(product.quantity || 0);
            if (product.saleUnit) current.saleUnit = product.saleUnit;
            current.revenueMinor = safeAdd(
                current.revenueMinor,
                integerMinor(product.revenueMinor || 0, 'product.revenueMinor'),
                'report product revenue'
            );
            report.products.set(product.productId, current);
        }
        reports.set(currency, report);
    }

    return [...reports.values()]
        .map((report) => ({
            ...report,
            averageOrderMinor: report.orderCount
                ? Math.round(report.revenueMinor / report.orderCount)
                : 0,
            days: report.days.sort((left, right) => left.date.localeCompare(right.date)),
            channels: [...report.channels.values()]
                .sort((left, right) => right.revenueMinor - left.revenueMinor),
            products: [...report.products.values()]
                .sort((left, right) => right.revenueMinor - left.revenueMinor)
                .slice(0, 50),
        }))
        .map(({ channels, products, ...report }) => ({ ...report, channels, products }))
        .sort((left, right) => left.currency.localeCompare(right.currency));
}

export async function readDailyReports({
    orgId,
    locationId,
    startDate,
    endDate,
}, {
    db = getAdminDb(),
    now = new Date(),
} = {}) {
    const safeOrgId = assertIdentifier(orgId, 'organization');
    const safeLocationId = assertIdentifier(locationId, 'location');
    enumerateLocalDates(startDate, endDate);
    const location = await loadLocation(db, safeOrgId, safeLocationId);
    const snapshot = await db.collection('dailyReportAggregates')
        .where('orgId', '==', safeOrgId)
        .where('locationId', '==', safeLocationId)
        .where('localDate', '>=', startDate)
        .where('localDate', '<=', endDate)
        .get();
    const accounts = await loadSourceDocuments(db.collection('retailOrderAccounts').where('orgId', '==', safeOrgId).where('locationId', '==', safeLocationId), 'Current order balances');
    const currencies = mergeCurrencyReports(snapshot.docs);
    for (const account of accounts) {
        if (account.orgId !== safeOrgId || account.locationId !== safeLocationId) continue;
        const currency = assertCurrency(account.currency || location.currency);
        let report = currencies.find(item => item.currency === currency);
        if (!report) {
            report = { currency, revenueMinor: 0, expensesMinor: 0, profitMinor: 0, orderCount: 0, averageOrderMinor: 0, ...emptyCommerceFields(), schemaVersion: SCHEMA_VERSION, needsRebuild: false, days: [], channels: [], products: [] };
            currencies.push(report);
        }
        report.outstandingMinor = safeAdd(report.outstandingMinor || 0, integerMinor(account.balanceMinor || 0, 'account.balanceMinor'), 'current outstanding');
        if (account.customerId) report.creditOutstandingMinor = safeAdd(report.creditOutstandingMinor || 0, integerMinor(account.balanceMinor || 0, 'account.balanceMinor'), 'current credit outstanding');
    }
    return {
        orgId: safeOrgId,
        locationId: safeLocationId,
        timezone: location.timezone,
        startDate,
        endDate,
        schemaVersion: SCHEMA_VERSION,
        salesDateBasis: 'completedAt_or_deliveredAt_with_legacy_createdAt_fallback',
        financialDateBasis: 'ledger_createdAt',
        outstandingAsOf: now.toISOString(),
        currencies: currencies.map(report => ({ ...report, outstandingMinor: report.outstandingMinor || 0, creditOutstandingMinor: report.creditOutstandingMinor || 0 })),
    };
}

export const __test__ = {
    addLocalDays,
    deterministicDocumentId,
    enumerateLocalDates,
    mergeCurrencyReports,
    normalizedChannel,
    utcInstantForLocalMidnight,
};
