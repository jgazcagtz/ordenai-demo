import { FieldValue, getAdminDb } from '../_firebaseAdmin.js';
import { processChannelMessage } from '../_channelEngine.js';
import { readRequestBody } from '../_ownerAuth.js';
import { buildPublicBaseUrl, escapeXml, twilioSenderMatchesIntegration } from '../_channelUtils.js';
import {
    decryptSecret,
    verifyTwilioSignature,
    verifyWebhookSecret,
} from '../_channelSecurity.js';

function getQuery(req) {
    const host = req.headers.host || 'localhost';
    return new URL(req.url || '/', `https://${host}`).searchParams;
}

function getSignedRequestUrl(req) {
    return new URL(req.url || '/api/channels/twilio-whatsapp', `${buildPublicBaseUrl(req)}/`).toString();
}

function twilioSignatureRequired() {
    if (process.env.VERCEL_ENV === 'production') return true;
    return process.env.REQUIRE_TWILIO_SIGNATURE === 'true';
}

function sendTwiML(res, message) {
    res.status(200).setHeader('Content-Type', 'text/xml; charset=utf-8');
    res.end(`<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(message)}</Message></Response>`);
}

async function loadIntegration(integrationId) {
    if (!integrationId) return null;
    const snapshot = await getAdminDb().collection('channelIntegrations').doc(integrationId).get();
    return snapshot.exists ? { id: snapshot.id, ref: snapshot.ref, ...snapshot.data() } : null;
}

async function markValidInbound(integration) {
    if (!integration?.ref) return;
    const updates = {
        lastInboundAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
    };
    if (integration.status !== 'active') {
        updates.status = 'active';
        updates.lastVerificationResult = {
            ok: true,
            message: 'First valid Twilio WhatsApp webhook received.',
            checkedAt: new Date().toISOString(),
        };
        integration.status = 'active';
    }
    await integration.ref.update(updates);
}

export default async function handler(req, res) {
    if (req.method !== 'POST') {
        res.status(405).setHeader('Content-Type', 'text/plain').end('Method not allowed');
        return;
    }

    try {
        const query = getQuery(req);
        const integrationId = query.get('integrationId');
        const webhookSecret = query.get('secret');
        const integration = await loadIntegration(integrationId);

        if (!integration || integration.channel !== 'whatsapp' || integration.provider !== 'twilio') {
            sendTwiML(res, 'Este numero de WhatsApp no esta conectado a OrdenAI.');
            return;
        }
        if (integration.status === 'disabled') {
            sendTwiML(res, 'Este canal de pedidos esta desactivado por el restaurante.');
            return;
        }
        if (!verifyWebhookSecret(webhookSecret, integration.webhookSecretHash)) {
            res.status(403).setHeader('Content-Type', 'text/plain').end('Invalid webhook secret');
            return;
        }

        const body = await readRequestBody(req, { maxBytes: 64 * 1024 });
        const encryptedAuthToken = integration.encryptedAuthToken;
        const authToken = encryptedAuthToken
            ? decryptSecret(encryptedAuthToken)
            : '';
        if (authToken) {
            const signature = req.headers['x-twilio-signature'];
            if (!verifyTwilioSignature(signature, authToken, getSignedRequestUrl(req), body)) {
                res.status(403).setHeader('Content-Type', 'text/plain').end('Invalid webhook signature');
                return;
            }
        } else if (twilioSignatureRequired()) {
            res.status(503).setHeader('Content-Type', 'text/plain').end('Webhook signature is not configured');
            return;
        }

        if (!twilioSenderMatchesIntegration(integration, body)) {
            sendTwiML(res, 'Este sender de WhatsApp no esta autorizado para este restaurante.');
            return;
        }

        const inboundText = String(body.Body || '').trim();
        if (!inboundText) {
            sendTwiML(res, 'Por ahora solo puedo procesar mensajes de texto para tomar pedidos.');
            return;
        }

        await markValidInbound(integration);

        const result = await processChannelMessage({
            integration,
            channel: 'whatsapp',
            externalConversationId: String(body.From || 'unknown'),
            text: inboundText,
            customer: {
                phone: body.From || '',
                name: body.ProfileName || '',
            },
            providerMessageId: body.MessageSid || body.SmsMessageSid || '',
            providerMetadata: {
                provider: 'twilio',
                accountSid: body.AccountSid || '',
                from: body.From || '',
                to: body.To || '',
                messageSid: body.MessageSid || body.SmsMessageSid || '',
            },
        });

        sendTwiML(res, result.replyText);
    } catch (error) {
        console.error('Twilio WhatsApp webhook failed:', error);
        sendTwiML(res, 'Tuvimos un problema procesando tu mensaje. Intenta de nuevo en un momento.');
    }
}
