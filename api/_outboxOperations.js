import { createHash } from 'node:crypto';
import { FieldValue, getAdminDb } from './_firebaseAdmin.js';
import { EnterpriseApiError } from './_enterpriseApi.js';

const SCHEMA_VERSION = 1;
const MAX_REPLAY_EVENTS = 25;
const ALLOWED_EVENT_TYPES = new Set([
    'order.created',
    'order.status_changed',
]);
const ORDER_STATUSES = new Set([
    'pending',
    'accepted',
    'preparing',
    'ready',
    'completed',
    'rejected',
    'cancelled',
]);
const REPLAY_ROLES = new Set([
    'org_owner',
    'org_admin',
    'location_manager',
]);

function outboxError(statusCode, code, message) {
    throw new EnterpriseApiError(statusCode, code, message);
}

function hash(value) {
    return createHash('sha256').update(String(value)).digest('hex');
}

function cleanIdentifier(value, field) {
    const identifier = typeof value === 'string' ? value.trim() : '';
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(identifier)) {
        outboxError(400, 'invalid_outbox_request', `${field} is invalid`);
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
        outboxError(
            400,
            'idempotency_key_required',
            'A valid idempotency key is required'
        );
    }
    return key;
}

function validateInput(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        outboxError(400, 'invalid_outbox_request', 'A replay request is required');
    }
    const allowed = new Set(['orgId', 'locationId', 'eventIds']);
    const unexpected = Object.keys(input).filter((key) => !allowed.has(key));
    if (unexpected.length) {
        outboxError(
            400,
            'invalid_outbox_request',
            `Unsupported replay field: ${unexpected[0]}`
        );
    }
    const orgId = cleanIdentifier(input.orgId, 'orgId');
    const locationId = cleanIdentifier(input.locationId, 'locationId');
    if (
        !Array.isArray(input.eventIds) ||
        input.eventIds.length < 1 ||
        input.eventIds.length > MAX_REPLAY_EVENTS
    ) {
        outboxError(
            400,
            'invalid_outbox_request',
            `eventIds must contain between 1 and ${MAX_REPLAY_EVENTS} events`
        );
    }
    const eventIds = [...new Set(
        input.eventIds.map((eventId) => cleanIdentifier(eventId, 'eventId'))
    )].sort();
    if (eventIds.length !== input.eventIds.length) {
        outboxError(
            400,
            'invalid_outbox_request',
            'eventIds must be unique'
        );
    }
    return { orgId, locationId, eventIds };
}

function requestDigest(value) {
    return hash(JSON.stringify({
        action: 'outbox.dead_letters_replay',
        ...value,
    }));
}

function replayReceiptRef(db, value, key) {
    return db.collection('outboxReplayReceipts').doc(
        hash(`${value.orgId}:${value.locationId}:${key}`)
    );
}

function validateReceipt(receipt, digest, value) {
    if (
        receipt.requestHash !== digest ||
        receipt.orgId !== value.orgId ||
        receipt.locationId !== value.locationId
    ) {
        outboxError(
            409,
            'idempotency_conflict',
            'The idempotency key was already used for another request'
        );
    }
}

function validateDeadLetter(eventId, event, value, order) {
    const scoped = event?.orgId === value.orgId &&
        event?.locationId === value.locationId &&
        order?.orgId === value.orgId &&
        order?.locationId === value.locationId;
    const validType = ALLOWED_EVENT_TYPES.has(event?.type);
    const validOrderId = typeof event?.orderId === 'string' &&
        event.orderId.length > 0;
    const validStatus = event?.status === 'dead_letter';
    const validEventId = event?.eventId === eventId;
    const validTransition = event?.type !== 'order.status_changed' ||
        (
            (event.fromStatus === null || ORDER_STATUSES.has(event.fromStatus)) &&
            ORDER_STATUSES.has(event.toStatus)
        );
    if (
        !scoped ||
        !validType ||
        !validOrderId ||
        !validStatus ||
        !validEventId ||
        !validTransition
    ) {
        outboxError(
            409,
            'outbox_event_not_replayable',
            'One or more outbox events cannot be replayed'
        );
    }
}

