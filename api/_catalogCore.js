import { createHash } from 'node:crypto';
import { normalizeRetailItem, partitionPublishedCatalog, catalogPageDocumentId, loadPublishedCatalogItems } from './_commercePrimitives.js';
import { normalizeBusinessProfile } from '../shared/businessProfiles.js';
import { FieldValue, getAdminDb } from './_firebaseAdmin.js';
import { EnterpriseApiError } from './_enterpriseApi.js';
import { majorToMinorUnits, normalizeCurrencyCode } from './_currency.js';
import {
    normalizeBusinessHours,
    normalizeFulfillmentMethods,
} from './_locationAvailability.js';
import {
    publicPaymentHandoffMetadata,
} from './_locationSettingsCore.js';

const SCHEMA_VERSION = 1;
const MAX_ITEMS = 5000;
const MAX_MODIFIERS = 100;
const MAX_SCHEDULE_WINDOWS = 28;
const MAX_PRICE_MINOR = 100_000_000_000;
const BASE_CATALOG_ROLES = new Set(['org_owner', 'org_admin']);

function catalogError(statusCode, code, message) {
    throw new EnterpriseApiError(statusCode, code, message);
}

function cleanString(value, maxLength, field, { required = false } = {}) {
    const result = typeof value === 'string' ? value.trim() : '';
    if (required && !result) {
        catalogError(400, 'invalid_catalog', `${field} is required`);
    }
    if (result.length > maxLength) {
        catalogError(400, 'invalid_catalog', `${field} is too long`);
    }
    return result;
}

function cleanIdentifier(value, field) {
    const result = cleanString(value, 128, field, { required: true });
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(result)) {
        catalogError(400, 'invalid_catalog', `${field} is invalid`);
    }
    return result;
}

function cleanHttpsUrl(value, field) {
    const result = cleanString(value, 2000, field);
    if (!result) return '';
    try {
        const url = new URL(result);
        if (url.protocol !== 'https:') throw new Error('invalid protocol');
        return url.toString();
    } catch {
        catalogError(400, 'invalid_catalog', `${field} must be an HTTPS URL`);
    }
}

function priceMinor(value, field, { required = true } = {}) {
    if ((value === undefined || value === null || value === '') && !required) {
        return undefined;
    }
    const number = Number(value);
    if (
        !Number.isSafeInteger(number) ||
        number < 0 ||
        number > MAX_PRICE_MINOR
    ) {
        catalogError(400, 'invalid_catalog', `${field} is invalid`);
    }
    return number;
}

function catalogCurrency(value, field, { statusCode = 409 } = {}) {
    try {
        return normalizeCurrencyCode(
            cleanString(value, 3, field, { required: true })
        );
    } catch {
        catalogError(
            statusCode,
            statusCode === 400 ? 'invalid_catalog' : 'catalog_currency_invalid',
            `${field} is invalid`
        );
    }
}

function legacyPriceMinor(value, field, currency) {
    if (
        Number.isSafeInteger(value?.priceMinor) &&
        value.priceMinor >= 0 &&
        value.priceMinor <= MAX_PRICE_MINOR
    ) {
        return value.priceMinor;
    }
    const legacy = Number(value?.price);
    if (Number.isFinite(legacy) && legacy >= 0) {
        try {
            // Missing currency exists only on legacy migration records. USD
            // deliberately preserves their historical two-decimal behavior.
            return majorToMinorUnits(legacy, currency || 'USD', {
                maximum: MAX_PRICE_MINOR,
            });
        } catch {
            // The catalog error below is intentionally stable for callers.
        }
    }
    catalogError(409, 'catalog_item_invalid', `${field} has an invalid price`);
}

function cleanClock(value, field) {
    const result = cleanString(value, 5, field, { required: true });
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(result)) {
        catalogError(400, 'invalid_catalog', `${field} must use HH:mm`);
    }
    return result;
}

export function normalizeCatalogSchedule(value, field = 'schedule', {
    allowNull = false,
} = {}) {
    if (value === undefined || (allowNull && value === null)) return null;
    if (!Array.isArray(value) || value.length > MAX_SCHEDULE_WINDOWS) {
        catalogError(
            400,
            'invalid_catalog',
            `${field} must contain at most ${MAX_SCHEDULE_WINDOWS} windows`
        );
    }
    return value.map((window, index) => {
        if (!window || typeof window !== 'object' || Array.isArray(window)) {
            catalogError(400, 'invalid_catalog', `${field}[${index}] is invalid`);
        }
        const days = [...new Set(
            (Array.isArray(window.days) ? window.days : []).map(Number)
        )].sort((left, right) => left - right);
        if (
            days.length < 1 ||
            days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
        ) {
            catalogError(
                400,
                'invalid_catalog',
                `${field}[${index}].days is invalid`
            );
        }
        const start = cleanClock(window.start, `${field}[${index}].start`);
        const end = cleanClock(window.end, `${field}[${index}].end`);
        if (start === end) {
            catalogError(
                400,
                'invalid_catalog',
                `${field}[${index}] cannot start and end at the same time`
            );
        }
        return { days, start, end };
    });
}

