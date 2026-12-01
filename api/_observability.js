const SENSITIVE_KEY = /(?:authorization|cookie|credential|secret|token|email|phone|address|customer|contact|transcript|payment)/i;
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE = /(?<!\w)(?:\+?\d[\s().-]*){7,15}(?!\w)/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi;
const TRACKING_QUERY = /([?&](?:token|trackingToken|code)=)[^&#\s]+/gi;

function redactString(value) {
    return value
        .replace(EMAIL, '[redacted-email]')
        .replace(PHONE, '[redacted-phone]')
        .replace(BEARER, 'Bearer [redacted]')
        .replace(TRACKING_QUERY, '$1[redacted]');
}

export function scrubTelemetry(value, key = '', depth = 0) {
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
        Object.entries(value)
            .slice(0, 100)
            .map(([entryKey, entryValue]) => [
                entryKey,
                scrubTelemetry(entryValue, entryKey, depth + 1),
            ])
    );
}

let sentryPromise;

async function getSentry() {
    const dsn = String(process.env.SENTRY_DSN || '').trim();
    if (!dsn) return null;
    if (!sentryPromise) {
        sentryPromise = import('@sentry/node').then((Sentry) => {
            Sentry.init({
                dsn,
                environment: process.env.VERCEL_ENV || process.env.NODE_ENV,
                release: process.env.VERCEL_GIT_COMMIT_SHA || undefined,
                sendDefaultPii: false,
                tracesSampleRate: Number(
                    process.env.SENTRY_TRACES_SAMPLE_RATE || '0.05'
                ),
                beforeSend(event) {
                    const scrubbed = scrubTelemetry(event);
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
            return Sentry;
        });
    }
    return sentryPromise;
}

export async function captureServerException(error, context = {}) {
    try {
        const Sentry = await getSentry();
        if (!Sentry) return;
        Sentry.captureException(error, {
            extra: scrubTelemetry(context),
        });
    } catch {
        // Monitoring must remain fail-open for the API response path.
    }
}
