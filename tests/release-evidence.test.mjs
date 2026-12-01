import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
    formatReleaseEvidenceReport,
    parseArguments,
    validateReleaseEvidence,
} from '../scripts/validate-release-evidence.mjs';

const CANDIDATE_SHA = 'a'.repeat(40);
const EVIDENCE_SHA = 'e'.repeat(64);
const LEGACY_CHECKSUM = 'b'.repeat(64);
const NEW_CHECKSUM = 'c'.repeat(64);
const NOW = new Date('2026-07-27T14:00:00.000Z');

function artifact(id, recordedAt) {
    return {
        candidateSha: CANDIDATE_SHA,
        artifactUri: `https://artifacts.ordenai.invalid/ordenai/${id}`,
        sha256: EVIDENCE_SHA,
        recordedAt,
    };
}

function syntheticOrder(kind, channel, index) {
    const completedAt = '2026-07-20T11:00:00.000Z';
    return {
        channel,
        orderId: `${kind}-${channel}-order`,
        idempotencyKey: `${kind}-${channel}-idempotency`,
        createPassed: true,
        statusPassed: true,
        cancelPassed: true,
        paymentLinkOpenedTreatedAsConfirmed: false,
        normalizedRecordChecksum:
            kind === 'legacy' ? LEGACY_CHECKSUM : NEW_CHECKSUM,
        effects: {
            orderCount: 1,
            auditEventCount: 1,
            crmIncrementCount: 1,
            outboxEventCount: 1,
            inventoryDebitLedgerEntries: 2,
            inventoryCompensationLedgerEntries: 2,
        },
        completedAt,
        artifact: artifact(`${kind}-order-${index}`, completedAt),
    };
}

function canary(kind) {
    const completedAt = '2026-07-20T10:00:00.000Z';
    return {
        kind,
        organizationId: `${kind}-organization`,
        locationId: `${kind}-location`,
        reconciliation: {
            passed: true,
            truncated: false,
            countParity: true,
            checksumParity: true,
            currencyTotalsParity: true,
            completedAt,
            artifact: artifact(`${kind}-reconciliation`, completedAt),
        },
        syntheticOrders: [
            'web',
            'dashboard',
            'whatsapp',
            'telegram',
        ].map((channel, index) => syntheticOrder(kind, channel, index)),
    };
}

function dailyObservation(day) {
    const date = `2026-07-${String(20 + day).padStart(2, '0')}`;
    const observedAt = `${date}T12:00:00.000Z`;
    const signedAt = `${date}T12:30:00.000Z`;
    return {
        observationDate: date,
        observedAt,
        health: {
            healthyThroughoutWindow: true,
            readyThroughoutWindow: true,
        },
        authorization: {
            crossTenantSuccessCount: 0,
            crossLocationSuccessCount: 0,
            unexpectedAuthorizationErrorCount: 0,
        },
        authentication: {
            unexplainedVerificationErrorCount: 0,
            mfaBypassCount: 0,
        },
        orders: {
            duplicateOrderCount: 0,
            divergentChannelRecordCount: 0,
        },
        crm: {
            duplicateIdentityCount: 0,
        },
        outbox: {
            unexplainedDeadLetterCount: 0,
            staleLeaseCount: 0,
            oldestPendingSeconds: 60,
        },
        dailyReports: {
            priorAndCurrentRefreshed: true,
            currenciesSeparated: true,
        },
        cleanup: {
            expiredBacklogBounded: true,
            unexpiredRecordRemovedCount: 0,
        },
        reconciliation: {
            legacyPassed: true,
            newPassed: true,
        },
        monitoring: {
            unresolvedHighSeverityRegressionCount: 0,
        },
        support: {
            unresolvedDataLossPrivacyOrderingIncidentCount: 0,
        },
        syntheticCanaries: [
            {
                kind: 'legacy',
                createPassed: true,
                statusPassed: true,
                cancelPassed: true,
            },
            {
                kind: 'new',
                createPassed: true,
                statusPassed: true,
                cancelPassed: true,
            },
        ],
        artifact: artifact(`daily-${day}`, observedAt),
        signedBy: 'operator-release',
        signedAt,
    };
}