function normalizeModifier(value, index, field = 'modifiers') {
    return {
        id: cleanIdentifier(value?.id, `${field}[${index}].id`),
        name: cleanString(
            value?.name,
            160,
            `${field}[${index}].name`,
            { required: true }
        ),
        priceMinor: priceMinor(
            value?.priceMinor,
            `${field}[${index}].priceMinor`
        ),
        available: value?.available !== false,
    };
}

function normalizeCatalogItem(
    value,
    fallbackId,
    { legacy = false, currency } = {}
) {
    const id = cleanIdentifier(value?.id || fallbackId, 'item.id');
    const itemCurrency = catalogCurrency(
        value?.currency || currency,
        'item.currency'
    );
    const modifiers = (Array.isArray(value?.modifiers) ? value.modifiers : [])
        .slice(0, MAX_MODIFIERS)
        .map((modifier, index) => legacy
            ? {
                id: cleanIdentifier(modifier?.id, `modifiers[${index}].id`),
                name: cleanString(
                    modifier?.name,
                    160,
                    `modifiers[${index}].name`,
                    { required: true }
                ),
                priceMinor: legacyPriceMinor(
                    modifier,
                    `modifiers[${index}]`,
                    itemCurrency
                ),
                available: modifier?.available !== false,
            }
            : normalizeModifier(modifier, index));
    if (new Set(modifiers.map((modifier) => modifier.id)).size !== modifiers.length) {
        catalogError(400, 'invalid_catalog', 'Modifier identifiers must be unique');
    }
    const schedule = value?.schedule === undefined || value?.schedule === null
        ? null
        : normalizeCatalogSchedule(value.schedule, 'item.schedule');
    return {
        id,
        name: cleanString(value?.name, 160, 'item.name', { required: true }),
        description: cleanString(value?.description, 1000, 'item.description'),
        imageUrl: value?.imageUrl || value?.image
            ? cleanHttpsUrl(value.imageUrl || value.image, 'item.imageUrl')
            : '',
        categoryId: cleanString(
            value?.categoryId || value?.category,
            128,
            'item.categoryId'
        ),
        priceMinor: legacy
            ? legacyPriceMinor(value, 'item', itemCurrency)
            : priceMinor(value?.priceMinor, 'item.priceMinor'),
        currency: itemCurrency,
        available: value?.available !== false,
        schedule,
        modifiers,
        source: legacy ? 'legacy' : 'organization',
        ...normalizeRetailItem(value),
    };
}

function normalizeOverride(value, item) {
    const modifierIds = new Set(item.modifiers.map((modifier) => modifier.id));
    const modifierOverrides = (
        Array.isArray(value?.modifiers) ? value.modifiers : []
    ).map((modifier, index) => {
        const id = cleanIdentifier(modifier?.id, `modifiers[${index}].id`);
        if (!modifierIds.has(id)) {
            catalogError(
                409,
                'modifier_not_found',
                `Modifier ${id} is not part of this item`
            );
        }
        const result = { id };
        if (modifier?.priceMinor !== undefined && modifier.priceMinor !== null) {
            result.priceMinor = priceMinor(
                modifier.priceMinor,
                `modifiers[${index}].priceMinor`
            );
        }
        if (typeof modifier?.available === 'boolean') {
            result.available = modifier.available;
        }
        return result;
    });
    if (
        new Set(modifierOverrides.map((modifier) => modifier.id)).size !==
        modifierOverrides.length
    ) {
        catalogError(
            400,
            'invalid_catalog',
            'Modifier overrides must be unique'
        );
    }
    const result = {
        itemId: item.id,
        modifiers: modifierOverrides,
    };
    if (value?.priceMinor !== undefined && value.priceMinor !== null) {
        result.priceMinor = priceMinor(value.priceMinor, 'override.priceMinor');
    }
    if (typeof value?.available === 'boolean') {
        result.available = value.available;
    }
    if (Object.hasOwn(value || {}, 'schedule')) {
        result.schedule = normalizeCatalogSchedule(
            value.schedule,
            'override.schedule',
            { allowNull: true }
        );
    }
    return result;
}

function effectiveCatalogItem(item, override, targetCurrency = item.currency) {
    const modifierOverrides = new Map(
        (override?.modifiers || []).map((modifier) => [modifier.id, modifier])
    );
    const schedule = override && Object.hasOwn(override, 'schedule') &&
        override.schedule !== null
        ? override.schedule
        : item.schedule;
    return {
        id: item.id,
        name: item.name,
        description: item.description,
        imageUrl: item.imageUrl,
        categoryId: item.categoryId,
        currency: targetCurrency,
        ...normalizeRetailItem(item),
        priceMinor: override?.priceMinor ?? item.priceMinor,
        available: override?.available ?? item.available,
        ...(schedule !== null ? { schedule } : {}),
        modifiers: item.modifiers.map((modifier) => {
            const modifierOverride = modifierOverrides.get(modifier.id);
            return {
                id: modifier.id,
                name: modifier.name,
                priceMinor: modifierOverride?.priceMinor ?? modifier.priceMinor,
                available: modifierOverride?.available ?? modifier.available,
            };
        }),
    };
}

