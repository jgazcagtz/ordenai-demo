import { randomUUID, timingSafeEqual } from 'node:crypto';
import { FieldValue, getAdminDb } from './_firebaseAdmin.js';
import {
    handleEnterpriseError,
    prepareEnterpriseRequest,
    sendJson,
} from './_enterpriseApi.js';

const MAX_ATTEMPTS = 8;
const LEASE_MS = 55_000;
const BATCH_SIZE = 50;
const MAX_BATCH_SIZE = 100;
const MAX_RUN_MS = 50_000;
const OUTBOXES = Object.freeze([
    {
        collection: 'notificationOutbox',
        kind: 'order',
    },
    {
        collection: 'reservationOutbox',
        kind: 'reservation',
    },
]);

function secureEqual(left, right) {
    const leftBuffer = Buffer.from(String(left || ''));
    const rightBuffer = Buffer.from(String(right || ''));
    return leftBuffer.length === rightBuffer.length &&
        leftBuffer.length > 0 &&
        timingSafeEqual(leftBuffer, rightBuffer);
}

function authorizeCron(req) {
    const configured = process.env.CRON_SECRET;
    const supplied = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '');
    return Boolean(configured) && secureEqual(configured, supplied);
}

function dueDate(value, fallback = new Date(0)) {
    const date = value?.toDate?.() || (value instanceof Date ? value : fallback);
    return Number.isFinite(date.getTime()) ? date : fallback;
}

function retryDelayMs(attempts) {
    return Math.min(15 * 60_000, 5_000 * (2 ** Math.max(0, attempts - 1)));
}

function canClaimEvent(event, now) {
    if (['pending', 'retry'].includes(event.status)) {
        return dueDate(event.nextAttemptAt).getTime() <= now.getTime();
    }
    if (event.status === 'processing') {
        return Boolean(event.leaseUntil) &&
            dueDate(event.leaseUntil, new Date(8.64e15)).getTime() <= now.getTime();
    }
    return false;
}

async function claimEvent(db, ref, leaseOwner, now = new Date()) {
    return db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists) return null;
        const event = snapshot.data();
        if (!canClaimEvent(event, now)) return null;

        const attempts = Number(event.attempts || 0) + 1;
        const reclaimed = event.status === 'processing';
        transaction.update(ref, {
            status: 'processing',
            attempts,
            leaseOwner,
            leaseUntil: new Date(now.getTime() + LEASE_MS),
            updatedAt: FieldValue.serverTimestamp(),
        });
        return { ...event, attempts, reclaimed };
    });
}

function notificationForEvent(ref, event, kind) {
    const correlationId = String(
        event.correlationId || event.eventId || ref.id
    ).slice(0, 256);
    if (kind === 'reservation') {
        const created = event.type === 'reservation.created';
        return {
            id: `reservation-${event.eventId || ref.id}`,
            data: {
                orgId: event.orgId,
                locationId: event.locationId,
                restaurantId: event.locationId,
                type: created ? 'reservation_created' : 'reservation_status',
                title: created ? 'New reservation' : 'Reservation updated',
                message: created
                    ? 'A new reservation is ready for review.'
                    : `Reservation status changed to ${event.toStatus || 'updated'}.`,
                read: false,
                correlationId,
                metadata: {
                    reservationId: event.reservationId,
                    eventId: event.eventId || ref.id,
                    correlationId,
                    fromStatus: event.fromStatus || null,
                    toStatus: event.toStatus || null,
                },
                createdAt: FieldValue.serverTimestamp(),
                schemaVersion: 1,
            },
        };
    }

    const created = event.type === 'order.created';
    return {
        id: event.eventId || ref.id,
        data: {
            orgId: event.orgId,
            locationId: event.locationId,
            restaurantId: event.locationId,
            type: created ? 'new_order' : 'order_status',
            title: created ? 'New order' : 'Order updated',
            message: created
                ? 'A new order is ready for review.'
                : `Order status changed to ${event.toStatus || 'updated'}.`,
            read: false,
            correlationId,
            metadata: {
                orderId: event.orderId,
                eventId: event.eventId || ref.id,
                correlationId,
                fromStatus: event.fromStatus || null,
                toStatus: event.toStatus || null,
            },
            createdAt: FieldValue.serverTimestamp(),
            schemaVersion: 1,
        },
    };
}

