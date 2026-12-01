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
import { buildPublicBaseUrl } from '../_channelUtils.js';
import {
    authorizeEnterpriseChannelScope,
    resolveEnterpriseChannelRouting,
} from '../_channelEnterpriseRouting.js';

function getQuery(req) {
    const host = req.headers.host || 'localhost';
    return new URL(req.url || '/', `https://${host}`).searchParams;
}

async function telegramRequest(botToken, method, payload = undefined) {
    const response = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/${method}`, {
        method: payload ? 'POST' : 'GET',
        headers: payload ? { 'Content-Type': 'application/json' } : undefined,
        body: payload ? JSON.stringify(payload) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) {
        throw httpError(
            response.status || 400,
            data.description || `Telegram ${method} failed`,
            response.status === 401 ? 'telegram_token_invalid' : 'telegram_request_failed'
        );
    }
    return data.result;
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
        botId: data.botId,
        botUsername: data.botUsername,
        botFirstName: data.botFirstName,
        routingMode: data.routingMode || '',
        enterpriseRouting: data.enterpriseRouting || null,
        status: data.status,
        webhookPath: data.webhookPath || '',
        webhookSecretConfigured: Boolean(data.webhookSecretHash),
        lastVerificationResult: data.lastVerificationResult || null,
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
            .where('channel', '==', 'telegram')
            .where('provider', '==', 'telegram')
            .limit(5)
            .get();
        const match = snapshot.docs.find((row) =>
            integrationMatchesScope(row, scope)
        );
        if (match) return match;
    }
    return null;
}

function makeWebhookUrl(req, integrationId) {
    const baseUrl = buildPublicBaseUrl(req);
    return new URL(`/api/channels/telegram/${integrationId}`, baseUrl).toString();
}

async function verifyToken(botToken) {
    if (!botToken) throw httpError(400, 'BotFather token is required', 'telegram_token_required');
    const bot = await telegramRequest(botToken, 'getMe');
    if (!bot?.is_bot) throw httpError(400, 'Token does not belong to a Telegram bot', 'telegram_token_invalid');
    return bot;
}

async function connectIntegration(req, body, scope) {
    const { botToken } = body;

    const db = getAdminDb();
    const enterpriseRouting = await resolveEnterpriseChannelRouting(
        db,
        scope.locationId
    );
    const bot = await verifyToken(botToken);
    const existing = await getExistingIntegration(db, scope);
    const integrationRef = existing?.ref || db.collection('channelIntegrations').doc();
    const webhookSecret = generateWebhookSecret();
    const webhookUrl = makeWebhookUrl(req, integrationRef.id);
    let webhookSetup = { ok: true, message: 'Telegram webhook configured' };
    let status = 'active';

    try {
        await telegramRequest(botToken, 'setWebhook', {
            url: webhookUrl,
            secret_token: webhookSecret,
            allowed_updates: ['message'],
            drop_pending_updates: false,
        });
    } catch (error) {
        webhookSetup = {
            ok: false,
            message: error instanceof Error ? error.message : String(error),
        };
        status = 'webhook_failed';
    }

    await integrationRef.set({
        restaurantId: scope.locationId,
        orgId: scope.orgId,
        locationId: scope.locationId,
        routingMode: 'enterprise',
        enterpriseRouting,
        channel: 'telegram',
        provider: 'telegram',
        encryptedBotToken: encryptSecret(botToken),
        botId: bot.id,
        botUsername: bot.username || '',
        botFirstName: bot.first_name || '',
        webhookPath: `/api/channels/telegram/${integrationRef.id}`,
        webhookSecretHash: hashWebhookSecret(webhookSecret),
        status,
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

async function getWebhookInfo(scope) {
    const db = getAdminDb();
    const existing = await getExistingIntegration(db, scope);
    if (!existing) throw httpError(404, 'Telegram ordering bot is not connected', 'integration_not_found');
    const token = decryptSecret(existing.data().encryptedBotToken);
    return telegramRequest(token, 'getWebhookInfo');
}

async function disableIntegration(scope) {
    const db = getAdminDb();
    const existing = await getExistingIntegration(db, scope);
    if (!existing) throw httpError(404, 'Telegram ordering bot is not connected', 'integration_not_found');
    const token = decryptSecret(existing.data().encryptedBotToken);
    await telegramRequest(token, 'deleteWebhook', { drop_pending_updates: false });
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
            const bot = await verifyToken(body.botToken);
            sendJson(res, 200, { ok: true, bot });
            return;
        }

        if (action === 'connect' || action === 'save') {
            const result = await connectIntegration(req, body, scope);
            sendJson(res, 200, { ok: true, ...result });
            return;
        }

        if (action === 'get_webhook_info') {
            const webhookInfo = await getWebhookInfo(scope);
            sendJson(res, 200, { ok: true, webhookInfo });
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
    verifyToken,
};
