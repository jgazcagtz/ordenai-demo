import { getAdminDb, FieldValue } from '../_firebaseAdmin.js';
import {
    applyOwnerCors,
    handleApiError,
    httpError,
    readRequestBody,
    sendJson,
} from '../_ownerAuth.js';
import {
    decryptSecret,
    encryptSecret,
    generateWebhookSecret,
    hashWebhookSecret,
} from '../_channelSecurity.js';
import { buildPublicBaseUrl, normalizeTwilioWhatsAppAddress } from '../_channelUtils.js';
import {
    authorizeEnterpriseChannelScope,
    resolveEnterpriseChannelRouting,
} from '../_channelEnterpriseRouting.js';

const SENDERS_URL = 'https://messaging.twilio.com/v2/Channels/Senders';
const WHATSAPP_WEBHOOK_PATH = '/api/channels/twilio-whatsapp';
const TWILIO_AUTH_TOKEN_PATTERN = /^[A-Za-z0-9]{20,128}$/;

function getQuery(req) {
    const host = req.headers.host || 'localhost';
    return new URL(req.url || '/', `https://${host}`).searchParams;
}

function basicAuthHeader(apiKeySid, apiKeySecret) {
    return `Basic ${Buffer.from(`${apiKeySid}:${apiKeySecret}`).toString('base64')}`;
}

function requireTwilioAuthToken(value) {
    const authToken = String(value || '').trim();
    if (!TWILIO_AUTH_TOKEN_PATTERN.test(authToken)) {
        throw httpError(
            400,
            'Twilio Account Auth Token is required to verify inbound webhooks',
            'twilio_auth_token_required'
        );
    }
    return authToken;
}

async function parseTwilioResponse(response) {
    const text = await response.text();
    if (!text) return {};
    try {
        return JSON.parse(text);
    } catch {
        return { raw: text };
    }
}

async function twilioRequest(credentials, url, options = {}) {
    const response = await fetch(url, {
        ...options,
        headers: {
            Authorization: basicAuthHeader(credentials.apiKeySid, credentials.apiKeySecret),
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...(options.headers || {}),
        },
    });
    const data = await parseTwilioResponse(response);
    if (!response.ok) {
        throw httpError(
            response.status,
            data.message || data.detail || 'Twilio request failed',
            response.status === 401 ? 'twilio_credentials_invalid' : 'twilio_request_failed'
        );
    }
    return data;
}

function extractSenders(data) {
    const rows = data.senders || data.channels_senders || data.resources || [];
    return rows.map(extractSender).filter((sender) => sender.sid && sender.senderId);
}

function extractSender(sender) {
    return {
        sid: sender.sid,
        senderId: sender.sender_id || sender.senderId,
        status: sender.status,
        accountSid: sender.account_sid || sender.accountSid || '',
        profileName: sender.profile?.name || sender.profileName || '',
        webhookUrl: sender.configuration?.webhook?.callback_url || sender.configuration?.webhook?.callbackUrl || '',
        raw: sender,
    };
}

function makeSenderListUrl(pageSize) {
    const url = new URL(SENDERS_URL);
    url.searchParams.set('Channel', 'whatsapp');
    url.searchParams.set('PageSize', String(pageSize));
    return url.toString();
}

function sanitizeIntegration(snapshotOrData) {
    const data = snapshotOrData?.data ? snapshotOrData.data() : snapshotOrData;
    if (!data) return null;
    return {
        id: snapshotOrData?.id || data.id,
        restaurantId: data.restaurantId,
        orgId: data.orgId || data.enterpriseRouting?.orgId || '',
        locationId: data.locationId || data.enterpriseRouting?.locationId || '',
        channel: data.channel,
        provider: data.provider,
        accountSid: data.accountSid,
        apiKeySid: data.apiKeySid,
        senderSid: data.senderSid,
        senderId: data.senderId,
        senderStatus: data.senderStatus,
        senderProfileName: data.senderProfileName || '',
        routingMode: data.routingMode || '',
        enterpriseRouting: data.enterpriseRouting || null,
        status: data.status,
        setupMode: data.setupMode || '',
        webhookPath: data.webhookPath || '',
        webhookSecretConfigured: Boolean(data.webhookSecretHash),
        twilioSignatureConfigured: Boolean(data.encryptedAuthToken),
        lastVerificationResult: data.lastVerificationResult || null,
        lastInboundAt: data.lastInboundAt || null,
        createdAt: data.createdAt || null,
        updatedAt: data.updatedAt || null,
    };
}

