import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FieldValue, getAdminDb } from '../api/_firebaseAdmin.js';
import {
    documentRefFromPath,
    inspectEnterpriseTenancyMigration,
    MIGRATION_TRANSACTION_SIZE,
    validateCurrentLegacyDocument,
} from './_enterprise-tenancy-migration.mjs';

const PLAN_CHECKSUM = /^[a-f0-9]{64}$/;

export function parseEnterpriseTenancyApplyArguments(argv) {
    const values = new Map();
    let json = false;
    for (const argument of argv) {
        if (argument === '--json') {
            json = true;
            continue;
        }
        const match = argument.match(
            /^--(owner|limit|organization-name|location-name|slug|home-region|country|timezone|currency|locale|plan-checksum|confirm)=(.+)$/
        );
        if (!match) throw new Error('Unsupported command-line argument');
        values.set(match[1], match[2]);
    }
    const ownerUid = String(values.get('owner') || '').trim();
    const limit = Number(values.get('limit') || 500);
    const planChecksum = String(values.get('plan-checksum') || '').trim();
    if (!PLAN_CHECKSUM.test(planChecksum)) {
        throw new Error('--plan-checksum must come from the reviewed dry-run');
    }
    const confirmation =
        `APPLY_ENTERPRISE_TENANCY:${ownerUid}:${planChecksum.slice(0, 12)}`;
    if (values.get('confirm') !== confirmation) {
        throw new Error(`Explicit confirmation is required: --confirm=${confirmation}`);
    }
    return {
        ownerUid,
        limit,
        organizationName: values.get('organization-name') || '',
        locationName: values.get('location-name') || '',
        slug: values.get('slug') || '',
        homeRegion: values.get('home-region') || '',
        country: values.get('country') || '',
        timezone: values.get('timezone') || '',
        currency: values.get('currency') || '',
        locale: values.get('locale') || '',
        planChecksum,
        confirmation,
        json,
    };
}

function migrationDocumentId(ownerUid) {
    return createHash('sha256')
        .update(`enterprise-tenancy:${ownerUid}`)
        .digest('hex')
        .slice(0, 48);
}

function valuesEqual(left, right) {
    return JSON.stringify(left) === JSON.stringify(right);
}

function verifyCoreSnapshot(path, snapshot, patch, ownerUid) {
    if (!snapshot.exists) return;
    const current = snapshot.data() || {};
    for (const [field, desired] of Object.entries(patch)) {
        if (
            field === 'schemaVersion' ||
            current[field] === undefined ||
            current[field] === null ||
            current[field] === ''
        ) {
            continue;
        }
        if (!valuesEqual(current[field], desired)) {
            throw new Error(`Tenant prerequisite changed concurrently at ${path}`);
        }
    }
    if (
        path.startsWith('organizations/') &&
        !path.includes('/members/') &&
        current.legacyOwnerUid &&
        current.legacyOwnerUid !== ownerUid
    ) {
        throw new Error('Organization ownership conflict');
    }
}

function chunks(values, size) {
    const result = [];
    for (let index = 0; index < values.length; index += size) {
        result.push(values.slice(index, index + size));
    }
    return result;
}

