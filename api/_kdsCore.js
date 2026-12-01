import { createHash } from 'node:crypto';
import { FieldValue, getAdminDb } from './_firebaseAdmin.js';

const SCHEMA_VERSION = 1;
const MAX_STATIONS = 50;
const MAX_ACTIVE_TICKETS = 250;
const MAX_ORDER_ITEMS = 100;
const MAX_ROUTING_IDS = 250;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_WARNING_MINUTES = 12;
const DEFAULT_CRITICAL_MINUTES = 20;

const ACTIVE_ORDER_STATUSES = new Set([
    'pending',
    'accepted',
    'confirmed',
    'preparing',
    'ready',
]);
const ITEM_STATUSES = new Set([
    'queued',
    'preparing',
    'ready',
    'served',
    'recalled',
]);
const ITEM_TRANSITIONS = Object.freeze({
    queued: new Set(['preparing']),
    preparing: new Set(['ready']),
    ready: new Set(['served']),
    served: new Set(),
    recalled: new Set(['preparing', 'ready']),
});
const MUTATION_ACTIONS = new Set([
    'item_transition',
    'item_reroute',
    'ticket_recall',
    'manager_override',
]);
const MANAGER_ROLES = new Set([
    'platform_admin',
    'org_owner',
    'org_admin',
    'location_manager',
]);

export class KdsCoreError extends Error {
    constructor(statusCode, code, message) {
        super(message);
        this.name = 'KdsCoreError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

function kdsError(statusCode, code, message) {
    throw new KdsCoreError(statusCode, code, message);
}

function sha256(value) {
    return createHash('sha256').update(String(value)).digest('hex');
}

function canonicalize(value) {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.keys(value)
                .sort()
                .map((key) => [key, canonicalize(value[key])])
        );
    }
    return value;
}

function payloadHash(value) {
    return sha256(JSON.stringify(canonicalize(value)));
}

function cleanString(value, maxLength, field, { required = false } = {}) {
    const cleaned = typeof value === 'string'
        ? value.trim().slice(0, maxLength)
        : '';
    if (required && !cleaned) {
        kdsError(400, 'invalid_kds_command', `${field} is required`);
    }
    return cleaned;
}

function cleanIdentifier(value, field) {
    const cleaned = cleanString(value, 128, field, { required: true });
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(cleaned)) {
        kdsError(400, 'invalid_kds_command', `${field} is invalid`);
    }
    return cleaned;
}

function cleanIdentifierList(value, field) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > MAX_ROUTING_IDS) {
        kdsError(400, 'invalid_kds_station', `${field} is invalid`);
    }
    return [...new Set(value.map((entry, index) =>
        cleanIdentifier(entry, `${field}[${index}]`)
    ))];
}

function cleanInteger(value, field, minimum, maximum) {
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < minimum || number > maximum) {
        kdsError(
            400,
            'invalid_kds_command',
            `${field} must be an integer between ${minimum} and ${maximum}`
        );
    }
    return number;
}

function cleanIdempotencyKey(value) {
    const cleaned = cleanString(value, 128, 'idempotencyKey', { required: true });
    if (
        cleaned.length < 8 ||
        !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,127}$/.test(cleaned)
    ) {
        kdsError(400, 'invalid_idempotency_key', 'idempotencyKey is invalid');
    }
    return cleaned;
}

function timestampToIso(value) {
    if (!value) return null;
    const date = value?.toDate?.() || value;
    if (date instanceof Date && Number.isFinite(date.getTime())) {
        return date.toISOString();
    }
    if (typeof date === 'string') {
        const parsed = new Date(date);
        return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
    }
    return null;
}

function operationTimestamp(now) {
    return now instanceof Date ? now : FieldValue.serverTimestamp();
}

function operationIso(now) {
    return (now instanceof Date ? now : new Date()).toISOString();
}

function assertLocation(snapshot, orgId, locationId) {
    if (!snapshot.exists || snapshot.data()?.orgId !== orgId) {
        kdsError(404, 'location_not_found', 'Location not found');
    }
    return snapshot.data();
}

function normalizeCanonicalStatus(value) {
    if (value === 'confirmed') return 'accepted';
    if (value === 'delivered') return 'completed';
    return value || 'pending';
}

