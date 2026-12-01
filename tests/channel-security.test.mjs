import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
    decryptSecret,
    encryptSecret,
    hashWebhookSecret,
    shortHash,
    verifyWebhookSecret,
} from '../api/_channelSecurity.js';
import {
    getSourceLabel,
    telegramSecretHeaderIsValid,
    twilioSenderMatchesIntegration,
} from '../api/_channelUtils.js';

process.env.ORDENAI_CREDENTIALS_KEY = 'test-only-channel-credential-key';

async function readFixture(name) {
    const raw = await readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
    return JSON.parse(raw);
}

test('encrypts and decrypts restaurant-owned provider credentials', () => {
    const encrypted = encryptSecret('SK-secret-from-restaurant-owner');
    assert.notEqual(encrypted, 'SK-secret-from-restaurant-owner');
    assert.equal(decryptSecret(encrypted), 'SK-secret-from-restaurant-owner');
});

test('rejects tampered encrypted credentials', () => {
    const encrypted = encryptSecret('telegram-token');
    const tampered = encrypted.replace(/.$/, encrypted.endsWith('a') ? 'b' : 'a');
    assert.throws(() => decryptSecret(tampered));
});

test('stores webhook secrets as verifiable hashes', () => {
    const secret = 'webhook-secret';
    const hashed = hashWebhookSecret(secret);
    assert.notEqual(hashed, secret);
    assert.equal(verifyWebhookSecret(secret, hashed), true);
    assert.equal(verifyWebhookSecret('wrong-secret', hashed), false);
});

test('matches Twilio inbound payloads to the restaurant sender only', async () => {
    const payload = await readFixture('twilio-whatsapp-order.json');
    const integration = {
        accountSid: payload.AccountSid,
        senderId: payload.To,
    };

    assert.equal(twilioSenderMatchesIntegration(integration, payload), true);
    assert.equal(twilioSenderMatchesIntegration({ ...integration, accountSid: 'ACwrong' }, payload), false);
    assert.equal(twilioSenderMatchesIntegration({ ...integration, senderId: 'whatsapp:+10000000000' }, payload), false);
});

test('validates Telegram webhook secret headers', () => {
    assert.equal(telegramSecretHeaderIsValid('telegram-secret', 'telegram-secret'), true);
    assert.equal(telegramSecretHeaderIsValid('telegram-secret', 'other-secret'), false);
});

test('builds deterministic duplicate webhook keys', async () => {
    const twilioPayload = await readFixture('twilio-whatsapp-order.json');
    const telegramPayload = await readFixture('telegram-order.json');
    const first = shortHash(`integration-a|${twilioPayload.MessageSid}|${twilioPayload.Body}`, 48);
    const duplicate = shortHash(`integration-a|${twilioPayload.MessageSid}|${twilioPayload.Body}`, 48);
    const different = shortHash(`integration-a|${telegramPayload.update_id}|${telegramPayload.message.text}`, 48);

    assert.equal(first, duplicate);
    assert.notEqual(first, different);
});

test('uses unified order source labels', () => {
    assert.equal(getSourceLabel('web'), 'Web Agent');
    assert.equal(getSourceLabel('whatsapp'), 'WhatsApp');
    assert.equal(getSourceLabel('telegram'), 'Telegram');
    assert.equal(getSourceLabel('dashboard'), 'Dashboard');
    assert.equal(getSourceLabel('unknown'), 'Dashboard');
});
