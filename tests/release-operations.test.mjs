import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
    formatValidationReport,
    parseArguments,
    parseEnvironmentFile,
    validateEnvironment,
} from '../scripts/validate-environment.mjs';
import {
    formatReconciliationReport,
    parseReconciliationArguments,
    reconcileTenantMigration,
} from '../scripts/reconcile-tenant-migration.mjs';

function validProductionEnvironment(overrides = {}) {
    const projectId = 'ordenai-prod-123';
    const privateKey = [
        '-----BEGIN PRIVATE KEY-----',
        'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.repeat(3),
        '-----END PRIVATE KEY-----',
    ].join('\n');
    return {
        VITE_FIREBASE_API_KEY: `AIza${'AbCdEfGhIjKlMnOpQrStUvWxYz012345'}`,
        VITE_FIREBASE_AUTH_DOMAIN: `${projectId}.firebaseapp.com`,
        VITE_FIREBASE_PROJECT_ID: projectId,
        VITE_FIREBASE_STORAGE_BUCKET: `${projectId}.firebasestorage.app`,
        VITE_FIREBASE_MESSAGING_SENDER_ID: '123456789012',
        VITE_FIREBASE_APP_ID: '1:123456789012:web:abcdef1234567890',
        VITE_FIREBASE_APPCHECK_SITE_KEY: 'AppCheckSiteKey_0123456789_ABCDEFGHIJ',
        FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
            type: 'service_account',
            project_id: projectId,
            client_email: `firebase-adminsdk-release@${projectId}.iam.gserviceaccount.com`,
            private_key: privateKey,
        }),
        FIRESTORE_REGION: 'nam5',
        ORDENAI_CREDENTIALS_KEY: ['abcdefghijkl'.repeat(3)].join(''),
        CRON_SECRET: ['mnopqrstuvwx'.repeat(3)].join(''),
        ORDENAI_DEMO_SESSION_SECRET: ['yz0123456789'.repeat(3)].join(''),
        ORDENAI_AUTO_ACTIVATION_ENABLED: 'true',
        ORDENAI_PUBLIC_URL: 'https://ordenai.cloud',
        ORDENAI_PUBLIC_ORIGIN: 'https://ordenai.cloud',
        ORDENAI_ALLOWED_ORIGINS: 'https://ordenai.cloud,https://www.ordenai.cloud',
        ORDENAI_REQUIRE_APP_CHECK: 'true',
        ORDENAI_REQUIRE_PRIVILEGED_MFA: 'true',
        REQUIRE_TWILIO_SIGNATURE: 'true',
        ORDENAI_ALLOW_LEGACY_CHANNEL_ORDERS: 'false',
        SENTRY_DSN: 'https://abcdef1234567890@o123.ingest.sentry.io/456',
        VITE_SENTRY_DSN: 'https://1234567890abcdef@o123.ingest.sentry.io/789',
        SENTRY_TRACES_SAMPLE_RATE: '0.05',
        VITE_SENTRY_TRACES_SAMPLE_RATE: '0.05',
        VITE_APP_RELEASE: 'release-2026-07-26-abc123',
        ORDENAI_AI_PRIMARY: 'cerebras',
        ORDENAI_AI_FALLBACK: 'true',
        CEREBRAS_API_KEY: 'csk-release-primary-ABCDEFGHIJKLMN',
        DEEPSEEK_API_KEY: 'dsk-release-fallback-ABCDEFGHIJKLM',
        VERCEL_ENV: 'production',
        ...overrides,
    };
}

test('production environment validation accepts a complete separated configuration', () => {
    const report = validateEnvironment(validProductionEnvironment(), 'production');
    assert.equal(report.ok, true);
    assert.equal(report.issueCount, 0);
    assert.equal(report.warningCount, 0);
    assert.match(formatValidationReport(report), /PASSED for production/);
    assert.deepEqual(parseArguments([
        '--target=production',
        '--env-file=.env.production',
        '--json',
    ]), {
        target: 'production',
        envFile: '.env.production',
        json: true,
    });
});