async function deliverEvent(db, ref, event, leaseOwner, kind = 'order') {
    const notification = notificationForEvent(ref, event, kind);
    const notificationRef = db.collection('notifications').doc(notification.id);
    return db.runTransaction(async (transaction) => {
        const currentSnapshot = await transaction.get(ref);
        if (!currentSnapshot.exists) return false;
        const current = currentSnapshot.data();
        if (current.status !== 'processing' || current.leaseOwner !== leaseOwner) {
            return false;
        }

        transaction.set(notificationRef, notification.data, { merge: false });
        transaction.update(ref, {
            status: 'delivered',
            deliveredAt: FieldValue.serverTimestamp(),
            leaseOwner: null,
            leaseUntil: null,
            updatedAt: FieldValue.serverTimestamp(),
        });
        return true;
    });
}

async function markFailure(db, ref, event, leaseOwner, error, now = new Date()) {
    const deadLettered = event.attempts >= MAX_ATTEMPTS;
    return db.runTransaction(async (transaction) => {
        const currentSnapshot = await transaction.get(ref);
        if (!currentSnapshot.exists) return null;
        const current = currentSnapshot.data();
        if (current.status !== 'processing' || current.leaseOwner !== leaseOwner) {
            return null;
        }
        transaction.update(ref, {
            status: deadLettered ? 'dead_letter' : 'retry',
            nextAttemptAt: deadLettered
                ? null
                : new Date(now.getTime() + retryDelayMs(event.attempts)),
            leaseOwner: null,
            leaseUntil: null,
            lastErrorCode: 'delivery_failed',
            lastErrorName: String(error?.name || 'Error').slice(0, 80),
            updatedAt: FieldValue.serverTimestamp(),
        });
        return deadLettered;
    });
}

function compareCandidates(left, right) {
    const leftEvent = left.doc.data() || {};
    const rightEvent = right.doc.data() || {};
    const leftDue = leftEvent.status === 'processing'
        ? dueDate(leftEvent.leaseUntil)
        : dueDate(leftEvent.nextAttemptAt);
    const rightDue = rightEvent.status === 'processing'
        ? dueDate(rightEvent.leaseUntil)
        : dueDate(rightEvent.nextAttemptAt);
    return leftDue.getTime() - rightDue.getTime() ||
        left.doc.ref.id.localeCompare(right.doc.ref.id);
}

async function fetchDueEvents(db, outbox, now, limit) {
    const collection = db.collection(outbox.collection);
    const [scheduled, stale] = await Promise.all([
        collection
            .where('status', 'in', ['pending', 'retry'])
            .where('nextAttemptAt', '<=', now)
            .orderBy('nextAttemptAt', 'asc')
            .limit(limit)
            .get(),
        collection
            .where('status', '==', 'processing')
            .where('leaseUntil', '<=', now)
            .orderBy('leaseUntil', 'asc')
            .limit(limit)
            .get(),
    ]);
    const unique = new Map();
    for (const doc of [...scheduled.docs, ...stale.docs]) {
        unique.set(doc.ref.path, { doc, ...outbox });
    }
    return [...unique.values()].sort(compareCandidates);
}

function selectFairWork(candidateSets, batchSize) {
    const queues = candidateSets.map((candidates) => [...candidates]);
    const selected = [];
    while (selected.length < batchSize && queues.some((queue) => queue.length)) {
        for (const queue of queues) {
            if (selected.length >= batchSize) break;
            const candidate = queue.shift();
            if (candidate) selected.push(candidate);
        }
    }
    return selected;
}

