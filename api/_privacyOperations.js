import { createHash } from 'node:crypto';
import { FieldValue, getAdminDb } from './_firebaseAdmin.js';
import { EnterpriseApiError } from './_enterpriseApi.js';
import {
    majorToMinorUnits,
    minorToMajorUnits,
    normalizeCurrencyCode,
} from './_currency.js';

const SCHEMA_VERSION = 1;
const MAX_CUSTOMER_SCOPE_SCAN = 5_000;
const MAX_CUSTOMER_MESSAGES = 500;
const MAX_ERASURE_MUTATIONS = 450;
const MAX_ORGANIZATION_COLLECTION = 2_000;
const MAX_ORGANIZATION_DOCUMENTS = 10_000;
const MAX_ORGANIZATION_CATALOG_LOCATIONS = 250;
const MAX_CUSTOMER_EXPORT_BYTES = 2 * 1024 * 1024;
const MAX_ORGANIZATION_EXPORT_BYTES = 8 * 1024 * 1024;
const DELETION_REQUEST_STATUSES = new Set([
    'pending_review',
    'approved',
    'rejected',
    'cancelled',
]);

const SECURITY_KEY_PATTERN =
    /(secret|password|credential|private.?key|api.?key|token.?hash|encrypted|signature)/i;
const ORGANIZATION_EXPORT_COLLECTIONS = Object.freeze([
    'locations',
    'customers',
    'orders',
    'reservations',
    'products',
    'categories',
    'tables',
    'expenses',
    'orderEvents',
    'reservationEvents',
    'auditEvents',
    'notifications',
    'channelConversations',
    'channelWebhookEvents',
    'publicCatalogs',
]);
const STRICT_ORGANIZATION_EXPORT_COLLECTIONS = Object.freeze([
    'inventoryIngredients',
    'inventorySuppliers',
    'inventoryRecipes',
    'inventoryReceivings',
    'inventoryStocks',
    'inventoryLedger',
    'inventoryTransfers',
    'inventoryPurchaseOrders',
    'inventoryStockCounts',
    'kitchenStations',
    'kdsEvents',
    'dailyReportAggregates',
]);
const LOCATION_SCOPE_FIELDS = Object.freeze([
    'locationId',
    'sourceLocationId',
    'destinationLocationId',
    'counterpartLocationId',
]);
const RETENTION_FIELDS = new Set([
    'enabled',
    'customerInactivityDays',
    'completedReservationDays',
    'channelConversationDays',
    'legalHold',
]);
const DEFAULT_RETENTION_POLICY = Object.freeze({
    enabled: false,
    customerInactivityDays: 730,
    completedReservationDays: 365,
    channelConversationDays: 180,
    legalHold: false,
    mode: 'pseudonymize',
    schemaVersion: SCHEMA_VERSION,
});

function privacyError(statusCode, code, message) {
    throw new EnterpriseApiError(statusCode, code, message);
}

function cleanIdentifier(value, field) {
    const identifier = typeof value === 'string' ? value.trim() : '';
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(identifier)) {
        privacyError(400, 'invalid_privacy_request', `${field} is invalid`);
    }
    return identifier;
}

function cleanIdempotencyKey(value) {
    const key = typeof value === 'string' ? value.trim() : '';
    if (
        key.length < 8 ||
        key.length > 128 ||
        !/^[a-zA-Z0-9._:-]+$/.test(key)
    ) {
        privacyError(
            400,
            'idempotency_key_required',
            'A valid idempotency key is required'
        );
    }
    return key;
}

function cleanReason(value, {
    required = false,
    field = 'reason',
} = {}) {
    if (value === undefined || value === null || value === '') {
        if (required) {
            privacyError(400, 'invalid_privacy_request', `${field} is required`);
        }
        return '';
    }
    if (typeof value !== 'string') {
        privacyError(400, 'invalid_privacy_request', `${field} must be text`);
    }
    const reason = value.normalize('NFC').trim();
    if (
        reason.length > 1_000 ||
        /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(reason)
    ) {
        privacyError(400, 'invalid_privacy_request', `${field} is invalid`);
    }
    if (required && !reason) {
        privacyError(400, 'invalid_privacy_request', `${field} is required`);
    }
    return reason;
}

function hash(value) {
    return createHash('sha256').update(String(value)).digest('hex');
}

function stableStringify(value) {
    if (Array.isArray(value)) {
        return `[${value.map((item) => stableStringify(item)).join(',')}]`;
    }
    if (value && typeof value === 'object') {
        return `{${Object.keys(value)
            .sort()
            .map((key) =>
                `${JSON.stringify(key)}:${stableStringify(value[key])}`
            )
            .join(',')}}`;
    }
    const serialized = JSON.stringify(value);
    return serialized === undefined ? 'null' : serialized;
}

function asDate(value) {
    const date = value?.toDate?.() || (value instanceof Date ? value : null);
    return date && Number.isFinite(date.getTime()) ? date : null;
}

function normalizePhone(value) {
    const digits = String(value || '').replace(/\D/g, '');
    return digits.length >= 7 ? digits : '';
}

function normalizeEmail(value) {
    const email = String(value || '').trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
}

function publicTimestamp(value) {
    const date = asDate(value);
    return date ? date.toISOString() : value;
}

function sanitizeForExport(value, key = '') {
    if (SECURITY_KEY_PATTERN.test(key)) return '[REDACTED]';
    const date = asDate(value);
    if (date) return date.toISOString();
    if (Array.isArray(value)) {
        return value.map((item) => sanitizeForExport(item));
    }
    if (value && typeof value === 'object') {
        const result = {};
        for (const [childKey, childValue] of Object.entries(value)) {
            if (SECURITY_KEY_PATTERN.test(childKey)) {
                result[childKey] = '[REDACTED]';
            } else {
                result[childKey] = sanitizeForExport(childValue, childKey);
            }
        }
        return result;
    }
    if (typeof value === 'bigint') return value.toString();
    return value;
}

function exportDocument(snapshot) {
    return {
        ...sanitizeForExport(snapshot.data() || {}),
        id: snapshot.id,
    };
}

function ensureExportSize(payload, maxBytes, code) {
    const bytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
    if (bytes > maxBytes) {
        privacyError(
            413,
            code,
            'The export is too large for synchronous delivery'
        );
    }
    return bytes;
}

function belongsToOrganization(data, orgId) {
    return data?.orgId === orgId ||
        (!data?.orgId && data?.restaurantId === orgId);
}