function defaultItemStatus(orderStatus) {
    const normalized = normalizeCanonicalStatus(orderStatus);
    if (normalized === 'preparing') return 'preparing';
    if (normalized === 'ready') return 'ready';
    if (normalized === 'completed') return 'served';
    return 'queued';
}

function kdsItemId(orderId, index, productId) {
    return `item-${sha256(`${orderId}:${index}:${productId || 'unknown'}`).slice(0, 20)}`;
}

function normalizeSla(value = {}) {
    const warningMinutes = Number.isSafeInteger(Number(value.warningMinutes))
        ? Number(value.warningMinutes)
        : DEFAULT_WARNING_MINUTES;
    const criticalMinutes = Number.isSafeInteger(Number(value.criticalMinutes))
        ? Number(value.criticalMinutes)
        : DEFAULT_CRITICAL_MINUTES;
    if (
        warningMinutes < 1 ||
        warningMinutes > 240 ||
        criticalMinutes <= warningMinutes ||
        criticalMinutes > 480
    ) {
        kdsError(
            400,
            'invalid_kds_station',
            'SLA thresholds must be ordered and within the supported range'
        );
    }
    return { warningMinutes, criticalMinutes };
}

function serializeStation(id, data) {
    return {
        id,
        orgId: data.orgId,
        locationId: data.locationId,
        name: String(data.name || ''),
        code: String(data.code || ''),
        active: data.active !== false,
        isDefault: data.isDefault === true,
        sortOrder: Number(data.sortOrder || 0),
        routing: {
            productIds: Array.isArray(data.routing?.productIds)
                ? data.routing.productIds
                : [],
            categoryIds: Array.isArray(data.routing?.categoryIds)
                ? data.routing.categoryIds
                : [],
        },
        sla: normalizeSla(data.sla || {}),
        createdAt: timestampToIso(data.createdAt),
        updatedAt: timestampToIso(data.updatedAt),
        schemaVersion: Number(data.schemaVersion || SCHEMA_VERSION),
    };
}

function stationSort(left, right) {
    if (left.isDefault !== right.isDefault) return left.isDefault ? -1 : 1;
    if (left.sortOrder !== right.sortOrder) return left.sortOrder - right.sortOrder;
    return left.name.localeCompare(right.name);
}

function stationForItem(item, stations, productCategoryMap) {
    const productId = String(item?.productId || '');
    const categoryId = productCategoryMap.get(productId) || '';
    return stations.find((station) => station.routing.productIds.includes(productId)) ||
        stations.find(
            (station) =>
                categoryId &&
                station.routing.categoryIds.includes(categoryId)
        ) ||
        stations.find((station) => station.isDefault) ||
        stations[0] ||
        null;
}

function snapshotItem(item, index, orderId, orderStatus, station, existing) {
    const itemId = kdsItemId(orderId, index, item?.productId);
    const previous = existing?.get(itemId);
    const status = ITEM_STATUSES.has(previous?.status)
        ? previous.status
        : defaultItemStatus(orderStatus);
    return {
        id: itemId,
        sourceIndex: index,
        productId: String(item?.productId || ''),
        name: String(item?.name || `Item ${index + 1}`).slice(0, 200),
        quantity: Math.max(1, Number(item?.quantity || 1)),
        notes: String(item?.notes || '').slice(0, 500),
        stationId: previous?.stationId || station?.id || 'unassigned',
        status,
        queuedAt: timestampToIso(previous?.queuedAt) || null,
        startedAt: timestampToIso(previous?.startedAt) || null,
        readyAt: timestampToIso(previous?.readyAt) || null,
        servedAt: timestampToIso(previous?.servedAt) || null,
        recalledAt: timestampToIso(previous?.recalledAt) || null,
        updatedAt: timestampToIso(previous?.updatedAt) || null,
        overrideReason: String(previous?.overrideReason || '').slice(0, 500),
    };
}

function ticketStatus(items) {
    if (items.some((item) => item.status === 'recalled')) return 'recalled';
    if (items.length > 0 && items.every(
        (item) => ['ready', 'served'].includes(item.status)
    )) {
        return 'ready';
    }
    if (items.some((item) => item.status === 'preparing')) return 'preparing';
    return 'queued';
}