function emptyCollectionSummary() {
    return {
        scanned: 0,
        claimed: 0,
        reclaimed: 0,
        delivered: 0,
        retried: 0,
        deadLettered: 0,
        leaseLost: 0,
    };
}

export async function processOrderOutbox({
    db = getAdminDb(),
    batchSize = BATCH_SIZE,
    maxRunMs = MAX_RUN_MS,
    now = new Date(),
    clock = Date.now,
} = {}) {
    const safeNow = now instanceof Date ? now : new Date(now);
    const safeBatchSize = Math.max(
        1,
        Math.min(MAX_BATCH_SIZE, Number(batchSize) || BATCH_SIZE)
    );
    const safeMaxRunMs = Math.max(
        1,
        Math.min(MAX_RUN_MS, Number(maxRunMs) || MAX_RUN_MS)
    );
    const startedAt = clock();
    const candidateSets = await Promise.all(
        OUTBOXES.map((outbox) =>
            fetchDueEvents(db, outbox, safeNow, safeBatchSize)
        )
    );
    const queue = selectFairWork(candidateSets, safeBatchSize);
    const collectionSummaries = Object.fromEntries(
        OUTBOXES.map(({ collection }) => [collection, emptyCollectionSummary()])
    );
    candidateSets.forEach((candidates, index) => {
        collectionSummaries[OUTBOXES[index].collection].scanned = candidates.length;
    });
    const summary = {
        scanned: candidateSets.reduce(
            (total, candidates) => total + candidates.length,
            0
        ),
        claimed: 0,
        reclaimed: 0,
        delivered: 0,
        retried: 0,
        deadLettered: 0,
        leaseLost: 0,
        stoppedForTime: false,
        collections: collectionSummaries,
    };
    const leaseOwner = randomUUID();

    for (const candidate of queue) {
        if (clock() - startedAt >= safeMaxRunMs) {
            summary.stoppedForTime = true;
            break;
        }
        const { doc, kind, collection } = candidate;
        const collectionSummary = collectionSummaries[collection];
        const event = await claimEvent(db, doc.ref, leaseOwner, safeNow);
        if (!event) continue;
        summary.claimed += 1;
        collectionSummary.claimed += 1;
        if (event.reclaimed) {
            summary.reclaimed += 1;
            collectionSummary.reclaimed += 1;
        }
        try {
            const delivered = await deliverEvent(
                db,
                doc.ref,
                event,
                leaseOwner,
                kind
            );
            if (delivered) {
                summary.delivered += 1;
                collectionSummary.delivered += 1;
            } else {
                summary.leaseLost += 1;
                collectionSummary.leaseLost += 1;
            }
        } catch (error) {
            const deadLettered = await markFailure(
                db,
                doc.ref,
                event,
                leaseOwner,
                error,
                safeNow
            );
            if (deadLettered === true) {
                summary.deadLettered += 1;
                collectionSummary.deadLettered += 1;
            } else if (deadLettered === false) {
                summary.retried += 1;
                collectionSummary.retried += 1;
            } else {
                summary.leaseLost += 1;
                collectionSummary.leaseLost += 1;
            }
        }
    }

    return summary;
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, {
        methods: ['GET', 'POST'],
        allowBrowser: false,
    });
    if (!prepared.ok) return;

    if (!authorizeCron(req)) {
        sendJson(res, 401, {
            ok: false,
            code: 'cron_auth_invalid',
            error: 'Authentication failed',
            requestId: prepared.requestId,
        });
        return;
    }

    try {
        const summary = await processOrderOutbox();
        sendJson(res, 200, {
            ok: true,
            summary,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}

export const __test__ = {
    authorizeCron,
    canClaimEvent,
    claimEvent,
    compareCandidates,
    deliverEvent,
    dueDate,
    fetchDueEvents,
    markFailure,
    notificationForEvent,
    retryDelayMs,
    selectFairWork,
    secureEqual,
};