function integrationMatchesScope(snapshot, scope) {
    const data = snapshot.data() || {};
    const routing = data.enterpriseRouting || {};
    if (routing.orgId || routing.locationId || data.orgId || data.locationId) {
        return (routing.orgId || data.orgId) === scope.orgId &&
            (routing.locationId || data.locationId) === scope.locationId;
    }
    return data.restaurantId === scope.locationId;
}

async function getExistingIntegration(db, scope) {
    const restaurantIds = [
        scope.locationId,
        ...(scope.legacyRestaurantId !== scope.locationId
            ? [scope.legacyRestaurantId]
            : []),
    ];
    for (const restaurantId of restaurantIds) {
        const snapshot = await db.collection('channelIntegrations')
            .where('restaurantId', '==', restaurantId)
            .where('channel', '==', 'whatsapp')
            .where('provider', '==', 'twilio')
            .limit(5)
            .get();
        const match = snapshot.docs.find((row) =>
            integrationMatchesScope(row, scope)
        );
        if (match) return match;
    }
    return null;
}

function makeWebhookUrl(req, integrationId, webhookSecret) {
    const baseUrl = buildPublicBaseUrl(req);
    const url = new URL(WHATSAPP_WEBHOOK_PATH, baseUrl);
    url.searchParams.set('integrationId', integrationId);
    url.searchParams.set('secret', webhookSecret);
    return url.toString();
}

async function configureSenderWebhook(credentials, senderSid, webhookUrl) {
    const payload = {
        configuration: {
            webhook: {
                callbackUrl: webhookUrl,
                callbackMethod: 'POST',
            },
        },
    };
    return twilioRequest(credentials, `${SENDERS_URL}/${encodeURIComponent(senderSid)}`, {
        method: 'POST',
        body: JSON.stringify(payload),
    });
}

async function verifyCredentials({ accountSid, apiKeySid, apiKeySecret }) {
    if (!accountSid || !apiKeySid || !apiKeySecret) {
        throw httpError(400, 'Account SID, API Key SID, and API Key Secret are required', 'twilio_credentials_required');
    }
    const data = await twilioRequest({ accountSid, apiKeySid, apiKeySecret }, makeSenderListUrl(1), {
        method: 'GET',
    });
    return {
        accountSid,
        sendersAvailable: extractSenders(data).length,
        raw: data,
    };
}

async function listSenders(body) {
    const credentials = {
        accountSid: body.accountSid,
        apiKeySid: body.apiKeySid,
        apiKeySecret: body.apiKeySecret,
    };
    await verifyCredentials(credentials);
    const data = await twilioRequest(credentials, makeSenderListUrl(50), { method: 'GET' });
    return extractSenders(data);
}

async function getSender(credentials, senderSid) {
    const data = await twilioRequest(credentials, `${SENDERS_URL}/${encodeURIComponent(senderSid)}`, {
        method: 'GET',
    });
    const sender = extractSender(data);
    if (!sender.sid || !sender.senderId) {
        throw httpError(404, 'Selected WhatsApp sender was not found in this Twilio account', 'twilio_sender_not_found');
    }
    return sender;
}

async function connectIntegration(req, body, scope) {
    const {
        accountSid,
        apiKeySid,
        apiKeySecret,
        authToken,
        senderSid,
    } = body;

    if (!senderSid) {
        throw httpError(400, 'Select a Twilio WhatsApp sender before connecting', 'twilio_sender_required');
    }
    const verifiedAuthToken = requireTwilioAuthToken(authToken);

    const db = getAdminDb();
    const enterpriseRouting = await resolveEnterpriseChannelRouting(
        db,
        scope.locationId
    );
    await verifyCredentials({ accountSid, apiKeySid, apiKeySecret });
    const credentials = { accountSid, apiKeySid, apiKeySecret };
    const sender = await getSender(credentials, senderSid);
    if (sender.accountSid && sender.accountSid !== accountSid) {
        throw httpError(403, 'Selected sender does not belong to the provided Twilio Account SID', 'twilio_sender_forbidden');
    }

    const existing = await getExistingIntegration(db, scope);
    const integrationRef = existing?.ref || db.collection('channelIntegrations').doc();
    const webhookSecret = generateWebhookSecret();
    const webhookUrl = makeWebhookUrl(req, integrationRef.id, webhookSecret);
    let webhookSetup = { ok: true, message: 'Webhook configured on Twilio sender' };
    let status = sender.status === 'ONLINE' ? 'active' : 'sender_inactive';

    try {
        await configureSenderWebhook(credentials, senderSid, webhookUrl);
    } catch {
        webhookSetup = {
            ok: false,
            message: 'Twilio could not update the sender webhook. Configure it manually and retry.',
        };
        status = 'webhook_manual_required';
    }

    await integrationRef.set({
        restaurantId: scope.locationId,
        orgId: scope.orgId,
        locationId: scope.locationId,
        routingMode: 'enterprise',
        enterpriseRouting,
        channel: 'whatsapp',
        provider: 'twilio',
        setupMode: 'api_key',
        accountSid,
        apiKeySid,
        encryptedApiKeySecret: encryptSecret(apiKeySecret),
        encryptedAuthToken: encryptSecret(verifiedAuthToken),
        senderSid,
        senderId: normalizeTwilioWhatsAppAddress(sender.senderId),
        senderStatus: sender.status || 'UNKNOWN',
        senderProfileName: sender.profileName || '',
        status,
        webhookPath: WHATSAPP_WEBHOOK_PATH,
        webhookSecretHash: hashWebhookSecret(webhookSecret),
        lastVerificationResult: {
            ok: webhookSetup.ok,
            message: webhookSetup.message,
            checkedAt: new Date().toISOString(),
        },
        createdAt: existing?.data()?.createdAt || FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        disabledAt: null,
    }, { merge: true });

    const saved = await integrationRef.get();
    return {
        integration: sanitizeIntegration(saved),
        webhookUrl,
        webhookSetup,
    };
}