function slaState(createdAt, items, warningMinutes, criticalMinutes, now) {
    if (
        items.length > 0 &&
        items.every((item) => ['ready', 'served'].includes(item.status))
    ) {
        return 'met';
    }
    const created = createdAt ? new Date(createdAt) : null;
    if (!created || !Number.isFinite(created.getTime())) return 'on_track';
    const elapsedMinutes = Math.max(0, (now.getTime() - created.getTime()) / 60_000);
    if (elapsedMinutes >= criticalMinutes) return 'breached';
    if (elapsedMinutes >= warningMinutes) return 'warning';
    return 'on_track';
}

function projectTicket(orderId, order, stations, productCategoryMap, now) {
    const persistedItems = new Map(
        (Array.isArray(order.kds?.items) ? order.kds.items : [])
            .filter((item) => item?.id)
            .map((item) => [item.id, item])
    );
    const rawItems = (Array.isArray(order.items) ? order.items : [])
        .slice(0, MAX_ORDER_ITEMS);
    const items = rawItems.map((item, index) => {
        const station = stationForItem(item, stations, productCategoryMap);
        return snapshotItem(
            item,
            index,
            orderId,
            order.status,
            station,
            persistedItems
        );
    });
    const thresholds = items
        .map((item) => stations.find((station) => station.id === item.stationId)?.sla)
        .filter(Boolean);
    const warningMinutes = thresholds.length
        ? Math.min(...thresholds.map((sla) => sla.warningMinutes))
        : DEFAULT_WARNING_MINUTES;
    const criticalMinutes = thresholds.length
        ? Math.min(...thresholds.map((sla) => sla.criticalMinutes))
        : DEFAULT_CRITICAL_MINUTES;
    const createdAt = timestampToIso(order.createdAt);
    return {
        id: orderId,
        orgId: order.orgId,
        locationId: order.locationId,
        shortId: orderId.slice(0, 8).toUpperCase(),
        canonicalStatus: normalizeCanonicalStatus(order.status),
        source: order.source || order.sourceChannel || 'dashboard',
        customerName: String(
            order.customer?.name || order.customerName || ''
        ).slice(0, 200),
        fulfillment: {
            type: order.fulfillment?.type || order.orderType || 'pickup',
            tableId: String(
                order.fulfillment?.tableId || order.tableId || ''
            ).slice(0, 128),
            tableName: String(
                order.fulfillment?.tableName || order.tableName || ''
            ).slice(0, 200),
            notes: String(
                order.fulfillment?.notes || order.notes || ''
            ).slice(0, 500),
        },
        items,
        ticketStatus: ticketStatus(items),
        sla: {
            warningMinutes,
            criticalMinutes,
            state: slaState(
                createdAt,
                items,
                warningMinutes,
                criticalMinutes,
                now
            ),
        },
        recalledAt: timestampToIso(order.kds?.recalledAt),
        recalledBy: String(order.kds?.recalledBy || ''),
        createdAt,
        updatedAt:
            timestampToIso(order.kdsUpdatedAt) ||
            timestampToIso(order.updatedAt) ||
            createdAt,
    };
}

function orderProjection(ticket, timestamp, actorUid) {
    return {
        version: 1,
        ticketStatus: ticket.ticketStatus,
        items: ticket.items.map((item) => ({
            ...item,
            updatedAt: item.updatedAt ? new Date(item.updatedAt) : null,
            queuedAt: item.queuedAt ? new Date(item.queuedAt) : null,
            startedAt: item.startedAt ? new Date(item.startedAt) : null,
            readyAt: item.readyAt ? new Date(item.readyAt) : null,
            servedAt: item.servedAt ? new Date(item.servedAt) : null,
            recalledAt: item.recalledAt ? new Date(item.recalledAt) : null,
        })),
        recalledAt: ticket.recalledAt ? new Date(ticket.recalledAt) : null,
        recalledBy: ticket.recalledBy || '',
        updatedAt: timestamp,
        updatedBy: actorUid,
    };
}

function mutationReceiptRef(db, orgId, locationId, idempotencyKey) {
    return db.collection('kdsMutationReceipts').doc(
        sha256(`${orgId}:${locationId}:${idempotencyKey}`)
    );
}

