import crypto from 'node:crypto';

const ENCRYPTION_ALGORITHM = 'aes-256-gcm';
const ENCRYPTION_VERSION = 'v1';

function getCredentialKey() {
    const rawKey = process.env.ORDENAI_CREDENTIALS_KEY;
    if (!rawKey) {
        throw new Error('ORDENAI_CREDENTIALS_KEY is required to store channel credentials');
    }
    return crypto.createHash('sha256').update(rawKey, 'utf8').digest();
}

function decodeCanonicalBase64Url(value, {
    expectedBytes,
    field,
    minimumBytes = 1,
} = {}) {
    if (
        typeof value !== 'string' ||
        !/^[A-Za-z0-9_-]+$/.test(value)
    ) {
        throw new Error(`Invalid encrypted ${field}`);
    }
    const decoded = Buffer.from(value, 'base64url');
    if (
        decoded.toString('base64url') !== value ||
        decoded.length < minimumBytes ||
        (expectedBytes !== undefined && decoded.length !== expectedBytes)
    ) {
        throw new Error(`Invalid encrypted ${field}`);
    }
    return decoded;
}

export function encryptSecret(secret) {
    if (typeof secret !== 'string' || secret.length === 0) {
        throw new Error('Secret must be a non-empty string');
    }

    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(ENCRYPTION_ALGORITHM, getCredentialKey(), iv);
    const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();

    return [
        ENCRYPTION_VERSION,
        iv.toString('base64url'),
        tag.toString('base64url'),
        ciphertext.toString('base64url'),
    ].join(':');
}

export function decryptSecret(encryptedSecret) {
    if (typeof encryptedSecret !== 'string') {
        throw new Error('Encrypted secret is required');
    }

    const parts = encryptedSecret.split(':');
    if (parts.length !== 4) {
        throw new Error('Unsupported encrypted secret format');
    }
    const [version, ivValue, tagValue, ciphertextValue] = parts;
    if (version !== ENCRYPTION_VERSION || !ivValue || !tagValue || !ciphertextValue) {
        throw new Error('Unsupported encrypted secret format');
    }
    const iv = decodeCanonicalBase64Url(ivValue, {
        expectedBytes: 12,
        field: 'initialization vector',
    });
    const tag = decodeCanonicalBase64Url(tagValue, {
        expectedBytes: 16,
        field: 'authentication tag',
    });
    const ciphertext = decodeCanonicalBase64Url(ciphertextValue, {
        field: 'ciphertext',
    });

    const decipher = crypto.createDecipheriv(
        ENCRYPTION_ALGORITHM,
        getCredentialKey(),
        iv
    );
    decipher.setAuthTag(tag);
    return Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
    ]).toString('utf8');
}

export function generateWebhookSecret() {
    return crypto.randomBytes(32).toString('base64url');
}

export function hashWebhookSecret(secret) {
    if (typeof secret !== 'string' || secret.length === 0) {
        throw new Error('Webhook secret must be a non-empty string');
    }
    return crypto.createHmac('sha256', getCredentialKey()).update(secret, 'utf8').digest('base64url');
}

export function safeCompare(value, expectedValue) {
    if (typeof value !== 'string' || typeof expectedValue !== 'string') return false;
    const valueBuffer = Buffer.from(value);
    const expectedBuffer = Buffer.from(expectedValue);
    if (valueBuffer.length !== expectedBuffer.length) return false;
    return crypto.timingSafeEqual(valueBuffer, expectedBuffer);
}

export function verifyWebhookSecret(secret, expectedHash) {
    if (!secret || !expectedHash) return false;
    return safeCompare(hashWebhookSecret(secret), expectedHash);
}

export function buildTwilioSignature(authToken, requestUrl, formValues = {}) {
    if (!authToken || !requestUrl) return '';
    let payload = String(requestUrl);
    for (const key of Object.keys(formValues).sort()) {
        const rawValue = formValues[key];
        const values = Array.isArray(rawValue) ? [...rawValue].sort() : [rawValue];
        for (const value of values) {
            payload += `${key}${value == null ? '' : String(value)}`;
        }
    }
    return crypto.createHmac('sha1', authToken).update(payload, 'utf8').digest('base64');
}

export function verifyTwilioSignature(signature, authToken, requestUrl, formValues = {}) {
    if (!signature || !authToken || !requestUrl) return false;
    return safeCompare(String(signature), buildTwilioSignature(authToken, requestUrl, formValues));
}

export function shortHash(value, length = 24) {
    return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex').slice(0, length);
}