export async function applyEnterpriseTenancyMigration(input, options = {}) {
    const db = options.db || getAdminDb();
    const inspected = await inspectEnterpriseTenancyMigration(input, { db });
    const { report, operations } = inspected;
    if (report.planChecksum !== input.planChecksum) {
        throw new Error(
            'Migration plan changed after review; rerun dry-run and review the new checksum'
        );
    }
    const expectedConfirmation =
        `APPLY_ENTERPRISE_TENANCY:${report.ownerUid}:${report.planChecksum.slice(0, 12)}`;
    if (input.confirmation !== expectedConfirmation) {
        throw new Error('Migration confirmation does not match the reviewed plan');
    }
    if (!report.applyReady) {
        throw new Error('Migration plan is not safe to apply');
    }

    const migrationId = migrationDocumentId(report.ownerUid);
    const receiptRef = db.collection('tenantMigrations').doc(migrationId);
    const auditRef = db.collection('auditEvents').doc(
        `tenant-migration-${migrationId}`
    );
    const timestamp = () => FieldValue.serverTimestamp();
    const coreResult = await db.runTransaction(async (transaction) => {
        const receiptSnapshot = await transaction.get(receiptRef);
        if (
            receiptSnapshot.exists &&
            receiptSnapshot.data()?.status === 'completed' &&
            receiptSnapshot.data()?.planChecksum === report.planChecksum
        ) {
            return { replayed: true, writes: 0 };
        }

        const snapshots = [];
        for (const operation of operations.coreWrites) {
            const reference = documentRefFromPath(db, operation.path);
            snapshots.push({
                operation,
                reference,
                snapshot: await transaction.get(reference),
            });
        }
        for (const entry of snapshots) {
            verifyCoreSnapshot(
                entry.operation.path,
                entry.snapshot,
                entry.operation.patch,
                report.ownerUid
            );
        }

        for (const entry of snapshots) {
            const writeTimestamp = timestamp();
            transaction.set(entry.reference, {
                ...entry.operation.patch,
                createdAt: entry.snapshot.exists
                    ? entry.snapshot.data()?.createdAt || writeTimestamp
                    : writeTimestamp,
                updatedAt: writeTimestamp,
            }, { merge: true });
        }
        transaction.set(receiptRef, {
            migrationId,
            orgId: report.orgId,
            locationId: report.locationId,
            legacyScopeHash: createHash('sha256')
                .update(report.ownerUid)
                .digest('hex'),
            planChecksum: report.planChecksum,
            status: 'applying',
            collectionLimit: report.collectionLimitPerOwner,
            collectionCounts: Object.fromEntries(
                Object.entries(report.collections).map(([name, evidence]) => [
                    name,
                    evidence.scanned,
                ])
            ),
            startedAt: timestamp(),
            updatedAt: timestamp(),
            schemaVersion: 1,
        }, { merge: true });
        return {
            replayed: false,
            writes: snapshots.length + 1,
        };
    });
    if (coreResult.replayed) {
        return {
            mode: 'apply',
            status: 'completed',
            replayed: true,
            migrationId,
            orgId: report.orgId,
            locationId: report.locationId,
            planChecksum: report.planChecksum,
            writesPerformed: 0,
            nextStep: 'Rerun the read-only tenant reconciliation.',
        };
    }

    let writesPerformed = coreResult.writes;
    for (const group of chunks(
        operations.operationalWrites,
        MIGRATION_TRANSACTION_SIZE
    )) {
        const written = await db.runTransaction(async (transaction) => {
            const rows = [];
            for (const operation of group) {
                const reference = documentRefFromPath(db, operation.path);
                rows.push({
                    operation,
                    reference,
                    snapshot: await transaction.get(reference),
                });
            }
            for (const row of rows) {
                if (!row.snapshot.exists) {
                    throw new Error('A planned legacy record was removed concurrently');
                }
                const conflict = validateCurrentLegacyDocument(
                    row.snapshot.data() || {},
                    report.ownerUid,
                    report.orgId,
                    report.locationId
                );
                if (conflict) {
                    throw new Error(
                        `A planned legacy record changed scope concurrently: ${conflict}`
                    );
                }
            }
            for (const row of rows) {
                transaction.set(row.reference, row.operation.patch, { merge: true });
            }
            return rows.length;
        });
        writesPerformed += written;
    }

    const finalizationWrites = await db.runTransaction(async (transaction) => {
        const [receiptSnapshot, auditSnapshot] = await Promise.all([
            transaction.get(receiptRef),
            transaction.get(auditRef),
        ]);
        if (
            !receiptSnapshot.exists ||
            receiptSnapshot.data()?.planChecksum !== report.planChecksum
        ) {
            throw new Error('Migration receipt changed concurrently');
        }
        if (auditSnapshot.exists) {
            if (
                auditSnapshot.data()?.planChecksum !== report.planChecksum ||
                auditSnapshot.data()?.orgId !== report.orgId
            ) {
                throw new Error('Migration audit record conflicts with this plan');
            }
        } else {
            transaction.set(auditRef, {
                orgId: report.orgId,
                locationId: report.locationId,
                type: 'enterprise_tenancy.migrated',
                migrationId,
                planChecksum: report.planChecksum,
                collectionCounts: Object.fromEntries(
                    Object.entries(report.collections).map(([name, evidence]) => [
                        name,
                        evidence.scanned,
                    ])
                ),
                createdAt: timestamp(),
                schemaVersion: 1,
            });
        }
        const finalWrites = auditSnapshot.exists ? 1 : 2;
        transaction.set(receiptRef, {
            status: 'completed',
            completedAt: timestamp(),
            updatedAt: timestamp(),
            writesPerformed: writesPerformed + finalWrites,
        }, { merge: true });
        return finalWrites;
    });
    writesPerformed += finalizationWrites;

    return {
        mode: 'apply',
        status: 'completed',
        replayed: false,
        migrationId,
        orgId: report.orgId,
        locationId: report.locationId,
        planChecksum: report.planChecksum,
        writesPerformed,
        nextStep: 'Run the read-only tenant reconciliation and retain its JSON.',
    };
}

function formatApplyResult(result, json) {
    if (json) return `${JSON.stringify(result, null, 2)}\n`;
    return [
        `Enterprise tenancy migration ${result.status.toUpperCase()}.`,
        `Scope: ${result.orgId}/${result.locationId}.`,
        `Plan checksum: ${result.planChecksum}.`,
        `Writes performed: ${result.writesPerformed}.`,
        result.nextStep,
    ].join('\n') + '\n';
}

async function main() {
    const args = parseEnterpriseTenancyApplyArguments(process.argv.slice(2));
    const result = await applyEnterpriseTenancyMigration(args);
    process.stdout.write(formatApplyResult(result, args.json));
}

const isMain = process.argv[1] &&
    pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
    main().catch((error) => {
        process.stderr.write(
            `Enterprise tenancy apply failed [${error?.code || error?.name || 'Error'}].\n`
        );
        process.exitCode = 1;
    });
}

export const __test__ = {
    migrationDocumentId,
};