async function runIdempotentTransaction({
    db,
    orgId,
    locationId,
    idempotencyKey,
    kind,
    payload,
    now,
    execute,
}) {
    const receiptRef = mutationReceiptRef(
        db,
        orgId,
        locationId,
        idempotencyKey
    );
    const commandHash = payloadHash(payload);
    return db.runTransaction(async (transaction) => {
        const receiptSnapshot = await transaction.get(receiptRef);
        if (receiptSnapshot.exists) {
            const receipt = receiptSnapshot.data() || {};
            if (receipt.kind !== kind || receipt.payloadHash !== commandHash) {
                kdsError(
                    409,
                    'idempotency_conflict',
                    'The idempotency key was already used for another KDS command'
                );
            }
            if (!receipt.result) {
                kdsError(
                    409,
                    'idempotency_conflict',
                    'The KDS mutation receipt is incomplete'
                );
            }
            return {
                ...receipt.result,
                replayed: true,
                created: false,
            };
        }

        const timestamp = operationTimestamp(now);
        const result = await execute(transaction, {
            timestamp,
            isoTimestamp: operationIso(now),
            operationId: receiptRef.id,
        });
        transaction.create(receiptRef, {
            orgId,
            locationId,
            kind,
            payloadHash: commandHash,
            result,
            createdAt: timestamp,
            expiresAt: new Date(
                (now instanceof Date ? now.getTime() : Date.now()) +
                IDEMPOTENCY_TTL_MS
            ),
            schemaVersion: SCHEMA_VERSION,
        });
        return {
            ...result,
            replayed: false,
        };
    });
}

export function normalizeStationInput(input) {
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const name = cleanString(input?.name, 100, 'name', { required: true });
    const code = cleanString(input?.code, 40, 'code', { required: true })
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '');
    if (!code) {
        kdsError(400, 'invalid_kds_station', 'code is invalid');
    }
    const stationId = input?.stationId
        ? cleanIdentifier(input.stationId, 'stationId')
        : `station-${sha256(`${orgId}:${locationId}:${code}`).slice(0, 20)}`;
    return {
        orgId,
        locationId,
        stationId,
        name,
        code,
        active: input?.active !== false,
        isDefault: input?.isDefault === true,
        sortOrder: input?.sortOrder === undefined
            ? 0
            : cleanInteger(input.sortOrder, 'sortOrder', 0, 10_000),
        routing: {
            productIds: cleanIdentifierList(
                input?.routing?.productIds,
                'routing.productIds'
            ),
            categoryIds: cleanIdentifierList(
                input?.routing?.categoryIds,
                'routing.categoryIds'
            ),
        },
        sla: normalizeSla(input?.sla || {}),
        idempotencyKey: cleanIdempotencyKey(input?.idempotencyKey),
    };
}

export async function upsertKitchenStation(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const command = normalizeStationInput(input);
    if (!MANAGER_ROLES.has(actor?.role)) {
        kdsError(
            403,
            'manager_override_required',
            'A location manager is required to configure kitchen stations'
        );
    }
    const payload = {
        ...command,
        idempotencyKey: undefined,
    };
    return runIdempotentTransaction({
        db,
        orgId: command.orgId,
        locationId: command.locationId,
        idempotencyKey: command.idempotencyKey,
        kind: 'station.upsert',
        payload,
        now: options.now,
        execute: async (transaction, context) => {
            const locationRef = db.collection('locations').doc(command.locationId);
            const stationRef = db.collection('kitchenStations').doc(command.stationId);
            const stationsQuery = db.collection('kitchenStations')
                .where('locationId', '==', command.locationId)
                .limit(MAX_STATIONS);
            const [locationSnapshot, stationSnapshot, stationsSnapshot] =
                await Promise.all([
                    transaction.get(locationRef),
                    transaction.get(stationRef),
                    transaction.get(stationsQuery),
                ]);
            assertLocation(locationSnapshot, command.orgId, command.locationId);
            if (
                stationSnapshot.exists &&
                (
                    stationSnapshot.data()?.orgId !== command.orgId ||
                    stationSnapshot.data()?.locationId !== command.locationId
                )
            ) {
                kdsError(404, 'kds_station_not_found', 'Kitchen station not found');
            }

            if (command.isDefault) {
                for (const document of stationsSnapshot.docs) {
                    if (
                        document.id !== command.stationId &&
                        document.data()?.orgId === command.orgId &&
                        document.data()?.isDefault === true
                    ) {
                        transaction.update(document.ref, {
                            isDefault: false,
                            updatedAt: context.timestamp,
                            updatedBy: actor.uid,
                        });
                    }
                }
            }

            const stationRecord = {
                orgId: command.orgId,
                locationId: command.locationId,
                name: command.name,
                code: command.code,
                active: command.active,
                isDefault: command.isDefault,
                sortOrder: command.sortOrder,
                routing: command.routing,
                sla: command.sla,
                createdAt:
                    stationSnapshot.data()?.createdAt ||
                    context.timestamp,
                updatedAt: context.timestamp,
                updatedBy: actor.uid,
                schemaVersion: SCHEMA_VERSION,
            };
            transaction.set(stationRef, stationRecord);
            const auditRef = db.collection('auditEvents').doc(
                `kds-station-${context.operationId}`
            );
            transaction.create(auditRef, {
                orgId: command.orgId,
                locationId: command.locationId,
                type: stationSnapshot.exists
                    ? 'kds.station_updated'
                    : 'kds.station_created',
                stationId: command.stationId,
                actorUid: actor.uid,
                actorRole: actor.role,
                createdAt: context.timestamp,
                schemaVersion: SCHEMA_VERSION,
            });
            return {
                created: !stationSnapshot.exists,
                station: serializeStation(command.stationId, {
                    ...stationRecord,
                    createdAt:
                        timestampToIso(stationSnapshot.data()?.createdAt) ||
                        context.isoTimestamp,
                    updatedAt: context.isoTimestamp,
                }),
            };
        },
    });
}

