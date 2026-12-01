import { createHash } from 'node:crypto';
import { normalizeFulfillmentWindows } from '../shared/fulfillmentWindows.js';

export const SALE_UNITS = Object.freeze({
    each: { scale: 1, baseUnit: 'each', factor: 1 },
    kg: { scale: 1000, baseUnit: 'g', factor: 1000 },
    g: { scale: 1000, baseUnit: 'g', factor: 1 },
    l: { scale: 1000, baseUnit: 'ml', factor: 1000 },
    ml: { scale: 1000, baseUnit: 'ml', factor: 1 },
});

export class CommerceError extends Error {
    constructor(statusCode, code, message) { super(message); this.name = 'CommerceError'; this.code = code; this.statusCode = statusCode; }
}

export function commerceError(code, message, statusCode = 400) {
    throw new CommerceError(statusCode, code, message);
}

export function integerRatio(value, numerator, denominator) {
    if (![value, numerator, denominator].every(Number.isSafeInteger) ||
        value < 0 || numerator < 0 || denominator < 1) {
        commerceError('invalid_quantity', 'Quantity and monetary ratios must be safe integers');
    }
    const result = Number((BigInt(value) * BigInt(numerator) + BigInt(denominator) / 2n) / BigInt(denominator));
    if (!Number.isSafeInteger(result)) commerceError('money_overflow', 'The amount exceeds the supported range');
    return result;
}

export function normalizeRetailItem(value = {}) {
    const text = (key, max) => {
        const result = String(value[key] || '').trim();
        if (result.length > max) commerceError('invalid_catalog', `${key} is too long`);
        return result;
    };
    const saleUnit = value.saleUnit || 'each';
    if (!Object.hasOwn(SALE_UNITS, saleUnit)) commerceError('invalid_sale_unit', 'Choose each, kg, g, l or ml');
    // Existing restaurant catalogs may already have recipes without this new
    // field. Preserve their recipe lookup until an explicit mode is selected.
    const inventoryMode = value.inventoryMode || 'recipe';
    if (!['untracked', 'direct', 'recipe'].includes(inventoryMode)) commerceError('invalid_inventory_mode', 'Invalid inventory mode');
    const barcode = text('barcode', 64);
    if (barcode && !/^[A-Za-z0-9._-]+$/.test(barcode)) commerceError('invalid_barcode', 'Barcode must contain letters, numbers, dots, dashes or underscores');
    return {
        sku: text('sku', 64).toUpperCase(), barcode,
        brand: text('brand', 100), packLabel: text('packLabel', 100),
        inventoryMode, saleUnit, quantityScale: SALE_UNITS[saleUnit].scale,
    };
}

export function normalizeSaleQuantity(input, item) {
    const saleUnit = item.saleUnit || 'each';
    const unit = SALE_UNITS[saleUnit];
    if (!unit || (input.saleUnit && input.saleUnit !== saleUnit)) commerceError('sale_unit_changed', 'The sale unit changed; refresh the item', 409);
    let quantityScaled = input.quantityScaled;
    if (quantityScaled === undefined) {
        if (saleUnit !== 'each') commerceError('scaled_quantity_required', 'Weighted items require an explicit scaled quantity');
        quantityScaled = Number(input.quantity);
    }
    quantityScaled = Number(quantityScaled);
    if (!Number.isSafeInteger(quantityScaled) || quantityScaled < 1 || quantityScaled > 1_000_000_000) commerceError('invalid_quantity', 'Enter a positive supported quantity');
    if (saleUnit === 'each' && quantityScaled > 1_000_000) commerceError('invalid_quantity', 'Quantity exceeds the supported range');
    return { saleUnit, quantityScale: unit.scale, quantityScaled, quantity: quantityScaled / unit.scale };
}

export function directStockDocumentId(orgId, locationId, productId) {
    return `product_${createHash('sha256').update(`${orgId}:${locationId}:${productId}`).digest('hex').slice(0, 40)}`;
}

export function catalogItemPageKey(productId) {
    return createHash('sha256').update(String(productId)).digest('hex').slice(0, 32);
}

export function catalogPageDocumentId(slug, revision, index) {
    return createHash('sha256').update(`${slug}:${revision}:${index}`).digest('hex');
}