function normalizeManualSenderId(senderId) {
    const normalized = normalizeTwilioWhatsAppAddress(senderId);
    const phone = normalized.slice('whatsapp:'.length);
    if (!phone || !phone.startsWith('+') || phone.length < 8) {
        throw httpError(
            400,
            'Enter the Twilio WhatsApp Sender number in E.164 format, for example +5215551234567',
            'twilio_sender_required'
        );
    }
    return normalized;
}

async function connectManualIntegration(req, body, scope) {
    const { authToken } = body;

    const senderId = normalizeManualSenderId(body.senderId);
    const verifiedAuthToken = requireTwilioAuthToken(authToken);
    const db = getAdminDb();
    const enterpriseRouting = await resolveEnterpriseChannelRouting(
        db,
        scope.locationId
    );
    const existing = await getExistingIntegration(db, scope);
    const existingData = existing?.data() || {};
    const integrationRef = existing?.ref || db.collection('channelIntegrations').doc();
    const webhookSecret = generateWebhookSecret();
    const webhookUrl = makeWebhookUrl(req, integrationRef.id, webhookSecret);
    const webhookSetup = {
        ok: true,
        message: 'Webhook URL generated. Paste it into your Twilio WhatsApp Sender with method POST, then send a test WhatsApp message.',
    };

    const integrationData = {
        restaurantId: scope.locationId,
        orgId: scope.orgId,
        locationId: scope.locationId,
        routingMode: 'enterprise',
        enterpriseRouting,
        channel: 'whatsapp',
        provider: 'twilio',
        setupMode: 'manual_webhook',
        senderId,
        senderSid: existingData.senderSid ? FieldValue.delete() : undefined,
        senderStatus: 'manual',
        senderProfileName: '',
        status: 'webhook_manual_required',
        webhookPath: WHATSAPP_WEBHOOK_PATH,
        webhookSecretHash: hashWebhookSecret(webhookSecret),
        accountSid: existingData.accountSid ? FieldValue.delete() : undefined,
        apiKeySid: existingData.apiKeySid ? FieldValue.delete() : undefined,
        encryptedApiKeySecret: existingData.encryptedApiKeySecret ? FieldValue.delete() : undefined,
        encryptedAuthToken: encryptSecret(verifiedAuthToken),
        lastVerificationResult: {
            ok: true,
            message: webhookSetup.message,
            checkedAt: new Date().toISOString(),
        },
        createdAt: existingData.createdAt || FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        disabledAt: null,
    };

    Object.keys(integrationData).forEach((key) => {
        if (integrationData[key] === undefined) delete integrationData[key];
    });

    await integrationRef.set(integrationData, { merge: true });

    const saved = await integrationRef.get();
    return {
        integration: sanitizeIntegration(saved),
        webhookUrl,
        webhookSetup,
    };
}

