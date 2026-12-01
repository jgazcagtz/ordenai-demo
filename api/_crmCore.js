import { createHash } from 'node:crypto';
import { FieldValue, getAdminDb } from './_firebaseAdmin.js';
import { EnterpriseApiError } from './_enterpriseApi.js';
import {
    majorToMinorUnits,
    minorToMajorUnits,
    normalizeCurrencyCode,
} from './_currency.js';

const SCHEMA_VERSION = 1;
const MAX_SCOPE_SCAN = 2_000;
const MAX_LIST_LIMIT = 250;
const CONSENT_STATUSES = new Set(['unknown', 'opted_in', 'opted_out']);
const CONSENT_SOURCES = new Set([
    'customer_request',
    'web_form',
    'verbal',
    'written',
    'import',
    'staff_recorded',
]);
const SUPPRESSION_REASONS = new Set([
    'customer_request',
    'privacy_request',
    'duplicate',
    'invalid_contact',
    'other',
]);
const CREATE_FIELDS = new Set([
    'orgId',
    'locationId',
    'name',
    'phone',
    'email',
    'notes',
    'tags',
    'consentStatus',
    'consentSource',
]);
const UPDATE_FIELDS = new Set(CREATE_FIELDS);
const SUPPRESSION_FIELDS = new Set([
    'orgId',
    'locationId',
    'reason',
]);
const MERGE_FIELDS = new Set([
    'orgId',
    'locationId',
    'targetCustomerId',
]);
const MERGE_ROLES = new Set([
    'org_owner',
    'org_admin',
    'location_manager',
]);

function crmError(statusCode, code, message) {
    throw new EnterpriseApiError(statusCode, code, message);
}

function sha256(value) {
    return createHash('sha256').update(String(value)).digest('hex');
}

function cleanIdentifier(value, field) {
    const normalized = String(value || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(normalized)) {
        crmError(400, 'invalid_crm_request', `${field} is invalid`);
    }
    return normalized;
}

function assertObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        crmError(400, 'invalid_crm_request', 'A JSON customer object is required');
    }
}

function assertAllowedFields(value, allowed) {
    const unexpected = Object.keys(value).filter((field) => !allowed.has(field));
    if (unexpected.length) {
        crmError(
            400,
            'invalid_crm_request',
            `Unsupported customer field: ${unexpected[0]}`
        );
    }
}

function cleanText(value, field, maximum, {
    required = false,
    multiline = false,
} = {}) {
    if (value === undefined) {
        if (required) crmError(400, 'invalid_crm_request', `${field} is required`);
        return undefined;
    }
    if (typeof value !== 'string') {
        crmError(400, 'invalid_crm_request', `${field} must be text`);
    }
    const normalized = value.normalize('NFC').trim();
    const controlPattern = multiline
        ? /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/
        : /[\u0000-\u001F\u007F]/;
    if (
        controlPattern.test(normalized) ||
        normalized.length > maximum ||
        (required && !normalized)
    ) {
        crmError(400, 'invalid_crm_request', `${field} is invalid`);
    }
    return normalized;
}

export function normalizeCrmPhone(value, { required = false } = {}) {
    if (value === undefined || value === null || value === '') {
        if (required) crmError(400, 'invalid_crm_request', 'phone is required');
        return '';
    }
    if (typeof value !== 'string' || !/^\+?[\d\s().-]+$/.test(value.trim())) {
        crmError(400, 'invalid_crm_request', 'phone is invalid');
    }
    const raw = value.trim();
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 18) {
        crmError(400, 'invalid_crm_request', 'phone is invalid');
    }
    return `${raw.startsWith('+') ? '+' : ''}${digits}`;
}

export function normalizeCrmEmail(value) {
    if (value === undefined || value === null || value === '') return '';
    if (typeof value !== 'string') {
        crmError(400, 'invalid_crm_request', 'email is invalid');
    }
    const email = value.normalize('NFC').trim().toLowerCase();
    if (
        email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
        crmError(400, 'invalid_crm_request', 'email is invalid');
    }
    return email;
}

function cleanTags(value) {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length > 10) {
        crmError(400, 'invalid_crm_request', 'tags is invalid');
    }
    return [...new Set(value.map((tag, index) =>
        cleanText(tag, `tags[${index}]`, 40, { required: true })
    ))].sort((left, right) => left.localeCompare(right));
}

function cleanConsent(value, { required = false } = {}) {
    const status = value.consentStatus;
    const source = value.consentSource;
    if (status === undefined && source === undefined && !required) return null;
    if (!CONSENT_STATUSES.has(status)) {
        crmError(
            400,
            'invalid_crm_request',
            'consentStatus must be unknown, opted_in, or opted_out'
        );
    }
    if (status === 'unknown') {
        if (source !== undefined && source !== '') {
            crmError(
                400,
                'invalid_crm_request',
                'consentSource must be omitted when consent is unknown'
            );
        }
        return { status, source: '' };
    }
    if (!CONSENT_SOURCES.has(source)) {
        crmError(
            400,
            'invalid_crm_request',
            'An explicit consentSource is required'
        );
    }
    return { status, source };
}

function validateCreateInput(input) {
    assertObject(input);
    assertAllowedFields(input, CREATE_FIELDS);
    const orgId = cleanIdentifier(input.orgId, 'orgId');
    const locationId = cleanIdentifier(input.locationId, 'locationId');
    const name = cleanText(input.name, 'name', 120, { required: true });
    const phone = normalizeCrmPhone(input.phone);
    const email = normalizeCrmEmail(input.email);
    if (!phone && !email) {
        crmError(
            400,
            'invalid_crm_request',
            'A valid phone or email is required'
        );
    }
    return {
        orgId,
        locationId,
        name,
        phone,
        email,
        notes: input.notes === undefined
            ? undefined
            : cleanText(input.notes, 'notes', 2_000, { multiline: true }) || '',
        tags: cleanTags(input.tags),
        consent: cleanConsent(input, { required: true }),
    };
}

