import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
    createDemoSessionRecord,
    verifyDemoSessionToken,
} from '../api/_demoSession.js';
import { __test__ as statusMigrationTest } from '../scripts/migrate-organization-statuses.mjs';
import { emitProductTelemetry } from '../api/_productTelemetry.js';

const read = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

test('demo sessions are short-lived, signed, bounded, and contain no customer or operational records', () => {
    const now = Date.now();
    const secret = 'ready-to-use-demo-secret-with-at-least-thirty-two-chars';
    const session = createDemoSessionRecord({
        configuration: {
            restaurantName: 'Demo Cafe',
            currencyCode: 'USD',
            defaultLanguage: 'en',
            orderTypes: { dineIn: true, delivery: true },
            restaurantPhone: '+1 555 555 0100',
        },
        products: [{
            id: 'coffee',
            name: 'Coffee',
            price: 3.5,
            category: 'drinks',
            available: true,
        }],
    }, {
        now,
        id: '8b892e44-4823-4a2e-a384-99d36e3f07b2',
        secret,
    });

    const payload = verifyDemoSessionToken(session.token, secret, now + 1);
    assert.equal(payload.id, session.id);
    assert.equal(session.document.catalog.items[0].priceMinor, 350);
    assert.deepEqual(
        session.document.catalog.fulfillmentMethods,
        ['dine_in', 'delivery'],
    );
    assert.doesNotMatch(
        JSON.stringify(session.document),
        /customer|order|reservation|payment|555 555/i,
    );
    assert.throws(
        () => verifyDemoSessionToken(`${session.token.slice(0, -1)}x`, secret, now + 1),
        (error) => error.code === 'demo_session_invalid',
    );
    assert.throws(
        () => verifyDemoSessionToken(session.token, secret, session.expiresAt + 1),
        (error) => error.code === 'demo_session_expired',
    );
});

test('demo import waits for verified tenancy, is idempotent, and clears local data only after a receipt', async () => {
    const [signup, gate, migration, endpoint, rules] = await Promise.all([
        read('src/pages/SignUp.tsx'),
        read('src/components/OrganizationWorkspaceGate.tsx'),
        read('src/services/dataMigration.ts'),
        read('api/v1/organizations/[orgId]/locations/[locationId]/demo-import.js'),
        read('firestore.rules'),
    ]);

    assert.doesNotMatch(signup, /migrateDemoDataToFirebase/);
    assert.match(gate, /importDemoDataToWorkspace/);
    assert.match(gate, /activeOrganization\.id/);
    assert.match(gate, /activeLocation\.id/);
    assert.match(migration, /await importDemoDraft/);
    assert.ok(
        migration.indexOf('clearDemoData();') >
        migration.indexOf('await importDemoDraft'),
    );
    assert.match(migration, /demo_import_idempotency_key/);
    assert.match(endpoint, /roles: IMPORT_ROLES/);
    assert.match(endpoint, /receiptId = digest/);
    assert.match(endpoint, /upsertOrganizationCatalogItem/);
    assert.match(endpoint, /demo_draft\.imported/);
    assert.match(rules, /match \/demoImportReceipts\/\{receiptId\}[\s\S]*allow read, write: if false/);
});

test('Firebase signup sends verification before server-owned profile provisioning and rolls back failures', async () => {
    const [authContext, tenancy] = await Promise.all([
        read('src/context/AuthContext.tsx'),
        read('api/_enterpriseTenancy.js'),
    ]);
    const signup = authContext.slice(
        authContext.indexOf('const signUp = async'),
        authContext.indexOf('const signOut = async'),
    );
    assert.match(signup, /createUserWithEmailAndPassword/);
    assert.match(signup, /await sendEmailVerification/);
    assert.match(signup, /await deleteUser\(cred\.user\)/);
    assert.doesNotMatch(signup, /setDoc|serverTimestamp|onboardingStatus/);
    assert.match(tenancy, /db\.collection\('users'\)\.doc\(actor\.uid\)/);
    assert.match(tenancy, /onboardingStatus: 'workspace_active'/);
    assert.match(tenancy, /requiresEmailVerification: false/);
});

test('sandbox receipts are explicit and never trigger external handoffs', async () => {
    const [chatbot, builder, demoClient] = await Promise.all([
        read('src/components/Chatbot.tsx'),
        read('src/pages/BuildChatbotPage.tsx'),
        read('src/services/demoSession.ts'),
    ]);
    assert.match(chatbot, /Demo only — nothing was sent to a restaurant/);
    assert.match(chatbot, /No order, customer record, payment, or external message was created/);
    assert.match(chatbot, /if \(demoMode\) return;/);
    assert.doesNotMatch(chatbot, /orderDocumentId = `demo-\$\{crypto\.randomUUID\(\)\}`/);
    assert.match(builder, /createSampleDemoProducts/);
    assert.match(builder, /if \(!savedProducts\)[\s\S]*localStorage\.setItem\('demo_products'/);
    assert.match(builder, /'sample-house-burger'/);
    assert.match(chatbot, /if \(!demoAiSession\)[\s\S]*generic_error/);
    assert.match(demoClient, /localizedValue\(product\.localizedNames, language/);
    assert.match(demoClient, /product\.localizedDescriptions/);
    assert.match(demoClient, /product\.localizedCategories/);
});

test('food cost is deterministic and allergen output cannot claim free-from status', async () => {
    const [client, cerebras, deepseek] = await Promise.all([
        read('src/services/aiService.ts'),
        read('api/_aiCerebrasAdapter.js'),
        read('api/_aiDeepseekAdapter.js'),
    ]);
    const costing = client.slice(
        client.indexOf('export const getRecipeCosting'),
        client.indexOf('// ─── New Feature 6'),
    );
    assert.match(costing, /quantity \* unitCost/);
    assert.match(costing, /No prices were estimated by AI/);
    assert.doesNotMatch(costing, /callAI/);
    assert.match(client, /Ingredient data is required for an allergen draft/);
    assert.match(client, /dietaryLabels: \[\]/);
    assert.doesNotMatch(cerebras, /certified nutritionist/i);
    assert.match(cerebras, /Never claim an item is allergen-free/);
    assert.match(deepseek, /Never claim allergen-free/);
});

test('legacy pending-status migration requires explicit apply confirmation', () => {
    assert.equal(
        statusMigrationTest.APPLY_CONFIRMATION,
        'ACTIVATE_PENDING_ORGANIZATIONS',
    );
    const parsed = statusMigrationTest.argumentsMap([
        '--apply',
        '--confirm=ACTIVATE_PENDING_ORGANIZATIONS',
    ]);
    assert.equal(parsed.has('--apply'), true);
    assert.equal(
        parsed.get('--confirm'),
        'ACTIVATE_PENDING_ORGANIZATIONS',
    );
});

test('product telemetry hashes tenant scope and drops PII or arbitrary fields', () => {
    const originalInfo = console.info;
    const lines = [];
    console.info = (value) => lines.push(String(value));
    try {
        emitProductTelemetry('order_created', {
            orgId: 'owner-personal-uid',
            locationId: 'private-location-id',
        }, {
            success: true,
            created: true,
            source: 'web',
            email: 'guest@example.com',
            phone: '+52 555 123 4567',
            customerName: 'Private Guest',
        });
    } finally {
        console.info = originalInfo;
    }
    assert.equal(lines.length, 1);
    const output = lines[0];
    assert.match(output, /"event":"order_created"/);
    assert.match(output, /"scopeHash":"[a-f0-9]{20}"/);
    assert.doesNotMatch(output, /owner-personal|private-location|guest@example|555|Private Guest/);
});