function validManifest() {
    const backupAt = '2026-07-20T08:00:00.000Z';
    const restoreAt = '2026-07-20T09:00:00.000Z';
    const baselineAt = '2026-07-20T11:30:00.000Z';
    return {
        schemaVersion: 1,
        status: 'complete',
        releaseId: 'ordenai-production-2026-07',
        candidateSha: CANDIDATE_SHA,
        environment: 'production',
        observationTimezone: 'UTC',
        completedAt: '2026-07-27T13:00:00.000Z',
        owners: {
            releaseOwner: 'operator-release',
            incidentCommander: 'operator-incident',
            dataOwner: 'operator-data',
            securityOwner: 'operator-security',
        },
        backupRestore: {
            sourceProjectId: 'ordenai-source-project',
            restoreProjectId: 'ordenai-restore-project',
            isolatedRestoreProject: true,
            productionDestination: false,
            rulesCommitSha: CANDIDATE_SHA,
            backup: {
                operationId: 'firestore-export-operation',
                operationType: 'export',
                status: 'succeeded',
                completedAt: backupAt,
                artifact: artifact('backup-receipt', backupAt),
            },
            restore: {
                operationId: 'firestore-import-operation',
                operationType: 'import',
                status: 'succeeded',
                completedAt: restoreAt,
                artifact: artifact('restore-receipt', restoreAt),
            },
            checksums: [
                {
                    canaryKind: 'legacy',
                    sourceCount: 120,
                    restoredCount: 120,
                    sourceChecksum: LEGACY_CHECKSUM,
                    restoredChecksum: LEGACY_CHECKSUM,
                    verifiedAt: restoreAt,
                    artifact: artifact('legacy-restore-checksum', restoreAt),
                },
                {
                    canaryKind: 'new',
                    sourceCount: 20,
                    restoredCount: 20,
                    sourceChecksum: NEW_CHECKSUM,
                    restoredChecksum: NEW_CHECKSUM,
                    verifiedAt: restoreAt,
                    artifact: artifact('new-restore-checksum', restoreAt),
                },
            ],
        },
        canaries: [
            canary('legacy'),
            canary('new'),
        ],
        operationalBaseline: {
            observedAt: baselineAt,
            health: {
                healthOk: true,
                readinessOk: true,
                artifact: artifact('baseline-health', baselineAt),
            },
            queues: {
                unexplainedDeadLetterCount: 0,
                staleLeaseCount: 0,
                oldestPendingSeconds: 60,
                artifact: artifact('baseline-queues', baselineAt),
            },
            authorization: {
                crossTenantSuccessCount: 0,
                crossLocationSuccessCount: 0,
                unexpectedAuthorizationErrorCount: 0,
                unexplainedVerificationErrorCount: 0,
                mfaBypassCount: 0,
                deniedIsolationProbeCount: 4,
                artifact: artifact('baseline-authorization', baselineAt),
            },
        },
        dailyObservations: Array.from(
            { length: 7 },
            (_, index) => dailyObservation(index + 1)
        ),
    };
}

function issueCodes(report) {
    return new Set(report.issues.map((issue) => issue.code));
}

test('release evidence accepts a complete exact-SHA two-canary seven-day record', () => {
    const report = validateReleaseEvidence(validManifest(), {
        expectedSha: CANDIDATE_SHA,
        now: NOW,
    });
    assert.deepEqual(report, {
        ok: true,
        expectedSha: CANDIDATE_SHA,
        issueCount: 0,
        issues: [],
    });
});

test('release evidence fails closed on candidate and artifact SHA drift', () => {
    const manifest = validManifest();
    manifest.candidateSha = 'd'.repeat(40);
    manifest.canaries[0].reconciliation.artifact.candidateSha = 'd'.repeat(40);
    manifest.backupRestore.rulesCommitSha = 'd'.repeat(40);

    const report = validateReleaseEvidence(manifest, {
        expectedSha: CANDIDATE_SHA,
        now: NOW,
    });
    assert.equal(report.ok, false);
    assert.ok(report.issues.some((issue) => issue.path === '$.candidateSha'));
    assert.ok(report.issues.some((issue) =>
        issue.path === '$.canaries[0].reconciliation.artifact.candidateSha'
    ));
    assert.ok(report.issues.some((issue) =>
        issue.path === '$.backupRestore.rulesCommitSha'
    ));
});

test('release evidence rejects non-isolated restores and count/checksum mismatches', () => {
    const manifest = validManifest();
    manifest.backupRestore.restoreProjectId =
        manifest.backupRestore.sourceProjectId;
    manifest.backupRestore.productionDestination = true;
    manifest.backupRestore.checksums[0].restoredCount = 119;
    manifest.backupRestore.checksums[0].restoredChecksum = 'f'.repeat(64);

    const report = validateReleaseEvidence(manifest, {
        expectedSha: CANDIDATE_SHA,
        now: NOW,
    });
    const codes = issueCodes(report);
    assert.equal(report.ok, false);
    assert.ok(codes.has('restore_project_not_isolated'));
    assert.ok(codes.has('restore_count_mismatch'));
    assert.ok(codes.has('restore_checksum_mismatch'));
    assert.ok(report.issues.some((issue) =>
        issue.path === '$.backupRestore.productionDestination'
    ));
});

