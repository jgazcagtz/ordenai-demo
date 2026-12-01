import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const FULL_GIT_SHA = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:/-]{2,199}$/;
const PLACEHOLDER = /replace|placeholder|example|todo|tbd|yyyy|xxxx|<|>/i;
const ARTIFACT_PROTOCOLS = new Set(['https:', 'gs:', 's3:']);
const CHANNELS = new Set(['web', 'dashboard', 'whatsapp', 'telegram']);
const CANARY_KINDS = new Set(['legacy', 'new']);
const DAY_MS = 24 * 60 * 60 * 1000;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
const FINAL_OBSERVATION_MAX_AGE_MS = 36 * 60 * 60 * 1000;

function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasPlaceholder(value) {
    return PLACEHOLDER.test(String(value || ''));
}

function dateFromTimestamp(value) {
    if (typeof value !== 'string' || !ISO_TIMESTAMP.test(value)) return null;
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime())) return null;
    return parsed;
}

function dateFromIsoDate(value) {
    if (typeof value !== 'string' || !ISO_DATE.test(value)) return null;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(parsed.getTime())) return null;
    if (parsed.toISOString().slice(0, 10) !== value) return null;
    return parsed;
}

function localDateAt(timestamp, timeZone) {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(timestamp);
    const values = Object.fromEntries(
        parts
            .filter((part) => part.type !== 'literal')
            .map((part) => [part.type, part.value])
    );
    return `${values.year}-${values.month}-${values.day}`;
}

export function parseArguments(argv) {
    const options = {
        manifest: '',
        expectedSha: '',
        json: false,
    };
    for (const argument of argv) {
        if (argument === '--json') {
            options.json = true;
            continue;
        }
        const match = argument.match(/^--(manifest|expected-sha)=(.+)$/);
        if (!match) throw new Error('Unsupported command-line argument');
        if (match[1] === 'manifest') options.manifest = match[2];
        if (match[1] === 'expected-sha') options.expectedSha = match[2];
    }
    if (!options.manifest) throw new Error('--manifest is required');
    if (!FULL_GIT_SHA.test(options.expectedSha)) {
        throw new Error('--expected-sha must be a full lowercase 40-character Git SHA');
    }
    return options;
}

