import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
    buildTwilioSignature,
    verifyTwilioSignature,
} from '../api/_channelSecurity.js';
import {
    isAllowedOwnerOrigin,
    readRequestBody,
} from '../api/_ownerAuth.js';
import { isAllowedPublicOrigin } from '../api/_publicApi.js';
import {
    isPublicIpAddress,
    validateScrapeUrl,
} from '../api/_safeScraper.js';
import legacyTelegramHandler from '../api/telegram.js';
import legacyOrderStatusHandler from '../api/order-status.js';
import customerUpsertHandler from '../api/customer-upsert.js';
import scraperHandler from '../api/scraper.js';

function makeResponse() {
    return {
        statusCode: 200,
        headers: {},
        body: null,
        status(value) {
            this.statusCode = value;
            return this;
        },
        setHeader(name, value) {
            this.headers[name.toLowerCase()] = value;
            return this;
        },
        json(value) {
            this.body = value;
            return this;
        },
        end(value) {
            if (value) {
                try {
                    this.body = JSON.parse(value);
                } catch {
                    this.body = value;
                }
            }
            return this;
        },
    };
}

test('CORS accepts exact app/preview origins and rejects suffix confusion', () => {
    assert.equal(isAllowedOwnerOrigin('https://ordenai.cloud'), true);
    assert.equal(isAllowedOwnerOrigin('https://ordenai-feature.vercel.app'), true);
    assert.equal(isAllowedOwnerOrigin('https://ordenai.cloud.attacker.example'), false);
    assert.equal(isAllowedOwnerOrigin('https://preview.vercel.app.attacker.example'), false);
    assert.equal(isAllowedPublicOrigin('https://preview.vercel.app.attacker.example'), false);
});

test('bounded body reader rejects already-parsed oversized payloads', async () => {
    await assert.rejects(
        readRequestBody({
            body: { value: 'x'.repeat(200) },
            headers: { 'content-type': 'application/json' },
        }, { maxBytes: 64 }),
        (error) => error?.statusCode === 413 && error?.code === 'request_too_large'
    );
});

test('scraper URL validation blocks private, metadata, credentialed, and non-web targets', () => {
    const blocked = [
        'http://127.0.0.1/',
        'http://10.0.0.1/',
        'http://169.254.169.254/latest/meta-data',
        'http://[::1]/',
        'http://[fd00::1]/',
        'http://[fec0::1]/',
        'http://[::192.168.1.1]/',
        'http://[64:ff9b::a9fe:a9fe]/',
        'http://[64:ff9b:1::a9fe:a9fe]/',
        'http://[2002:a9fe:a9fe::1]/',
        'http://metadata.google.internal/',
        'https://user:pass@example.com/',
        'ftp://example.com/menu',
        'https://example.com:8443/menu',
    ];
    for (const value of blocked) {
        assert.throws(() => validateScrapeUrl(value), { name: 'Error' }, value);
    }
    assert.equal(validateScrapeUrl('https://example.com/menu').hostname, 'example.com');
});

test('IP classification rejects non-public ranges and accepts representative public addresses', () => {
    for (const address of [
        '0.0.0.0',
        '10.1.2.3',
        '100.64.0.1',
        '127.0.0.1',
        '192.168.1.1',
        '::1',
        'fe80::1',
        'fd00::1',
        'fec0::1',
        '::ffff:127.0.0.1',
        '::192.168.1.1',
        '64:ff9b::a9fe:a9fe',
        '64:ff9b:1::a9fe:a9fe',
        '2002:a9fe:a9fe::1',
    ]) {
        assert.equal(isPublicIpAddress(address), false, address);
    }
    assert.equal(isPublicIpAddress('8.8.8.8'), true);
    assert.equal(isPublicIpAddress('2606:4700:4700::1111'), true);
});

test('Twilio signature binds the exact callback URL and form payload', () => {
    const token = 'test-auth-token';
    const url = 'https://ordenai.cloud/api/channels/twilio-whatsapp?integrationId=abc&secret=xyz';
    const body = {
        AccountSid: 'AC123',
        Body: 'Dos tacos',
        From: 'whatsapp:+5215550000000',
        To: 'whatsapp:+5215551111111',
    };
    const signature = buildTwilioSignature(token, url, body);
    assert.equal(verifyTwilioSignature(signature, token, url, body), true);
    assert.equal(verifyTwilioSignature(signature, token, url, { ...body, Body: 'changed' }), false);
    assert.equal(verifyTwilioSignature(signature, token, `${url}&extra=1`, body), false);
});

test('legacy secret-bearing Telegram proxy is retired', async () => {
    const res = makeResponse();
    await legacyTelegramHandler({ method: 'POST', headers: {}, body: { botToken: 'caller-secret' } }, res);
    assert.equal(res.statusCode, 410);
    assert.equal(res.body.code, 'legacy_endpoint_retired');
});

test('phone-authorized legacy order lookup is retired', async () => {
    const res = makeResponse();
    await legacyOrderStatusHandler({
        method: 'POST',
        headers: { origin: 'https://ordenai.cloud' },
        body: { restaurantId: 'owner', phone: '5551234567' },
    }, res);
    assert.equal(res.statusCode, 410);
    assert.equal(res.body.code, 'legacy_order_lookup_retired');
});

test('customer mutation and website scraping require authenticated tenant scope', async () => {
    const customerRes = makeResponse();
    await customerUpsertHandler({
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: {
            restaurantId: 'victim-owner',
            customerName: 'Forged',
            customerPhone: '5551234567',
            orderTotal: 999,
        },
    }, customerRes);
    assert.equal(customerRes.statusCode, 401);
    assert.equal(customerRes.body.code, 'auth_required');

    const scraperRes = makeResponse();
    await scraperHandler({
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: {
            url: 'http://169.254.169.254/latest/meta-data',
            orgId: 'victim-org',
            locationId: 'victim-location',
        },
    }, scraperRes);
    assert.equal(scraperRes.statusCode, 401);
    assert.equal(scraperRes.body.code, 'auth_required');
});