test('validation fails closed for placeholders, disabled controls, reuse, and public secrets', () => {
    const sensitive = 'DoNotPrintThisSecretValue-1234567890';
    const report = validateEnvironment(validProductionEnvironment({
        VITE_FIREBASE_API_KEY: 'your_firebase_api_key',
        ORDENAI_CREDENTIALS_KEY: sensitive,
        CRON_SECRET: sensitive,
        ORDENAI_REQUIRE_APP_CHECK: 'false',
        ORDENAI_REQUIRE_PRIVILEGED_MFA: 'false',
        REQUIRE_TWILIO_SIGNATURE: 'false',
        ORDENAI_ALLOW_LEGACY_CHANNEL_ORDERS: 'true',
        VITE_AI_PROVIDER: 'deepseek',
        VITE_AI_FALLBACK: 'true',
        VITE_CEREBRAS_API_KEY: 'public-provider-secret',
    }), 'production');
    const output = formatValidationReport(report, { json: true });

    assert.equal(report.ok, false);
    assert.ok(report.issues.some((issue) => issue.code === 'placeholder'));
    assert.ok(report.issues.some((issue) => issue.code === 'secret_reuse'));
    assert.ok(report.issues.some((issue) => issue.code === 'public_secret'));
    assert.ok(report.issues.some((issue) => issue.name === 'VITE_AI_PROVIDER'));
    assert.ok(report.issues.some((issue) => issue.name === 'VITE_AI_FALLBACK'));
    assert.ok(report.issues.filter((issue) => issue.code === 'required_true').length >= 3);
    assert.ok(report.issues.some((issue) => issue.code === 'legacy_escape_hatch'));
    assert.equal(output.includes(sensitive), false);
    assert.equal(output.includes('public-provider-secret'), false);
});

test('preview may report App Check parity warning but still requires MFA and signatures', () => {
    const preview = validProductionEnvironment({
        VERCEL_ENV: 'preview',
        ORDENAI_PUBLIC_URL: 'https://ordenai-preview.vercel.app',
        ORDENAI_ALLOWED_ORIGINS: 'https://ordenai-preview.vercel.app',
        ORDENAI_REQUIRE_APP_CHECK: 'false',
        VITE_FIREBASE_APPCHECK_SITE_KEY: '',
    });
    const report = validateEnvironment(preview, 'preview');
    assert.equal(report.ok, true);
    assert.equal(report.warningCount, 1);
    assert.equal(report.warnings[0].code, 'preview_parity');

    const disabledMfa = validateEnvironment({
        ...preview,
        ORDENAI_REQUIRE_PRIVILEGED_MFA: 'false',
    }, 'preview');
    assert.equal(disabledMfa.ok, false);
    assert.ok(disabledMfa.issues.some(
        (issue) =>
            issue.name === 'ORDENAI_REQUIRE_PRIVILEGED_MFA' &&
            issue.code === 'required_true'
    ));
});

test('activation emergency switch is valid and reports an explicit release warning', () => {
    const report = validateEnvironment(validProductionEnvironment({
        ORDENAI_AUTO_ACTIVATION_ENABLED: 'false',
    }), 'production');
    assert.equal(report.ok, true);
    assert.ok(report.warnings.some((warning) => warning.code === 'activation_paused'));
});

test('environment-file parser rejects malformed and duplicate assignments', () => {
    assert.deepEqual(parseEnvironmentFile([
        '# no secrets are echoed',
        'ALPHA=one',
        'BRAVO="two\\nlines"',
        "CHARLIE='literal value'",
    ].join('\n')), {
        ALPHA: 'one',
        BRAVO: 'two\nlines',
        CHARLIE: 'literal value',
    });
    assert.throws(
        () => parseEnvironmentFile('ALPHA=one\nALPHA=two'),
        /Duplicate environment variable/
    );
    assert.throws(
        () => parseArguments(['--target=staging']),
        /preview or production/
    );
});