function validateUpdateInput(input) {
    assertObject(input);
    assertAllowedFields(input, UPDATE_FIELDS);
    const orgId = cleanIdentifier(input.orgId, 'orgId');
    const locationId = cleanIdentifier(input.locationId, 'locationId');
    const update = {};
    if (input.name !== undefined) {
        update.name = cleanText(input.name, 'name', 120, { required: true });
    }
    if (input.phone !== undefined) update.phone = normalizeCrmPhone(input.phone);
    if (input.email !== undefined) update.email = normalizeCrmEmail(input.email);
    if (input.notes !== undefined) {
        update.notes = cleanText(input.notes, 'notes', 2_000, { multiline: true }) || '';
    }
    if (input.tags !== undefined) update.tags = cleanTags(input.tags);
    const consent = cleanConsent(input);
    if (consent) update.consent = consent;
    if (!Object.keys(update).length) {
        crmError(400, 'invalid_crm_request', 'At least one customer field is required');
    }
    return { orgId, locationId, update };
}

function identityValues(customer) {
    const identities = [];
    const phone = normalizeCrmPhone(customer?.phone);
    const email = normalizeCrmEmail(customer?.email);
    if (phone) {
        identities.push({
            type: 'phone',
            normalized: phone.replace(/\D/g, ''),
            stored: phone,
        });
    }
    if (email) {
        identities.push({ type: 'email', normalized: email, stored: email });
    }
    return identities;
}

export function customerIdentityDocumentId(orgId, locationId, type, normalized) {
    return sha256(`${orgId}:${locationId}:${type}:${normalized}`);
}

function deterministicCustomerId(orgId, locationId, customer) {
    const identity = customer.phone
        ? `phone:${customer.phone}`
        : customer.email
            ? `email:${customer.email}`
            : '';
    return sha256(`${orgId}:${locationId}:${identity}`);
}

