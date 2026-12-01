const ALLOWED_ORIGINS = new Set([
    'https://ordenai.cloud',
    'https://www.ordenai.cloud',
    'http://localhost:5173',
    'http://localhost:3000',
]);
const VERCEL_PREVIEW_ORIGIN = /^https:\/\/[a-z0-9-]+\.vercel\.app$/i;

function configuredOrigins() {
    const configured = String(process.env.ORDENAI_ALLOWED_ORIGINS || '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
    return new Set([...ALLOWED_ORIGINS, ...configured]);
}

export function isAllowedPublicOrigin(origin) {
    if (!origin || typeof origin !== 'string') return false;
    return configuredOrigins().has(origin) || VERCEL_PREVIEW_ORIGIN.test(origin);
}

export function applyCors(req, res) {
    const origin = String(req.headers.origin || '');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Cache-Control', 'no-store');

    if (origin && isAllowedPublicOrigin(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
    }

    if (req.method === 'OPTIONS') {
        if (!origin || !isAllowedPublicOrigin(origin)) {
            res.status(403).json({ error: 'Origin not allowed' });
            return false;
        }
        res.status(204).end();
        return false;
    }

    if (origin && !isAllowedPublicOrigin(origin)) {
        res.status(403).json({ error: 'Origin not allowed' });
        return false;
    }

    if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed' });
        return false;
    }

    return true;
}

export function cleanPhone(phone) {
    return String(phone || '').replace(/\D/g, '');
}

export function cleanString(value, maxLength = 200) {
    return String(value || '').trim().slice(0, maxLength);
}