async function scopedCollectionDocuments(db, collectionName, orgId, limit) {
    const queries = [
        db.collection(collectionName).where('orgId', '==', orgId).limit(limit + 1),
        db.collection(collectionName).where('restaurantId', '==', orgId).limit(limit + 1),
    ];
    const snapshots = await Promise.all(queries.map((query) => query.get()));
    const documents = new Map();
    for (const snapshot of snapshots) {
        for (const document of snapshot.docs) {
            if (belongsToOrganization(document.data(), orgId)) {
                documents.set(document.ref.path, document);
            }
        }
    }
    if (documents.size > limit) {
        privacyError(
            413,
            'privacy_scope_too_large',
            'The tenant data set requires an asynchronous privacy job'
        );
    }
    return [...documents.values()].sort((left, right) =>
        left.ref.path.localeCompare(right.ref.path)
    );
}

function recordMatchesCustomer(data, customerId, phone, email) {
    if (data?.customerId === customerId) return true;
    const phoneCandidates = [
        data?.phone,
        data?.customerPhone,
        data?.customer?.phone,
        data?.orderDetails?.customerPhone,
        data?.customer?.phoneNumber,
        data?.externalConversationId,
        data?.channelCustomerId,
    ].map(normalizePhone).filter(Boolean);
    const emailCandidates = [
        data?.email,
        data?.customerEmail,
        data?.customer?.email,
        data?.orderDetails?.customerEmail,
    ].map(normalizeEmail).filter(Boolean);
    return Boolean(
        (phone && phoneCandidates.includes(phone)) ||
        (email && emailCandidates.includes(email))
    );
}

async function loadCustomerScope(db, orgId, customerId, {
    includeMessages = true,
} = {}) {
    const customerRef = db.collection('customers').doc(customerId);
    const customerSnapshot = await customerRef.get();
    if (
        !customerSnapshot.exists ||
        !belongsToOrganization(customerSnapshot.data(), orgId)
    ) {
        privacyError(404, 'customer_not_found', 'Customer not found');
    }
    const customer = customerSnapshot.data() || {};
    const phone = normalizePhone(customer.phone || customer.customerPhone);
    const email = normalizeEmail(customer.email || customer.customerEmail);
    const tenantCustomers = await scopedCollectionDocuments(
        db,
        'customers',
        orgId,
        MAX_CUSTOMER_SCOPE_SCAN
    );
    const ambiguousIdentity = tenantCustomers.some((snapshot) => {
        if (snapshot.id === customerId) return false;
        const candidate = snapshot.data() || {};
        const candidatePhone = normalizePhone(
            candidate.phone || candidate.customerPhone
        );
        const candidateEmail = normalizeEmail(
            candidate.email || candidate.customerEmail
        );
        return Boolean(
            (phone && candidatePhone === phone) ||
            (email && candidateEmail === email)
        );
    });
    if (ambiguousIdentity) {
        privacyError(
            409,
            'customer_identity_ambiguous',
            'Duplicate customer identities must be reviewed before privacy processing'
        );
    }
    const [
        orders,
        reservations,
        conversations,
        webhookEvents,
        notifications,
    ] = await Promise.all([
        scopedCollectionDocuments(db, 'orders', orgId, MAX_CUSTOMER_SCOPE_SCAN),
        scopedCollectionDocuments(db, 'reservations', orgId, MAX_CUSTOMER_SCOPE_SCAN),
        scopedCollectionDocuments(
            db,
            'channelConversations',
            orgId,
            MAX_CUSTOMER_SCOPE_SCAN
        ),
        scopedCollectionDocuments(
            db,
            'channelWebhookEvents',
            orgId,
            MAX_CUSTOMER_SCOPE_SCAN
        ),
        scopedCollectionDocuments(db, 'notifications', orgId, MAX_CUSTOMER_SCOPE_SCAN),
    ]);
    const relatedOrders = orders.filter((snapshot) =>
        recordMatchesCustomer(snapshot.data(), customerId, phone, email)
    );
    const relatedReservations = reservations.filter((snapshot) =>
        recordMatchesCustomer(snapshot.data(), customerId, phone, email)
    );
    const relatedConversations = conversations.filter((snapshot) =>
        recordMatchesCustomer(snapshot.data(), customerId, phone, email)
    );
    const relatedWebhookEvents = webhookEvents.filter((snapshot) =>
        recordMatchesCustomer(snapshot.data(), customerId, phone, email)
    );
    const orderIds = new Set(relatedOrders.map((snapshot) => snapshot.id));
    const reservationIds = new Set(
        relatedReservations.map((snapshot) => snapshot.id)
    );
    const relatedNotifications = notifications.filter((snapshot) => {
        const metadata = snapshot.data()?.metadata || {};
        return orderIds.has(metadata.orderId) ||
            reservationIds.has(metadata.reservationId);
    });
    const messages = [];
    if (includeMessages) {
        for (const conversation of relatedConversations) {
            const snapshot = await conversation.ref
                .collection('messages')
                .limit(MAX_CUSTOMER_MESSAGES + 1)
                .get();
            if (snapshot.docs.length > MAX_CUSTOMER_MESSAGES) {
                privacyError(
                    413,
                    'privacy_scope_too_large',
                    'The customer conversation requires an asynchronous privacy job'
                );
            }
            messages.push(...snapshot.docs.map((message) => ({
                conversationId: conversation.id,
                snapshot: message,
            })));
        }
    }

    return {
        customerRef,
        customerSnapshot,
        customer,
        orders: relatedOrders,
        reservations: relatedReservations,
        conversations: relatedConversations,
        webhookEvents: relatedWebhookEvents,
        notifications: relatedNotifications,
        messages,
    };
}

async function writeAuditEvent(db, {
    orgId,
    type,
    actor,
    requestId,
    subjectHash = null,
    metadata = {},
}) {
    const ref = db.collection('auditEvents').doc();
    await ref.set({
        orgId,
        locationId: null,
        type,
        actorUid: actor?.uid || null,
        actorRole: actor?.role || null,
        subjectHash,
        metadata,
        requestId: requestId || null,
        createdAt: FieldValue.serverTimestamp(),
        schemaVersion: SCHEMA_VERSION,
    });
}

export async function exportCustomerData(input, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const customerId = cleanIdentifier(input?.customerId, 'customerId');
    const scope = await loadCustomerScope(db, orgId, customerId);
    const payload = {
        format: 'ordenai.customer-export',
        version: 1,
        generatedAt: new Date().toISOString(),
        organizationId: orgId,
        customer: exportDocument(scope.customerSnapshot),
        orders: scope.orders.map(exportDocument),
        reservations: scope.reservations.map(exportDocument),
        channelConversations: scope.conversations.map(exportDocument),
        channelEvents: scope.webhookEvents.map(exportDocument),
        channelMessages: scope.messages.map(({ conversationId, snapshot }) => ({
            conversationId,
            ...exportDocument(snapshot),
        })),
        notifications: scope.notifications.map(exportDocument),
    };
    const bytes = ensureExportSize(
        payload,
        MAX_CUSTOMER_EXPORT_BYTES,
        'customer_export_too_large'
    );
    await writeAuditEvent(db, {
        orgId,
        type: 'privacy.customer_exported',
        actor: options.actor,
        requestId: options.requestId,
        subjectHash: hash(`${orgId}:${customerId}`),
        metadata: {
            bytes,
            orderCount: scope.orders.length,
            reservationCount: scope.reservations.length,
            conversationCount: scope.conversations.length,
            channelEventCount: scope.webhookEvents.length,
        },
    });
    return payload;
}

