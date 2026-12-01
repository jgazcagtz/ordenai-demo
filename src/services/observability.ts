const SENSITIVE_KEY = /(?:authorization|cookie|credential|secret|token|email|phone|address|customer|contact|transcript|payment)/i;
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE = /(?<!\w)(?:\+?\d[\s().-]*){7,15}(?!\w)/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi;
const TRACKING_QUERY = /([?&](?:token|trackingToken|code)=)[^&#\s]+/gi;
const BREADCRUMB_URL_KEYS = ['url', 'href', 'from', 'to'] as const;

type ClientBreadcrumb = {
    category?: string;
    message?: string;
    data?: Record<string, unknown>;
};

function redactString(value: string) {
    return value
        .replace(EMAIL, '[redacted-email]')
        .replace(PHONE, '[redacted-phone]')
        .replace(BEARER, 'Bearer [redacted]')
        .replace(TRACKING_QUERY, '$1[redacted]');
}

export function scrubTelemetry(
    value: unknown,
    key = '',
    depth = 0
): unknown {
    if (SENSITIVE_KEY.test(key)) return '[redacted]';
    if (typeof value === 'string') return redactString(value);
    if (value === null || value === undefined || typeof value !== 'object') {
        return value;
    }
    if (depth >= 5) return '[truncated]';
    if (Array.isArray(value)) {
        return value.slice(0, 50).map((entry) =>
            scrubTelemetry(entry, '', depth + 1)
        );
    }
    return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
            .slice(0, 100)
            .map(([entryKey, entryValue]) => [
                entryKey,
                scrubTelemetry(entryValue, entryKey, depth + 1),
            ])
    );
}

function stripUrlDetails(value: string) {
    return value.split(/[?#]/, 1)[0];
}

export function scrubClientBreadcrumb<T extends ClientBreadcrumb>(
    breadcrumb: T
): T | null {
    if (breadcrumb.category === 'ui.click') return null;

    const scrubbed = scrubTelemetry(breadcrumb) as T;
    if (!scrubbed.data) return scrubbed;

    for (const key of BREADCRUMB_URL_KEYS) {
        const value = scrubbed.data[key];
        if (typeof value === 'string') {
            scrubbed.data[key] = stripUrlDetails(value);
        }
    }
    return scrubbed;
}

let initialized = false;

export async function initializeClientObservability() {
    const dsn = import.meta.env.VITE_SENTRY_DSN?.trim();
    if (!dsn || initialized) return;
    initialized = true;

    const Sentry = await import('@sentry/react');
    Sentry.init({
        dsn,
        environment: import.meta.env.MODE,
        release: import.meta.env.VITE_APP_RELEASE || undefined,
        sendDefaultPii: false,
        tracesSampleRate: Number(
            import.meta.env.VITE_SENTRY_TRACES_SAMPLE_RATE || '0.05'
        ),
        maxBreadcrumbs: 20,
        normalizeDepth: 3,
        beforeBreadcrumb(breadcrumb) {
            return scrubClientBreadcrumb(breadcrumb);
        },
        beforeSend(event) {
            const scrubbed = scrubTelemetry(event) as typeof event;
            delete scrubbed.user;
            if (scrubbed.request) {
                delete scrubbed.request.cookies;
                delete scrubbed.request.data;
                delete scrubbed.request.headers;
                if (scrubbed.request.url) {
                    scrubbed.request.url = scrubbed.request.url.split(/[?#]/, 1)[0];
                }
            }
            return scrubbed;
        },
    });
}

export async function captureClientException(
    error: unknown,
    context?: Record<string, unknown>
) {
    if (!import.meta.env.VITE_SENTRY_DSN) return;
    try {
        await initializeClientObservability();
        const Sentry = await import('@sentry/react');
        Sentry.captureException(error, {
            extra: scrubTelemetry(context || {}) as Record<string, unknown>,
        });
    } catch {
        // Monitoring must never break the user-facing recovery path.
    }
}