function timestampToIso(value) {
    if (typeof value === 'string') return value;
    const date = value?.toDate?.() || (value instanceof Date ? value : null);
    return date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function legacyRestaurantId(scope) {
    return scope.location.legacyRestaurantId || scope.locationId;
}

function belongsToScope(customer, scope) {
    return (
        customer?.orgId === scope.orgId &&
        customer?.locationId === scope.locationId
    ) || (
        !customer?.orgId &&
        customer?.restaurantId === legacyRestaurantId(scope)
    );
}

async function loadScope(db, orgId, locationId) {
    const [organizationSnapshot, locationSnapshot] = await Promise.all([
        db.collection('organizations').doc(orgId).get(),
        db.collection('locations').doc(locationId).get(),
    ]);
    if (
        !organizationSnapshot.exists ||
        !locationSnapshot.exists ||
        locationSnapshot.data()?.orgId !== orgId
    ) {
        crmError(404, 'location_not_found', 'Location not found');
    }
    return {
        orgId,
        locationId,
        organization: organizationSnapshot.data() || {},
        location: locationSnapshot.data() || {},
    };
}

async function loadScopedCustomerSnapshots(db, scope) {
    const [locationSnapshot, legacySnapshot] = await Promise.all([
        db.collection('customers')
            .where('locationId', '==', scope.locationId)
            .limit(MAX_SCOPE_SCAN + 1)
            .get(),
        db.collection('customers')
            .where('restaurantId', '==', legacyRestaurantId(scope))
            .limit(MAX_SCOPE_SCAN + 1)
            .get(),
    ]);
    if (
        locationSnapshot.docs.length > MAX_SCOPE_SCAN ||
        legacySnapshot.docs.length > MAX_SCOPE_SCAN
    ) {
        crmError(
            413,
            'crm_scope_too_large',
            'Customer scope is too large for this operation'
        );
    }
    const unique = new Map();
    for (const snapshot of [...locationSnapshot.docs, ...legacySnapshot.docs]) {
        if (belongsToScope(snapshot.data(), scope)) unique.set(snapshot.id, snapshot);
    }
    return [...unique.values()];
}

function identityMatches(customer, identity) {
    if (identity.type === 'phone') {
        return String(customer?.phone || '').replace(/\D/g, '') === identity.normalized;
    }
    return String(customer?.email || '').trim().toLowerCase() === identity.normalized;
}

async function findExistingIdentityCustomer(db, scope, identities) {
    const matches = (await loadScopedCustomerSnapshots(db, scope))
        .filter((snapshot) =>
            identities.some((identity) => identityMatches(snapshot.data(), identity))
        );
    if (matches.length > 1) {
        crmError(
            409,
            'customer_identity_conflict',
            'Customer identity is already associated with multiple records'
        );
    }
    return matches[0] || null;
}

function idempotencyKey(value) {
    const normalized = String(value || '').trim();
    if (
        normalized.length < 8 ||
        normalized.length > 128 ||
        !/^[a-zA-Z0-9._:-]+$/.test(normalized)
    ) {
        crmError(
            400,
            'idempotency_key_required',
            'A valid idempotency key is required'
        );
    }
    return normalized;
}

function requestHash(action, value) {
    return sha256(JSON.stringify({ action, value }));
}

function receiptReference(db, orgId, locationId, key) {
    return db.collection('crmIdempotency').doc(
        sha256(`${orgId}:${locationId}:${key}`)
    );
}

function identityReference(db, scope, identity) {
    return db.collection('customerIdentities').doc(
        customerIdentityDocumentId(
            scope.orgId,
            scope.locationId,
            identity.type,
            identity.normalized
        )
    );
}

function assertIdentityMapping(mapping, scope) {
    if (
        mapping.orgId !== scope.orgId ||
        mapping.locationId !== scope.locationId ||
        typeof mapping.customerId !== 'string'
    ) {
        crmError(
            409,
            'customer_identity_conflict',
            'Customer identity could not be resolved safely'
        );
    }
}

function customerConsentFields(consent, timestamp, actor) {
    return {
        consentStatus: consent.status,
        consentSource: consent.source || null,
        marketingConsent: consent.status === 'opted_in',
        marketingOptOut: consent.status === 'opted_out',
        consentUpdatedAt: timestamp,
        consentUpdatedBy: actor?.uid || null,
    };
}

function customerConsentStatus(customer) {
    if (customer?.suppressed === true || customer?.marketingOptOut === true) {
        return 'opted_out';
    }
    if (CONSENT_STATUSES.has(customer?.consentStatus)) {
        return customer.consentStatus;
    }
    return customer?.marketingConsent === true ? 'opted_in' : 'unknown';
}

function mergeConsent(destination, source) {
    const destinationStatus = customerConsentStatus(destination);
    const sourceStatus = customerConsentStatus(source);
    const suppressed = destination?.suppressed === true || source?.suppressed === true;
    const status = suppressed ||
        destinationStatus === 'opted_out' ||
        sourceStatus === 'opted_out'
        ? 'opted_out'
        : destinationStatus === 'opted_in' || sourceStatus === 'opted_in'
            ? 'opted_in'
            : 'unknown';
    const optedInSource = destinationStatus === 'opted_in'
        ? destination?.consentSource
        : sourceStatus === 'opted_in'
            ? source?.consentSource
            : null;
    return {
        status,
        source: status === 'unknown'
            ? null
            : status === 'opted_out'
                ? 'staff_recorded'
                : CONSENT_SOURCES.has(optedInSource)
                    ? optedInSource
                    : 'staff_recorded',
        suppressed,
        suppressionReason: destination?.suppressionReason ||
            source?.suppressionReason ||
            (suppressed ? 'duplicate' : ''),
    };
}

function customerCurrency(customer, fallbackCurrency = '') {
    const value = customer?.currency || fallbackCurrency;
    if (!value) {
        if (customer?.orgId || customer?.locationId) {
            crmError(
                409,
                'customer_currency_missing',
                'Scoped customer financial aggregates require a currency'
            );
        }
        // Truly unscoped legacy records historically used two decimals.
        return 'USD';
    }
    try {
        return normalizeCurrencyCode(value);
    } catch {
        crmError(409, 'customer_currency_invalid', 'Customer currency is invalid');
    }
}

function customerAmountMinor(customer, fallbackCurrency = '') {
    const currency = customerCurrency(customer, fallbackCurrency);
    let amount = customer?.totalSpentMinor;
    if (!Number.isSafeInteger(amount)) {
        try {
            amount = majorToMinorUnits(
                Number(customer?.totalSpent || 0),
                currency
            );
        } catch {
            amount = Number.NaN;
        }
    }
    if (!Number.isSafeInteger(amount) || amount < 0) {
        crmError(
            409,
            'customer_merge_invalid_aggregate',
            'Customer financial aggregates could not be merged safely'
        );
    }
    return amount;
}

function safeCustomerSum(left, right, field) {
    const value = left + right;
    if (!Number.isSafeInteger(value) || value < 0) {
        crmError(
            409,
            'customer_merge_invalid_aggregate',
            `${field} could not be merged safely`
        );
    }
    return value;
}

function timestampMillis(value) {
    const date = value?.toDate?.() || (value instanceof Date ? value : null);
    return date && Number.isFinite(date.getTime()) ? date.getTime() : null;
}

function earlierTimestamp(left, right) {
    const leftValue = timestampMillis(left);
    const rightValue = timestampMillis(right);
    if (leftValue === null) return right || null;
    if (rightValue === null) return left || null;
    return leftValue <= rightValue ? left : right;
}

function laterTimestamp(left, right) {
    const leftValue = timestampMillis(left);
    const rightValue = timestampMillis(right);
    if (leftValue === null) return right || null;
    if (rightValue === null) return left || null;
    return leftValue >= rightValue ? left : right;
}

function mergedList(left, right, maximum) {
    return [...new Set([
        ...(Array.isArray(left) ? left : []),
        ...(Array.isArray(right) ? right : []),
    ].map(String).filter(Boolean))].slice(0, maximum);
}

function serializeCustomer(customerId, customer) {
    const currency = customerCurrency(customer);
    const totalSpentMinor = customerAmountMinor(customer, currency);
    return {
        id: customerId,
        orgId: customer.orgId || null,
        locationId: customer.locationId || null,
        restaurantId: customer.restaurantId || customer.locationId || '',
        name: String(customer.name || ''),
        phone: String(customer.phone || ''),
        email: String(customer.email || ''),
        totalOrders: Math.max(0, Number(customer.totalOrders || 0)),
        totalSpentMinor: Math.max(0, totalSpentMinor),
        totalSpent: minorToMajorUnits(Math.max(0, totalSpentMinor), currency),
        currency: customer.currency ? currency : '',
        favoriteItems: Array.isArray(customer.favoriteItems)
            ? customer.favoriteItems.slice(0, 10).map(String)
            : [],
        notes: String(customer.notes || ''),
        tags: Array.isArray(customer.tags)
            ? customer.tags.slice(0, 10).map(String)
            : [],
        consentStatus: CONSENT_STATUSES.has(customer.consentStatus)
            ? customer.consentStatus
            : customer.marketingOptOut === true
                ? 'opted_out'
                : customer.marketingConsent === true
                    ? 'opted_in'
                    : 'unknown',
        consentSource: String(customer.consentSource || ''),
        marketingConsent: customer.marketingConsent === true,
        marketingOptOut: customer.marketingOptOut === true,
        suppressed: customer.suppressed === true,
        suppressionReason: String(customer.suppressionReason || ''),
        firstOrderDate: timestampToIso(customer.firstOrderDate),
        lastOrderDate: timestampToIso(customer.lastOrderDate),
        createdAt: timestampToIso(customer.createdAt),
        updatedAt: timestampToIso(customer.updatedAt),
        schemaVersion: Number(customer.schemaVersion || SCHEMA_VERSION),
    };
}

function mappingWrite(transaction, ref, identity, customerId, scope, timestamp) {
    transaction.set(ref, {
        orgId: scope.orgId,
        locationId: scope.locationId,
        customerId,
        type: identity.type,
        valueHash: sha256(identity.normalized),
        createdAt: timestamp,
        updatedAt: timestamp,
        schemaVersion: SCHEMA_VERSION,
    }, { merge: true });
}

function auditWrite(transaction, db, receiptId, {
    type,
    scope,
    customerId,
    actor,
    requestId,
    changedFields,
    metadata,
    timestamp,
}) {
    const ref = db.collection('auditEvents').doc(
        sha256(`crm-audit:${receiptId}`)
    );
    transaction.set(ref, {
        type,
        orgId: scope.orgId,
        locationId: scope.locationId,
        customerId,
        actor: {
            uid: actor?.uid || null,
            role: actor?.role || null,
            kind: actor?.kind || 'user',
        },
        changedFields,
        ...(metadata ? { metadata } : {}),
        requestId: requestId || null,
        createdAt: timestamp,
        schemaVersion: SCHEMA_VERSION,
    });
}

function receiptWrite(transaction, ref, {
    action,
    requestDigest,
    customerId,
    scope,
    timestamp,
}) {
    transaction.set(ref, {
        action,
        requestHash: requestDigest,
        customerId,
        orgId: scope.orgId,
        locationId: scope.locationId,
        createdAt: timestamp,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1_000),
        schemaVersion: SCHEMA_VERSION,
    });
}