function currencyOverrideStatus(item, override, targetCurrency) {
    const required = item.currency !== targetCurrency;
    const missingModifierIds = required
        ? item.modifiers
            .filter((modifier) => !override?.modifiers?.some((candidate) =>
                candidate.id === modifier.id &&
                candidate.priceMinor !== undefined
            ))
            .map((modifier) => modifier.id)
        : [];
    const itemPriceMissing = required && override?.priceMinor === undefined;
    return {
        required,
        complete: !required || (!itemPriceMissing && !missingModifierIds.length),
        itemPriceMissing,
        missingModifierIds,
        baseCurrency: item.currency,
        locationCurrency: targetCurrency,
    };
}

function timestampIso(value) {
    const date = value?.toDate?.() || (value instanceof Date ? value : null);
    return date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function configuredPublicContact(location, profile = {}, config = {}) {
    const publicProfile = location.publicProfile &&
        typeof location.publicProfile === 'object'
        ? location.publicProfile
        : {};
    const phone = cleanString(
        publicProfile.phone ||
        location.publicPhone ||
        profile.phone ||
        config.restaurantPhone,
        32,
        'location.phone'
    );
    const email = cleanString(
        publicProfile.email ||
        location.publicEmail ||
        profile.email ||
        config.restaurantEmail,
        254,
        'location.email'
    ).toLowerCase();
    return {
        phone: /^\+?[0-9()\s.-]{7,32}$/.test(phone) ? phone : '',
        email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '',
    };
}

function publicLocationProjection(location, profile = {}, config = {}) {
    const locationProfile = location.publicProfile &&
        typeof location.publicProfile === 'object'
        ? location.publicProfile
        : {};
    const contact = configuredPublicContact(location, profile, config);
    return {
        name: cleanString(location.name, 160, 'location.name'),
        description: cleanString(
            locationProfile.description || profile.description || location.description,
            1000,
            'location.description'
        ),
        address: cleanString(
            locationProfile.address || profile.address || location.address,
            500,
            'location.address'
        ),
        phone: contact.phone,
        email: contact.email,
        logoUrl: locationProfile.logoUrl || profile.logoUrl || location.logoUrl
            ? cleanHttpsUrl(
                locationProfile.logoUrl || profile.logoUrl || location.logoUrl,
                'location.logoUrl'
            )
            : '',
        primaryColor: /^#[a-f0-9]{6}$/i.test(
            locationProfile.primaryColor || profile.primaryColor || location.primaryColor || ''
        )
            ? locationProfile.primaryColor || profile.primaryColor || location.primaryColor
            : '',
    };
}

function assertScope(organizationSnapshot, locationSnapshot, orgId, locationId) {
    if (!organizationSnapshot.exists || !locationSnapshot.exists) {
        catalogError(404, 'catalog_scope_not_found', 'Catalog location not found');
    }
    const location = locationSnapshot.data() || {};
    if (location.orgId !== orgId || locationSnapshot.id !== locationId) {
        catalogError(403, 'catalog_scope_forbidden', 'Catalog scope is invalid');
    }
    return location;
}

function snapshotRows(snapshot) {
    return Array.isArray(snapshot?.docs) ? snapshot.docs : [];
}

function buildItems(canonicalRows, legacyRows, {
    locationCurrency,
    organizationCurrency,
} = {}) {
    const items = new Map();
    for (const snapshot of legacyRows) {
        const item = normalizeCatalogItem(snapshot.data() || {}, snapshot.id, {
            legacy: true,
            currency: locationCurrency,
        });
        items.set(item.id, item);
    }
    for (const snapshot of canonicalRows) {
        const data = snapshot.data() || {};
        const item = normalizeCatalogItem(data, snapshot.id, {
            currency: organizationCurrency,
        });
        items.set(item.id, item);
    }
    return [...items.values()].sort((left, right) =>
        left.name.localeCompare(right.name) || left.id.localeCompare(right.id)
    );
}

function buildOverrides(rows, items) {
    const itemsById = new Map(items.map((item) => [item.id, item]));
    const overrides = new Map();
    for (const snapshot of rows) {
        const data = snapshot.data() || {};
        const itemId = cleanIdentifier(
            data.itemId || snapshot.id,
            'override.itemId'
        );
        const item = itemsById.get(itemId);
        if (!item) continue;
        overrides.set(itemId, normalizeOverride(data, item));
    }
    return overrides;
}

function stableHash(value) {
    return createHash('sha256')
        .update(JSON.stringify(value))
        .digest('hex');
}

function legacyRestaurantId(location, locationId) {
    return cleanIdentifier(
        location.legacyRestaurantId || locationId,
        'legacyRestaurantId'
    );
}

function catalogRefs(db, orgId, locationId, location) {
    const organizationRef = db.collection('organizations').doc(orgId);
    const locationRef = db.collection('locations').doc(locationId);
    return {
        organizationRef,
        locationRef,
        itemsQuery: organizationRef.collection('catalogItems'),
        overridesQuery: locationRef.collection('catalogOverrides'),
        legacyQuery: db.collection('products').where(
            'restaurantId',
            '==',
            legacyRestaurantId(location, locationId)
        ),
    };
}