test('release evidence requires four equivalent channels and exact side effects', () => {
    const manifest = validManifest();
    manifest.canaries[0].syntheticOrders[3].channel = 'web';
    manifest.canaries[0].syntheticOrders[2].normalizedRecordChecksum =
        'f'.repeat(64);
    manifest.canaries[0].syntheticOrders[0].effects.orderCount = 2;
    manifest.canaries[0].syntheticOrders[0].effects
        .inventoryCompensationLedgerEntries = 1;
    manifest.canaries[0].syntheticOrders[1]
        .paymentLinkOpenedTreatedAsConfirmed = true;

    const report = validateReleaseEvidence(manifest, {
        expectedSha: CANDIDATE_SHA,
        now: NOW,
    });
    const codes = issueCodes(report);
    assert.equal(report.ok, false);
    assert.ok(codes.has('duplicate_channel'));
    assert.ok(codes.has('missing_channel'));
    assert.ok(codes.has('channel_record_mismatch'));
    assert.ok(codes.has('inventory_compensation_mismatch'));
    assert.ok(report.issues.some((issue) =>
        issue.path.endsWith('.effects.orderCount')
    ));
    assert.ok(report.issues.some((issue) =>
        issue.path.endsWith('.paymentLinkOpenedTreatedAsConfirmed')
    ));
});

test('release evidence rejects unhealthy queues, auth errors, and broken daily cadence', () => {
    const manifest = validManifest();
    manifest.operationalBaseline.queues.oldestPendingSeconds = 301;
    manifest.operationalBaseline.authorization
        .unexpectedAuthorizationErrorCount = 1;
    manifest.dailyObservations[3].observationDate = '2026-07-25';
    manifest.dailyObservations[3].observedAt = '2026-07-25T12:00:00.000Z';
    manifest.dailyObservations[3].signedAt = '2026-07-25T12:30:00.000Z';
    manifest.dailyObservations[3].artifact.recordedAt =
        '2026-07-25T12:00:00.000Z';
    manifest.dailyObservations[6].outbox.unexplainedDeadLetterCount = 1;

    const report = validateReleaseEvidence(manifest, {
        expectedSha: CANDIDATE_SHA,
        now: NOW,
    });
    const codes = issueCodes(report);
    assert.equal(report.ok, false);
    assert.ok(codes.has('invalid_integer'));
    assert.ok(codes.has('required_value'));
    assert.ok(codes.has('nonconsecutive_dates'));
    assert.ok(codes.has('invalid_observation_cadence'));
});

test('release evidence rejects stale observations, unknown typo fields, and placeholders', () => {
    const manifest = validManifest();
    manifest.releaseId = 'REPLACE_WITH_RELEASE_ID';
    manifest.dailyObservations[6].observedAt = '2026-07-25T12:00:00.000Z';
    manifest.dailyObservations[6].signedAt = '2026-07-25T12:30:00.000Z';
    manifest.dailyObservations[6].artifact.recordedAt =
        '2026-07-25T12:00:00.000Z';
    manifest.dailyObservations[6].health.readyThroughWindow = true;

    const report = validateReleaseEvidence(manifest, {
        expectedSha: CANDIDATE_SHA,
        now: new Date('2026-07-27T23:00:00.000Z'),
    });
    const codes = issueCodes(report);
    assert.equal(report.ok, false);
    assert.ok(codes.has('invalid_value'));
    assert.ok(codes.has('unknown_field'));
    assert.ok(codes.has('stale_final_observation'));
});

test('checked-in release template is deliberately incomplete and cannot pass', async () => {
    const template = JSON.parse(await readFile(
        new URL('../docs/release-evidence.template.json', import.meta.url),
        'utf8'
    ));
    const report = validateReleaseEvidence(template, {
        expectedSha: CANDIDATE_SHA,
        now: NOW,
    });
    assert.equal(report.ok, false);
    assert.ok(report.issueCount > 10);
});

test('CLI argument parsing requires a manifest and full exact candidate SHA', () => {
    assert.deepEqual(parseArguments([
        '--manifest=.release-evidence/release.json',
        `--expected-sha=${CANDIDATE_SHA}`,
        '--json',
    ]), {
        manifest: '.release-evidence/release.json',
        expectedSha: CANDIDATE_SHA,
        json: true,
    });
    assert.throws(
        () => parseArguments(['--manifest=release.json', '--expected-sha=abc']),
        /full lowercase 40-character Git SHA/
    );
    assert.throws(
        () => parseArguments([`--expected-sha=${CANDIDATE_SHA}`]),
        /--manifest is required/
    );
});

test('human report contains only paths, codes, and safe validation messages', () => {
    const manifest = validManifest();
    manifest.operationalBaseline.queues.oldestPendingSeconds = 900;
    const report = validateReleaseEvidence(manifest, {
        expectedSha: CANDIDATE_SHA,
        now: NOW,
    });
    const output = formatReleaseEvidenceReport(report);
    assert.match(output, /validation FAILED/);
    assert.match(output, /\$\.operationalBaseline\.queues\.oldestPendingSeconds/);
    assert.match(output, /\[invalid_integer\]/);
    assert.doesNotMatch(output, /900/);
});