export function validateReleaseEvidence(manifest, {
    expectedSha,
    now = new Date(),
} = {}) {
    const issues = [];
    const addIssue = (path, code, message) => {
        issues.push({ path, code, message });
    };
    const checkedAt = now instanceof Date ? now : new Date(now);
    if (!Number.isFinite(checkedAt.getTime())) {
        throw new Error('now must be a valid date');
    }
    if (!FULL_GIT_SHA.test(String(expectedSha || ''))) {
        throw new Error('expectedSha must be a full lowercase 40-character Git SHA');
    }

    const object = (value, path, allowedKeys) => {
        if (!isPlainObject(value)) {
            addIssue(path, 'invalid_object', 'A JSON object is required');
            return null;
        }
        for (const key of Object.keys(value)) {
            if (!allowedKeys.includes(key)) {
                addIssue(`${path}.${key}`, 'unknown_field', 'Unknown fields are not allowed');
            }
        }
        return value;
    };
    const array = (value, path, exactLength) => {
        if (!Array.isArray(value)) {
            addIssue(path, 'invalid_array', 'A JSON array is required');
            return [];
        }
        if (exactLength !== undefined && value.length !== exactLength) {
            addIssue(path, 'invalid_length', `Exactly ${exactLength} entries are required`);
        }
        return value;
    };
    const string = (value, path, {
        pattern = IDENTIFIER,
        allowUri = false,
    } = {}) => {
        if (
            typeof value !== 'string' ||
            !value.trim() ||
            hasPlaceholder(value) ||
            (!allowUri && pattern && !pattern.test(value))
        ) {
            addIssue(path, 'invalid_value', 'A non-placeholder value in the required format is required');
            return '';
        }
        return value;
    };
    const exact = (value, path, required) => {
        if (value !== required) {
            addIssue(path, 'required_value', `The value must be ${JSON.stringify(required)}`);
        }
    };
    const integer = (value, path, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) => {
        if (!Number.isSafeInteger(value) || value < min || value > max) {
            addIssue(path, 'invalid_integer', `An integer from ${min} through ${max} is required`);
            return null;
        }
        return value;
    };
    const timestamp = (value, path) => {
        const parsed = dateFromTimestamp(value);
        if (!parsed) {
            addIssue(path, 'invalid_timestamp', 'A UTC RFC 3339 timestamp is required');
            return null;
        }
        if (parsed.getTime() > checkedAt.getTime() + FUTURE_TOLERANCE_MS) {
            addIssue(path, 'future_timestamp', 'Evidence timestamps cannot be in the future');
        }
        return parsed;
    };
    const checksum = (value, path) => {
        if (typeof value !== 'string' || !SHA256.test(value)) {
            addIssue(path, 'invalid_sha256', 'A lowercase 64-character SHA-256 digest is required');
            return '';
        }
        return value;
    };
    const artifact = (value, path) => {
        const record = object(value, path, [
            'candidateSha',
            'artifactUri',
            'sha256',
            'recordedAt',
        ]);
        if (!record) return { recordedAt: null };
        exact(record.candidateSha, `${path}.candidateSha`, expectedSha);
        checksum(record.sha256, `${path}.sha256`);
        const recordedAt = timestamp(record.recordedAt, `${path}.recordedAt`);
        if (typeof record.artifactUri !== 'string' || hasPlaceholder(record.artifactUri)) {
            addIssue(`${path}.artifactUri`, 'invalid_artifact_uri', 'A retained artifact URI is required');
        } else {
            try {
                const uri = new URL(record.artifactUri);
                if (
                    !ARTIFACT_PROTOCOLS.has(uri.protocol) ||
                    !uri.hostname ||
                    uri.username ||
                    uri.password ||
                    uri.search ||
                    uri.hash
                ) {
                    throw new Error('unsupported artifact URI');
                }
            } catch {
                addIssue(
                    `${path}.artifactUri`,
                    'invalid_artifact_uri',
                    'Use a query-free HTTPS, gs, or s3 URI for retained evidence'
                );
            }
        }
        return { recordedAt };
    };
    const requireReceiptAfter = (receipt, completedAt, path) => {
        if (
            receipt.recordedAt &&
            completedAt &&
            receipt.recordedAt.getTime() < completedAt.getTime() - FUTURE_TOLERANCE_MS
        ) {
            addIssue(path, 'artifact_predates_evidence', 'The retained artifact predates the completed evidence');
        }
    };

    const root = object(manifest, '$', [
        'schemaVersion',
        'status',
        'releaseId',
        'candidateSha',
        'environment',
        'observationTimezone',
        'completedAt',
        'owners',
        'backupRestore',
        'canaries',
        'operationalBaseline',
        'dailyObservations',
    ]);
    if (!root) {
        return {
            ok: false,
            expectedSha,
            issueCount: issues.length,
            issues,
        };
    }
    exact(root.schemaVersion, '$.schemaVersion', 1);
    exact(root.status, '$.status', 'complete');
    exact(root.environment, '$.environment', 'production');
    exact(root.candidateSha, '$.candidateSha', expectedSha);
    string(root.releaseId, '$.releaseId');
    const completedAt = timestamp(root.completedAt, '$.completedAt');

    let observationTimezone = '';
    if (
        typeof root.observationTimezone !== 'string' ||
        !root.observationTimezone ||
        hasPlaceholder(root.observationTimezone)
    ) {
        addIssue('$.observationTimezone', 'invalid_timezone', 'An IANA observation timezone is required');
    } else {
        try {
            new Intl.DateTimeFormat('en-US', {
                timeZone: root.observationTimezone,
            }).format(checkedAt);
            observationTimezone = root.observationTimezone;
        } catch {
            addIssue('$.observationTimezone', 'invalid_timezone', 'An IANA observation timezone is required');
        }
    }

    const owners = object(root.owners, '$.owners', [
        'releaseOwner',
        'incidentCommander',
        'dataOwner',
        'securityOwner',
    ]);
    if (owners) {
        for (const key of [
            'releaseOwner',
            'incidentCommander',
            'dataOwner',
            'securityOwner',
        ]) {
            string(owners[key], `$.owners.${key}`);
        }
        if (new Set(Object.values(owners)).size !== 4) {
            addIssue('$.owners', 'owners_not_distinct', 'All four release roles require distinct owners');
        }
    }

    const backupRestore = object(root.backupRestore, '$.backupRestore', [
        'sourceProjectId',
        'restoreProjectId',
        'isolatedRestoreProject',
        'productionDestination',
        'rulesCommitSha',
        'backup',
        'restore',
        'checksums',
    ]);
    if (backupRestore) {
        const sourceProjectId = string(
            backupRestore.sourceProjectId,
            '$.backupRestore.sourceProjectId'
        );
        const restoreProjectId = string(
            backupRestore.restoreProjectId,
            '$.backupRestore.restoreProjectId'
        );
        if (sourceProjectId && restoreProjectId && sourceProjectId === restoreProjectId) {
            addIssue(
                '$.backupRestore.restoreProjectId',
                'restore_project_not_isolated',
                'The restore-test project must differ from the source project'
            );
        }
        exact(
            backupRestore.isolatedRestoreProject,
            '$.backupRestore.isolatedRestoreProject',
            true
        );
        exact(
            backupRestore.productionDestination,
            '$.backupRestore.productionDestination',
            false
        );
        exact(
            backupRestore.rulesCommitSha,
            '$.backupRestore.rulesCommitSha',
            expectedSha
        );
        let backupOperationId = '';
        let restoreOperationId = '';
        for (const [key, operationType] of [
            ['backup', 'export'],
            ['restore', 'import'],
        ]) {
            const path = `$.backupRestore.${key}`;
            const operation = object(backupRestore[key], path, [
                'operationId',
                'operationType',
                'status',
                'completedAt',
                'artifact',
            ]);
            if (!operation) continue;
            const operationId = string(operation.operationId, `${path}.operationId`);
            if (key === 'backup') backupOperationId = operationId;
            if (key === 'restore') restoreOperationId = operationId;
            exact(operation.operationType, `${path}.operationType`, operationType);
            exact(operation.status, `${path}.status`, 'succeeded');
            const operationCompletedAt = timestamp(
                operation.completedAt,
                `${path}.completedAt`
            );
            const receipt = artifact(operation.artifact, `${path}.artifact`);
            requireReceiptAfter(receipt, operationCompletedAt, `${path}.artifact.recordedAt`);
        }
        if (
            backupOperationId &&
            restoreOperationId &&
            backupOperationId === restoreOperationId
        ) {
            addIssue(
                '$.backupRestore.restore.operationId',
                'operation_ids_not_distinct',
                'Backup and restore require distinct provider operation IDs'
            );
        }
        const checksumEntries = array(
            backupRestore.checksums,
            '$.backupRestore.checksums',
            2
        );
        const checksumKinds = new Set();
        for (const [index, entry] of checksumEntries.entries()) {
            const path = `$.backupRestore.checksums[${index}]`;
            const record = object(entry, path, [
                'canaryKind',
                'sourceCount',
                'restoredCount',
                'sourceChecksum',
                'restoredChecksum',
                'verifiedAt',
                'artifact',
            ]);
            if (!record) continue;
            if (!CANARY_KINDS.has(record.canaryKind)) {
                addIssue(`${path}.canaryKind`, 'invalid_canary_kind', 'Canary kind must be legacy or new');
            } else if (checksumKinds.has(record.canaryKind)) {
                addIssue(`${path}.canaryKind`, 'duplicate_canary_kind', 'Canary kinds must be unique');
            } else {
                checksumKinds.add(record.canaryKind);
            }
            const sourceCount = integer(record.sourceCount, `${path}.sourceCount`, { min: 1 });
            const restoredCount = integer(record.restoredCount, `${path}.restoredCount`, { min: 1 });
            if (
                sourceCount !== null &&
                restoredCount !== null &&
                sourceCount !== restoredCount
            ) {
                addIssue(path, 'restore_count_mismatch', 'Source and restored counts must match');
            }
            const sourceChecksum = checksum(record.sourceChecksum, `${path}.sourceChecksum`);
            const restoredChecksum = checksum(record.restoredChecksum, `${path}.restoredChecksum`);
            if (
                sourceChecksum &&
                restoredChecksum &&
                sourceChecksum !== restoredChecksum
            ) {
                addIssue(path, 'restore_checksum_mismatch', 'Source and restored checksums must match');
            }
            const verifiedAt = timestamp(record.verifiedAt, `${path}.verifiedAt`);
            const receipt = artifact(record.artifact, `${path}.artifact`);
            requireReceiptAfter(receipt, verifiedAt, `${path}.artifact.recordedAt`);
        }
        if (
            checksumKinds.size !== CANARY_KINDS.size ||
            [...CANARY_KINDS].some((kind) => !checksumKinds.has(kind))
        ) {
            addIssue(
                '$.backupRestore.checksums',
                'missing_canary_checksum',
                'Legacy and new canary restore checksums are both required'
            );
        }
    }

    const canaries = array(root.canaries, '$.canaries', 2);
    const canaryKinds = new Set();
    const canaryOrganizations = new Set();
    const canaryLocations = new Set();
    const orderIds = new Set();
    const idempotencyKeys = new Set();
    for (const [index, entry] of canaries.entries()) {
        const path = `$.canaries[${index}]`;
        const canary = object(entry, path, [
            'kind',
            'organizationId',
            'locationId',
            'reconciliation',
            'syntheticOrders',
        ]);
        if (!canary) continue;
        if (!CANARY_KINDS.has(canary.kind)) {
            addIssue(`${path}.kind`, 'invalid_canary_kind', 'Canary kind must be legacy or new');
        } else if (canaryKinds.has(canary.kind)) {
            addIssue(`${path}.kind`, 'duplicate_canary_kind', 'Canary kinds must be unique');
        } else {
            canaryKinds.add(canary.kind);
        }
        const organizationId = string(canary.organizationId, `${path}.organizationId`);
        const locationId = string(canary.locationId, `${path}.locationId`);
        if (organizationId && canaryOrganizations.has(organizationId)) {
            addIssue(`${path}.organizationId`, 'duplicate_canary_scope', 'Canary organizations must be distinct');
        }
        if (locationId && canaryLocations.has(locationId)) {
            addIssue(`${path}.locationId`, 'duplicate_canary_scope', 'Canary locations must be distinct');
        }
        canaryOrganizations.add(organizationId);
        canaryLocations.add(locationId);

        const reconciliationPath = `${path}.reconciliation`;
        const reconciliation = object(canary.reconciliation, reconciliationPath, [
            'passed',
            'truncated',
            'countParity',
            'checksumParity',
            'currencyTotalsParity',
            'completedAt',
            'artifact',
        ]);
        if (reconciliation) {
            exact(reconciliation.passed, `${reconciliationPath}.passed`, true);
            exact(reconciliation.truncated, `${reconciliationPath}.truncated`, false);
            exact(reconciliation.countParity, `${reconciliationPath}.countParity`, true);
            exact(reconciliation.checksumParity, `${reconciliationPath}.checksumParity`, true);
            exact(
                reconciliation.currencyTotalsParity,
                `${reconciliationPath}.currencyTotalsParity`,
                true
            );
            const reconciledAt = timestamp(
                reconciliation.completedAt,
                `${reconciliationPath}.completedAt`
            );
            const receipt = artifact(
                reconciliation.artifact,
                `${reconciliationPath}.artifact`
            );
            requireReceiptAfter(
                receipt,
                reconciledAt,
                `${reconciliationPath}.artifact.recordedAt`
            );
        }

        const syntheticOrders = array(
            canary.syntheticOrders,
            `${path}.syntheticOrders`,
            4
        );
        const channelSet = new Set();
        const normalizedRecordChecksums = new Set();
        for (const [orderIndex, entryOrder] of syntheticOrders.entries()) {
            const orderPath = `${path}.syntheticOrders[${orderIndex}]`;
            const order = object(entryOrder, orderPath, [
                'channel',
                'orderId',
                'idempotencyKey',
                'createPassed',
                'statusPassed',
                'cancelPassed',
                'paymentLinkOpenedTreatedAsConfirmed',
                'normalizedRecordChecksum',
                'effects',
                'completedAt',
                'artifact',
            ]);
            if (!order) continue;
            if (!CHANNELS.has(order.channel)) {
                addIssue(`${orderPath}.channel`, 'invalid_channel', 'A supported channel is required');
            } else if (channelSet.has(order.channel)) {
                addIssue(`${orderPath}.channel`, 'duplicate_channel', 'Each channel must appear once');
            } else {
                channelSet.add(order.channel);
            }
            const orderId = string(order.orderId, `${orderPath}.orderId`);
            const idempotencyKey = string(
                order.idempotencyKey,
                `${orderPath}.idempotencyKey`
            );
            if (orderId && orderIds.has(orderId)) {
                addIssue(`${orderPath}.orderId`, 'duplicate_order_id', 'Synthetic order IDs must be unique');
            }
            if (idempotencyKey && idempotencyKeys.has(idempotencyKey)) {
                addIssue(
                    `${orderPath}.idempotencyKey`,
                    'duplicate_idempotency_key',
                    'Synthetic idempotency keys must be unique'
                );
            }
            orderIds.add(orderId);
            idempotencyKeys.add(idempotencyKey);
            exact(order.createPassed, `${orderPath}.createPassed`, true);
            exact(order.statusPassed, `${orderPath}.statusPassed`, true);
            exact(order.cancelPassed, `${orderPath}.cancelPassed`, true);
            exact(
                order.paymentLinkOpenedTreatedAsConfirmed,
                `${orderPath}.paymentLinkOpenedTreatedAsConfirmed`,
                false
            );
            const recordChecksum = checksum(
                order.normalizedRecordChecksum,
                `${orderPath}.normalizedRecordChecksum`
            );
            if (recordChecksum) normalizedRecordChecksums.add(recordChecksum);
            const effectsPath = `${orderPath}.effects`;
            const effects = object(order.effects, effectsPath, [
                'orderCount',
                'auditEventCount',
                'crmIncrementCount',
                'outboxEventCount',
                'inventoryDebitLedgerEntries',
                'inventoryCompensationLedgerEntries',
            ]);
            if (effects) {
                for (const key of [
                    'orderCount',
                    'auditEventCount',
                    'crmIncrementCount',
                    'outboxEventCount',
                ]) {
                    exact(effects[key], `${effectsPath}.${key}`, 1);
                }
                const debits = integer(
                    effects.inventoryDebitLedgerEntries,
                    `${effectsPath}.inventoryDebitLedgerEntries`,
                    { min: 1 }
                );
                const compensations = integer(
                    effects.inventoryCompensationLedgerEntries,
                    `${effectsPath}.inventoryCompensationLedgerEntries`,
                    { min: 1 }
                );
                if (
                    debits !== null &&
                    compensations !== null &&
                    debits !== compensations
                ) {
                    addIssue(
                        effectsPath,
                        'inventory_compensation_mismatch',
                        'Cancellation must compensate every synthetic inventory debit'
                    );
                }
            }
            const orderCompletedAt = timestamp(
                order.completedAt,
                `${orderPath}.completedAt`
            );
            const receipt = artifact(order.artifact, `${orderPath}.artifact`);
            requireReceiptAfter(receipt, orderCompletedAt, `${orderPath}.artifact.recordedAt`);
        }
        if (
            channelSet.size !== CHANNELS.size ||
            [...CHANNELS].some((channel) => !channelSet.has(channel))
        ) {
            addIssue(
                `${path}.syntheticOrders`,
                'missing_channel',
                'Web, dashboard, WhatsApp, and Telegram evidence is required'
            );
        }
        if (normalizedRecordChecksums.size !== 1) {
            addIssue(
                `${path}.syntheticOrders`,
                'channel_record_mismatch',
                'All four channels must have the same normalized record checksum'
            );
        }
    }
    if (
        canaryKinds.size !== CANARY_KINDS.size ||
        [...CANARY_KINDS].some((kind) => !canaryKinds.has(kind))
    ) {
        addIssue(
            '$.canaries',
            'missing_canary',
            'Exactly one legacy and one new canary are required'
        );
    }

    const operational = object(root.operationalBaseline, '$.operationalBaseline', [
        'observedAt',
        'health',
        'queues',
        'authorization',
    ]);
    if (operational) {
        const observedAt = timestamp(
            operational.observedAt,
            '$.operationalBaseline.observedAt'
        );
        const health = object(operational.health, '$.operationalBaseline.health', [
            'healthOk',
            'readinessOk',
            'artifact',
        ]);
        if (health) {
            exact(health.healthOk, '$.operationalBaseline.health.healthOk', true);
            exact(health.readinessOk, '$.operationalBaseline.health.readinessOk', true);
            const receipt = artifact(
                health.artifact,
                '$.operationalBaseline.health.artifact'
            );
            requireReceiptAfter(
                receipt,
                observedAt,
                '$.operationalBaseline.health.artifact.recordedAt'
            );
        }
        const queues = object(operational.queues, '$.operationalBaseline.queues', [
            'unexplainedDeadLetterCount',
            'staleLeaseCount',
            'oldestPendingSeconds',
            'artifact',
        ]);
        if (queues) {
            exact(
                queues.unexplainedDeadLetterCount,
                '$.operationalBaseline.queues.unexplainedDeadLetterCount',
                0
            );
            exact(
                queues.staleLeaseCount,
                '$.operationalBaseline.queues.staleLeaseCount',
                0
            );
            integer(
                queues.oldestPendingSeconds,
                '$.operationalBaseline.queues.oldestPendingSeconds',
                { max: 300 }
            );
            const receipt = artifact(
                queues.artifact,
                '$.operationalBaseline.queues.artifact'
            );
            requireReceiptAfter(
                receipt,
                observedAt,
                '$.operationalBaseline.queues.artifact.recordedAt'
            );
        }
        const authorization = object(
            operational.authorization,
            '$.operationalBaseline.authorization',
            [
                'crossTenantSuccessCount',
                'crossLocationSuccessCount',
                'unexpectedAuthorizationErrorCount',
                'unexplainedVerificationErrorCount',
                'mfaBypassCount',
                'deniedIsolationProbeCount',
                'artifact',
            ]
        );
        if (authorization) {
            for (const key of [
                'crossTenantSuccessCount',
                'crossLocationSuccessCount',
                'unexpectedAuthorizationErrorCount',
                'unexplainedVerificationErrorCount',
                'mfaBypassCount',
            ]) {
                exact(
                    authorization[key],
                    `$.operationalBaseline.authorization.${key}`,
                    0
                );
            }
            integer(
                authorization.deniedIsolationProbeCount,
                '$.operationalBaseline.authorization.deniedIsolationProbeCount',
                { min: 2 }
            );
            const receipt = artifact(
                authorization.artifact,
                '$.operationalBaseline.authorization.artifact'
            );
            requireReceiptAfter(
                receipt,
                observedAt,
                '$.operationalBaseline.authorization.artifact.recordedAt'
            );
        }
    }

    const dailyObservations = array(
        root.dailyObservations,
        '$.dailyObservations',
        7
    );
    const observationDates = [];
    const observationTimes = [];
    let finalSignedAt = null;
    for (const [index, entry] of dailyObservations.entries()) {
        const path = `$.dailyObservations[${index}]`;
        const observation = object(entry, path, [
            'observationDate',
            'observedAt',
            'health',
            'authorization',
            'authentication',
            'orders',
            'crm',
            'outbox',
            'dailyReports',
            'cleanup',
            'reconciliation',
            'monitoring',
            'support',
            'syntheticCanaries',
            'artifact',
            'signedBy',
            'signedAt',
        ]);
        if (!observation) continue;
        const observationDate = dateFromIsoDate(observation.observationDate);
        if (!observationDate) {
            addIssue(`${path}.observationDate`, 'invalid_date', 'A valid YYYY-MM-DD date is required');
        } else {
            observationDates.push(observationDate);
        }
        const observedAt = timestamp(observation.observedAt, `${path}.observedAt`);
        if (observedAt) {
            observationTimes.push(observedAt);
            if (
                observationTimezone &&
                observationDate &&
                localDateAt(observedAt, observationTimezone) !== observation.observationDate
            ) {
                addIssue(
                    `${path}.observationDate`,
                    'timezone_date_mismatch',
                    'Observation date must match observedAt in observationTimezone'
                );
            }
        }

        const trueFields = [
            ['health', ['healthyThroughoutWindow', 'readyThroughoutWindow']],
            ['dailyReports', ['priorAndCurrentRefreshed', 'currenciesSeparated']],
            ['cleanup', ['expiredBacklogBounded', 'unexpiredRecordRemovedCount']],
            ['reconciliation', ['legacyPassed', 'newPassed']],
        ];
        for (const [groupName, keys] of trueFields) {
            const groupPath = `${path}.${groupName}`;
            const group = object(observation[groupName], groupPath, keys);
            if (!group) continue;
            for (const key of keys) {
                if (groupName === 'cleanup' && key === 'unexpiredRecordRemovedCount') {
                    exact(group[key], `${groupPath}.${key}`, 0);
                } else {
                    exact(group[key], `${groupPath}.${key}`, true);
                }
            }
        }
        const zeroGroups = [
            ['authorization', [
                'crossTenantSuccessCount',
                'crossLocationSuccessCount',
                'unexpectedAuthorizationErrorCount',
            ]],
            ['authentication', [
                'unexplainedVerificationErrorCount',
                'mfaBypassCount',
            ]],
            ['orders', ['duplicateOrderCount', 'divergentChannelRecordCount']],
            ['crm', ['duplicateIdentityCount']],
            ['monitoring', ['unresolvedHighSeverityRegressionCount']],
            ['support', ['unresolvedDataLossPrivacyOrderingIncidentCount']],
        ];
        for (const [groupName, keys] of zeroGroups) {
            const groupPath = `${path}.${groupName}`;
            const group = object(observation[groupName], groupPath, keys);
            if (!group) continue;
            for (const key of keys) exact(group[key], `${groupPath}.${key}`, 0);
        }
        const outboxPath = `${path}.outbox`;
        const outbox = object(observation.outbox, outboxPath, [
            'unexplainedDeadLetterCount',
            'staleLeaseCount',
            'oldestPendingSeconds',
        ]);
        if (outbox) {
            exact(
                outbox.unexplainedDeadLetterCount,
                `${outboxPath}.unexplainedDeadLetterCount`,
                0
            );
            exact(outbox.staleLeaseCount, `${outboxPath}.staleLeaseCount`, 0);
            integer(outbox.oldestPendingSeconds, `${outboxPath}.oldestPendingSeconds`, {
                max: 300,
            });
        }
        const syntheticCanaries = array(
            observation.syntheticCanaries,
            `${path}.syntheticCanaries`,
            2
        );
        const dailyCanaryKinds = new Set();
        for (const [syntheticIndex, syntheticEntry] of syntheticCanaries.entries()) {
            const syntheticPath = `${path}.syntheticCanaries[${syntheticIndex}]`;
            const synthetic = object(syntheticEntry, syntheticPath, [
                'kind',
                'createPassed',
                'statusPassed',
                'cancelPassed',
            ]);
            if (!synthetic) continue;
            if (!CANARY_KINDS.has(synthetic.kind)) {
                addIssue(`${syntheticPath}.kind`, 'invalid_canary_kind', 'Canary kind must be legacy or new');
            } else if (dailyCanaryKinds.has(synthetic.kind)) {
                addIssue(`${syntheticPath}.kind`, 'duplicate_canary_kind', 'Canary kinds must be unique');
            } else {
                dailyCanaryKinds.add(synthetic.kind);
            }
            for (const key of ['createPassed', 'statusPassed', 'cancelPassed']) {
                exact(synthetic[key], `${syntheticPath}.${key}`, true);
            }
        }
        if (
            dailyCanaryKinds.size !== CANARY_KINDS.size ||
            [...CANARY_KINDS].some((kind) => !dailyCanaryKinds.has(kind))
        ) {
            addIssue(
                `${path}.syntheticCanaries`,
                'missing_canary',
                'Each day requires a successful legacy and new canary probe'
            );
        }

        const signedAt = timestamp(observation.signedAt, `${path}.signedAt`);
        if (owners) {
            exact(observation.signedBy, `${path}.signedBy`, owners.releaseOwner);
        }
        if (observedAt && signedAt) {
            const signingDelay = signedAt.getTime() - observedAt.getTime();
            if (signingDelay < 0 || signingDelay > DAY_MS) {
                addIssue(
                    `${path}.signedAt`,
                    'invalid_signing_window',
                    'The release owner must sign within 24 hours after observation'
                );
            }
            finalSignedAt = signedAt;
        }
        const receipt = artifact(observation.artifact, `${path}.artifact`);
        requireReceiptAfter(receipt, observedAt, `${path}.artifact.recordedAt`);
        if (
            receipt.recordedAt &&
            signedAt &&
            receipt.recordedAt.getTime() > signedAt.getTime() + FUTURE_TOLERANCE_MS
        ) {
            addIssue(
                `${path}.artifact.recordedAt`,
                'artifact_after_signature',
                'The owner cannot sign before the retained daily artifact exists'
            );
        }
    }

    for (let index = 1; index < observationDates.length; index += 1) {
        const dateGap = (
            observationDates[index].getTime() -
            observationDates[index - 1].getTime()
        ) / DAY_MS;
        if (dateGap !== 1) {
            addIssue(
                '$.dailyObservations',
                'nonconsecutive_dates',
                'Seven observation dates must be consecutive and chronological'
            );
            break;
        }
    }
    for (let index = 1; index < observationTimes.length; index += 1) {
        const timeGap = (
            observationTimes[index].getTime() -
            observationTimes[index - 1].getTime()
        );
        if (timeGap < 18 * 60 * 60 * 1000 || timeGap > 30 * 60 * 60 * 1000) {
            addIssue(
                '$.dailyObservations',
                'invalid_observation_cadence',
                'Daily observations must be 18 to 30 hours apart'
            );
            break;
        }
    }
    if (
        observationTimes.length === 7 &&
        checkedAt.getTime() - observationTimes.at(-1).getTime() >
            FINAL_OBSERVATION_MAX_AGE_MS
    ) {
        addIssue(
            '$.dailyObservations[6].observedAt',
            'stale_final_observation',
            'The final release observation must be no more than 36 hours old'
        );
    }
    if (
        completedAt &&
        finalSignedAt &&
        completedAt.getTime() < finalSignedAt.getTime()
    ) {
        addIssue(
            '$.completedAt',
            'completed_before_signoff',
            'Manifest completion must occur after the final daily sign-off'
        );
    }

    const uniqueIssues = [...new Map(
        issues.map((issue) => [`${issue.path}:${issue.code}`, issue])
    ).values()];
    return {
        ok: uniqueIssues.length === 0,
        expectedSha,
        issueCount: uniqueIssues.length,
        issues: uniqueIssues,
    };
}