function pseudonymizedCustomer(customer, orgId, customerId, timestamp) {
    let currency = null;
    if (customer.currency) {
        try {
            currency = normalizeCurrencyCode(customer.currency);
        } catch {
            privacyError(409, 'customer_currency_invalid', 'Customer currency is invalid');
        }
    }
    let totalSpentMinor = customer.totalSpentMinor;
    if (!Number.isSafeInteger(totalSpentMinor)) {
        if (!currency && (customer.orgId || customer.locationId)) {
            privacyError(
                409,
                'customer_currency_missing',
                'Scoped customer financial aggregates require a currency'
            );
        }
        try {
            // Only truly unscoped legacy records retain the two-decimal fallback.
            totalSpentMinor = majorToMinorUnits(
                Number(customer.totalSpent || 0),
                currency || 'USD'
            );
        } catch {
            privacyError(
                409,
                'customer_total_invalid',
                'Customer financial aggregates could not be preserved safely'
            );
        }
    }
    const totalSpent = currency
        ? minorToMajorUnits(totalSpentMinor, currency)
        : Number(customer.totalSpent || 0);
    return {
        orgId,
        locationId: customer.locationId || null,
        restaurantId: customer.restaurantId || customer.locationId || orgId,
        name: 'Erased customer',
        phone: '',
        email: '',
        marketingConsent: false,
        totalOrders: Number(customer.totalOrders || 0),
        totalSpentMinor,
        totalSpent,
        currency,
        firstOrderDate: customer.firstOrderDate || null,
        lastOrderDate: customer.lastOrderDate || null,
        createdAt: customer.createdAt || timestamp,
        updatedAt: timestamp,
        privacyStatus: 'erased',
        erasedAt: timestamp,
        pseudonymousId: hash(`${orgId}:${customerId}:erased`).slice(0, 24),
        schemaVersion: SCHEMA_VERSION,
    };
}

function orderRedaction(order, timestamp) {
    return {
        customer: {
            name: 'Erased customer',
            phone: '',
            email: '',
            marketingConsent: false,
        },
        customerName: 'Erased customer',
        customerPhone: '',
        deliveryAddress: '',
        notes: '',
        fulfillment: {
            ...(order.fulfillment || {}),
            address: '',
            notes: '',
        },
        items: (Array.isArray(order.items) ? order.items : []).map((item) => ({
            ...item,
            notes: '',
        })),
        conversationTranscript: [],
        channelCustomerId: '',
        providerMetadata: {},
        privacyStatus: 'customer_erased',
        customerErasedAt: timestamp,
        updatedAt: timestamp,
    };
}

function reservationRedaction(timestamp) {
    return {
        customer: {
            name: 'Erased customer',
            phone: '',
            email: '',
            marketingConsent: false,
        },
        customerName: 'Erased customer',
        customerPhone: '',
        customerEmail: '',
        notes: '',
        confirmationTokenHash: '[REDACTED]',
        privacyStatus: 'customer_erased',
        customerErasedAt: timestamp,
        updatedAt: timestamp,
    };
}

function conversationRedaction(timestamp) {
    return {
        customer: {},
        orderDetails: {},
        externalConversationId: 'erased',
        cart: [],
        privacyStatus: 'customer_erased',
        customerErasedAt: timestamp,
        updatedAt: timestamp,
    };
}

function notificationRedaction(notification, timestamp) {
    const metadata = notification.metadata || {};
    return {
        title: 'Customer record updated',
        message: 'Customer personal data was erased.',
        metadata: {
            orderId: metadata.orderId || null,
            reservationId: metadata.reservationId || null,
            fromStatus: metadata.fromStatus || null,
            toStatus: metadata.toStatus || null,
        },
        privacyStatus: 'customer_erased',
        updatedAt: timestamp,
    };
}

async function commitMutations(db, mutations, { legalHoldRef } = {}) {
    if (mutations.length > MAX_ERASURE_MUTATIONS) {
        privacyError(
            413,
            'privacy_scope_too_large',
            'The customer erasure requires an asynchronous privacy job'
        );
    }
    if (legalHoldRef) {
        await db.runTransaction(async (transaction) => {
            const policySnapshot = await transaction.get(legalHoldRef);
            if (policySnapshot.data()?.legalHold === true) {
                privacyError(
                    409,
                    'legal_hold_active',
                    'Customer erasure is unavailable while a legal hold is active'
                );
            }
            for (const mutation of mutations) {
                if (mutation.kind === 'set') {
                    transaction.set(
                        mutation.ref,
                        mutation.data,
                        mutation.options || {}
                    );
                } else {
                    transaction.update(mutation.ref, mutation.data);
                }
            }
        });
        return;
    }

    const batch = db.batch();
    for (const mutation of mutations) {
        if (mutation.kind === 'set') {
            batch.set(mutation.ref, mutation.data, mutation.options || {});
        } else {
            batch.update(mutation.ref, mutation.data);
        }
    }
    await batch.commit();
}