export async function replayDeadLetterEvents(input, options = {}) {
    const db = options.db || getAdminDb();
    if (!REPLAY_ROLES.has(options.actor?.role)) {
        outboxError(
            403,
            'access_forbidden',
            'Outbox replay permission is required'
        );
    }
    const value = validateInput(input);
    const key = cleanIdempotencyKey(options.idempotencyKey);
    const digest = requestDigest(value);
    const receiptRef = replayReceiptRef(db, value, key);
    const eventRefs = value.eventIds.map((eventId) =>
        db.collection('notificationOutbox').doc(eventId)
    );

    return db.runTransaction(async (transaction) => {
        const receiptSnapshot = await transaction.get(receiptRef);
        if (receiptSnapshot.exists) {
            const receipt = receiptSnapshot.data() || {};
            validateReceipt(receipt, digest, value);
            return {
                replayed: true,
                reset: false,
                eventIds: [...value.eventIds],
                count: value.eventIds.length,
            };
        }

        const eventSnapshots = [];
        for (const eventRef of eventRefs) {
            eventSnapshots.push(await transaction.get(eventRef));
        }
        if (eventSnapshots.some((snapshot) => !snapshot.exists)) {
            outboxError(
                409,
                'outbox_event_not_replayable',
                'One or more outbox events cannot be replayed'
            );
        }
        const orderRefs = eventSnapshots.map((snapshot) => {
            const orderId = cleanIdentifier(
                snapshot.data()?.orderId,
                'outbox orderId'
            );
            return db.collection('orders').doc(orderId);
        });
        const orderSnapshots = [];
        for (const orderRef of orderRefs) {
            orderSnapshots.push(await transaction.get(orderRef));
        }
        if (orderSnapshots.some((snapshot) => !snapshot.exists)) {
            outboxError(
                409,
                'outbox_event_not_replayable',
                'One or more outbox events cannot be replayed'
            );
        }
        eventSnapshots.forEach((snapshot, index) => {
            validateDeadLetter(
                snapshot.id,
                snapshot.data() || {},
                value,
                orderSnapshots[index].data() || {}
            );
        });

        const timestamp = FieldValue.serverTimestamp();
        eventSnapshots.forEach((snapshot) => {
            const event = snapshot.data() || {};
            transaction.update(snapshot.ref, {
                status: 'pending',
                attempts: 0,
                nextAttemptAt: new Date(),
                leaseOwner: null,
                leaseUntil: null,
                lastErrorCode: null,
                lastErrorName: null,
                replayCount: Math.max(0, Number(event.replayCount || 0)) + 1,
                replayedAt: timestamp,
                replayedBy: options.actor?.uid || null,
                updatedAt: timestamp,
            });
        });
        transaction.set(receiptRef, {
            action: 'outbox.dead_letters_replay',
            requestHash: digest,
            orgId: value.orgId,
            locationId: value.locationId,
            eventIds: value.eventIds,
            actorUid: options.actor?.uid || null,
            createdAt: timestamp,
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1_000),
            schemaVersion: SCHEMA_VERSION,
        });
        transaction.set(
            db.collection('auditEvents').doc(
                hash(`outbox-replay-audit:${receiptRef.id}`)
            ),
            {
                orgId: value.orgId,
                locationId: value.locationId,
                type: 'outbox.dead_letters_replayed',
                eventIds: value.eventIds,
                eventCount: value.eventIds.length,
                actorUid: options.actor?.uid || null,
                actorRole: options.actor?.role || null,
                requestId: options.requestId || null,
                createdAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            }
        );
        return {
            replayed: false,
            reset: true,
            eventIds: [...value.eventIds],
            count: value.eventIds.length,
        };
    });
}

export const __test__ = {
    requestDigest,
    validateDeadLetter,
    validateInput,
};