function validateReceipt(receipt, digest, scope) {
    if (
        receipt.requestHash !== digest ||
        receipt.orgId !== scope.orgId ||
        receipt.locationId !== scope.locationId
    ) {
        crmError(
            409,
            'idempotency_conflict',
            'The idempotency key was already used for another request'
        );
    }
}

export async function listScopedCustomers(input, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const requestedLimit = input?.limit === undefined ? 200 : Number(input.limit);
    if (
        !Number.isSafeInteger(requestedLimit) ||
        requestedLimit < 1 ||
        requestedLimit > MAX_LIST_LIMIT
    ) {
        crmError(400, 'invalid_crm_request', 'limit is invalid');
    }
    const scope = await loadScope(db, orgId, locationId);
    const customers = (await loadScopedCustomerSnapshots(db, scope))
        .filter((snapshot) => {
            const customer = snapshot.data() || {};
            if (['erased', 'merged'].includes(customer.privacyStatus)) return false;
            return input.includeSuppressed === true || customer.suppressed !== true;
        })
        .sort((left, right) => {
            const orderDelta = Number(right.data()?.totalOrders || 0) -
                Number(left.data()?.totalOrders || 0);
            if (orderDelta) return orderDelta;
            return left.id.localeCompare(right.id);
        })
        .slice(0, requestedLimit)
        .map((snapshot) => serializeCustomer(snapshot.id, snapshot.data() || {}));
    return { customers };
}

