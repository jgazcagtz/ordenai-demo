import { createHash } from 'node:crypto';
import { FieldPath } from 'firebase-admin/firestore';
import { FieldValue, getAdminDb } from './_firebaseAdmin.js';
import { eraseCustomerData } from './_privacyOperations.js';

const DEFAULT_POLICY_LIMIT = 5;
const MAX_POLICY_LIMIT = 100;
const DEFAULT_SCAN_LIMIT = 20;
const MAX_SCAN_LIMIT = 100;
const DEFAULT_MESSAGE_LIMIT = 50;
const MAX_MESSAGE_LIMIT = 200;
const DAY_MS = 24 * 60 * 60 * 1_000;

function hash(value) {
    return createHash('sha256').update(String(value)).digest('hex');
}

function asDate(value) {
    const date = value?.toDate?.() || (value instanceof Date ? value : null);
    return date && Number.isFinite(date.getTime()) ? date : null;
}

function positiveInteger(value, fallback, maximum, field) {
    const candidate = value === undefined ? fallback : Number(value);
    if (
        !Number.isSafeInteger(candidate) ||
        candidate < 1 ||
        candidate > maximum
    ) {
        throw new Error(`${field} is invalid`);
    }
    return candidate;
}

function policySnapshot(document) {
    const value = document?.data?.() || {};
    const orgId = String(value.orgId || '').trim();
    const pathParts = String(document?.ref?.path || '').split('/');
    const validPath =
        pathParts.length === 4 &&
        pathParts[0] === 'organizations' &&
        pathParts[1] === orgId &&
        pathParts[2] === 'settings' &&
        pathParts[3] === 'privacyRetention';
    const valid =
        validPath &&
        value.enabled === true &&
        value.legalHold !== true &&
        value.mode === 'pseudonymize' &&
        Number.isSafeInteger(value.customerInactivityDays) &&
        Number.isSafeInteger(value.completedReservationDays) &&
        Number.isSafeInteger(value.channelConversationDays);
    return {
        valid,
        orgId,
        legalHold: value.legalHold === true,
        customerInactivityDays: Number(value.customerInactivityDays || 0),
        completedReservationDays: Number(value.completedReservationDays || 0),
        channelConversationDays: Number(value.channelConversationDays || 0),
        ref: document.ref,
    };
}

function targetState(value) {
    return value && typeof value === 'object'
        ? value
        : {};
}

function retentionJobRef(db, orgId) {
    return db.collection('privacyRetentionJobs').doc(
        hash(`privacy-retention:${orgId}`)
    );
}

function documentId(snapshot) {
    return String(snapshot?.id || '');
}

function cutoffDate(now, days) {
    return new Date(now.getTime() - days * DAY_MS);
}

function beforeOrEqual(value, cutoff) {
    const date = asDate(value);
    return Boolean(date && date.getTime() <= cutoff.getTime());
}

function customerEligible(data, cutoff) {
    if (['erased', 'merged'].includes(data.privacyStatus)) return false;
    return beforeOrEqual(
        data.lastOrderDate || data.updatedAt || data.createdAt,
        cutoff
    );
}

function reservationEligible(data, cutoff) {
    return (
        data.status === 'completed' &&
        data.privacyStatus !== 'retention_pseudonymized' &&
        beforeOrEqual(data.completedAt || data.updatedAt, cutoff)
    );
}

function conversationEligible(data, cutoff) {
    return (
        data.status === 'complete' &&
        beforeOrEqual(data.completedAt || data.lastMessageAt, cutoff)
    );
}

function orderedTenantQuery(
    db,
    collectionName,
    orgId,
    cursor,
    limit,
    documentIdField
) {
    let query = db.collection(collectionName)
        .where('orgId', '==', orgId)
        .orderBy(documentIdField);
    if (cursor) query = query.startAfter(cursor);
    return query.limit(limit + 1);
}