async function readCatalogRows(db, orgId, locationId, input = {}) {
    const organizationRef = db.collection('organizations').doc(orgId);
    const locationRef = db.collection('locations').doc(locationId);
    const [organizationSnapshot, locationSnapshot] = await Promise.all([
        organizationRef.get(),
        locationRef.get(),
    ]);
    const location = assertScope(
        organizationSnapshot,
        locationSnapshot,
        orgId,
        locationId
    );
    const refs = catalogRefs(db, orgId, locationId, location);
    if (input.lookup) {
        const raw = String(input.lookup).trim();
        const identityRefs = [['sku', raw.toUpperCase()], ['barcode', raw]].map(([type, value]) => refs.organizationRef.collection('catalogIdentities').doc(stableHash({ type, value })));
        const identities = await Promise.all(identityRefs.map(ref => ref.get()));
        const id = identities.find(doc => doc.exists)?.data()?.itemId;
        if (id) {
            const [canonical, legacy, override] = await Promise.all([refs.organizationRef.collection('catalogItems').doc(id).get(), db.collection('products').doc(id).get(), refs.locationRef.collection('catalogOverrides').doc(id).get()]);
            const organization = organizationSnapshot.data() || {};
            const items = buildItems(canonical.exists ? [canonical] : [], legacy.exists && legacy.data()?.restaurantId === legacyRestaurantId(location, locationId) ? [legacy] : [], { locationCurrency: location.currency, organizationCurrency: organization.defaultCurrency || location.currency });
            return { organization, location, items, overrides: buildOverrides(override.exists ? [override] : [], items) };
        }
    }
    if (input.pageSize && !input.search && !input.lookup) {
        const pageSize = Math.min(200, Math.max(1, Number(input.pageSize) || 100));
        let cursor = { source: 'canonical', after: '' };
        if (input.cursor) {
            try { cursor = JSON.parse(Buffer.from(input.cursor, 'base64url').toString()); } catch { catalogError(400, 'invalid_cursor', 'Invalid catalog cursor'); }
            if (!['canonical', 'legacy'].includes(cursor.source) || typeof cursor.after !== 'string' || cursor.after.length > 128) catalogError(400, 'invalid_cursor', 'Invalid catalog cursor');
        }
        let query = cursor.source === 'canonical' ? refs.itemsQuery : refs.legacyQuery;
        query = query.orderBy('__name__');
        if (cursor.after) query = query.startAfter(cursor.after);
        const snapshot = await query.limit(pageSize + 1).get();
        const docs = snapshot.docs.slice(0, pageSize);
        const more = snapshot.docs.length > pageSize;
        const next = more ? { source: cursor.source, after: docs.at(-1).id } : cursor.source === 'canonical' ? { source: 'legacy', after: '' } : null;
        const canonicalDuplicates = cursor.source === 'legacy' ? await Promise.all(docs.map(doc => refs.organizationRef.collection('catalogItems').doc(doc.id).get())) : [];
        const visibleDocs = docs.filter((_, index) => !canonicalDuplicates[index]?.exists);
        const overrideDocs = await Promise.all(visibleDocs.map(doc => refs.locationRef.collection('catalogOverrides').doc(doc.id).get()));
        const organization = organizationSnapshot.data() || {};
        const items = buildItems(cursor.source === 'canonical' ? visibleDocs : [], cursor.source === 'legacy' ? visibleDocs : [], { locationCurrency: location.currency, organizationCurrency: organization.defaultCurrency || location.currency });
        return { organization, location, items, overrides: buildOverrides(overrideDocs.filter(doc => doc.exists), items), pagination: { pageSize, totalItems: null, nextCursor: next ? Buffer.from(JSON.stringify(next)).toString('base64url') : null } };
    }
    const [canonicalSnapshot, overridesSnapshot, legacySnapshot] =
        await Promise.all([
            refs.itemsQuery.get(),
            refs.overridesQuery.get(),
            refs.legacyQuery.get(),
        ]);
    const organization = organizationSnapshot.data() || {};
    const currency = location.currency || organization.defaultCurrency || '';
    if (currency) normalizeCurrencyCode(currency);
    const items = buildItems(
        snapshotRows(canonicalSnapshot),
        snapshotRows(legacySnapshot),
        {
            locationCurrency: currency || undefined,
            organizationCurrency:
                organization.defaultCurrency || currency || undefined,
        }
    );
    return {
        organization,
        location,
        items,
        overrides: buildOverrides(snapshotRows(overridesSnapshot), items),
    };
}

