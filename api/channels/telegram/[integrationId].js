import { getAdminDb } from '../../_firebaseAdmin.js';
import { processChannelMessage } from '../../_channelEngine.js';
import { decryptSecret, verifyWebhookSecret } from '../../_channelSecurity.js';
import { readRequestBody } from '../../_ownerAuth.js';

function getIntegrationId(req) {
    if (req.query?.integrationId) return Array.isArray(req.query.integrationId) ? req.query.integrationId[0] : req.query.integrationId;
    const host = req.headers.host || 'localhost';
    const url = new URL(req.url || '/', `https://${host}`);
    return url.pathname.split('/').filter(Boolean).pop();
}

async function loadIntegration(integrationId) {
    if (!integrationId) return null;
    const snapshot = await getAdminDb().collection('channelIntegrations').doc(integrationId).get();
    return snapshot.exists ? { id: snapshot.id, ...snapshot.data() } : null;
}

async function sendTelegramMessage(botToken, chatId, text) {
    const response = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            chat_id: chatId,
            text,
        }),
    });
    if (!response.ok) {
        const body = await response.text();
        throw new Error(`Telegram sendMessage failed: ${body}`);
    }
}

export default async function handler(req, res) {
    if (req.method !== 'POST') {
        res.status(405).json({ ok: false, error: 'Method not allowed' });
        return;
    }

    try {
        const integrationId = getIntegrationId(req);
        const integration = await loadIntegration(integrationId);
        if (!integration || integration.channel !== 'telegram' || integration.provider !== 'telegram') {
            res.status(404).json({ ok: false, error: 'Integration not found' });
            return;
        }
        if (integration.status === 'disabled') {
            res.status(200).json({ ok: true, disabled: true });
            return;
        }

        const secretHeader = req.headers['x-telegram-bot-api-secret-token'];
        const secretValue = Array.isArray(secretHeader) ? secretHeader[0] : secretHeader;
        if (!verifyWebhookSecret(secretValue, integration.webhookSecretHash)) {
            res.status(403).json({ ok: false, error: 'Invalid Telegram webhook secret' });
            return;
        }

        const update = await readRequestBody(req);
        const message = update.message || update.edited_message;
        const inboundText = String(message?.text || '').trim();
        const chatId = message?.chat?.id;

        if (!message || !chatId || !inboundText) {
            res.status(200).json({ ok: true, ignored: true });
            return;
        }

        const result = await processChannelMessage({
            integration,
            channel: 'telegram',
            externalConversationId: String(chatId),
            text: inboundText,
            customer: {
                telegramUserId: message.from?.id || '',
                username: message.from?.username || '',
                name: [message.from?.first_name, message.from?.last_name].filter(Boolean).join(' '),
            },
            providerMessageId: String(update.update_id || message.message_id || ''),
            providerMetadata: {
                provider: 'telegram',
                updateId: update.update_id || null,
                messageId: message.message_id || null,
                chatId,
            },
        });

        await sendTelegramMessage(decryptSecret(integration.encryptedBotToken), chatId, result.replyText);
        res.status(200).json({ ok: true, duplicate: result.duplicate, orderId: result.orderId || null });
    } catch (error) {
        console.error('Telegram ordering webhook failed:', error);
        res.status(200).json({ ok: true, error: 'processing_failed' });
    }
}