export async function eraseCustomerData(input, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const customerId = cleanIdentifier(input?.customerId, 'customerId');
    const retentionSnapshot = await db
        .collection('organizations')
        .doc(orgId)
        .collection('settings')
        .doc('privacyRetention')
        .get();
    if (retentionSnapshot.data()?.legalHold === true) {
        privacyError(
            409,
            'legal_hold_active',
            'Customer erasure is unavailable while a legal hold is active'
        );
    }
    const scope = await loadCustomerScope(db, orgId, customerId);
    if (
        scope.customer.privacyStatus === 'erased' &&
        !normalizePhone(scope.customer.phone || scope.customer.customerPhone) &&
        !normalizeEmail(scope.customer.email || scope.customer.customerEmail)
    ) {
        return {
            erased: true,
            replayed: true,
            customerId,
            counts: {
                orders: 0,
                reservations: 0,
                conversations: 0,
                channelEvents: 0,
                messages: 0,
                notifications: 0,
            },
        };
    }

    const timestamp = FieldValue.serverTimestamp();
    const subjectHash = hash(`${orgId}:${customerId}`);
    const requestRef = db.collection('customerPrivacyRequests').doc(subjectHash);
    const auditRef = db.collection('auditEvents').doc();
    const mutations = [{
        kind: 'set',
        ref: scope.customerRef,
        data: pseudonymizedCustomer(scope.customer, orgId, customerId, timestamp),
        options: { merge: false },
    }];
    mutations.push(...scope.orders.map((snapshot) => ({
        kind: 'update',
        ref: snapshot.ref,
        data: orderRedaction(snapshot.data() || {}, timestamp),
    })));
    mutations.push(...scope.reservations.map((snapshot) => ({
        kind: 'update',
        ref: snapshot.ref,
        data: reservationRedaction(timestamp),
    })));
    mutations.push(...scope.conversations.map((snapshot) => ({
        kind: 'update',
        ref: snapshot.ref,
        data: conversationRedaction(timestamp),
    })));
    mutations.push(...scope.messages.map(({ snapshot }) => ({
        kind: 'update',
        ref: snapshot.ref,
        data: {
            content: '[erased]',
            metadata: {},
            privacyStatus: 'customer_erased',
            updatedAt: timestamp,
        },
    })));
    mutations.push(...scope.webhookEvents.map((snapshot) => ({
        kind: 'update',
        ref: snapshot.ref,
        data: {
            externalConversationId: 'erased',
            providerMessageId: null,
            replyText: '[erased]',
            providerMetadata: {},
            privacyStatus: 'customer_erased',
            customerErasedAt: timestamp,
        },
    })));
    mutations.push(...scope.notifications.map((snapshot) => ({
        kind: 'update',
        ref: snapshot.ref,
        data: notificationRedaction(snapshot.data() || {}, timestamp),
    })));

    const counts = {
        orders: scope.orders.length,
        reservations: scope.reservations.length,
        conversations: scope.conversations.length,
        channelEvents: scope.webhookEvents.length,
        messages: scope.messages.length,
        notifications: scope.notifications.length,
    };
    mutations.push({
        kind: 'set',
        ref: requestRef,
        data: {
            orgId,
            subjectHash,
            type: 'customer_erasure',
            status: 'completed',
            actorUid: options.actor?.uid || null,
            requestId: options.requestId || null,
            counts,
            completedAt: timestamp,
            updatedAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        },
        options: { merge: true },
    });
    mutations.push({
        kind: 'set',
        ref: auditRef,
        data: {
            orgId,
            locationId: null,
            type: 'privacy.customer_erased',
            actorUid: options.actor?.uid || null,
            actorRole: options.actor?.role || null,
            subjectHash,
            metadata: counts,
            requestId: options.requestId,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        },
    });
    await commitMutations(db, mutations, {
        legalHoldRef: db
            .collection('organizations')
            .doc(orgId)
            .collection('settings')
            .doc('privacyRetention'),
    });
    return {
        erased: true,
        replayed: false,
        customerId,
        counts,
    };
}

async function boundedQuery(query, limit, code) {
    const snapshot = await query.limit(limit + 1).get();
    if (snapshot.docs.length > limit) {
        privacyError(
            413,
            code,
            'The export requires an asynchronous organization export job'
        );
    }
    return [...snapshot.docs].sort((left, right) =>
        left.ref.path.localeCompare(right.ref.path)
    );
}

function assertLocationReferences(data, {
    locationIds,
    collectionPath,
}) {
    for (const field of LOCATION_SCOPE_FIELDS) {
        const referencedLocationId = data[field];
        if (
            referencedLocationId !== undefined &&
            referencedLocationId !== null &&
            referencedLocationId !== '' &&
            !locationIds.has(referencedLocationId)
        ) {
            privacyError(
                409,
                'organization_export_scope_invalid',
                `A record in ${collectionPath} references another tenant's location`
            );
        }
    }
    if (Array.isArray(data.locationIds)) {
        for (const referencedLocationId of data.locationIds) {
            if (
                referencedLocationId !== '*' &&
                !locationIds.has(referencedLocationId)
            ) {
                privacyError(
                    409,
                    'organization_export_scope_invalid',
                    `A record in ${collectionPath} references another tenant's location`
                );
            }
        }
    }
}

function assertStrictOrganizationScope(snapshot, {
    orgId,
    locationIds,
    locationId = null,
    collectionPath,
}) {
    const data = snapshot.data() || {};
    if (data.orgId !== orgId) {
        privacyError(
            409,
            'organization_export_scope_invalid',
            `A record in ${collectionPath} has an invalid organization scope`
        );
    }
    if (locationId && data.locationId !== locationId) {
        privacyError(
            409,
            'organization_export_scope_invalid',
            `A record in ${collectionPath} has an invalid location scope`
        );
    }
    assertLocationReferences(data, { locationIds, collectionPath });
}

async function strictOrganizationDocuments(
    db,
    collectionName,
    orgId,
    locationIds
) {
    const documents = await boundedQuery(
        db.collection(collectionName).where('orgId', '==', orgId),
        MAX_ORGANIZATION_COLLECTION,
        'organization_export_too_large'
    );
    for (const snapshot of documents) {
        assertStrictOrganizationScope(snapshot, {
            orgId,
            locationIds,
            collectionPath: collectionName,
        });
    }
    return documents;
}

async function strictCatalogDocuments(query, {
    orgId,
    locationIds,
    locationId = null,
    collectionPath,
}) {
    const documents = await boundedQuery(
        query,
        MAX_ORGANIZATION_COLLECTION,
        'organization_export_too_large'
    );
    for (const snapshot of documents) {
        assertStrictOrganizationScope(snapshot, {
            orgId,
            locationIds,
            locationId,
            collectionPath,
        });
    }
    return documents;
}

function manifestEntry(path, documents, {
    documentCount = documents.length,
    source = 'firestore',
} = {}) {
    return {
        path,
        source,
        documentCount,
        checksum: hash(stableStringify(documents)),
    };
}

