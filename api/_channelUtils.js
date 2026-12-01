export const CHANNEL_LABELS = {
    web: 'Web Agent',
    whatsapp: 'WhatsApp',
    telegram: 'Telegram',
    dashboard: 'Dashboard',
};

export function getSourceLabel(sourceChannel) {
    return CHANNEL_LABELS[sourceChannel] || CHANNEL_LABELS.dashboard;
}

export function normalizePhone(value) {
    return String(value || '').replace(/[^\d+]/g, '');
}

export function normalizeTwilioWhatsAppAddress(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (raw.toLowerCase().startsWith('whatsapp:')) {
        return `whatsapp:${normalizePhone(raw.slice('whatsapp:'.length))}`;
    }
    return `whatsapp:${normalizePhone(raw)}`;
}

export function twilioSenderMatchesIntegration(integration, payload) {
    if (!integration || !payload) return false;
    if (integration.accountSid && payload.AccountSid && integration.accountSid !== payload.AccountSid) {
        return false;
    }
    const expectedSender = normalizeTwilioWhatsAppAddress(integration.senderId);
    const actualSender = normalizeTwilioWhatsAppAddress(payload.To);
    return Boolean(expectedSender && actualSender && expectedSender === actualSender);
}

export function telegramSecretHeaderIsValid(headerValue, expectedSecret) {
    return typeof headerValue === 'string'
        && typeof expectedSecret === 'string'
        && headerValue.length > 0
        && headerValue === expectedSecret;
}

export function buildPublicBaseUrl(req) {
    const configured = process.env.ORDENAI_PUBLIC_URL || 'https://ordenai.cloud';
    return configured.replace(/\/$/, '');
}

export function escapeXml(value) {
    return String(value || '').replace(/[<>&'"]/g, (char) => ({
        '<': '&lt;',
        '>': '&gt;',
        '&': '&amp;',
        "'": '&apos;',
        '"': '&quot;',
    }[char]));
}

export function clampText(value, maxLength = 4000) {
    const text = String(value || '').trim();
    return text.length > maxLength ? `${text.slice(0, maxLength - 1)}...` : text;
}