export async function listKdsWorkspace(input, options = {}) {
    const db = options.db || getAdminDb();
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const now = options.now instanceof Date ? options.now : new Date();
    const locationRef = db.collection('locations').doc(locationId);
    const stationsQuery = db.collection('kitchenStations')
        .where('locationId', '==', locationId)
        .limit(MAX_STATIONS);
    const ordersQuery = db.collection('orders')
        .where('locationId', '==', locationId)
        .limit(MAX_ACTIVE_TICKETS);
    const productsQuery = db.collection('products')
        .where('locationId', '==', locationId)
        .limit(MAX_ACTIVE_TICKETS);
    const [
        locationSnapshot,
        stationsSnapshot,
        ordersSnapshot,
        productsSnapshot,
    ] = await Promise.all([
        locationRef.get(),
        stationsQuery.get(),
        ordersQuery.get(),
        productsQuery.get(),
    ]);
    const location = assertLocation(locationSnapshot, orgId, locationId);
    const stations = stationsSnapshot.docs
        .filter(
            (document) =>
                document.data()?.orgId === orgId &&
                document.data()?.locationId === locationId
        )
        .map((document) => serializeStation(document.id, document.data()))
        .filter((station) => station.active)
        .sort(stationSort);
    const productCategoryMap = new Map(
        productsSnapshot.docs
            .filter(
                (document) =>
                    document.data()?.orgId === orgId &&
                    (
                        document.data()?.locationId === locationId ||
                        document.data()?.restaurantId === locationId
                    )
            )
            .map((document) => [
                document.id,
                String(document.data()?.categoryId || ''),
            ])
    );
    const tickets = ordersSnapshot.docs
        .filter((document) => {
            const order = document.data() || {};
            return order.orgId === orgId &&
                order.locationId === locationId &&
                ACTIVE_ORDER_STATUSES.has(order.status);
        })
        .map((document) =>
            projectTicket(
                document.id,
                document.data(),
                stations,
                productCategoryMap,
                now
            )
        )
        .sort((left, right) =>
            String(left.createdAt || '').localeCompare(String(right.createdAt || ''))
        );

    return {
        orgId,
        locationId,
        timezone: String(location.timezone || 'UTC'),
        stations,
        tickets,
        serverTime: now.toISOString(),
        refreshAfterMs: 10_000,
    };
}