class MockSnapshot {
    constructor(ref, data) {
        this.id = ref.id;
        this.ref = ref;
        this.exists = data !== undefined;
        this._data = data;
    }

    data() {
        return this._data;
    }
}

class MockDocumentRef {
    constructor(db, path) {
        this.db = db;
        this.path = path;
        this.id = path.split('/').at(-1);
    }

    async get() {
        return new MockSnapshot(this, this.db.read(this.path));
    }

    collection(name) {
        return new MockCollectionRef(this.db, `${this.path}/${name}`);
    }
}

function fieldValue(data, field) {
    return field.split('.').reduce((value, key) => value?.[key], data);
}

class MockQuery {
    constructor(db, rows, filters = [], limitCount = null) {
        this.db = db;
        this.rows = rows;
        this.filters = filters;
        this.limitCount = limitCount;
    }

    where(field, operator, value) {
        assert.equal(operator, '==');
        return new MockQuery(
            this.db,
            this.rows,
            [...this.filters, { field, value }],
            this.limitCount
        );
    }

    limit(count) {
        return new MockQuery(this.db, this.rows, this.filters, count);
    }

    async get() {
        let rows = this.rows().filter(({ data }) =>
            this.filters.every(({ field, value }) => fieldValue(data, field) === value)
        );
        if (this.limitCount !== null) rows = rows.slice(0, this.limitCount);
        return {
            empty: rows.length === 0,
            docs: rows.map(({ path, data }) =>
                new MockSnapshot(new MockDocumentRef(this.db, path), data)
            ),
        };
    }
}

class MockCollectionRef extends MockQuery {
    constructor(db, path) {
        super(db, () => db.collectionRows(path));
        this.path = path;
    }

    doc(id) {
        return new MockDocumentRef(this.db, `${this.path}/${id}`);
    }
}

class ReadOnlyMockFirestore {
    constructor() {
        this.store = new Map();
    }

    collection(name) {
        return new MockCollectionRef(this, name);
    }

    read(path) {
        return this.store.get(path);
    }

    seed(path, data) {
        this.store.set(path, { ...data });
    }

    collectionRows(collectionPath) {
        const prefix = `${collectionPath}/`;
        return [...this.store.entries()]
            .filter(([path]) =>
                path.startsWith(prefix) &&
                path.slice(prefix.length).split('/').length === 1
            )
            .map(([path, data]) => ({ path, data }));
    }
}

function seedReconciledTenant(db) {
    db.seed('organizations/org-a', {
        status: 'active',
        schemaVersion: 1,
    });
    db.seed('locations/location-a', {
        orgId: 'org-a',
        legacyRestaurantId: 'legacy-a',
        publishState: 'published',
        schemaVersion: 1,
    });
    db.seed('organizations/org-a/members/owner-a', {
        role: 'org_owner',
        status: 'active',
    });
    for (const collectionName of [
        'categories',
        'products',
        'orders',
        'customers',
        'tables',
        'reservations',
        'expenses',
        'notifications',
        'channelIntegrations',
    ]) {
        db.seed(`${collectionName}/${collectionName}-1`, {
            orgId: 'org-a',
            locationId: 'location-a',
            restaurantId: 'legacy-a',
            schemaVersion: 1,
            status: 'active',
            currency: 'MXN',
            totalMinor: 12_500,
            amountMinor: 2_500,
            totalOrders: 3,
            totalSpentMinor: 20_000,
            name: 'Private Customer Name',
            email: 'private@example.com',
            phone: '+525512345678',
            enterpriseRouting: {
                orgId: 'org-a',
                locationId: 'location-a',
                catalogSlug: 'catalog-a',
                catalogRevision: 'revision-a',
            },
        });
    }
}