export async function upsertScopedCustomer(input, options = {}) {
    const db = options.db || getAdminDb();
    const value = validateCreateInput(input);
    const scope = await loadScope(db, value.orgId, value.locationId);
    const key = idempotencyKey(options.idempotencyKey);
    const digest = requestHash('customer.upsert', value);
    const receiptRef = receiptReference(db, scope.orgId, scope.locationId, key);
    const incomingIdentities = identityValues(value);
    const scanned = await findExistingIdentityCustomer(db, scope, incomingIdentities);

    return db.runTransaction(async (transaction) => {
        const receiptSnapshot = await transaction.get(receiptRef);
        if (receiptSnapshot.exists) {
            const receipt = receiptSnapshot.data() || {};
            validateReceipt(receipt, digest, scope);
            const replayRef = db.collection('customers').doc(receipt.customerId);
            const replaySnapshot = await transaction.get(replayRef);
            if (!replaySnapshot.exists || !belongsToScope(replaySnapshot.data(), scope)) {
                crmError(409, 'idempotency_conflict', 'Customer receipt is incomplete');
            }
            return {
                created: false,
                replayed: true,
                customer: serializeCustomer(replaySnapshot.id, replaySnapshot.data() || {}),
            };
        }

        const incomingRefs = incomingIdentities.map((identity) => ({
            identity,
            ref: identityReference(db, scope, identity),
        }));
        const incomingSnapshots = [];
        for (const entry of incomingRefs) {
            incomingSnapshots.push(await transaction.get(entry.ref));
        }
        const mappedIds = new Set(
            incomingSnapshots
                .filter((snapshot) => snapshot.exists)
                .map((snapshot) => {
                    const mapping = snapshot.data() || {};
                    assertIdentityMapping(mapping, scope);
                    return mapping.customerId;
                })
        );
        if (mappedIds.size > 1) {
            crmError(
                409,
                'customer_identity_conflict',
                'Phone and email belong to different customer records'
            );
        }
        const mappedId = [...mappedIds][0] || '';
        if (scanned && mappedId && scanned.id !== mappedId) {
            crmError(
                409,
                'customer_identity_conflict',
                'Customer identity could not be resolved safely'
            );
        }
        const customerId = mappedId ||
            scanned?.id ||
            deterministicCustomerId(scope.orgId, scope.locationId, value);
        const customerRef = db.collection('customers').doc(customerId);
        const customerSnapshot = await transaction.get(customerRef);
        const existing = customerSnapshot.exists ? customerSnapshot.data() || {} : {};
        if (customerSnapshot.exists && !belongsToScope(existing, scope)) {
            crmError(409, 'customer_identity_conflict', 'Customer identity is unavailable');
        }

        const mergedIdentityCustomer = {
            phone: value.phone || existing.phone || '',
            email: value.email || existing.email || '',
        };
        const allIdentities = identityValues(mergedIdentityCustomer);
        const allEntries = allIdentities.map((identity) => ({
            identity,
            ref: identityReference(db, scope, identity),
        }));
        for (const entry of allEntries) {
            const alreadyRead = incomingRefs.find(({ ref }) => ref.id === entry.ref.id);
            const snapshot = alreadyRead
                ? incomingSnapshots[incomingRefs.indexOf(alreadyRead)]
                : await transaction.get(entry.ref);
            if (snapshot.exists) {
                const mapping = snapshot.data() || {};
                assertIdentityMapping(mapping, scope);
                if (mapping.customerId !== customerId) {
                    crmError(
                        409,
                        'customer_identity_conflict',
                        'Customer identity is already in use'
                    );
                }
            }
        }

        const timestamp = FieldValue.serverTimestamp();
        const created = !customerSnapshot.exists;
        const scopedExisting = {
            ...existing,
            orgId: existing.orgId || scope.orgId,
            locationId: existing.locationId || scope.locationId,
        };
        const currency = customerCurrency(
            scopedExisting,
            existing.currency || scope.location.currency || ''
        );
        const totalSpentMinor = customerAmountMinor(
            { ...scopedExisting, currency },
            currency
        );
        const customer = {
            orgId: scope.orgId,
            locationId: scope.locationId,
            restaurantId: legacyRestaurantId(scope),
            name: value.name,
            phone: mergedIdentityCustomer.phone,
            email: mergedIdentityCustomer.email,
            notes: value.notes === undefined
                ? String(existing.notes || '')
                : value.notes,
            tags: value.tags === undefined
                ? (
                    Array.isArray(existing.tags)
                        ? existing.tags.slice(0, 10)
                        : []
                )
                : value.tags,
            ...customerConsentFields(value.consent, timestamp, options.actor),
            totalOrders: Math.max(0, Number(existing.totalOrders || 0)),
            totalSpentMinor,
            totalSpent: minorToMajorUnits(totalSpentMinor, currency),
            currency,
            favoriteItems: Array.isArray(existing.favoriteItems)
                ? existing.favoriteItems.slice(0, 10)
                : [],
            firstOrderDate: existing.firstOrderDate || null,
            lastOrderDate: existing.lastOrderDate || null,
            createdAt: existing.createdAt || timestamp,
            updatedAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        };
        transaction.set(customerRef, customer, { merge: true });
        for (const entry of allEntries) {
            mappingWrite(
                transaction,
                entry.ref,
                entry.identity,
                customerId,
                scope,
                timestamp
            );
        }
        auditWrite(transaction, db, receiptRef.id, {
            type: created ? 'crm.customer_created' : 'crm.customer_upserted',
            scope,
            customerId,
            actor: options.actor,
            requestId: options.requestId,
            changedFields: [
                'name',
                ...(value.phone ? ['phone'] : []),
                ...(value.email ? ['email'] : []),
                ...(value.notes !== undefined ? ['notes'] : []),
                ...(value.tags !== undefined ? ['tags'] : []),
                'consentStatus',
            ],
            timestamp,
        });
        receiptWrite(transaction, receiptRef, {
            action: 'customer.upsert',
            requestDigest: digest,
            customerId,
            scope,
            timestamp,
        });
        return {
            created,
            replayed: false,
            customer: serializeCustomer(customerId, {
                ...existing,
                ...customer,
                createdAt: existing.createdAt || new Date(),
                updatedAt: new Date(),
            }),
        };
    });
}