export async function exportOrganizationData(orgIdInput, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(orgIdInput, 'orgId');
    const organizationSnapshot = await db.collection('organizations').doc(orgId).get();
    if (!organizationSnapshot.exists) {
        privacyError(404, 'organization_not_found', 'Organization not found');
    }

    const collections = {};
    const manifestEntries = [];
    let documentCount = 1;
    for (const collectionName of ORGANIZATION_EXPORT_COLLECTIONS) {
        const documents = await scopedCollectionDocuments(
            db,
            collectionName,
            orgId,
            MAX_ORGANIZATION_COLLECTION
        );
        documentCount += documents.length;
        if (documentCount > MAX_ORGANIZATION_DOCUMENTS) {
            privacyError(
                413,
                'organization_export_too_large',
                'The export requires an asynchronous organization export job'
            );
        }
        const exported = documents.map(exportDocument);
        collections[collectionName] = exported;
        manifestEntries.push(manifestEntry(collectionName, exported));
    }

    const locationDocuments = collections.locations || [];
    const locationIds = new Set(locationDocuments.map(({ id }) => id));
    if (locationIds.size > MAX_ORGANIZATION_CATALOG_LOCATIONS) {
        privacyError(
            413,
            'organization_export_too_large',
            'The export requires an asynchronous organization export job'
        );
    }
    for (const [collectionName, documents] of Object.entries(collections)) {
        if (collectionName === 'locations') continue;
        for (const document of documents) {
            assertLocationReferences(document, {
                locationIds,
                collectionPath: collectionName,
            });
        }
    }

    const orgRef = db.collection('organizations').doc(orgId);
    const [members, invitations, retentionPolicySnapshot] = await Promise.all([
        boundedQuery(
            orgRef.collection('members'),
            MAX_ORGANIZATION_COLLECTION,
            'organization_export_too_large'
        ),
        boundedQuery(
            orgRef.collection('invitations'),
            MAX_ORGANIZATION_COLLECTION,
            'organization_export_too_large'
        ),
        orgRef.collection('settings').doc('privacyRetention').get(),
    ]);
    for (const snapshot of members) {
        assertStrictOrganizationScope(snapshot, {
            orgId,
            locationIds,
            collectionPath: `organizations/${orgId}/members`,
        });
    }
    for (const snapshot of invitations) {
        assertStrictOrganizationScope(snapshot, {
            orgId,
            locationIds,
            collectionPath: `organizations/${orgId}/invitations`,
        });
    }
    if (retentionPolicySnapshot.exists) {
        assertStrictOrganizationScope(retentionPolicySnapshot, {
            orgId,
            locationIds,
            collectionPath: `organizations/${orgId}/settings/privacyRetention`,
        });
    }
    documentCount += members.length + invitations.length +
        (retentionPolicySnapshot.exists ? 1 : 0);
    if (documentCount > MAX_ORGANIZATION_DOCUMENTS) {
        privacyError(
            413,
            'organization_export_too_large',
            'The export requires an asynchronous organization export job'
        );
    }

    const exportedOrganization = exportDocument(organizationSnapshot);
    const exportedMembers = members.map(exportDocument);
    const exportedInvitations = invitations.map(exportDocument);
    const exportedRetentionPolicy = retentionPolicySnapshot.exists
        ? exportDocument(retentionPolicySnapshot)
        : { ...DEFAULT_RETENTION_POLICY };
    manifestEntries.push(
        manifestEntry(`organizations/${orgId}`, [exportedOrganization]),
        manifestEntry(`organizations/${orgId}/members`, exportedMembers),
        manifestEntry(`organizations/${orgId}/invitations`, exportedInvitations),
        manifestEntry(
            `organizations/${orgId}/settings/privacyRetention`,
            [exportedRetentionPolicy],
            {
                documentCount: retentionPolicySnapshot.exists ? 1 : 0,
                source: retentionPolicySnapshot.exists ? 'firestore' : 'default',
            }
        )
    );

    for (const collectionName of STRICT_ORGANIZATION_EXPORT_COLLECTIONS) {
        const documents = await strictOrganizationDocuments(
            db,
            collectionName,
            orgId,
            locationIds
        );
        documentCount += documents.length;
        if (documentCount > MAX_ORGANIZATION_DOCUMENTS) {
            privacyError(
                413,
                'organization_export_too_large',
                'The export requires an asynchronous organization export job'
            );
        }
        const exported = documents.map(exportDocument);
        collections[collectionName] = exported;
        manifestEntries.push(manifestEntry(collectionName, exported));
    }

    const catalogItemPath = `organizations/${orgId}/catalogItems`;
    const catalogItemDocuments = await strictCatalogDocuments(
        orgRef.collection('catalogItems'),
        {
            orgId,
            locationIds,
            collectionPath: catalogItemPath,
        }
    );
    const catalogItems = catalogItemDocuments.map(exportDocument);
    documentCount += catalogItems.length;
    manifestEntries.push(manifestEntry(catalogItemPath, catalogItems));

    const locationCatalogs = [];
    for (const locationId of [...locationIds].sort()) {
        const locationRef = db.collection('locations').doc(locationId);
        const overridePath = `locations/${locationId}/catalogOverrides`;
        const revisionPath = `locations/${locationId}/catalogRevisions`;
        const [overrideDocuments, revisionDocuments] = await Promise.all([
            strictCatalogDocuments(locationRef.collection('catalogOverrides'), {
                orgId,
                locationIds,
                locationId,
                collectionPath: overridePath,
            }),
            strictCatalogDocuments(locationRef.collection('catalogRevisions'), {
                orgId,
                locationIds,
                locationId,
                collectionPath: revisionPath,
            }),
        ]);
        const catalogOverrides = overrideDocuments.map(exportDocument);
        const catalogRevisions = revisionDocuments.map(exportDocument);
        documentCount += catalogOverrides.length + catalogRevisions.length;
        if (documentCount > MAX_ORGANIZATION_DOCUMENTS) {
            privacyError(
                413,
                'organization_export_too_large',
                'The export requires an asynchronous organization export job'
            );
        }
        locationCatalogs.push({
            locationId,
            catalogOverrides,
            catalogRevisions,
        });
        manifestEntries.push(
            manifestEntry(overridePath, catalogOverrides),
            manifestEntry(revisionPath, catalogRevisions)
        );
    }

    if (documentCount > MAX_ORGANIZATION_DOCUMENTS) {
        privacyError(
            413,
            'organization_export_too_large',
            'The export requires an asynchronous organization export job'
        );
    }
    manifestEntries.sort((left, right) => left.path.localeCompare(right.path));
    const manifestScope = {
        organizationId: orgId,
        locationIds: [...locationIds].sort(),
    };
    const manifestChecksum = hash(stableStringify({
        format: 'ordenai.organization-export',
        version: 2,
        scope: manifestScope,
        entries: manifestEntries,
    }));
    const payload = {
        format: 'ordenai.organization-export',
        version: 2,
        generatedAt: new Date().toISOString(),
        organization: exportedOrganization,
        members: exportedMembers,
        invitations: exportedInvitations,
        retentionPolicy: exportedRetentionPolicy,
        collections,
        catalog: {
            items: catalogItems,
            locations: locationCatalogs,
        },
        manifest: {
            algorithm: 'sha256',
            serialization: 'canonical-json-v1',
            scope: manifestScope,
            documentCount,
            entries: manifestEntries,
            checksum: manifestChecksum,
        },
        omissions: [
            'Encrypted channel credentials and server secrets are not exported.',
            'Channel message subcollections require the asynchronous export path.',
        ],
    };
    const bytes = ensureExportSize(
        payload,
        MAX_ORGANIZATION_EXPORT_BYTES,
        'organization_export_too_large'
    );
    const exportDigest = manifestChecksum;
    const timestamp = FieldValue.serverTimestamp();
    const exportReceiptRef = orgRef
        .collection('settings')
        .doc('latestOrganizationExport');
    const auditRef = db.collection('auditEvents').doc();
    const batch = db.batch();
    batch.set(exportReceiptRef, {
        orgId,
        exportDigest,
        bytes,
        documentCount,
        exportedBy: options.actor?.uid || null,
        exportedAt: timestamp,
        requestId: options.requestId || null,
        schemaVersion: SCHEMA_VERSION,
    });
    batch.set(auditRef, {
        orgId,
        locationId: null,
        type: 'privacy.organization_exported',
        actorUid: options.actor?.uid || null,
        actorRole: options.actor?.role || null,
        metadata: { bytes, documentCount, exportDigest },
        requestId: options.requestId || null,
        createdAt: timestamp,
        schemaVersion: SCHEMA_VERSION,
    });
    await batch.commit();
    return payload;
}