async function saveTargetState(jobRef, orgId, target, state) {
    await jobRef.set({
        orgId,
        [target]: state,
        updatedAt: FieldValue.serverTimestamp(),
        schemaVersion: 1,
    }, { merge: true });
}

async function processCustomerRetention({
    db,
    now,
    policy,
    state,
    scanLimit,
    documentIdField,
    jobRef,
}) {
    const cursor = String(state.cursor || '');
    const snapshot = await orderedTenantQuery(
        db,
        'customers',
        policy.orgId,
        cursor,
        scanLimit,
        documentIdField
    ).get();
    const page = snapshot.docs.slice(0, scanLimit);
    const cutoff = cutoffDate(now, policy.customerInactivityDays);
    let processed = 0;
    let nextCursor = cursor;
    let stoppedAtEligible = false;
    for (const document of page) {
        nextCursor = documentId(document);
        if (!customerEligible(document.data() || {}, cutoff)) continue;
        await eraseCustomerData({
            orgId: policy.orgId,
            customerId: document.id,
        }, {
            db,
            actor: {
                uid: null,
                role: 'system',
                kind: 'retention',
            },
            requestId: `retention:${hash(
                `${policy.orgId}:customer:${document.id}`
            ).slice(0, 32)}`,
        });
        processed = 1;
        stoppedAtEligible = true;
        break;
    }
    const hasMore =
        stoppedAtEligible ||
        snapshot.docs.length > scanLimit;
    const completedPass = page.length === 0 ||
        (!hasMore && nextCursor === documentId(page.at(-1)));
    await saveTargetState(jobRef, policy.orgId, 'customers', {
        cursor: completedPass ? null : nextCursor || null,
        hasMore: !completedPass,
        lastRunAt: FieldValue.serverTimestamp(),
        ...(completedPass
            ? { lastCompletedPassAt: FieldValue.serverTimestamp() }
            : {}),
    });
    return {
        scanned: page.length,
        pseudonymized: processed,
        hasMore: !completedPass,
    };
}

function reservationRedaction(timestamp) {
    return {
        customer: {
            name: 'Retained customer',
            phone: '',
            email: '',
            marketingConsent: false,
        },
        customerName: 'Retained customer',
        customerPhone: '',
        customerEmail: '',
        notes: '',
        confirmationTokenHash: '[REDACTED]',
        privacyStatus: 'retention_pseudonymized',
        retentionPseudonymizedAt: timestamp,
    };
}

async function processReservationRetention({
    db,
    now,
    policy,
    state,
    scanLimit,
    documentIdField,
    jobRef,
}) {
    const cursor = String(state.cursor || '');
    const snapshot = await orderedTenantQuery(
        db,
        'reservations',
        policy.orgId,
        cursor,
        scanLimit,
        documentIdField
    ).get();
    const page = snapshot.docs.slice(0, scanLimit);
    const cutoff = cutoffDate(now, policy.completedReservationDays);
    const eligible = page.filter((document) =>
        reservationEligible(document.data() || {}, cutoff)
    );
    const hasMore = snapshot.docs.length > scanLimit;
    const nextCursor = documentId(page.at(-1));
    const completedPass = page.length === 0 || !hasMore;

    if (eligible.length > 0) {
        await db.runTransaction(async (transaction) => {
            const currentPolicy = await transaction.get(policy.ref);
            const live = policySnapshot(currentPolicy);
            if (!live.valid || live.legalHold) {
                throw new Error('retention_policy_changed');
            }
            const liveCutoff = cutoffDate(now, live.completedReservationDays);
            const currentRows = [];
            for (const document of eligible) {
                currentRows.push({
                    ref: document.ref,
                    snapshot: await transaction.get(document.ref),
                });
            }
            const timestamp = FieldValue.serverTimestamp();
            let changed = 0;
            for (const row of currentRows) {
                const data = row.snapshot.data() || {};
                if (
                    row.snapshot.exists &&
                    data.orgId === policy.orgId &&
                    reservationEligible(data, liveCutoff)
                ) {
                    transaction.update(
                        row.ref,
                        reservationRedaction(timestamp)
                    );
                    changed += 1;
                }
            }
            transaction.set(jobRef, {
                orgId: policy.orgId,
                reservations: {
                    cursor: completedPass ? null : nextCursor || null,
                    hasMore: !completedPass,
                    lastRunAt: timestamp,
                    ...(completedPass
                        ? { lastCompletedPassAt: timestamp }
                        : {}),
                },
                updatedAt: timestamp,
                schemaVersion: 1,
            }, { merge: true });
            if (changed > 0) {
                const auditRef = db.collection('auditEvents').doc();
                transaction.set(auditRef, {
                    orgId: policy.orgId,
                    locationId: null,
                    type: 'privacy.retention_reservations_pseudonymized',
                    count: changed,
                    cutoff: liveCutoff,
                    createdAt: timestamp,
                    schemaVersion: 1,
                });
            }
        });
    } else {
        await saveTargetState(jobRef, policy.orgId, 'reservations', {
            cursor: completedPass ? null : nextCursor || null,
            hasMore: !completedPass,
            lastRunAt: FieldValue.serverTimestamp(),
            ...(completedPass
                ? { lastCompletedPassAt: FieldValue.serverTimestamp() }
                : {}),
        });
    }
    return {
        scanned: page.length,
        pseudonymized: eligible.length,
        hasMore: !completedPass,
    };
}

