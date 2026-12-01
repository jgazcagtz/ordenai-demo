import { timingSafeEqual } from 'node:crypto';
import { getAdminDb } from './_firebaseAdmin.js';
import {
    handleEnterpriseError,
    prepareEnterpriseRequest,
    sendJson,
} from './_enterpriseApi.js';
import { applyConfiguredRetentionPolicies } from './_privacyRetention.js';

const DEFAULT_BATCH_SIZE = 200;
const MAX_BATCH_SIZE = 400;
const TTL_TARGETS = Object.freeze([
    {
        name: 'apiRateLimits',
        query(db) {
            return db.collection('apiRateLimits');
        },
    },
    {
        name: 'aiConcurrencyLeases',
        query(db) {
            return db.collection('aiConcurrencyLeases');
        },
    },
    {
        name: 'orderIdempotency',
        query(db) {
            return db.collection('orderIdempotency');
        },
    },
    {
        name: 'crmIdempotency',
        query(db) {
            return db.collection('crmIdempotency');
        },
    },
    {
        name: 'reservationIdempotency',
        query(db) {
            return db.collection('reservationIdempotency');
        },
    },
    {
        name: 'reservationSlotLocks',
        query(db) {
            return db.collection('reservationSlotLocks');
        },
    },
    {
        name: 'organizationInvitations',
        query(db) {
            return db.collectionGroup('invitations');
        },
        matches(document) {
            const parts = document.ref.path.split('/');
            return parts.length === 4 &&
                parts[0] === 'organizations' &&
                parts[2] === 'invitations';
        },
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

export async function cleanupExpiredRecords({
    db = getAdminDb(),
    now = new Date(),
    batchSize = DEFAULT_BATCH_SIZE,
} = {}) {
    if (
        !(now instanceof Date) ||
        !Number.isFinite(now.getTime()) ||
        !Number.isSafeInteger(batchSize) ||
        batchSize < 1 ||
        batchSize > MAX_BATCH_SIZE
    ) {
        throw new Error('TTL cleanup configuration is invalid');
    }

    const summary = {
        scanned: 0,
        deleted: 0,
        hasMore: false,
        collections: {},
    };
    for (const target of TTL_TARGETS) {
        const snapshot = await target.query(db)
            .where('expiresAt', '<=', now)
            .limit(batchSize)
            .get();
        const documents = target.matches
            ? snapshot.docs.filter((document) => target.matches(document))
            : snapshot.docs;
        const batch = db.batch();
        for (const document of documents) {
            batch.delete(document.ref);
        }
        if (documents.length > 0) await batch.commit();
        summary.collections[target.name] = documents.length;
        summary.scanned += snapshot.docs.length;
        summary.deleted += documents.length;
        if (snapshot.docs.length === batchSize) summary.hasMore = true;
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
        const ttl = await cleanupExpiredRecords();
        const retention = await applyConfiguredRetentionPolicies();
        sendJson(res, 200, {
            ok: true,
            summary: {
                ttl,
                retention,
            },
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}

export const __test__ = {
    authorizeCron,
    secureEqual,
    TTL_TARGETS,
};