test('tenant reconciliation is read-only, PII-free, and passes matching views', async () => {
    const db = new ReadOnlyMockFirestore();
    seedReconciledTenant(db);
    const report = await reconcileTenantMigration({
        orgId: 'org-a',
        locationId: 'location-a',
        limit: 100,
    }, { db });
    const output = formatReconciliationReport(report, { json: true });

    assert.equal(report.status, 'pass');
    assert.equal(report.writesPerformed, 0);
    assert.equal(report.mismatchCount, 0);
    assert.equal(report.collections.orders.legacyOrderTotalsMinorByCurrency.MXN, 12_500);
    assert.equal(output.includes('Private Customer Name'), false);
    assert.equal(output.includes('private@example.com'), false);
    assert.equal(output.includes('+525512345678'), false);
});

test('tenant reconciliation fails on legacy-only data and never prints records', async () => {
    const db = new ReadOnlyMockFirestore();
    seedReconciledTenant(db);
    db.seed('customers/legacy-only', {
        restaurantId: 'legacy-a',
        schemaVersion: 0,
        name: 'Never Print Me',
        email: 'never-print@example.com',
    });
    const report = await reconcileTenantMigration({
        orgId: 'org-a',
        locationId: 'location-a',
        limit: 100,
    }, { db });
    const output = formatReconciliationReport(report, { json: true });

    assert.equal(report.status, 'mismatch');
    assert.ok(report.mismatches.includes('customers'));
    assert.equal(report.collections.customers.legacyOnlyCount, 1);
    assert.equal(output.includes('Never Print Me'), false);
    assert.equal(output.includes('never-print@example.com'), false);
    assert.throws(
        () => parseReconciliationArguments([
            '--org=org-a',
            '--location=location-a',
            '--apply',
        ]),
        /read-only/
    );
});