export function formatReleaseEvidenceReport(report, { json = false } = {}) {
    if (json) return `${JSON.stringify(report, null, 2)}\n`;
    const lines = [
        `Release evidence validation ${report.ok ? 'PASSED' : 'FAILED'}.`,
        `Expected candidate SHA: ${report.expectedSha}`,
        `${report.issueCount} issue(s).`,
    ];
    for (const issue of report.issues) {
        lines.push(`ERROR ${issue.path} [${issue.code}]: ${issue.message}`);
    }
    return `${lines.join('\n')}\n`;
}

async function main() {
    const options = parseArguments(process.argv.slice(2));
    let manifest;
    try {
        manifest = JSON.parse(await readFile(resolve(options.manifest), 'utf8'));
    } catch (error) {
        throw new Error(`Cannot read a valid JSON evidence manifest: ${error.message}`);
    }
    const report = validateReleaseEvidence(manifest, {
        expectedSha: options.expectedSha,
    });
    const output = formatReleaseEvidenceReport(report, { json: options.json });
    (report.ok ? process.stdout : process.stderr).write(output);
    process.exitCode = report.ok ? 0 : 1;
}

const isMain = process.argv[1] &&
    pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
    main().catch((error) => {
        process.stderr.write(`Release evidence validation failed: ${error.message}\n`);
        process.exitCode = 1;
    });
}