export async function listCatalogWorkspace(input, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const rows = await readCatalogRows(db, orgId, locationId, input);
    const targetCurrency = catalogCurrency(
        rows.location.currency || rows.organization.defaultCurrency,
        'currency'
    );
    let items = rows.items.map((item) => ({
        ...item,
        override: rows.overrides.get(item.id) || null,
        currencyOverride: currencyOverrideStatus(
            item,
            rows.overrides.get(item.id),
            targetCurrency
        ),
        effective: effectiveCatalogItem(
            item,
            rows.overrides.get(item.id),
            targetCurrency
        ),
    }));
    let pagination = rows.pagination;
    if (input.search || input.lookup) {
        const search = String(input.lookup || input.search).trim().toLocaleLowerCase('en').slice(0, 160);
        items = items.filter(item => input.lookup
            ? [item.sku, item.barcode].some(value => String(value || '').toLocaleLowerCase('en') === search)
            : [item.name, item.sku, item.barcode, item.brand, item.packLabel].some(value => String(value || '').toLocaleLowerCase('en').includes(search)));
        const totalItems = items.length;
        const pageSize = Math.min(200, Math.max(1, Number(input.pageSize) || 100));
        const offset = Number(input.cursor || 0);
        if (!Number.isSafeInteger(offset) || offset < 0) catalogError(400, 'invalid_cursor', 'Invalid search cursor');
        items = items.slice(offset, offset + pageSize);
        pagination = { pageSize, totalItems, nextCursor: offset + pageSize < totalItems ? String(offset + pageSize) : null };
    }
    return {
        ...(pagination ? { pagination } : {}),
        orgId,
        locationId,
        slug: cleanString(rows.location.slug, 120, 'location.slug'),
        currency: targetCurrency,
        timezone: cleanString(
            rows.location.timezone || 'UTC',
            80,
            'timezone'
        ),
        publishState: rows.location.publishState || 'draft',
        revision: cleanString(
            rows.location.currentCatalogRevision,
            120,
            'currentCatalogRevision'
        ),
        publishedAt: timestampIso(rows.location.catalogPublishedAt),
        items,
    };
}