function boundedInteger(value, field, minimum, maximum) {
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
        privacyError(
            400,
            'invalid_retention_policy',
            `${field} must be an integer between ${minimum} and ${maximum}`
        );
    }
    return value;
}

export function validateRetentionPolicy(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        privacyError(400, 'invalid_retention_policy', 'A retention policy is required');
    }
    if (Object.keys(input).some((key) => !RETENTION_FIELDS.has(key))) {
        privacyError(
            400,
            'invalid_retention_policy',
            'Retention policy contains unsupported fields'
        );
    }
    if (typeof input.enabled !== 'boolean' || typeof input.legalHold !== 'boolean') {
        privacyError(
            400,
            'invalid_retention_policy',
            'enabled and legalHold must be boolean'
        );
    }
    return {
        enabled: input.enabled,
        customerInactivityDays: boundedInteger(
            input.customerInactivityDays,
            'customerInactivityDays',
            30,
            3_650
        ),
        completedReservationDays: boundedInteger(
            input.completedReservationDays,
            'completedReservationDays',
            30,
            1_825
        ),
        channelConversationDays: boundedInteger(
            input.channelConversationDays,
            'channelConversationDays',
            7,
            730
        ),
        legalHold: input.legalHold,
        mode: 'pseudonymize',
        schemaVersion: SCHEMA_VERSION,
    };
}

export async function getRetentionPolicy(orgIdInput, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(orgIdInput, 'orgId');
    const snapshot = await db
        .collection('organizations')
        .doc(orgId)
        .collection('settings')
        .doc('privacyRetention')
        .get();
    return snapshot.exists
        ? sanitizeForExport(snapshot.data())
        : { ...DEFAULT_RETENTION_POLICY };
}