function conversationRedaction(timestamp) {
    return {
        customer: {},
        orderDetails: {},
        externalConversationId: 'retained',
        cart: [],
        privacyStatus: 'retention_pseudonymized',
        retentionPseudonymizedAt: timestamp,
    };
}

async function processConversationDocument({
    db,
    now,
    policy,
    conversationRef,
    conversationId,
    previousCursor,
    messageCursor,
    messageLimit,
    documentIdField,
    jobRef,
}) {
    let query = conversationRef.collection('messages')
        .orderBy(documentIdField);
    if (messageCursor) query = query.startAfter(messageCursor);
    const snapshot = await query.limit(messageLimit + 1).get();
    const messages = snapshot.docs.slice(0, messageLimit);
    const hasMoreMessages = snapshot.docs.length > messageLimit;
    const nextMessageCursor = documentId(messages.at(-1));

    await db.runTransaction(async (transaction) => {
        const [currentPolicy, currentConversation] = await Promise.all([
            transaction.get(policy.ref),
            transaction.get(conversationRef),
        ]);
        const live = policySnapshot(currentPolicy);
        if (!live.valid || live.legalHold) {
            throw new Error('retention_policy_changed');
        }
        const liveCutoff = cutoffDate(now, live.channelConversationDays);
        const conversation = currentConversation.data() || {};
        if (
            !currentConversation.exists ||
            conversation.orgId !== policy.orgId ||
            !conversationEligible(conversation, liveCutoff)
        ) {
            throw new Error('retention_conversation_changed');
        }
        const currentMessages = [];
        for (const message of messages) {
            currentMessages.push({
                ref: message.ref,
                snapshot: await transaction.get(message.ref),
            });
        }
        const timestamp = FieldValue.serverTimestamp();
        transaction.update(
            conversationRef,
            conversationRedaction(timestamp)
        );
        for (const message of currentMessages) {
            if (!message.snapshot.exists) continue;
            transaction.update(message.ref, {
                content: '[retained]',
                metadata: {},
                privacyStatus: 'retention_pseudonymized',
                retentionPseudonymizedAt: timestamp,
            });
        }
        transaction.set(jobRef, {
            orgId: policy.orgId,
            conversations: hasMoreMessages
                ? {
                    cursor: previousCursor || null,
                    pendingConversationId: conversationId,
                    pendingMessageCursor: nextMessageCursor || null,
                    hasMore: true,
                    lastRunAt: timestamp,
                }
                : {
                    cursor: conversationId,
                    pendingConversationId: null,
                    pendingMessageCursor: null,
                    hasMore: true,
                    lastRunAt: timestamp,
                },
            updatedAt: timestamp,
            schemaVersion: 1,
        }, { merge: true });
        transaction.set(db.collection('auditEvents').doc(), {
            orgId: policy.orgId,
            locationId: conversation.locationId || null,
            type: 'privacy.retention_conversation_pseudonymized',
            messageCount: currentMessages.length,
            conversationHash: hash(
                `${policy.orgId}:${conversationId}`
            ).slice(0, 32),
            cutoff: liveCutoff,
            createdAt: timestamp,
            schemaVersion: 1,
        });
    });
    return {
        scanned: 1,
        pseudonymized: 1,
        messagesPseudonymized: messages.length,
        hasMore: true,
    };
}