export function normalizeMutationInput(input) {
    const action = cleanString(input?.action, 40, 'action', { required: true });
    if (!MUTATION_ACTIONS.has(action)) {
        kdsError(400, 'invalid_kds_command', 'action is invalid');
    }
    const status = input?.status === undefined
        ? ''
        : cleanString(input.status, 30, 'status', { required: true });
    if (status && !ITEM_STATUSES.has(status)) {
        kdsError(400, 'invalid_kds_command', 'status is invalid');
    }
    return {
        orgId: cleanIdentifier(input?.orgId, 'orgId'),
        locationId: cleanIdentifier(input?.locationId, 'locationId'),
        orderId: cleanIdentifier(input?.orderId, 'orderId'),
        action,
        itemId: input?.itemId
            ? cleanIdentifier(input.itemId, 'itemId')
            : '',
        stationId: input?.stationId
            ? cleanIdentifier(input.stationId, 'stationId')
            : '',
        status,
        reason: cleanString(input?.reason, 500, 'reason'),
        idempotencyKey: cleanIdempotencyKey(input?.idempotencyKey),
    };
}

function assertManager(actor, message) {
    if (!MANAGER_ROLES.has(actor?.role)) {
        kdsError(403, 'manager_override_required', message);
    }
}

function findItem(ticket, itemId) {
    const item = ticket.items.find((candidate) => candidate.id === itemId);
    if (!item) kdsError(404, 'kds_item_not_found', 'Kitchen item not found');
    return item;
}

function applyItemTimestamp(item, status, isoTimestamp) {
    item.updatedAt = isoTimestamp;
    if (status === 'preparing') item.startedAt = isoTimestamp;
    if (status === 'ready') item.readyAt = isoTimestamp;
    if (status === 'served') item.servedAt = isoTimestamp;
    if (status === 'recalled') item.recalledAt = isoTimestamp;
}