// Large publications remain immutable, with a small manifest and bounded page
// documents committed in the same transaction. Existing small catalogs retain
// their embedded items and therefore their original client contract.
export function partitionPublishedCatalog(catalog) {
    const allItems = catalog.items || [];
    if (allItems.length <= 500 && Buffer.byteLength(JSON.stringify(catalog)) < 500_000) return { catalog, pages: [] };
    const pages = [];
    let page = [], bytes = 0;
    const itemPages = {};
    for (const item of allItems) {
        const size = Buffer.byteLength(JSON.stringify(item));
        if (size > 100_000) commerceError('catalog_item_too_large', 'An item exceeds the publication size limit', 409);
        if (page.length && (page.length >= 100 || bytes + size > 200_000)) { pages.push(page); page = []; bytes = 0; }
        itemPages[catalogItemPageKey(item.id)] = pages.length;
        page.push(item); bytes += size;
    }
    if (page.length) pages.push(page);
    if (pages.length > 400) commerceError('catalog_too_large', 'Catalog content exceeds the publication size limit', 409);
    return {
        catalog: { ...catalog, items: pages[0] || [], itemPages, pageCount: pages.length, totalItems: allItems.length },
        pages,
    };
}

export async function loadPublishedCatalogItems(catalog, { db, transaction, productIds, pageIndex } = {}) {
    if (!catalog.pageCount) return catalog;
    const indexes = pageIndex !== undefined ? [pageIndex] : productIds
        ? [...new Set(productIds.map(id => catalog.itemPages?.[catalogItemPageKey(id)]).filter(Number.isInteger))]
        : Array.from({ length: catalog.pageCount }, (_, index) => index);
    const snapshots = await Promise.all(indexes.map(index => {
        if (index < 0 || index >= catalog.pageCount) commerceError('invalid_cursor', 'Invalid catalog page');
        const ref = db.collection('publicCatalogPages').doc(catalogPageDocumentId(catalog.slug, catalog.revision, index));
        return transaction ? transaction.get(ref) : ref.get();
    }));
    const items = snapshots.flatMap(snapshot => {
        const data = snapshot.data() || {};
        if (!snapshot.exists || data.orgId !== catalog.orgId || data.locationId !== catalog.locationId || data.revision !== catalog.revision) commerceError('catalog_page_unavailable', 'Refresh the catalog before ordering', 409);
        return Array.isArray(data.items) ? data.items : [];
    });
    return { ...catalog, items };
}

export function normalizeDeliveryPolicy(input = {}) {
    input = input || {};
    const money = value => {
        const amount = Number(value ?? 0);
        if (!Number.isSafeInteger(amount) || amount < 0 || amount > 100_000_000) commerceError('invalid_delivery_policy', 'Delivery amounts must be non-negative minor units');
        return amount;
    };
    const maxAdvanceDays = Number(input.maxAdvanceDays ?? 30);
    if (!Number.isInteger(maxAdvanceDays) || maxAdvanceDays < 0 || maxAdvanceDays > 365) commerceError('invalid_delivery_policy', 'Advance booking days must be between 0 and 365');
    if (input.zones !== undefined && (!Array.isArray(input.zones) || input.zones.length > 50)) commerceError('invalid_delivery_policy', 'At most 50 delivery areas are supported');
    const seen = new Set();
    const zones = (input.zones || []).map(zone => {
        const id = String(zone?.id || '').trim(), name = String(zone?.name || '').trim();
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !name || name.length > 120 || seen.has(id)) commerceError('invalid_delivery_policy', 'Delivery areas require unique identifiers and a name');
        seen.add(id);
        return { id, name, feeMinor: money(zone.feeMinor), minimumOrderMinor: money(zone.minimumOrderMinor) };
    });
    let fulfillmentWindows;
    try { fulfillmentWindows = normalizeFulfillmentWindows(input.fulfillmentWindows); }
    catch (error) { commerceError('invalid_delivery_policy', error.message); }
    return { feeMinor: money(input.feeMinor), minimumOrderMinor: money(input.minimumOrderMinor), maxAdvanceDays, zones, fulfillmentWindows };
}