async function rotateSecret(req, scope) {
    const db = getAdminDb();
    const existing = await getExistingIntegration(db, scope);
    if (!existing) throw httpError(404, 'Twilio WhatsApp integration not found', 'integration_not_found');

    const data = existing.data();
    if (!data.encryptedAuthToken) {
        throw httpError(
            409,
            'Reconnect Twilio with its Account Auth Token before rotating the webhook',
            'twilio_auth_token_required'
        );
    }
    requireTwilioAuthToken(decryptSecret(data.encryptedAuthToken));
    const webhookSecret = generateWebhookSecret();
    const webhookUrl = makeWebhookUrl(req, existing.id, webhookSecret);

    if (data.setupMode === 'manual_webhook' || !data.senderSid || !data.encryptedApiKeySecret || !data.apiKeySid) {
        const webhookSetup = {
            ok: true,
            message: 'Webhook URL regenerated. Paste the new URL into your Twilio WhatsApp Sender with method POST.',
        };
        await existing.ref.update({
            webhookSecretHash: hashWebhookSecret(webhookSecret),
            status: 'webhook_manual_required',
            lastVerificationResult: {
                ok: true,
                message: webhookSetup.message,
                checkedAt: new Date().toISOString(),
            },
            updatedAt: FieldValue.serverTimestamp(),
        });

        const saved = await existing.ref.get();
        return {
            integration: sanitizeIntegration(saved),
            webhookUrl,
            webhookSetup,
        };
    }

    let webhookSetup = { ok: true, message: 'Webhook secret rotated and sender updated' };
    try {
        await configureSenderWebhook({
            accountSid: data.accountSid,
            apiKeySid: data.apiKeySid,
            apiKeySecret: decryptSecret(data.encryptedApiKeySecret),
        }, data.senderSid, webhookUrl);
    } catch {
        webhookSetup = {
            ok: false,
            message: 'Twilio could not update the sender webhook. Configure it manually and retry.',
        };
    }

    await existing.ref.update({
        webhookSecretHash: hashWebhookSecret(webhookSecret),
        status: webhookSetup.ok ? 'active' : 'webhook_manual_required',
        lastVerificationResult: {
            ok: webhookSetup.ok,
            message: webhookSetup.message,
            checkedAt: new Date().toISOString(),
        },
        updatedAt: FieldValue.serverTimestamp(),
    });

    const saved = await existing.ref.get();
    return {
        integration: sanitizeIntegration(saved),
        webhookUrl,
        webhookSetup,
    };
}

async function disableIntegration(scope) {
    const db = getAdminDb();
    const existing = await getExistingIntegration(db, scope);
    if (!existing) throw httpError(404, 'Twilio WhatsApp integration not found', 'integration_not_found');

    await existing.ref.update({
        status: 'disabled',
        disabledAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
    });
    const saved = await existing.ref.get();
    return sanitizeIntegration(saved);
}

export default async function handler(req, res) {
    if (applyOwnerCors(req, res)) return;

    try {
        if (!['GET', 'POST'].includes(req.method)) {
            throw httpError(405, 'Method not allowed', 'method_not_allowed');
        }

        const body = req.method === 'GET' ? {} : await readRequestBody(req);
        const query = getQuery(req);
        const action = body.action || query.get('action') || 'get';
        const locationSelector =
            body.locationId ||
            body.restaurantId ||
            query.get('locationId') ||
            query.get('restaurantId');
        const db = getAdminDb();
        const scope = await authorizeEnterpriseChannelScope(
            req,
            db,
            locationSelector,
            {
                requestedOrgId: body.orgId || query.get('orgId'),
            }
        );

        if (action === 'get') {
            const existing = await getExistingIntegration(db, scope);
            sendJson(res, 200, { ok: true, integration: existing ? sanitizeIntegration(existing) : null });
            return;
        }

        if (action === 'verify') {
            const result = await verifyCredentials(body);
            sendJson(res, 200, { ok: true, result });
            return;
        }

        if (action === 'list_senders') {
            const senders = await listSenders(body);
            sendJson(res, 200, { ok: true, senders });
            return;
        }

        if (action === 'connect' || action === 'save') {
            const result = await connectIntegration(req, body, scope);
            sendJson(res, 200, { ok: true, ...result });
            return;
        }

        if (action === 'connect_manual') {
            const result = await connectManualIntegration(req, body, scope);
            sendJson(res, 200, { ok: true, ...result });
            return;
        }

        if (action === 'rotate_secret') {
            const result = await rotateSecret(req, scope);
            sendJson(res, 200, { ok: true, ...result });
            return;
        }

        if (action === 'disable') {
            const integration = await disableIntegration(scope);
            sendJson(res, 200, { ok: true, integration });
            return;
        }

        throw httpError(400, `Unsupported action: ${action}`, 'unsupported_action');
    } catch (error) {
        handleApiError(res, error);
    }
}

export const __test__ = {
    connectIntegration,
    connectManualIntegration,
    listSenders,
    requireTwilioAuthToken,
    verifyCredentials,
};