export async function mutateKdsTicket(input, actor, options = {}) {
    const db = options.db || getAdminDb();
    const command = normalizeMutationInput(input);
    const payload = {
        ...command,
        idempotencyKey: undefined,
    };
    return runIdempotentTransaction({
        db,
        orgId: command.orgId,
        locationId: command.locationId,
        idempotencyKey: command.idempotencyKey,
        kind: `ticket.${command.action}`,
        payload,
        now: options.now,
        execute: async (transaction, context) => {
            const locationRef = db.collection('locations').doc(command.locationId);
            const orderRef = db.collection('orders').doc(command.orderId);
            const stationsQuery = db.collection('kitchenStations')
                .where('locationId', '==', command.locationId)
                .limit(MAX_STATIONS);
            const [
                locationSnapshot,
                orderSnapshot,
                stationsSnapshot,
            ] = await Promise.all([
                transaction.get(locationRef),
                transaction.get(orderRef),
                transaction.get(stationsQuery),
            ]);
            assertLocation(locationSnapshot, command.orgId, command.locationId);
            if (
                !orderSnapshot.exists ||
                orderSnapshot.data()?.orgId !== command.orgId ||
                orderSnapshot.data()?.locationId !== command.locationId
            ) {
                kdsError(404, 'order_not_found', 'Order not found');
            }
            const order = orderSnapshot.data();
            if (!ACTIVE_ORDER_STATUSES.has(order.status)) {
                kdsError(
                    409,
                    'kds_ticket_closed',
                    'Closed orders cannot be changed from the kitchen display'
                );
            }
            const stations = stationsSnapshot.docs
                .filter(
                    (document) =>
                        document.data()?.orgId === command.orgId &&
                        document.data()?.locationId === command.locationId
                )
                .map((document) => serializeStation(document.id, document.data()))
                .filter((station) => station.active)
                .sort(stationSort);
            const productRefs = (Array.isArray(order.items) ? order.items : [])
                .slice(0, MAX_ORDER_ITEMS)
                .map((item) => String(item?.productId || ''))
                .filter(Boolean)
                .map((productId) => db.collection('products').doc(productId));
            const productSnapshots = await Promise.all(
                productRefs.map((reference) => transaction.get(reference))
            );
            const productCategoryMap = new Map(
                productSnapshots
                    .filter(
                        (snapshot) =>
                            snapshot.exists &&
                            (
                                snapshot.data()?.orgId === command.orgId ||
                                !snapshot.data()?.orgId
                            ) &&
                            (
                                snapshot.data()?.locationId === command.locationId ||
                                snapshot.data()?.restaurantId === command.locationId
                            )
                    )
                    .map((snapshot) => [
                        snapshot.id,
                        String(snapshot.data()?.categoryId || ''),
                    ])
            );
            const ticket = projectTicket(
                command.orderId,
                order,
                stations,
                productCategoryMap,
                options.now instanceof Date ? options.now : new Date()
            );

            if (command.action === 'item_transition') {
                if (!command.itemId || !command.status) {
                    kdsError(
                        400,
                        'invalid_kds_command',
                        'itemId and status are required for an item transition'
                    );
                }
                const item = findItem(ticket, command.itemId);
                if (item.status === command.status) {
                    return {
                        created: false,
                        changed: false,
                        ticket,
                    };
                }
                if (!ITEM_TRANSITIONS[item.status]?.has(command.status)) {
                    kdsError(
                        409,
                        'invalid_kds_item_transition',
                        `Kitchen item cannot move from ${item.status} to ${command.status}`
                    );
                }
                item.status = command.status;
                applyItemTimestamp(item, command.status, context.isoTimestamp);
            }

            if (command.action === 'item_reroute') {
                assertManager(
                    actor,
                    'A location manager is required to reroute kitchen items'
                );
                if (!command.itemId || !command.stationId) {
                    kdsError(
                        400,
                        'invalid_kds_command',
                        'itemId and stationId are required for rerouting'
                    );
                }
                const station = stations.find(
                    (candidate) => candidate.id === command.stationId
                );
                if (!station) {
                    kdsError(404, 'kds_station_not_found', 'Kitchen station not found');
                }
                const item = findItem(ticket, command.itemId);
                item.stationId = station.id;
                item.updatedAt = context.isoTimestamp;
            }

            if (command.action === 'ticket_recall') {
                assertManager(
                    actor,
                    'A location manager is required to recall a kitchen ticket'
                );
                if (!command.reason) {
                    kdsError(
                        400,
                        'invalid_kds_command',
                        'A recall reason is required'
                    );
                }
                const recallable = ticket.items.filter(
                    (item) => ['ready', 'served'].includes(item.status)
                );
                if (recallable.length < 1) {
                    kdsError(
                        409,
                        'kds_ticket_not_recallable',
                        'The ticket has no ready or served items to recall'
                    );
                }
                recallable.forEach((item) => {
                    item.status = 'recalled';
                    item.overrideReason = command.reason;
                    applyItemTimestamp(item, 'recalled', context.isoTimestamp);
                });
                ticket.recalledAt = context.isoTimestamp;
                ticket.recalledBy = actor.uid;
            }

            if (command.action === 'manager_override') {
                assertManager(
                    actor,
                    'A location manager is required to override a kitchen item'
                );
                if (!command.itemId || !command.status || !command.reason) {
                    kdsError(
                        400,
                        'invalid_kds_command',
                        'itemId, status and reason are required for an override'
                    );
                }
                const item = findItem(ticket, command.itemId);
                item.status = command.status;
                item.overrideReason = command.reason;
                applyItemTimestamp(item, command.status, context.isoTimestamp);
            }

            ticket.ticketStatus = ticketStatus(ticket.items);
            ticket.updatedAt = context.isoTimestamp;
            ticket.sla.state = slaState(
                ticket.createdAt,
                ticket.items,
                ticket.sla.warningMinutes,
                ticket.sla.criticalMinutes,
                options.now instanceof Date ? options.now : new Date()
            );
            transaction.update(orderRef, {
                kds: orderProjection(ticket, context.timestamp, actor.uid),
                kdsUpdatedAt: context.timestamp,
            });
            const eventRef = db.collection('kdsEvents').doc(context.operationId);
            transaction.create(eventRef, {
                orgId: command.orgId,
                locationId: command.locationId,
                orderId: command.orderId,
                itemId: command.itemId || null,
                stationId: command.stationId || null,
                type: `kds.${command.action}`,
                status: command.status || null,
                reason: command.reason || null,
                actorUid: actor.uid,
                actorRole: actor.role,
                createdAt: context.timestamp,
                schemaVersion: SCHEMA_VERSION,
            });
            return {
                created: true,
                changed: true,
                ticket,
            };
        },
    });
}

export const __test__ = {
    ACTIVE_ORDER_STATUSES,
    ITEM_STATUSES,
    ITEM_TRANSITIONS,
    MANAGER_ROLES,
    kdsItemId,
    payloadHash,
    projectTicket,
    stationForItem,
    ticketStatus,
};