export async function upsertOrganizationCatalogItem(input, actor, options = {}) {
    if (!actor?.uid || !BASE_CATALOG_ROLES.has(actor.role)) {
        catalogError(
            403,
            'access_forbidden',
            'Only organization owners and administrators may edit base catalog items'
        );
    }
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const itemId = cleanIdentifier(input?.itemId || input?.id, 'itemId');
    const organizationRef = db.collection('organizations').doc(orgId);
    const locationRef = db.collection('locations').doc(locationId);
    const itemRef = organizationRef.collection('catalogItems').doc(itemId);
    const auditRef = db.collection('auditEvents').doc();
    return db.runTransaction(async (transaction) => {
        const [organizationSnapshot, locationSnapshot, itemSnapshot] =
            await Promise.all([
                transaction.get(organizationRef),
                transaction.get(locationRef),
                transaction.get(itemRef),
            ]);
        assertScope(
            organizationSnapshot,
            locationSnapshot,
            orgId,
            locationId
        );
        if (
            itemSnapshot.exists &&
            itemSnapshot.data()?.orgId !== orgId
        ) {
            catalogError(
                403,
                'catalog_scope_forbidden',
                'Catalog item belongs to another organization'
            );
        }
        const organization = organizationSnapshot.data() || {};
        if (organization.status !== 'active') {
            catalogError(
                403,
                'organization_inactive',
                'This organization cannot publish while it is suspended or closed'
            );
        }
        const currency = catalogCurrency(
            itemSnapshot.data()?.currency || organization.defaultCurrency,
            'item.currency'
        );
        const item = normalizeCatalogItem(
            { ...input, id: itemId, currency },
            itemId,
            { currency }
        );
        const profile = normalizeBusinessProfile(locationSnapshot.data(), organization);
        if (item.saleUnit !== 'each' && !profile.capabilities.weightedProducts) {
            catalogError(409, 'weighted_products_disabled', 'Enable the weighted retail profile before selling measured products');
        }
        if (item.inventoryMode !== 'untracked' && !profile.capabilities.inventory) {
            catalogError(403, 'inventory_disabled', 'Inventory is disabled for this business');
        }
        if (itemSnapshot.exists && (itemSnapshot.data()?.saleUnit || 'each') !== item.saleUnit) {
            catalogError(409, 'sale_unit_immutable', 'Create a new sellable item to change its sale unit');
        }
        const identityValues = [ ['sku', item.sku], ['barcode', item.barcode] ].filter(([, value]) => value);
        const identityRefs = identityValues.map(([type, value]) => organizationRef.collection('catalogIdentities').doc(stableHash({ type, value })));
        const identities = await Promise.all(identityRefs.map(ref => transaction.get(ref)));
        identities.forEach(identity => {
            if (identity.exists && identity.data()?.itemId !== itemId) catalogError(409, 'catalog_identity_conflict', 'This SKU or barcode already belongs to another item');
        });
        const previousItem = itemSnapshot.data() || {};
        const previousIdentities = [['sku', previousItem.sku], ['barcode', previousItem.barcode]].filter(([type, value]) => value && value !== item[type]);
        if (!itemSnapshot.exists) {
            const canonicalRows = await transaction.get(organizationRef.collection('catalogItems'));
            const legacyRows = await transaction.get(db.collection('products').where('restaurantId', '==', legacyRestaurantId(locationSnapshot.data(), locationId)));
            const ids = new Set([...canonicalRows.docs, ...legacyRows.docs].map(doc => doc.id));
            if (!ids.has(itemId) && ids.size >= MAX_ITEMS) catalogError(409, 'catalog_capacity_reached', `This location supports at most ${MAX_ITEMS} sellable items`);
        }
        const timestamp = FieldValue.serverTimestamp();
        previousIdentities.forEach(([type, value]) => transaction.delete(organizationRef.collection('catalogIdentities').doc(stableHash({ type, value }))));
        identityRefs.forEach((ref, index) => transaction.set(ref, { orgId, itemId, type: identityValues[index][0], value: identityValues[index][1], updatedAt: timestamp }));
        transaction.set(itemRef, {
            ...item,
            searchName: item.name.toLocaleLowerCase('en'),
            orgId,
            schemaVersion: SCHEMA_VERSION,
            createdAt: itemSnapshot.data()?.createdAt || timestamp,
            createdBy: itemSnapshot.data()?.createdBy || actor.uid,
            updatedAt: timestamp,
            updatedBy: actor.uid,
        });
        transaction.set(auditRef, {
            orgId,
            locationId,
            itemId,
            type: itemSnapshot.exists
                ? 'catalog.item_updated'
                : 'catalog.item_created',
            actorUid: actor.uid,
            actorRole: actor.role,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        return {
            created: !itemSnapshot.exists,
            item,
        };
    });
}

async function findScopedItem(transaction, db, {
    orgId,
    locationId,
    location,
    itemId,
    currency,
}) {
    const canonicalRef = db.collection('organizations')
        .doc(orgId)
        .collection('catalogItems')
        .doc(itemId);
    const canonicalSnapshot = await transaction.get(canonicalRef);
    if (canonicalSnapshot.exists) {
        if (canonicalSnapshot.data()?.orgId !== orgId) {
            catalogError(
                403,
                'catalog_scope_forbidden',
                'Catalog item belongs to another organization'
            );
        }
        return normalizeCatalogItem(canonicalSnapshot.data(), itemId);
    }
    const legacyRef = db.collection('products').doc(itemId);
    const legacySnapshot = await transaction.get(legacyRef);
    const expectedRestaurantId = legacyRestaurantId(location, locationId);
    if (
        !legacySnapshot.exists ||
        legacySnapshot.data()?.restaurantId !== expectedRestaurantId
    ) {
        catalogError(404, 'catalog_item_not_found', 'Catalog item not found');
    }
    return normalizeCatalogItem(legacySnapshot.data(), itemId, {
        legacy: true,
        currency,
    });
}

export async function saveLocationCatalogOverride(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const itemId = cleanIdentifier(input?.itemId, 'itemId');
    const organizationRef = db.collection('organizations').doc(orgId);
    const locationRef = db.collection('locations').doc(locationId);
    const overrideRef = locationRef.collection('catalogOverrides').doc(itemId);
    const auditRef = db.collection('auditEvents').doc();
    return db.runTransaction(async (transaction) => {
        const [organizationSnapshot, locationSnapshot, overrideSnapshot] =
            await Promise.all([
                transaction.get(organizationRef),
                transaction.get(locationRef),
                transaction.get(overrideRef),
            ]);
        const location = assertScope(
            organizationSnapshot,
            locationSnapshot,
            orgId,
            locationId
        );
        if (
            overrideSnapshot.exists &&
            (
                overrideSnapshot.data()?.orgId !== orgId ||
                overrideSnapshot.data()?.locationId !== locationId
            )
        ) {
            catalogError(
                403,
                'catalog_scope_forbidden',
                'Catalog override belongs to another location'
            );
        }
        const item = await findScopedItem(transaction, db, {
            orgId,
            locationId,
            location,
            itemId,
            currency: location.currency ||
                organizationSnapshot.data()?.defaultCurrency ||
                undefined,
        });
        const override = normalizeOverride(input, item);
        const timestamp = FieldValue.serverTimestamp();
        transaction.set(overrideRef, {
            ...override,
            orgId,
            locationId,
            schemaVersion: SCHEMA_VERSION,
            createdAt: overrideSnapshot.data()?.createdAt || timestamp,
            createdBy: overrideSnapshot.data()?.createdBy || actor.uid,
            updatedAt: timestamp,
            updatedBy: actor.uid,
        });
        transaction.set(auditRef, {
            orgId,
            locationId,
            itemId,
            type: 'catalog.location_override_saved',
            actorUid: actor.uid,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        return { saved: true, override };
    });
}

export async function publishLocationCatalog(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const organizationRef = db.collection('organizations').doc(orgId);
    const locationRef = db.collection('locations').doc(locationId);
    const auditRef = db.collection('auditEvents').doc();

    return db.runTransaction(async (transaction) => {
        const organizationSnapshot = await transaction.get(organizationRef);
        const locationSnapshot = await transaction.get(locationRef);
        const location = assertScope(
            organizationSnapshot,
            locationSnapshot,
            orgId,
            locationId
        );
        const refs = catalogRefs(db, orgId, locationId, location);
        const canonicalSnapshot = await transaction.get(refs.itemsQuery);
        const overridesSnapshot = await transaction.get(refs.overridesQuery);
        const legacySnapshot = await transaction.get(refs.legacyQuery);
        const legacyId = legacyRestaurantId(location, locationId);
        const privateSettingsRef = db
            .collection('locationPrivateSettings')
            .doc(locationId);
        const profileRef = db.collection('restaurantProfiles').doc(locationId);
        const configRef = db.collection('chatbotConfigs').doc(locationId);
        const legacyProfileRef = db
            .collection('restaurantProfiles')
            .doc(legacyId);
        const legacyConfigRef = db.collection('chatbotConfigs').doc(legacyId);
        const [
            privateSettingsSnapshot,
            profileSnapshot,
            configSnapshot,
            legacyProfileSnapshot,
            legacyConfigSnapshot,
        ] = await Promise.all([
            transaction.get(privateSettingsRef),
            transaction.get(profileRef),
            transaction.get(configRef),
            transaction.get(legacyProfileRef),
            transaction.get(legacyConfigRef),
        ]);
        const organization = organizationSnapshot.data() || {};
        if (organization.status !== 'active') {
            catalogError(
                403,
                'organization_inactive',
                'This organization cannot publish while it is suspended or closed'
            );
        }
        const currency = catalogCurrency(
            location.currency || organization.defaultCurrency,
            'currency'
        );
        const items = buildItems(
            snapshotRows(canonicalSnapshot),
            snapshotRows(legacySnapshot),
            {
                locationCurrency: currency,
                organizationCurrency:
                    organization.defaultCurrency || currency,
            }
        );
        if (!items.length && !normalizeBusinessProfile(location, organization).capabilities.serviceRequests) {
            catalogError(
                409,
                'catalog_empty',
                'Add at least one item before publishing'
            );
        }
        const overrides = buildOverrides(
            snapshotRows(overridesSnapshot),
            items
        );
        const incompleteCurrencyOverrides = items
            .map((item) => ({
                item,
                status: currencyOverrideStatus(
                    item,
                    overrides.get(item.id),
                    currency
                ),
            }))
            .filter(({ status }) => !status.complete);
        if (incompleteCurrencyOverrides.length) {
            catalogError(
                409,
                'catalog_currency_override_required',
                'Every item and modifier needs an explicit location price before publishing in a different currency'
            );
        }
        const effectiveItems = items
            .map((item) => effectiveCatalogItem(
                item,
                overrides.get(item.id),
                currency
            ));
        if (!effectiveItems.some((item) => item.available !== false) && !normalizeBusinessProfile(location, organization).capabilities.serviceRequests) {
            catalogError(
                409,
                'catalog_unavailable',
                'At least one item must be available before publishing'
            );
        }

        const slug = cleanString(location.slug, 120, 'location.slug', {
            required: true,
        }).toLowerCase();
        if (!/^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/.test(slug)) {
            catalogError(409, 'catalog_invalid', 'Location slug is invalid');
        }
        const publicRef = db.collection('publicCatalogs').doc(slug);
        const publicSnapshot = await transaction.get(publicRef);
        if (
            publicSnapshot.exists &&
            (
                publicSnapshot.data()?.orgId !== orgId ||
                publicSnapshot.data()?.locationId !== locationId
            )
        ) {
            catalogError(
                409,
                'catalog_slug_conflict',
                'Location slug is already in use'
            );
        }
        const privateSettings = privateSettingsSnapshot.exists
            ? privateSettingsSnapshot.data() || {}
            : {};
        if (
            privateSettingsSnapshot.exists &&
            (
                privateSettings.orgId !== orgId ||
                privateSettings.locationId !== locationId
            )
        ) {
            catalogError(
                409,
                'catalog_private_settings_invalid',
                'Location payment settings are invalid'
            );
        }
        const profile = profileSnapshot.exists
            ? profileSnapshot.data() || {}
            : legacyProfileSnapshot?.exists
                ? legacyProfileSnapshot.data() || {}
                : {};
        const config = configSnapshot.exists
            ? configSnapshot.data() || {}
            : legacyConfigSnapshot?.exists
                ? legacyConfigSnapshot.data() || {}
                : {};
        const contact = configuredPublicContact(location, profile, config);
        if (!contact.phone && !contact.email) {
            catalogError(
                409,
                'catalog_contact_required',
                'Add a valid public phone number or email before publishing'
            );
        }
        const normalizedHours = normalizeBusinessHours(
            location.businessHours ??
            location.hours ??
            profile.businessHours
        );
        if (!normalizedHours.valid || normalizedHours.configuredDays.size !== 7) {
            catalogError(
                409,
                'catalog_business_hours_required',
                'Configure valid business hours for every day before publishing'
            );
        }
        const fulfillmentMethods = normalizeFulfillmentMethods(
            location.fulfillmentMethods,
            config.orderTypes
        );
        if (!fulfillmentMethods.length && !normalizeBusinessProfile(location, organization).capabilities.serviceRequests) {
            catalogError(
                409,
                'catalog_fulfillment_required',
                'Enable at least one fulfillment method before publishing'
            );
        }
        const content = {
            slug,
            orgId,
            locationId,
            published: true,
            locale: cleanString(
                location.locale || organization.defaultLocale || 'en',
                20,
                'locale'
            ),
            currency,
            timezone: cleanString(
                location.timezone || 'UTC',
                80,
                'timezone'
            ),
            taxMode: ['none', 'exclusive', 'inclusive'].includes(location.taxMode)
                ? location.taxMode
                : 'none',
            taxRateBps: Number.isSafeInteger(Number(location.taxRateBps))
                ? Number(location.taxRateBps)
                : 0,
            businessHours: normalizedHours.hours,
            fulfillmentMethods,
            location: publicLocationProjection(location, profile, config),
            paymentHandoffs: publicPaymentHandoffMetadata(
                Array.isArray(privateSettings.paymentHandoffs)
                    ? privateSettings.paymentHandoffs
                    : []
            ),
            ...normalizeBusinessProfile(location, organization),
            deliveryPolicy: location.deliveryPolicy || null,
            items: effectiveItems,
            schemaVersion: SCHEMA_VERSION,
        };
        const contentHash = stableHash(content);
        const previousHash = cleanString(
            location.publishedCatalogHash,
            64,
            'publishedCatalogHash'
        );
        const previousRevision = cleanString(
            location.currentCatalogRevision,
            120,
            'currentCatalogRevision'
        );
        if (
            location.publishState === 'published' &&
            publicSnapshot.data()?.published === true &&
            previousHash === contentHash &&
            previousRevision
        ) {
            return {
                published: true,
                replayed: true,
                revision: previousRevision,
                catalog: { ...content, revision: previousRevision },
            };
        }

        const currentNumber = Number(location.catalogRevisionNumber || 0);
        if (!Number.isSafeInteger(currentNumber) || currentNumber < 0) {
            catalogError(
                409,
                'catalog_revision_invalid',
                'Catalog revision state is invalid'
            );
        }
        const revisionNumber = currentNumber + 1;
        const revision = `v${revisionNumber}-${contentHash.slice(0, 12)}`;
        const revisionRef = locationRef.collection('catalogRevisions').doc(
            revision
        );
        const revisionSnapshot = await transaction.get(revisionRef);
        if (revisionSnapshot.exists) {
            catalogError(
                409,
                'catalog_revision_conflict',
                'Catalog revision could not be created'
            );
        }
        const timestamp = FieldValue.serverTimestamp();
        const partitioned = partitionPublishedCatalog({ ...content, revision });
        const projection = partitioned.catalog;
        partitioned.pages.forEach((items, index) => transaction.set(
            db.collection('publicCatalogPages').doc(catalogPageDocumentId(slug, revision, index)),
            { orgId, locationId, slug, revision, index, items, createdAt: timestamp }
        ));
        transaction.set(revisionRef, {
            ...projection,
            contentHash,
            revisionNumber,
            createdAt: timestamp,
            createdBy: actor.uid,
        });
        transaction.set(publicRef, {
            ...projection,
            createdAt: publicSnapshot.data()?.createdAt || timestamp,
            updatedAt: timestamp,
        });
        transaction.update(locationRef, {
            publishState: 'published',
            currentCatalogRevision: revision,
            catalogRevisionNumber: revisionNumber,
            publishedCatalogHash: contentHash,
            catalogPublishedAt: timestamp,
            updatedAt: timestamp,
        });
        transaction.set(auditRef, {
            orgId,
            locationId,
            revision,
            type: 'catalog.published',
            actorUid: actor.uid,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        return {
            published: true,
            replayed: false,
            revision,
            catalog: projection,
        };
    });
}

export async function unpublishLocationCatalog(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const organizationRef = db.collection('organizations').doc(orgId);
    const locationRef = db.collection('locations').doc(locationId);
    const auditRef = db.collection('auditEvents').doc();
    return db.runTransaction(async (transaction) => {
        const [organizationSnapshot, locationSnapshot] = await Promise.all([
            transaction.get(organizationRef),
            transaction.get(locationRef),
        ]);
        const location = assertScope(
            organizationSnapshot,
            locationSnapshot,
            orgId,
            locationId
        );
        const slug = cleanString(location.slug, 120, 'location.slug', {
            required: true,
        });
        const publicRef = db.collection('publicCatalogs').doc(slug);
        const publicSnapshot = await transaction.get(publicRef);
        if (
            publicSnapshot.exists &&
            (
                publicSnapshot.data()?.orgId !== orgId ||
                publicSnapshot.data()?.locationId !== locationId
            )
        ) {
            catalogError(
                409,
                'catalog_slug_conflict',
                'Location slug is already in use'
            );
        }
        const timestamp = FieldValue.serverTimestamp();
        if (publicSnapshot.exists) transaction.delete(publicRef);
        transaction.update(locationRef, {
            publishState: 'draft',
            catalogUnpublishedAt: timestamp,
            updatedAt: timestamp,
        });
        transaction.set(auditRef, {
            orgId,
            locationId,
            revision: location.currentCatalogRevision || null,
            type: 'catalog.unpublished',
            actorUid: actor.uid,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        return {
            published: false,
            replayed: !publicSnapshot.exists &&
                location.publishState !== 'published',
        };
    });
}

export const __test__ = {
    buildItems,
    buildOverrides,
    effectiveCatalogItem,
    normalizeCatalogItem,
    normalizeOverride,
    stableHash,
};

export { loadPublishedCatalogItems };
