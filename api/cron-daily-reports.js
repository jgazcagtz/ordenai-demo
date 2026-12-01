import { timingSafeEqual } from 'node:crypto';
import { FieldPath } from 'firebase-admin/firestore';
import { getAdminDb } from './_firebaseAdmin.js';
import {
    handleEnterpriseError,
    prepareEnterpriseRequest,
    sendJson,
} from './_enterpriseApi.js';
import {
    localDateForInstant,
    rebuildDailyAggregates,
} from './_reportingCore.js';

const DEFAULT_BATCH_SIZE = 10;
const MAX_BATCH_SIZE = 25;

function secureEqual(left, right) {
    const leftBuffer = Buffer.from(String(left || ''));
    const rightBuffer = Buffer.from(String(right || ''));
    return leftBuffer.length === rightBuffer.length &&
        leftBuffer.length > 0 &&
        timingSafeEqual(leftBuffer, rightBuffer);
}

function authorizeCron(req) {
    const supplied = String(req.headers?.authorization || '')
        .replace(/^Bearer\s+/i, '');
    return Boolean(process.env.CRON_SECRET) &&
        secureEqual(process.env.CRON_SECRET, supplied);
}

function previousLocalDate(localDate) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(localDate || ''));
    if (!match) throw new Error('Invalid local date');
    const date = new Date(Date.UTC(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]) - 1
    ));
    return date.toISOString().slice(0, 10);
}

export async function processDailyReportAggregates({
    db = getAdminDb(),
    now = new Date(),
    batchSize = DEFAULT_BATCH_SIZE,
} = {}) {
    const safeBatchSize = Math.max(
        1,
        Math.min(MAX_BATCH_SIZE, Number(batchSize) || DEFAULT_BATCH_SIZE)
    );
    const stateRef = db.collection('systemState').doc('daily-report-cron');
    const stateSnapshot = await stateRef.get();
    const cursorId = String(stateSnapshot.data()?.lastLocationId || '');
    let locationsQuery = db.collection('locations')
        .orderBy(FieldPath.documentId())
        .limit(safeBatchSize);

    if (cursorId) {
        const cursorSnapshot = await db.collection('locations').doc(cursorId).get();
        if (cursorSnapshot.exists) {
            locationsQuery = locationsQuery.startAfter(cursorSnapshot);
        }
    }

    const locationsSnapshot = await locationsQuery.get();
    const summary = {
        scanned: locationsSnapshot.size,
        rebuilt: 0,
        skipped: 0,
        failed: 0,
        cursorReset: false,
    };

    for (const locationDocument of locationsSnapshot.docs) {
        const location = locationDocument.data() || {};
        if (!location.orgId || !location.timezone || !location.currency) {
            summary.skipped += 1;
            continue;
        }
        try {
            const endDate = localDateForInstant(now, location.timezone);
            await rebuildDailyAggregates({
                orgId: location.orgId,
                locationId: locationDocument.id,
                startDate: previousLocalDate(endDate),
                endDate,
            }, { db, now });
            summary.rebuilt += 1;
        } catch (error) {
            summary.failed += 1;
            console.error(JSON.stringify({
                level: 'error',
                event: 'daily_report_rebuild_failed',
                errorName: String(error?.name || 'Error').slice(0, 80),
                errorCode: String(error?.code || 'report_rebuild_failed').slice(0, 80),
            }));
        }
    }

    const lastDocument = locationsSnapshot.docs.at(-1);
    const reachedEnd = locationsSnapshot.size < safeBatchSize;
    await stateRef.set({
        lastLocationId: reachedEnd ? null : lastDocument?.id || null,
        updatedAt: now,
    }, { merge: true });
    summary.cursorReset = reachedEnd;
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
        const summary = await processDailyReportAggregates();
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
    previousLocalDate,
    secureEqual,
};