async function processConversationRetention({
    db,
    now,
    policy,
    state,
    scanLimit,
    messageLimit,
    documentIdField,
    jobRef,
}) {
    const pendingConversationId = String(
        state.pendingConversationId || ''
    );
    if (pendingConversationId) {
        return processConversationDocument({
            db,
            now,
            policy,
            conversationRef: db
                .collection('channelConversations')
                .doc(pendingConversationId),
            conversationId: pendingConversationId,
            previousCursor: String(state.cursor || ''),
            messageCursor: String(state.pendingMessageCursor || ''),
            messageLimit,
            documentIdField,
            jobRef,
        });
    }

    const cursor = String(state.cursor || '');
    const snapshot = await orderedTenantQuery(
        db,
        'channelConversations',
        policy.orgId,
        cursor,
        scanLimit,
        documentIdField
    ).get();
    const page = snapshot.docs.slice(0, scanLimit);
    const cutoff = cutoffDate(now, policy.channelConversationDays);
    const eligible = page.find((document) =>
        conversationEligible(document.data() || {}, cutoff)
    );
    if (eligible) {
        return processConversationDocument({
            db,
            now,
            policy,
            conversationRef: eligible.ref,
            conversationId: eligible.id,
            previousCursor: cursor,
            messageCursor: '',
            messageLimit,
            documentIdField,
            jobRef,
        });
    }

    const hasMore = snapshot.docs.length > scanLimit;
    const nextCursor = documentId(page.at(-1));
    const completedPass = page.length === 0 || !hasMore;
    await saveTargetState(jobRef, policy.orgId, 'conversations', {
        cursor: completedPass ? null : nextCursor || null,
        pendingConversationId: null,
        pendingMessageCursor: null,
        hasMore: !completedPass,
        lastRunAt: FieldValue.serverTimestamp(),
        ...(completedPass
            ? { lastCompletedPassAt: FieldValue.serverTimestamp() }
            : {}),
    });
    return {
        scanned: page.length,
        pseudonymized: 0,
        messagesPseudonymized: 0,
        hasMore: !completedPass,
    };
}

async function processOrganizationPolicy({
    db,
    now,
    policy,
    scanLimit,
    messageLimit,
    documentIdField,
}) {
    const jobRef = retentionJobRef(db, policy.orgId);
    const jobSnapshot = await jobRef.get();
    const job = jobSnapshot.exists ? jobSnapshot.data() || {} : {};
    const customers = await processCustomerRetention({
        db,
        now,
        policy,
        state: targetState(job.customers),
        scanLimit,
        documentIdField,
        jobRef,
    });
    const reservations = await processReservationRetention({
        db,
        now,
        policy,
        state: targetState(job.reservations),
        scanLimit,
        documentIdField,
        jobRef,
    });
    const refreshedJob = await jobRef.get();
    const conversations = await processConversationRetention({
        db,
        now,
        policy,
        state: targetState(refreshedJob.data()?.conversations),
        scanLimit,
        messageLimit,
        documentIdField,
        jobRef,
    });
    return { customers, reservations, conversations };
}