test('Firestore and Storage policy encode server-only operational boundaries', async () => {
    const rules = await readFile(new URL('../firestore.rules', import.meta.url), 'utf8');
    const storageRules = await readFile(new URL('../storage.rules', import.meta.url), 'utf8');
    const firebaseConfig = JSON.parse(await readFile(new URL('../firebase.json', import.meta.url), 'utf8'));
    const scraperSource = await readFile(
        new URL('../api/scraper.js', import.meta.url),
        'utf8'
    );
    const safeScraperSource = await readFile(
        new URL('../api/_safeScraper.js', import.meta.url),
        'utf8'
    );
    const scraperClientSource = await readFile(
        new URL('../src/services/scrapingService.ts', import.meta.url),
        'utf8'
    );

    assert.match(rules, /match \/orders\/\{orderId\}[\s\S]*?allow write: if false;/);
    assert.match(rules, /match \/customers\/\{customerId\}[\s\S]*?allow write: if false;/);
    assert.match(rules, /match \/reservations\/\{reservationId\}[\s\S]*?allow write: if false;/);
    assert.match(rules, /match \/notifications\/\{notificationId\}[\s\S]*?allow write: if false;/);
    assert.match(rules, /match \/channelIntegrations\/\{integrationId\}[\s\S]*?allow read, write: if false;/);
    assert.match(rules, /match \/telegramConfigs\/\{restaurantId\}[\s\S]*?allow read, write: if false;/);
    assert.match(rules, /match \/expenses\/\{expenseId\}[\s\S]*?allow create, update, delete: if false;/);
    assert.match(rules, /match \/privacyRetentionJobs\/\{jobId\}[\s\S]*?allow read, write: if false;/);
    assert.match(rules, /match \/privacyRetentionCron\/\{stateId\}[\s\S]*?allow read, write: if false;/);
    assert.match(rules, /hasConsistentEnterpriseScope[\s\S]*?data\.restaurantId == data\.locationId/);
    assert.match(rules, /match \/customers\/\{customerId\}[\s\S]*?canReadOperationalResource\(\[[\s\S]*?'location_manager'[\s\S]*?\]\)/);
    const customerRule = rules.slice(
        rules.indexOf('match /customers/{customerId}'),
        rules.indexOf('match /customerIdentities/{identityId}')
    );
    assert.doesNotMatch(customerRule, /'cashier'|'server'|'kitchen'|'analyst'/);
    assert.match(
        rules,
        /function canReadPublishedCatalog\(slug, orgId, locationId\)[\s\S]*?organizations[\s\S]*?status == 'active'[\s\S]*?locations[\s\S]*?publishState == 'published'[\s\S]*?\.data\.slug == slug;/
    );
    assert.match(
        rules,
        /match \/publicCatalogs\/\{slug\}[\s\S]*?resource\.data\.published == true[\s\S]*?canReadPublishedCatalog\([\s\S]*?resource\.data\.orgId,[\s\S]*?resource\.data\.locationId[\s\S]*?allow write: if false;/
    );
    assert.match(rules, /affectedKeys\(\)\.hasOnly\(\[[\s\S]*?'displayName'[\s\S]*?'updatedAt'/);
    assert.doesNotMatch(rules, /match \/customers\/\{customerId\}[\s\S]*?allow read: if true;/);
    assert.doesNotMatch(rules, /request\.auth\.uid == restaurantId/);
    assert.match(storageRules, /request\.resource\.size <= 5 \* 1024 \* 1024/);
    assert.match(storageRules, /image\/\(jpeg\|png\|webp\|avif\)/);
    assert.match(storageRules, /match \/organizations\/\{orgId\}\/locations\/\{locationId\}\/products/);
    assert.match(storageRules, /firestore\.get\([\s\S]*?\/organizations\/\$\(orgId\)\/members\/\$\(request\.auth\.uid\)/);
    assert.match(storageRules, /request\.resource\.metadata\.orgId == orgId/);
    assert.match(storageRules, /allow update: if false/);
    assert.doesNotMatch(storageRules, /allow read: if true/);
    assert.doesNotMatch(storageRules, /request\.auth\.uid == restaurantId/);
    assert.match(storageRules, /canManageLegacyProductImages\(restaurantId\)/);
    assert.equal(firebaseConfig.firestore.rules, 'firestore.rules');
    assert.equal(firebaseConfig.storage.rules, 'storage.rules');
    assert.match(scraperSource, /requireEnterpriseActor/);
    assert.match(scraperSource, /verifyPublicAppCheck/);
    assert.match(scraperSource, /enforceRateLimit/);
    assert.match(scraperSource, /acquireDistributedConcurrency/);
    assert.match(scraperSource, /collection\('locations'\)[\s\S]*?locationSnapshot\.data\(\)\?\.orgId/);
    assert.match(scraperSource, /subject: `\$\{actor\.uid\}:\$\{orgId\}`/);
    assert.match(scraperSource, /subject: orgId/);
    assert.match(safeScraperSource, /deadlineTimer = setTimeout/);
    assert.match(safeScraperSource, /withinDeadline\(\s*resolvePublicAddress/);
    assert.match(scraperClientSource, /Authorization: `Bearer \$\{token\}`/);
    assert.match(scraperClientSource, /X-Firebase-AppCheck/);
});