export async function setRetentionPolicy(orgIdInput, input, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(orgIdInput, 'orgId');
    const policy = validateRetentionPolicy(input);
    const ref = db
        .collection('organizations')
        .doc(orgId)
        .collection('settings')
        .doc('privacyRetention');
    const auditRef = db.collection('auditEvents').doc();
    const timestamp = FieldValue.serverTimestamp();
    await db.runTransaction(async (transaction) => {
        const existingSnapshot = await transaction.get(ref);
        transaction.set(ref, {
            ...policy,
            orgId,
            updatedBy: options.actor?.uid || null,
            updatedAt: timestamp,
            createdAt: existingSnapshot.data()?.createdAt || timestamp,
        });
        transaction.set(auditRef, {
            orgId,
            locationId: null,
            type: 'privacy.retention_updated',
            actorUid: options.actor?.uid || null,
            actorRole: options.actor?.role || null,
            policy: {
                enabled: policy.enabled,
                customerInactivityDays: policy.customerInactivityDays,
                completedReservationDays: policy.completedReservationDays,
                channelConversationDays: policy.channelConversationDays,
                legalHold: policy.legalHold,
                mode: policy.mode,
            },
            requestId: options.requestId || null,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
    });
    return {
        ...policy,
        orgId,
        updatedBy: options.actor?.uid || null,
        updatedAt: publicTimestamp(new Date()),
    };
}

function retentionSnapshot(policy) {
    const value = policy || DEFAULT_RETENTION_POLICY;
    return {
        enabled: value.enabled === true,
        customerInactivityDays: Number(
            value.customerInactivityDays ??
            DEFAULT_RETENTION_POLICY.customerInactivityDays
        ),
        completedReservationDays: Number(
            value.completedReservationDays ??
            DEFAULT_RETENTION_POLICY.completedReservationDays
        ),
        channelConversationDays: Number(
            value.channelConversationDays ??
            DEFAULT_RETENTION_POLICY.channelConversationDays
        ),
        legalHold: value.legalHold === true,
        mode: 'pseudonymize',
    };
}

function serializeDeletionRequest(requestId, request) {
    if (!request || !DELETION_REQUEST_STATUSES.has(request.status)) return null;
    return {
        id: requestId,
        orgId: request.orgId,
        status: request.status,
        reviewState: request.reviewState || 'manual_review_required',
        executionState: request.executionState || 'not_authorized',
        retentionPolicy: retentionSnapshot(request.retentionPolicy),
        exportDigest: request.exportDigest || null,
        requestedAt: asDate(request.requestedAt)?.toISOString() || null,
        reviewedAt: asDate(request.reviewedAt)?.toISOString() || null,
        cancelledAt: asDate(request.cancelledAt)?.toISOString() || null,
        schemaVersion: Number(request.schemaVersion || SCHEMA_VERSION),
    };
}

function deletionRequestRef(orgRef, requestId) {
    return orgRef.collection('deletionRequests').doc(requestId);
}

function deletionAuditRef(db, action, requestId) {
    return db.collection('auditEvents').doc(
        hash(`organization-deletion:${action}:${requestId}`)
    );
}

async function loadDeletionState(db, orgId) {
    const orgRef = db.collection('organizations').doc(orgId);
    const organizationSnapshot = await orgRef.get();
    if (!organizationSnapshot.exists) {
        privacyError(404, 'organization_not_found', 'Organization not found');
    }
    const organization = organizationSnapshot.data() || {};
    const requestId = organization.activeDeletionRequestId ||
        organization.lastDeletionRequestId ||
        '';
    if (!requestId) return { orgRef, organization, requestId: '', request: null };
    const requestSnapshot = await deletionRequestRef(orgRef, requestId).get();
    return {
        orgRef,
        organization,
        requestId,
        request: requestSnapshot.exists ? requestSnapshot.data() || {} : null,
    };
}

export async function getOrganizationDeletionRequest(
    orgIdInput,
    options = {}
) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(orgIdInput, 'orgId');
    const state = await loadDeletionState(db, orgId);
    return {
        request: serializeDeletionRequest(state.requestId, state.request),
    };
}

export async function requestOrganizationDeletion(
    orgIdInput,
    input,
    options = {}
) {
    const db = options.db || getAdminDb();
    if (options.actor?.role !== 'org_owner') {
        privacyError(
            403,
            'access_forbidden',
            'Organization owner access is required'
        );
    }
    const orgId = cleanIdentifier(orgIdInput, 'orgId');
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        privacyError(400, 'invalid_privacy_request', 'A deletion request is required');
    }
    const unexpected = Object.keys(input).filter((key) => key !== 'reason');
    if (unexpected.length) {
        privacyError(
            400,
            'invalid_privacy_request',
            `Unsupported deletion request field: ${unexpected[0]}`
        );
    }
    const reason = cleanReason(input.reason);
    const key = cleanIdempotencyKey(options.idempotencyKey);
    const requestDigest = hash(JSON.stringify({
        action: 'organization.deletion_requested',
        orgId,
        reason,
    }));
    const requestId = hash(`${orgId}:${key}`);
    const orgRef = db.collection('organizations').doc(orgId);
    const requestRef = deletionRequestRef(orgRef, requestId);
    const retentionRef = orgRef.collection('settings').doc('privacyRetention');
    const exportReceiptRef = orgRef
        .collection('settings')
        .doc('latestOrganizationExport');
    const auditRef = deletionAuditRef(db, 'requested', requestId);

    return db.runTransaction(async (transaction) => {
        const [
            organizationSnapshot,
            retentionPolicySnapshot,
            exportReceiptSnapshot,
            requestSnapshot,
        ] = await Promise.all([
            transaction.get(orgRef),
            transaction.get(retentionRef),
            transaction.get(exportReceiptRef),
            transaction.get(requestRef),
        ]);
        if (!organizationSnapshot.exists) {
            privacyError(404, 'organization_not_found', 'Organization not found');
        }
        if (requestSnapshot.exists) {
            const existing = requestSnapshot.data() || {};
            if (
                existing.orgId !== orgId ||
                existing.requestHash !== requestDigest
            ) {
                privacyError(
                    409,
                    'idempotency_conflict',
                    'The idempotency key was already used for another request'
                );
            }
            return {
                created: false,
                replayed: true,
                request: serializeDeletionRequest(requestId, existing),
            };
        }

        const organization = organizationSnapshot.data() || {};
        const activeRequestId = organization.activeDeletionRequestId;
        if (activeRequestId && activeRequestId !== requestId) {
            const activeSnapshot = await transaction.get(
                deletionRequestRef(orgRef, activeRequestId)
            );
            const active = activeSnapshot.data() || {};
            if (['pending_review', 'approved'].includes(active.status)) {
                privacyError(
                    409,
                    'organization_deletion_already_requested',
                    'An organization deletion request is already active'
                );
            }
        }
        const policy = retentionSnapshot(
            retentionPolicySnapshot.exists
                ? retentionPolicySnapshot.data()
                : DEFAULT_RETENTION_POLICY
        );
        if (policy.legalHold) {
            privacyError(
                409,
                'legal_hold_active',
                'Organization deletion is unavailable while a legal hold is active'
            );
        }
        if (!exportReceiptSnapshot.exists) {
            privacyError(
                409,
                'organization_export_required',
                'Export organization data before requesting deletion'
            );
        }
        const exportReceipt = exportReceiptSnapshot.data() || {};
        if (
            exportReceipt.orgId !== orgId ||
            typeof exportReceipt.exportDigest !== 'string'
        ) {
            privacyError(
                409,
                'organization_export_required',
                'A valid organization export is required before deletion review'
            );
        }

        const timestamp = FieldValue.serverTimestamp();
        const request = {
            orgId,
            status: 'pending_review',
            reviewState: 'manual_review_required',
            executionState: 'not_authorized',
            requestHash: requestDigest,
            reason,
            retentionPolicy: policy,
            exportDigest: exportReceipt.exportDigest,
            exportCompletedAt: exportReceipt.exportedAt || null,
            requestedBy: options.actor?.uid || null,
            requestedAt: timestamp,
            reviewedAt: null,
            reviewedBy: null,
            reviewAction: null,
            reviewReason: null,
            cancelledAt: null,
            cancelledBy: null,
            schemaVersion: SCHEMA_VERSION,
        };
        transaction.set(requestRef, request);
        transaction.update(orgRef, {
            activeDeletionRequestId: requestId,
            lastDeletionRequestId: requestId,
            deletionRequestStatus: 'pending_review',
            updatedAt: timestamp,
        });
        transaction.set(auditRef, {
            orgId,
            locationId: null,
            type: 'privacy.organization_deletion_requested',
            deletionRequestId: requestId,
            actorUid: options.actor?.uid || null,
            actorRole: options.actor?.role || null,
            exportDigest: exportReceipt.exportDigest,
            retentionPolicy: policy,
            requestId: options.requestId || null,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        return {
            created: true,
            replayed: false,
            request: {
                ...serializeDeletionRequest(requestId, {
                    ...request,
                    requestedAt: new Date(),
                }),
            },
        };
    });
}

export async function cancelOrganizationDeletion(
    orgIdInput,
    options = {}
) {
    const db = options.db || getAdminDb();
    if (options.actor?.role !== 'org_owner') {
        privacyError(
            403,
            'access_forbidden',
            'Organization owner access is required'
        );
    }
    const orgId = cleanIdentifier(orgIdInput, 'orgId');
    const orgRef = db.collection('organizations').doc(orgId);

    return db.runTransaction(async (transaction) => {
        const organizationSnapshot = await transaction.get(orgRef);
        if (!organizationSnapshot.exists) {
            privacyError(404, 'organization_not_found', 'Organization not found');
        }
        const organization = organizationSnapshot.data() || {};
        const requestId = organization.activeDeletionRequestId ||
            organization.lastDeletionRequestId ||
            '';
        if (!requestId) {
            privacyError(
                404,
                'organization_deletion_not_found',
                'Deletion request not found'
            );
        }
        const requestRef = deletionRequestRef(orgRef, requestId);
        const requestSnapshot = await transaction.get(requestRef);
        if (!requestSnapshot.exists) {
            privacyError(
                404,
                'organization_deletion_not_found',
                'Deletion request not found'
            );
        }
        const request = requestSnapshot.data() || {};
        if (request.status === 'cancelled') {
            return {
                changed: false,
                replayed: true,
                request: serializeDeletionRequest(requestId, request),
            };
        }
        if (request.status !== 'pending_review') {
            privacyError(
                409,
                'organization_deletion_not_cancellable',
                'Only a pending deletion request can be cancelled'
            );
        }
        const timestamp = FieldValue.serverTimestamp();
        transaction.update(requestRef, {
            status: 'cancelled',
            reviewState: 'cancelled_by_owner',
            executionState: 'not_authorized',
            cancelledAt: timestamp,
            cancelledBy: options.actor?.uid || null,
            updatedAt: timestamp,
        });
        transaction.update(orgRef, {
            activeDeletionRequestId: null,
            lastDeletionRequestId: requestId,
            deletionRequestStatus: 'cancelled',
            updatedAt: timestamp,
        });
        transaction.set(deletionAuditRef(db, 'cancelled', requestId), {
            orgId,
            locationId: null,
            type: 'privacy.organization_deletion_cancelled',
            deletionRequestId: requestId,
            actorUid: options.actor?.uid || null,
            actorRole: options.actor?.role || null,
            requestId: options.requestId || null,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        return {
            changed: true,
            replayed: false,
            request: serializeDeletionRequest(requestId, {
                ...request,
                status: 'cancelled',
                reviewState: 'cancelled_by_owner',
                executionState: 'not_authorized',
                cancelledAt: new Date(),
            }),
        };
    });
}

export async function reviewOrganizationDeletion(
    orgIdInput,
    input,
    options = {}
) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(orgIdInput, 'orgId');
    if (options.actor?.platformAdmin !== true) {
        privacyError(
            403,
            'platform_admin_required',
            'Platform administrator access is required'
        );
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        privacyError(400, 'invalid_privacy_request', 'A review decision is required');
    }
    const allowedFields = new Set(['action', 'reason', 'retentionConfirmed']);
    const unexpected = Object.keys(input).filter((key) => !allowedFields.has(key));
    if (unexpected.length) {
        privacyError(
            400,
            'invalid_privacy_request',
            `Unsupported review field: ${unexpected[0]}`
        );
    }
    const action = input.action;
    if (!['approve', 'reject'].includes(action)) {
        privacyError(
            400,
            'invalid_privacy_request',
            'action must be approve or reject'
        );
    }
    const reason = cleanReason(input.reason, {
        required: action === 'reject',
        field: 'reason',
    });
    const orgRef = db.collection('organizations').doc(orgId);
    const retentionRef = orgRef.collection('settings').doc('privacyRetention');
    const exportReceiptRef = orgRef
        .collection('settings')
        .doc('latestOrganizationExport');

    return db.runTransaction(async (transaction) => {
        const [
            organizationSnapshot,
            retentionPolicySnapshot,
            exportReceiptSnapshot,
        ] = await Promise.all([
            transaction.get(orgRef),
            transaction.get(retentionRef),
            transaction.get(exportReceiptRef),
        ]);
        if (!organizationSnapshot.exists) {
            privacyError(404, 'organization_not_found', 'Organization not found');
        }
        const organization = organizationSnapshot.data() || {};
        const requestId = organization.activeDeletionRequestId ||
            organization.lastDeletionRequestId ||
            '';
        if (!requestId) {
            privacyError(
                404,
                'organization_deletion_not_found',
                'Deletion request not found'
            );
        }
        const requestRef = deletionRequestRef(orgRef, requestId);
        const requestSnapshot = await transaction.get(requestRef);
        if (!requestSnapshot.exists) {
            privacyError(
                404,
                'organization_deletion_not_found',
                'Deletion request not found'
            );
        }
        const request = requestSnapshot.data() || {};
        const nextStatus = action === 'approve' ? 'approved' : 'rejected';
        if (request.status === nextStatus && request.reviewAction === action) {
            return {
                changed: false,
                replayed: true,
                request: serializeDeletionRequest(requestId, request),
            };
        }
        if (request.status !== 'pending_review') {
            privacyError(
                409,
                'organization_deletion_already_reviewed',
                'Deletion request has already been reviewed'
            );
        }
        const policy = retentionSnapshot(
            retentionPolicySnapshot.exists
                ? retentionPolicySnapshot.data()
                : DEFAULT_RETENTION_POLICY
        );
        if (action === 'approve') {
            if (policy.legalHold) {
                privacyError(
                    409,
                    'legal_hold_active',
                    'Deletion cannot be approved while a legal hold is active'
                );
            }
            if (policy.enabled && input.retentionConfirmed !== true) {
                privacyError(
                    409,
                    'retention_review_required',
                    'Confirm the retention-policy review before approval'
                );
            }
            const exportReceipt = exportReceiptSnapshot.data() || {};
            if (
                !exportReceiptSnapshot.exists ||
                exportReceipt.orgId !== orgId ||
                typeof exportReceipt.exportDigest !== 'string'
            ) {
                privacyError(
                    409,
                    'organization_export_required',
                    'A valid organization export is required before approval'
                );
            }
        }

        const timestamp = FieldValue.serverTimestamp();
        const reviewState = action === 'approve'
            ? 'platform_approved'
            : 'platform_rejected';
        const executionState = action === 'approve'
            ? 'manual_execution_required'
            : 'not_authorized';
        transaction.update(requestRef, {
            status: nextStatus,
            reviewState,
            executionState,
            retentionPolicy: policy,
            retentionConfirmed: input.retentionConfirmed === true,
            reviewAction: action,
            reviewReason: reason,
            reviewedAt: timestamp,
            reviewedBy: options.actor.uid,
            updatedAt: timestamp,
        });
        transaction.update(orgRef, {
            activeDeletionRequestId: action === 'approve' ? requestId : null,
            lastDeletionRequestId: requestId,
            deletionRequestStatus: nextStatus,
            updatedAt: timestamp,
        });
        transaction.set(deletionAuditRef(db, action, requestId), {
            orgId,
            locationId: null,
            type: action === 'approve'
                ? 'privacy.organization_deletion_approved'
                : 'privacy.organization_deletion_rejected',
            deletionRequestId: requestId,
            actorUid: options.actor.uid,
            actorRole: 'platform_admin',
            retentionPolicy: policy,
            retentionConfirmed: input.retentionConfirmed === true,
            executionState,
            requestId: options.requestId || null,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        return {
            changed: true,
            replayed: false,
            request: serializeDeletionRequest(requestId, {
                ...request,
                status: nextStatus,
                reviewState,
                executionState,
                retentionPolicy: policy,
                reviewedAt: new Date(),
            }),
        };
    });
}

export const __test__ = {
    belongsToOrganization,
    normalizeEmail,
    normalizePhone,
    recordMatchesCustomer,
    retentionSnapshot,
    sanitizeForExport,
    serializeDeletionRequest,
    stableStringify,
};