export async function updateScopedCustomer(customerIdInput, input, options = {}) {
    const db = options.db || getAdminDb();
    const customerId = cleanIdentifier(customerIdInput, 'customerId');
    const value = validateUpdateInput(input);
    const scope = await loadScope(db, value.orgId, value.locationId);
    const key = idempotencyKey(options.idempotencyKey);
    const digest = requestHash('customer.update', { customerId, ...value });
    const receiptRef = receiptReference(db, scope.orgId, scope.locationId, key);
    const customerRef = db.collection('customers').doc(customerId);
    const preflightSnapshot = await customerRef.get();
    if (
        !preflightSnapshot.exists ||
        !belongsToScope(preflightSnapshot.data(), scope)
    ) {
        crmError(404, 'customer_not_found', 'Customer not found');
    }
    const preflightCustomer = preflightSnapshot.data() || {};
    const preflightIdentities = identityValues({
        phone: value.update.phone === undefined
            ? preflightCustomer.phone
            : value.update.phone,
        email: value.update.email === undefined
            ? preflightCustomer.email
            : value.update.email,
    });
    const preflightMatch = await findExistingIdentityCustomer(
        db,
        scope,
        preflightIdentities
    );
    if (preflightMatch && preflightMatch.id !== customerId) {
        crmError(
            409,
            'customer_identity_conflict',
            'Customer identity is already in use'
        );
    }

    return db.runTransaction(async (transaction) => {
        const receiptSnapshot = await transaction.get(receiptRef);
        if (receiptSnapshot.exists) {
            validateReceipt(receiptSnapshot.data() || {}, digest, scope);
            const replaySnapshot = await transaction.get(customerRef);
            if (!replaySnapshot.exists || !belongsToScope(replaySnapshot.data(), scope)) {
                crmError(409, 'idempotency_conflict', 'Customer receipt is incomplete');
            }
            return {
                changed: false,
                replayed: true,
                customer: serializeCustomer(customerId, replaySnapshot.data() || {}),
            };
        }
        const customerSnapshot = await transaction.get(customerRef);
        if (!customerSnapshot.exists || !belongsToScope(customerSnapshot.data(), scope)) {
            crmError(404, 'customer_not_found', 'Customer not found');
        }
        const existing = customerSnapshot.data() || {};
        if (['erased', 'merged'].includes(existing.privacyStatus)) {
            crmError(409, 'customer_unavailable', 'Customer data is not mutable');
        }
        const phone = value.update.phone === undefined
            ? String(existing.phone || '')
            : value.update.phone;
        const email = value.update.email === undefined
            ? String(existing.email || '')
            : value.update.email;
        if (!phone && !email) {
            crmError(
                400,
                'invalid_crm_request',
                'A valid phone or email is required'
            );
        }
        const identities = identityValues({ phone, email });
        const entries = identities.map((identity) => ({
            identity,
            ref: identityReference(db, scope, identity),
        }));
        for (const entry of entries) {
            const snapshot = await transaction.get(entry.ref);
            if (snapshot.exists) {
                const mapping = snapshot.data() || {};
                assertIdentityMapping(mapping, scope);
                if (mapping.customerId !== customerId) {
                    crmError(
                        409,
                        'customer_identity_conflict',
                        'Customer identity is already in use'
                    );
                }
            }
        }

        const timestamp = FieldValue.serverTimestamp();
        const update = {
            ...(value.update.name !== undefined ? { name: value.update.name } : {}),
            ...(value.update.phone !== undefined ? { phone } : {}),
            ...(value.update.email !== undefined ? { email } : {}),
            ...(value.update.notes !== undefined ? { notes: value.update.notes } : {}),
            ...(value.update.tags !== undefined ? { tags: value.update.tags } : {}),
            ...(value.update.consent
                ? customerConsentFields(value.update.consent, timestamp, options.actor)
                : {}),
            orgId: scope.orgId,
            locationId: scope.locationId,
            restaurantId: legacyRestaurantId(scope),
            updatedAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        };
        transaction.update(customerRef, update);
        for (const entry of entries) {
            mappingWrite(
                transaction,
                entry.ref,
                entry.identity,
                customerId,
                scope,
                timestamp
            );
        }
        const changedFields = Object.keys(value.update).flatMap((field) =>
            field === 'consent'
                ? ['consentStatus', 'consentSource']
                : [field]
        );
        auditWrite(transaction, db, receiptRef.id, {
            type: 'crm.customer_updated',
            scope,
            customerId,
            actor: options.actor,
            requestId: options.requestId,
            changedFields,
            timestamp,
        });
        receiptWrite(transaction, receiptRef, {
            action: 'customer.update',
            requestDigest: digest,
            customerId,
            scope,
            timestamp,
        });
        return {
            changed: true,
            replayed: false,
            customer: serializeCustomer(customerId, {
                ...existing,
                ...update,
                updatedAt: new Date(),
            }),
        };
    });
}

export async function suppressScopedCustomer(customerIdInput, input, options = {}) {
    const db = options.db || getAdminDb();
    const customerId = cleanIdentifier(customerIdInput, 'customerId');
    assertObject(input);
    assertAllowedFields(input, SUPPRESSION_FIELDS);
    const orgId = cleanIdentifier(input.orgId, 'orgId');
    const locationId = cleanIdentifier(input.locationId, 'locationId');
    if (!SUPPRESSION_REASONS.has(input.reason)) {
        crmError(400, 'invalid_crm_request', 'suppression reason is invalid');
    }
    const scope = await loadScope(db, orgId, locationId);
    const key = idempotencyKey(options.idempotencyKey);
    const digest = requestHash('customer.suppress', {
        customerId,
        orgId,
        locationId,
        reason: input.reason,
    });
    const receiptRef = receiptReference(db, orgId, locationId, key);
    const customerRef = db.collection('customers').doc(customerId);

    return db.runTransaction(async (transaction) => {
        const receiptSnapshot = await transaction.get(receiptRef);
        if (receiptSnapshot.exists) {
            validateReceipt(receiptSnapshot.data() || {}, digest, scope);
            const replaySnapshot = await transaction.get(customerRef);
            if (!replaySnapshot.exists || !belongsToScope(replaySnapshot.data(), scope)) {
                crmError(409, 'idempotency_conflict', 'Customer receipt is incomplete');
            }
            return {
                changed: false,
                replayed: true,
                customer: serializeCustomer(customerId, replaySnapshot.data() || {}),
            };
        }
        const customerSnapshot = await transaction.get(customerRef);
        if (!customerSnapshot.exists || !belongsToScope(customerSnapshot.data(), scope)) {
            crmError(404, 'customer_not_found', 'Customer not found');
        }
        const customer = customerSnapshot.data() || {};
        if (['erased', 'merged'].includes(customer.privacyStatus)) {
            crmError(409, 'customer_unavailable', 'Customer data is not mutable');
        }

        const timestamp = FieldValue.serverTimestamp();
        const update = {
            suppressed: true,
            suppressionReason: input.reason,
            suppressedAt: timestamp,
            suppressedBy: options.actor?.uid || null,
            consentStatus: 'opted_out',
            consentSource: input.reason === 'customer_request'
                ? 'customer_request'
                : 'staff_recorded',
            marketingConsent: false,
            marketingOptOut: true,
            consentUpdatedAt: timestamp,
            consentUpdatedBy: options.actor?.uid || null,
            updatedAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        };
        transaction.update(customerRef, update);
        auditWrite(transaction, db, receiptRef.id, {
            type: 'crm.customer_suppressed',
            scope,
            customerId,
            actor: options.actor,
            requestId: options.requestId,
            changedFields: [
                'suppressed',
                'suppressionReason',
                'consentStatus',
                'marketingConsent',
                'marketingOptOut',
            ],
            timestamp,
        });
        receiptWrite(transaction, receiptRef, {
            action: 'customer.suppress',
            requestDigest: digest,
            customerId,
            scope,
            timestamp,
        });
        return {
            changed: customer.suppressed !== true ||
                customer.suppressionReason !== input.reason,
            replayed: false,
            customer: serializeCustomer(customerId, {
                ...customer,
                ...update,
                updatedAt: new Date(),
            }),
        };
    });
}