test('release runbook and Firebase aliases encode evidence and safe restore boundaries', async () => {
    const [runbook, aliases, reconcileSource, readme] = await Promise.all([
        readFile(new URL('../docs/RELEASE-OPERATIONS.md', import.meta.url), 'utf8'),
        readFile(new URL('../.firebaserc.example', import.meta.url), 'utf8'),
        readFile(
            new URL('../scripts/reconcile-tenant-migration.mjs', import.meta.url),
            'utf8'
        ),
        readFile(new URL('../README.md', import.meta.url), 'utf8'),
    ]);
    const parsedAliases = JSON.parse(aliases);

    assert.match(runbook, /seven consecutive days/i);
    assert.match(runbook, /Never use the production project as the destination/i);
    assert.match(runbook, /gcloud firestore export/);
    assert.match(runbook, /gcloud firestore import/);
    assert.match(runbook, /earliestVersionTime/);
    assert.match(runbook, /partial block fails closed/i);
    assert.match(runbook, /Anything unknown is a no-go/i);
    assert.match(readme, /docs\/RELEASE-OPERATIONS\.md/);
    assert.match(parsedAliases.projects.preview, /^replace-with-/);
    assert.match(parsedAliases.projects.production, /^replace-with-/);
    assert.doesNotMatch(
        reconcileSource,
        /\b(?:transaction|batch)\.(?:set|update|delete|create)\s*\(/
    );
    assert.doesNotMatch(reconcileSource, /\.add\s*\(/);
});

test('AI concurrency leases are server-only and covered by TTL cleanup', async () => {
    const [cleanupSource, rules] = await Promise.all([
        readFile(new URL('../api/cron-ttl-cleanup.js', import.meta.url), 'utf8'),
        readFile(new URL('../firestore.rules', import.meta.url), 'utf8'),
    ]);
    assert.match(
        cleanupSource,
        /name: 'aiConcurrencyLeases'[\s\S]*?collection\('aiConcurrencyLeases'\)/
    );
    assert.match(
        rules,
        /match \/aiConcurrencyLeases\/\{key\}[\s\S]*?allow read, write: if false;/
    );
});

test('release automation uses latest check conclusions and required query indexes', async () => {
    const [
        workflow,
        ciWorkflow,
        indexesSource,
        viteConfig,
        packageSource,
        packageLockSource,
    ] =
        await Promise.all([
        readFile(
            new URL('../.github/workflows/firebase-production-deploy.yml', import.meta.url),
            'utf8'
        ),
        readFile(
            new URL('../.github/workflows/ci.yml', import.meta.url),
            'utf8'
        ),
        readFile(new URL('../firestore.indexes.json', import.meta.url), 'utf8'),
        readFile(new URL('../vite.config.ts', import.meta.url), 'utf8'),
        readFile(new URL('../package.json', import.meta.url), 'utf8'),
        readFile(new URL('../package-lock.json', import.meta.url), 'utf8'),
    ]);
    const indexes = JSON.parse(indexesSource);
    const packageJson = JSON.parse(packageSource);
    const packageLock = JSON.parse(packageLockSource);

    assert.match(workflow, /sort_by\(\.completed_at, \.id\)/);
    assert.match(workflow, /latest_conclusion/);
    assert.match(workflow, /Ensure Firebase App Check API is enabled/);
    assert.match(workflow, /firebaseappcheck\.googleapis\.com/);
    assert.match(workflow, /if \(service\.state !== 'ENABLED'\)/);
    assert.match(workflow, /serviceUrl}:enable/);
    assert.ok(
        workflow.indexOf('client.request({ url: serviceUrl })') <
        workflow.indexOf('url: `${serviceUrl}:enable`'),
        'App Check API state must be checked before attempting to enable it'
    );
    assert.ok(
        workflow.indexOf('Ensure Firebase App Check API is enabled') <
        workflow.indexOf('Deploy reviewed rules and indexes'),
        'App Check API must be enabled before Firebase production policy deploys'
    );
    assert.doesNotMatch(
        workflow,
        /select\(\.name == \$name and \.conclusion == "success"\)/
    );
    assert.doesNotMatch(viteConfig, /configureServer/);
    assert.doesNotMatch(viteConfig, /server\.middlewares\.use/);
    assert.match(viteConfig, /Vite deliberately does not emulate \/api routes/);
    for (const releaseWorkflow of [workflow, ciWorkflow]) {
        assert.doesNotMatch(releaseWorkflow, /uses:\s+[^\s]+@v\d/);
        assert.doesNotMatch(releaseWorkflow, /\bnpx\b/);
    }
    assert.equal(packageJson.devDependencies['firebase-tools'], '15.24.0');
    assert.equal(packageJson.devDependencies['@lhci/cli'], '0.15.1');
    assert.equal(
        packageJson.scripts['release:evidence'],
        'node scripts/validate-release-evidence.mjs'
    );
    assert.equal(
        packageJson.overrides['jwks-rsa']?.jose,
        '5.9.6',
        'Vercel requires the CommonJS-compatible jose build used by jwks-rsa'
    );
    assert.equal(packageLock.packages['node_modules/jwks-rsa']?.version, '4.1.0');
    assert.equal(packageLock.packages['node_modules/jose']?.version, '5.9.6');
    assert.equal(
        packageLock.packages['node_modules/jwks-rsa/node_modules/jose'],
        undefined,
        'jwks-rsa must resolve the CommonJS-compatible top-level jose package'
    );

    assert.ok(indexes.indexes.some((index) =>
        index.collectionGroup === 'expenses' &&
        index.fields.some((field) =>
            field.fieldPath === 'date' && field.order === 'DESCENDING'
        )
    ));
    assert.ok(indexes.fieldOverrides.some((override) =>
        override.collectionGroup === 'members' &&
        override.fieldPath === 'userId' &&
        override.indexes.some((index) => index.queryScope === 'COLLECTION_GROUP')
    ));
    assert.ok(indexes.fieldOverrides.some((override) =>
        override.collectionGroup === 'invitations' &&
        override.fieldPath === 'expiresAt' &&
        override.indexes.some((index) => index.queryScope === 'COLLECTION_GROUP')
    ));
});
