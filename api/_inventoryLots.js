import { commerceError } from './_commercePrimitives.js';

const MAX_ACTIVE_LOTS = 100;
const fail = (code, message) => commerceError(code, message, 409);
const quantity = value => {
    if (!Number.isSafeInteger(value) || value < 0) fail('inventory_lots_invalid', 'A lot has an invalid quantity');
    return value;
};

export function normalizeInventoryLot(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('inventory_lot_required', 'Enter the received lot and expiry date');
    const id = String(input.id || '').trim();
    const label = String(input.label || id).trim();
    const expiresOn = String(input.expiresOn || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/.test(id) || !label || label.length > 100) fail('inventory_lot_invalid', 'Use a lot ID up to 80 letters, numbers, dots, hyphens or underscores');
    if (expiresOn && (!/^\d{4}-\d{2}-\d{2}$/.test(expiresOn) || !Number.isFinite(Date.parse(`${expiresOn}T00:00:00Z`)) || new Date(`${expiresOn}T00:00:00Z`).toISOString().slice(0, 10) !== expiresOn)) fail('inventory_lot_invalid', 'Expiry must be a valid YYYY-MM-DD date');
    return { id, label, expiresOn };
}

export function readDirectStockLots(stock) {
    if (stock.lotTracking !== true) return [];
    if (!Array.isArray(stock.lots) || stock.lots.length > MAX_ACTIVE_LOTS) fail('inventory_lots_invalid', 'Product lot allocations need review');
    const seen = new Set();
    const lots = stock.lots.map(input => {
        const lot = { ...normalizeInventoryLot(input), quantityScaled: quantity(input.quantityScaled) };
        if (seen.has(lot.id)) fail('inventory_lots_invalid', 'A product has duplicate lot allocations');
        seen.add(lot.id);
        return lot;
    });
    if (lots.reduce((sum, lot) => sum + lot.quantityScaled, 0) !== stock.quantityScaled) fail('inventory_lots_invalid', 'Lot quantities do not equal physical stock; review the count');
    return lots;
}

function localDay(now, timezone = 'UTC') {
    const parts = new Intl.DateTimeFormat('en', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
}

export function availableDirectQuantityScaled(stock, now = new Date()) {
    if (stock.lotTracking !== true) return quantity(stock.quantityScaled);
    const today = localDay(now, stock.timezone);
    return readDirectStockLots(stock).filter(lot => !lot.expiresOn || lot.expiresOn >= today).reduce((sum, lot) => sum + lot.quantityScaled, 0);
}

function boundedLots(lots) {
    const active = lots.filter(lot => lot.quantityScaled > 0).sort((a, b) => a.id.localeCompare(b.id));
    if (active.length > MAX_ACTIVE_LOTS) fail('inventory_lot_capacity', 'This product has 100 active lots. Finish or record waste for an existing lot before receiving another');
    return active;
}

function mergeLot(lots, allocation) {
    const index = lots.findIndex(lot => lot.id === allocation.id);
    if (index < 0) lots.push({ ...allocation });
    else {
        if (lots[index].expiresOn !== allocation.expiresOn || lots[index].label !== allocation.label) fail('inventory_lot_conflict', 'This lot ID has different details. Use a distinct ID for each batch');
        lots[index].quantityScaled = quantity(lots[index].quantityScaled + allocation.quantityScaled);
    }
}

export function adjustDirectStockLots(stock, input, delta) {
    if (input.lotTracking !== undefined && typeof input.lotTracking !== 'boolean') fail('inventory_lot_invalid', 'Lot tracking must be true or false');
    const enabled = stock.lotTracking === true || input.lotTracking === true || Boolean(input.lot);
    if (stock.lotTracking === true && input.lotTracking === false) fail('inventory_lot_tracking_locked', 'Lot tracking cannot be disabled on a tracked stock record');
    if (!enabled) return { lotTracking: false, lots: [], lotAllocations: [] };
    if (stock.lotTracking !== true && stock.quantityScaled > 0) fail('inventory_lot_tracking_requires_empty_stock', 'Enable lots when physical stock is zero, then receive each counted batch');
    const lots = readDirectStockLots(stock).map(lot => ({ ...lot }));
    if (delta >= 0) {
        const existing = input.lotId ? lots.find(lot => lot.id === input.lotId) : null;
        const lot = input.lot ? normalizeInventoryLot(input.lot) : existing;
        if (!lot) fail('inventory_lot_required', 'Choose or enter the received lot');
        const allocation = { id: lot.id, label: lot.label, expiresOn: lot.expiresOn, quantityScaled: delta };
        mergeLot(lots, allocation);
        return { lotTracking: true, lots: boundedLots(lots), lotAllocations: delta ? [allocation] : [] };
    }
    const lot = lots.find(candidate => candidate.id === input.lotId);
    if (!lot || lot.quantityScaled < -delta) fail('insufficient_lot_inventory', 'Choose a lot with enough physical stock for this adjustment');
    lot.quantityScaled += delta;
    return { lotTracking: true, lots: boundedLots(lots), lotAllocations: [{ id: lot.id, label: lot.label, expiresOn: lot.expiresOn, quantityScaled: -delta }] };
}

export function consumeDirectStockLots(stock, requested, now = new Date()) {
    if (stock.lotTracking !== true) return { lots: [], lotAllocations: [] };
    if (availableDirectQuantityScaled(stock, now) < requested) fail('insufficient_inventory', 'There is not enough unexpired stock for this product');
    const today = localDay(now, stock.timezone);
    const lots = readDirectStockLots(stock).map(lot => ({ ...lot })).sort((a, b) => (a.expiresOn || '9999-12-31').localeCompare(b.expiresOn || '9999-12-31') || a.id.localeCompare(b.id));
    const lotAllocations = [];
    let remaining = requested;
    for (const lot of lots) {
        if (!remaining || (lot.expiresOn && lot.expiresOn < today)) continue;
        const consumed = Math.min(remaining, lot.quantityScaled);
        if (consumed) lotAllocations.push({ ...lot, quantityScaled: consumed });
        lot.quantityScaled -= consumed;
        remaining -= consumed;
    }
    return { lots: boundedLots(lots), lotAllocations };
}

export function restoreDirectStockLots(stock, allocations, restoredQuantity) {
    if (stock.lotTracking !== true) {
        if (allocations?.length) fail('inventory_lot_tracking_locked', 'The original sale used lot tracking; restore the stock record before returning it');
        return { lots: [], lotAllocations: [] };
    }
    if (!allocations?.length || allocations.reduce((sum, lot) => sum + lot.quantityScaled, 0) !== restoredQuantity) fail('inventory_lot_return_unallocated', 'The original sale has no matching lot allocation. Record this return without restocking and receive its verified batch separately');
    const lots = readDirectStockLots(stock).map(lot => ({ ...lot }));
    allocations.forEach(allocation => mergeLot(lots, { ...normalizeInventoryLot(allocation), quantityScaled: quantity(allocation.quantityScaled) }));
    return { lots: boundedLots(lots), lotAllocations: allocations };
}

// Partial returns consume a deterministic segment of the frozen sale allocations.
export function returnedLotAllocations(allocations = [], previous, amount) {
    let offset = 0;
    return allocations.flatMap(lot => {
        const start = offset;
        offset += lot.quantityScaled;
        const restored = Math.max(0, Math.min(offset, previous + amount) - Math.max(start, previous));
        return restored ? [{ ...lot, quantityScaled: restored }] : [];
    });
}
