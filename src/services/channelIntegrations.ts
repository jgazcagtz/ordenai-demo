import { auth } from './firebase';
import type { ChannelIntegration } from '../types';

export interface TwilioCredentials {
    restaurantId: string;
    accountSid: string;
    apiKeySid: string;
    apiKeySecret: string;
    authToken: string;
}

export interface TwilioSender {
    sid: string;
    senderId: string;
    status: string;
    profileName?: string;
    webhookUrl?: string;
    raw?: unknown;
}

export interface TelegramBotInfo {
    id: number;
    is_bot: boolean;
    first_name?: string;
    username?: string;
}

interface ApiEnvelope {
    ok: boolean;
    error?: string;
    code?: string;
    integration?: ChannelIntegration | null;
    senders?: TwilioSender[];
    result?: unknown;
    bot?: TelegramBotInfo;
    webhookUrl?: string;
    webhookSetup?: {
        ok: boolean;
        message: string;
    };
    webhookInfo?: unknown;
}

async function getAuthToken() {
    const currentUser = auth.currentUser;
    if (!currentUser) {
        throw new Error('Please sign in before managing channel integrations.');
    }
    return currentUser.getIdToken();
}

async function postIntegrationApi(path: string, body: Record<string, unknown>): Promise<ApiEnvelope> {
    const token = await getAuthToken();
    const response = await fetch(path, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({ ok: false, error: 'Invalid API response' })) as ApiEnvelope;
    if (!response.ok || !data.ok) {
        throw new Error(data.error || data.code || 'Integration request failed');
    }
    return data;
}

export async function getTwilioIntegration(restaurantId: string) {
    const data = await postIntegrationApi('/api/integrations/twilio', {
        action: 'get',
        restaurantId,
    });
    return data.integration || null;
}

export async function verifyTwilioCredentials(credentials: TwilioCredentials) {
    const data = await postIntegrationApi('/api/integrations/twilio', {
        action: 'verify',
        ...credentials,
    });
    return data.result;
}

export async function listTwilioWhatsAppSenders(credentials: TwilioCredentials) {
    const data = await postIntegrationApi('/api/integrations/twilio', {
        action: 'list_senders',
        ...credentials,
    });
    return data.senders || [];
}

export async function connectTwilioWhatsAppIntegration(
    credentials: TwilioCredentials,
    sender: TwilioSender
) {
    const data = await postIntegrationApi('/api/integrations/twilio', {
        action: 'connect',
        ...credentials,
        senderSid: sender.sid,
        senderId: sender.senderId,
        senderStatus: sender.status,
        senderProfileName: sender.profileName || '',
    });
    return {
        integration: data.integration || null,
        webhookUrl: data.webhookUrl || '',
        webhookSetup: data.webhookSetup || null,
    };
}

export async function connectManualTwilioWhatsAppIntegration(
    restaurantId: string,
    senderId: string,
    authToken: string
) {
    const data = await postIntegrationApi('/api/integrations/twilio', {
        action: 'connect_manual',
        restaurantId,
        senderId,
        authToken,
    });
    return {
        integration: data.integration || null,
        webhookUrl: data.webhookUrl || '',
        webhookSetup: data.webhookSetup || null,
    };
}

export async function rotateTwilioWebhookSecret(restaurantId: string) {
    const data = await postIntegrationApi('/api/integrations/twilio', {
        action: 'rotate_secret',
        restaurantId,
    });
    return {
        integration: data.integration || null,
        webhookUrl: data.webhookUrl || '',
        webhookSetup: data.webhookSetup || null,
    };
}

export async function disableTwilioIntegration(restaurantId: string) {
    const data = await postIntegrationApi('/api/integrations/twilio', {
        action: 'disable',
        restaurantId,
    });
    return data.integration || null;
}

export async function getTelegramOrderingIntegration(restaurantId: string) {
    const data = await postIntegrationApi('/api/integrations/telegram', {
        action: 'get',
        restaurantId,
    });
    return data.integration || null;
}

export async function verifyTelegramOrderingBot(restaurantId: string, botToken: string) {
    const data = await postIntegrationApi('/api/integrations/telegram', {
        action: 'verify',
        restaurantId,
        botToken,
    });
    return data.bot || null;
}

export async function connectTelegramOrderingBot(restaurantId: string, botToken: string) {
    const data = await postIntegrationApi('/api/integrations/telegram', {
        action: 'connect',
        restaurantId,
        botToken,
    });
    return {
        integration: data.integration || null,
        webhookUrl: data.webhookUrl || '',
        webhookSetup: data.webhookSetup || null,
    };
}

export async function getTelegramOrderingWebhookInfo(restaurantId: string) {
    const data = await postIntegrationApi('/api/integrations/telegram', {
        action: 'get_webhook_info',
        restaurantId,
    });
    return data.webhookInfo;
}

export async function disableTelegramOrderingBot(restaurantId: string) {
    const data = await postIntegrationApi('/api/integrations/telegram', {
        action: 'disable',
        restaurantId,
    });
    return data.integration || null;
}