export async function mergeScopedCustomers(sourceCustomerIdInput, input, options = {}) {
    const db = options.db || getAdminDb();
    if (!MERGE_ROLES.has(options.actor?.role)) {
        crmError(
            403,
            'access_forbidden',
            'Customer merge permission is required'
        );
    }
    const sourceCustomerId = cleanIdentifier(
        sourceCustomerIdInput,
        'sourceCustomerId'
    );
    assertObject(input);
    assertAllowedFields(input, MERGE_FIELDS);
    const orgId = cleanIdentifier(input.orgId, 'orgId');
    const locationId = cleanIdentifier(input.locationId, 'locationId');
    const targetCustomerId = cleanIdentifier(
        input.targetCustomerId,
        'targetCustomerId'
    );
    if (sourceCustomerId === targetCustomerId) {
        crmError(
            400,
            'invalid_customer_merge',
            'Source and target customers must be different'
        );
    }
    const scope = await loadScope(db, orgId, locationId);
    const key = idempotencyKey(options.idempotencyKey);
    const value = {
        orgId,
        locationId,
        sourceCustomerId,
        targetCustomerId,
    };
    const digest = requestHash('customer.merge', value);
    const receiptRef = receiptReference(db, orgId, locationId, key);
    const sourceRef = db.collection('customers').doc(sourceCustomerId);
    const targetRef = db.collection('customers').doc(targetCustomerId);
    const aliasRef = db.collection('customerAliases').doc(
        sha256(`${orgId}:${locationId}:${sourceCustomerId}`)
    );

    return db.runTransaction(async (transaction) => {
        const receiptSnapshot = await transaction.get(receiptRef);
        if (receiptSnapshot.exists) {
            const receipt = receiptSnapshot.data() || {};
            validateReceipt(receipt, digest, scope);
            const replaySnapshot = await transaction.get(targetRef);
            if (
                receipt.customerId !== targetCustomerId ||
                !replaySnapshot.exists ||
                !belongsToScope(replaySnapshot.data(), scope)
            ) {
                crmError(409, 'idempotency_conflict', 'Customer receipt is incomplete');
            }
            return {
                merged: true,
                replayed: true,
                sourceCustomerId,
                targetCustomerId,
                customer: serializeCustomer(
                    targetCustomerId,
                    replaySnapshot.data() || {}
                ),
            };
        }

        const [sourceSnapshot, targetSnapshot, aliasSnapshot] = await Promise.all([
            transaction.get(sourceRef),
            transaction.get(targetRef),
            transaction.get(aliasRef),
        ]);
        if (
            !sourceSnapshot.exists ||
            !belongsToScope(sourceSnapshot.data(), scope) ||
            !targetSnapshot.exists ||
            !belongsToScope(targetSnapshot.data(), scope)
        ) {
            crmError(404, 'customer_not_found', 'Customer not found');
        }
        const source = sourceSnapshot.data() || {};
        const target = targetSnapshot.data() || {};
        if (['erased', 'merged'].includes(source.privacyStatus) ||
            ['erased', 'merged'].includes(target.privacyStatus)) {
            crmError(
                409,
                'customer_unavailable',
                'Erased or previously merged customers cannot be merged'
            );
        }
        if (
            (source.orgId && source.orgId !== scope.orgId) ||
            (target.orgId && target.orgId !== scope.orgId)
        ) {
            crmError(404, 'customer_not_found', 'Customer not found');
        }
        const sourceLocationId = source.locationId ||
            (
                source.restaurantId === legacyRestaurantId(scope)
                    ? scope.locationId
                    : ''
            );
        const targetLocationId = target.locationId ||
            (
                target.restaurantId === legacyRestaurantId(scope)
                    ? scope.locationId
                    : ''
            );
        if (
            sourceLocationId !== targetLocationId ||
            sourceLocationId !== scope.locationId
        ) {
            crmError(
                409,
                'customer_merge_location_conflict',
                'Customers must belong to the same location'
            );
        }
        if (aliasSnapshot.exists) {
            const alias = aliasSnapshot.data() || {};
            if (
                alias.orgId !== orgId ||
                alias.locationId !== locationId ||
                alias.sourceCustomerId !== sourceCustomerId ||
                alias.targetCustomerId !== targetCustomerId
            ) {
                crmError(
                    409,
                    'customer_alias_conflict',
                    'Customer alias could not be created safely'
                );
            }
        }

        const sourceCurrency = source.currency
            ? customerCurrency(source)
            : '';
        const targetCurrency = target.currency
            ? customerCurrency(target)
            : '';
        if (
            sourceCurrency &&
            targetCurrency &&
            sourceCurrency !== targetCurrency
        ) {
            crmError(
                409,
                'customer_currency_conflict',
                'Customers with different currencies cannot be merged'
            );
        }

        const identities = [
            ...identityValues(source),
            ...identityValues(target),
        ];
        const entries = [...new Map(
            identities.map((identity) => [
                `${identity.type}:${identity.normalized}`,
                {
                    identity,
                    ref: identityReference(db, scope, identity),
                },
            ])
        ).values()];
        for (const entry of entries) {
            const mappingSnapshot = await transaction.get(entry.ref);
            if (!mappingSnapshot.exists) continue;
            const mapping = mappingSnapshot.data() || {};
            assertIdentityMapping(mapping, scope);
            if (![sourceCustomerId, targetCustomerId].includes(mapping.customerId)) {
                crmError(
                    409,
                    'customer_identity_conflict',
                    'Customer identity is already in use'
                );
            }
        }

        const timestamp = FieldValue.serverTimestamp();
        const consent = mergeConsent(target, source);
        const totalOrders = safeCustomerSum(
            Math.max(0, Number(target.totalOrders || 0)),
            Math.max(0, Number(source.totalOrders || 0)),
            'totalOrders'
        );
        const mergedCurrency = targetCurrency ||
            sourceCurrency ||
            customerCurrency(
                { orgId, locationId },
                scope.location.currency || ''
            );
        const totalSpentMinor = safeCustomerSum(
            customerAmountMinor({ ...target, currency: mergedCurrency }),
            customerAmountMinor({ ...source, currency: mergedCurrency }),
            'totalSpentMinor'
        );
        const mergedCustomer = {
            orgId,
            locationId,
            restaurantId: legacyRestaurantId(scope),
            name: String(target.name || source.name || 'Customer').slice(0, 120),
            phone: String(target.phone || source.phone || ''),
            email: String(target.email || source.email || ''),
            notes: [target.notes, source.notes]
                .map((note) => String(note || '').trim())
                .filter(Boolean)
                .filter((note, index, values) => values.indexOf(note) === index)
                .join('\n\n')
                .slice(0, 2_000),
            tags: mergedList(target.tags, source.tags, 10),
            favoriteItems: mergedList(
                target.favoriteItems,
                source.favoriteItems,
                10
            ),
            totalOrders,
            totalSpentMinor,
            totalSpent: minorToMajorUnits(totalSpentMinor, mergedCurrency),
            currency: mergedCurrency,
            firstOrderDate: earlierTimestamp(
                target.firstOrderDate,
                source.firstOrderDate
            ),
            lastOrderDate: laterTimestamp(
                target.lastOrderDate,
                source.lastOrderDate
            ),
            consentStatus: consent.status,
            consentSource: consent.source,
            marketingConsent: consent.status === 'opted_in' && !consent.suppressed,
            marketingOptOut: consent.status === 'opted_out' || consent.suppressed,
            suppressed: consent.suppressed,
            suppressionReason: consent.suppressionReason,
            consentUpdatedAt: timestamp,
            consentUpdatedBy: options.actor?.uid || null,
            mergedSourceCount: Math.max(
                0,
                Number(target.mergedSourceCount || 0)
            ) + 1 + Math.max(0, Number(source.mergedSourceCount || 0)),
            updatedAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        };
        const tombstone = {
            orgId,
            locationId,
            restaurantId: legacyRestaurantId(scope),
            name: 'Merged customer',
            phone: '',
            email: '',
            notes: '',
            tags: [],
            favoriteItems: [],
            totalOrders: 0,
            totalSpentMinor: 0,
            totalSpent: 0,
            currency: targetCurrency || sourceCurrency || scope.location.currency || '',
            consentStatus: 'opted_out',
            consentSource: 'staff_recorded',
            marketingConsent: false,
            marketingOptOut: true,
            suppressed: true,
            suppressionReason: 'duplicate',
            privacyStatus: 'merged',
            aliasToCustomerId: targetCustomerId,
            mergedAt: timestamp,
            mergedBy: options.actor?.uid || null,
            createdAt: source.createdAt || timestamp,
            updatedAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        };

        transaction.set(targetRef, mergedCustomer, { merge: true });
        transaction.set(sourceRef, tombstone, { merge: false });
        transaction.set(aliasRef, {
            orgId,
            locationId,
            sourceCustomerId,
            targetCustomerId,
            status: 'active',
            createdAt: timestamp,
            createdBy: options.actor?.uid || null,
            schemaVersion: SCHEMA_VERSION,
        });
        for (const entry of entries) {
            mappingWrite(
                transaction,
                entry.ref,
                entry.identity,
                targetCustomerId,
                scope,
                timestamp
            );
        }
        auditWrite(transaction, db, receiptRef.id, {
            type: 'crm.customers_merged',
            scope,
            customerId: targetCustomerId,
            actor: options.actor,
            requestId: options.requestId,
            changedFields: [
                'identityAliases',
                'consentStatus',
                'suppressed',
                'totalOrders',
                'totalSpentMinor',
            ],
            metadata: {
                sourceCustomerId,
                targetCustomerId,
                sourceTombstoned: true,
                suppressionPreserved: consent.suppressed ||
                    consent.status === 'opted_out',
            },
            timestamp,
        });
        receiptWrite(transaction, receiptRef, {
            action: 'customer.merge',
            requestDigest: digest,
            customerId: targetCustomerId,
            scope,
            timestamp,
        });
        return {
            merged: true,
            replayed: false,
            sourceCustomerId,
            targetCustomerId,
            customer: serializeCustomer(targetCustomerId, {
                ...target,
                ...mergedCustomer,
                updatedAt: new Date(),
            }),
        };
    });
}

export const __test__ = {
    belongsToScope,
    deterministicCustomerId,
    identityValues,
    mergeConsent,
    serializeCustomer,
    validateCreateInput,
    validateUpdateInput,
};