export async function applyConfiguredRetentionPolicies({
    db = getAdminDb(),
    now = new Date(),
    policyLimit,
    scanLimit,
    messageLimit,
    documentIdField = FieldPath.documentId(),
} = {}) {
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
        throw new Error('Retention clock is invalid');
    }
    const boundedPolicyLimit = positiveInteger(
        policyLimit,
        DEFAULT_POLICY_LIMIT,
        MAX_POLICY_LIMIT,
        'policyLimit'
    );
    const boundedScanLimit = positiveInteger(
        scanLimit,
        DEFAULT_SCAN_LIMIT,
        MAX_SCAN_LIMIT,
        'scanLimit'
    );
    const boundedMessageLimit = positiveInteger(
        messageLimit,
        DEFAULT_MESSAGE_LIMIT,
        MAX_MESSAGE_LIMIT,
        'messageLimit'
    );
    const cronStateRef = db.collection('privacyRetentionCron').doc('policies');
    const cronStateSnapshot = await cronStateRef.get();
    const cursor = String(cronStateSnapshot.data()?.cursor || '');
    let query = db.collectionGroup('settings')
        .where('enabled', '==', true)
        .orderBy('orgId');
    if (cursor) query = query.startAfter(cursor);
    const policyPage = await query.limit(boundedPolicyLimit + 1).get();
    const page = policyPage.docs.slice(0, boundedPolicyLimit);
    const summary = {
        policiesScanned: page.length,
        policiesApplied: 0,
        legalHoldsSkipped: 0,
        invalidPolicies: 0,
        failures: 0,
        hasMore: policyPage.docs.length > boundedPolicyLimit,
        customers: { scanned: 0, pseudonymized: 0 },
        reservations: { scanned: 0, pseudonymized: 0 },
        conversations: {
            scanned: 0,
            pseudonymized: 0,
            messagesPseudonymized: 0,
        },
        failureScopes: [],
    };

    for (const document of page) {
        const policy = policySnapshot(document);
        if (policy.legalHold) {
            summary.legalHoldsSkipped += 1;
            continue;
        }
        if (!policy.valid) {
            summary.invalidPolicies += 1;
            continue;
        }
        try {
            const result = await processOrganizationPolicy({
                db,
                now,
                policy,
                scanLimit: boundedScanLimit,
                messageLimit: boundedMessageLimit,
                documentIdField,
            });
            summary.policiesApplied += 1;
            summary.customers.scanned += result.customers.scanned;
            summary.customers.pseudonymized +=
                result.customers.pseudonymized;
            summary.reservations.scanned += result.reservations.scanned;
            summary.reservations.pseudonymized +=
                result.reservations.pseudonymized;
            summary.conversations.scanned += result.conversations.scanned;
            summary.conversations.pseudonymized +=
                result.conversations.pseudonymized;
            summary.conversations.messagesPseudonymized +=
                result.conversations.messagesPseudonymized;
            summary.hasMore ||= Boolean(
                result.customers.hasMore ||
                result.reservations.hasMore ||
                result.conversations.hasMore
            );
        } catch (error) {
            summary.failures += 1;
            summary.failureScopes.push({
                orgHash: hash(policy.orgId).slice(0, 16),
                code: String(error?.code || error?.name || 'retention_failed')
                    .slice(0, 80),
            });
        }
    }

    const lastOrgId = page.at(-1)?.data()?.orgId || '';
    const policyHasMore = policyPage.docs.length > boundedPolicyLimit;
    await cronStateRef.set({
        cursor: policyHasMore ? lastOrgId : null,
        lastRunAt: FieldValue.serverTimestamp(),
        lastCompletedPassAt: policyHasMore
            ? cronStateSnapshot.data()?.lastCompletedPassAt || null
            : FieldValue.serverTimestamp(),
        schemaVersion: 1,
    }, { merge: true });
    return summary;
}

export const __test__ = {
    conversationEligible,
    customerEligible,
    policySnapshot,
    reservationEligible,
    retentionJobRef,
};
