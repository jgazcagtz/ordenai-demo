import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const TARGETS = new Set(['preview', 'production']);
const BOOLEAN_VALUES = new Set(['true', 'false']);
const AI_PROVIDERS = new Set(['cerebras', 'deepseek']);
const PLACEHOLDER = /(?:^|[_\s-])(your|replace|change|dummy|placeholder|example|test-only)(?:[_\s-]|$)|x{4,}|<{1,2}[^>]+>{1,2}/i;

function staticIssue(name, code, message) {
    return { name, code, message };
}

export function parseArguments(argv) {
    const result = {
        target: '',
        envFile: '',
        json: false,
    };
    for (const argument of argv) {
        if (argument === '--json') {
            result.json = true;
            continue;
        }
        const match = argument.match(/^--(target|env-file)=(.+)$/);
        if (!match) throw new Error('Unsupported command-line argument');
        if (match[1] === 'target') result.target = match[2];
        if (match[1] === 'env-file') result.envFile = match[2];
    }
    if (!TARGETS.has(result.target)) {
        throw new Error('--target must be preview or production');
    }
    return result;
}

function decodeQuotedValue(raw, lineNumber) {
    if (!raw.startsWith('"') && !raw.startsWith("'")) {
        return raw.replace(/\s+#.*$/, '').trim();
    }
    const quote = raw[0];
    if (!raw.endsWith(quote) || raw.length < 2) {
        throw new Error(`Invalid quoted environment value on line ${lineNumber}`);
    }
    const value = raw.slice(1, -1);
    if (quote === "'") return value;
    return value.replace(/\\(n|r|t|\\|")/g, (_, token) => ({
        n: '\n',
        r: '\r',
        t: '\t',
        '\\': '\\',
        '"': '"',
    })[token]);
}

export function parseEnvironmentFile(source) {
    const values = {};
    const seen = new Set();
    const lines = String(source || '').replace(/^\uFEFF/, '').split(/\r?\n/);
    lines.forEach((line, index) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) return;
        const match = trimmed.match(/^(?:export\s+)?([A-Z][A-Z0-9_]*)=(.*)$/);
        if (!match) {
            throw new Error(`Invalid environment assignment on line ${index + 1}`);
        }
        if (seen.has(match[1])) {
            throw new Error(`Duplicate environment variable on line ${index + 1}`);
        }
        seen.add(match[1]);
        values[match[1]] = decodeQuotedValue(match[2].trim(), index + 1);
    });
    return values;
}

function isPlaceholder(value) {
    return PLACEHOLDER.test(String(value || '').trim());
}

function exactOrigin(value) {
    try {
        const url = new URL(value);
        return (
            url.protocol === 'https:' &&
            !url.username &&
            !url.password &&
            url.pathname === '/' &&
            !url.search &&
            !url.hash &&
            url.origin === value.replace(/\/$/, '')
        );
    } catch {
        return false;
    }
}

function validDsn(value) {
    try {
        const url = new URL(value);
        return (
            url.protocol === 'https:' &&
            Boolean(url.username) &&
            Boolean(url.hostname) &&
            /^\/\d+\/?$/.test(url.pathname)
        );
    } catch {
        return false;
    }
}

function strongSecret(value) {
    const normalized = String(value || '');
    return (
        normalized.length >= 32 &&
        new Set(normalized).size >= 12 &&
        !isPlaceholder(normalized)
    );
}

function normalizePrivateKey(value) {
    return String(value || '').replace(/\\n/g, '\n').trim();
}

function validPrivateKey(value) {
    const key = normalizePrivateKey(value);
    return (
        key.startsWith('-----BEGIN PRIVATE KEY-----\n') &&
        key.endsWith('\n-----END PRIVATE KEY-----') &&
        key.length >= 100
    );
}

function validEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || ''));
}

function validHostname(value) {
    try {
        const url = new URL(`https://${value}`);
        return url.hostname === value && !url.port && !url.username && !url.password;
    } catch {
        return false;
    }
}

function sampleRate(value) {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 && number <= 1;
}

export function validateEnvironment(environment, target) {
    if (!TARGETS.has(target)) {
        throw new Error('target must be preview or production');
    }
    const env = environment || {};
    const issues = [];
    const warnings = [];
    const checked = new Set();
    const value = (name, {
        required = true,
        placeholder = true,
    } = {}) => {
        checked.add(name);
        const raw = env[name];
        if (raw === undefined || raw === null || String(raw).trim() === '') {
            if (required) {
                issues.push(staticIssue(
                    name,
                    'missing',
                    'Required environment variable is missing'
                ));
            }
            return '';
        }
        const normalized = String(raw).trim();
        if (placeholder && isPlaceholder(normalized)) {
            issues.push(staticIssue(
                name,
                'placeholder',
                'Placeholder values are not allowed'
            ));
        }
        return normalized;
    };
    const invalid = (name, code, message) => {
        issues.push(staticIssue(name, code, message));
    };

    const clientApiKey = value('VITE_FIREBASE_API_KEY');
    const authDomain = value('VITE_FIREBASE_AUTH_DOMAIN');
    const clientProjectId = value('VITE_FIREBASE_PROJECT_ID');
    const storageBucket = value('VITE_FIREBASE_STORAGE_BUCKET');
    const senderId = value('VITE_FIREBASE_MESSAGING_SENDER_ID');
    const appId = value('VITE_FIREBASE_APP_ID');
    if (clientApiKey && !/^AIza[A-Za-z0-9_-]{20,}$/.test(clientApiKey)) {
        invalid('VITE_FIREBASE_API_KEY', 'invalid_format', 'Firebase API key format is invalid');
    }
    if (authDomain && !validHostname(authDomain)) {
        invalid('VITE_FIREBASE_AUTH_DOMAIN', 'invalid_format', 'Firebase auth domain is invalid');
    }
    if (
        clientProjectId &&
        !/^[a-z][a-z0-9-]{4,29}$/.test(clientProjectId)
    ) {
        invalid('VITE_FIREBASE_PROJECT_ID', 'invalid_format', 'Firebase project ID is invalid');
    }
    if (
        storageBucket &&
        (
            !validHostname(storageBucket) ||
            !/\.(?:appspot\.com|firebasestorage\.app)$/.test(storageBucket)
        )
    ) {
        invalid('VITE_FIREBASE_STORAGE_BUCKET', 'invalid_format', 'Firebase storage bucket is invalid');
    }
    if (senderId && !/^\d{6,20}$/.test(senderId)) {
        invalid('VITE_FIREBASE_MESSAGING_SENDER_ID', 'invalid_format', 'Firebase sender ID is invalid');
    }
    if (appId && !/^1:\d+:(?:web|android|ios):[A-Za-z0-9]+$/.test(appId)) {
        invalid('VITE_FIREBASE_APP_ID', 'invalid_format', 'Firebase application ID is invalid');
    }

    const serviceAccountRaw = value('FIREBASE_SERVICE_ACCOUNT', {
        required: false,
        placeholder: false,
    });
    const splitNames = [
        'FIREBASE_PROJECT_ID',
        'FIREBASE_CLIENT_EMAIL',
        'FIREBASE_PRIVATE_KEY',
    ];
    const splitValues = Object.fromEntries(splitNames.map((name) => [
        name,
        value(name, { required: false, placeholder: name !== 'FIREBASE_PRIVATE_KEY' }),
    ]));
    const splitPresent = splitNames.filter((name) => splitValues[name]);
    if (serviceAccountRaw && splitPresent.length) {
        invalid(
            'FIREBASE_ADMIN_CREDENTIALS',
            'ambiguous',
            'Configure either service-account JSON or split Admin credentials, not both'
        );
    } else if (!serviceAccountRaw && splitPresent.length === 0) {
        invalid(
            'FIREBASE_ADMIN_CREDENTIALS',
            'missing',
            'Firebase Admin credentials are missing'
        );
    } else if (!serviceAccountRaw && splitPresent.length !== splitNames.length) {
        invalid(
            'FIREBASE_ADMIN_CREDENTIALS',
            'incomplete',
            'All split Firebase Admin credentials are required'
        );
    }

    if (serviceAccountRaw) {
        let account;
        try {
            account = JSON.parse(serviceAccountRaw);
        } catch {
            invalid(
                'FIREBASE_SERVICE_ACCOUNT',
                'invalid_json',
                'Firebase service-account JSON is invalid'
            );
        }
        if (account) {
            if (
                account.type !== 'service_account' ||
                !validEmail(account.client_email) ||
                !validPrivateKey(account.private_key) ||
                !/^[a-z][a-z0-9-]{4,29}$/.test(String(account.project_id || ''))
            ) {
                invalid(
                    'FIREBASE_SERVICE_ACCOUNT',
                    'invalid_format',
                    'Firebase service-account fields are invalid'
                );
            } else if (
                clientProjectId &&
                account.project_id !== clientProjectId
            ) {
                invalid(
                    'FIREBASE_SERVICE_ACCOUNT',
                    'project_mismatch',
                    'Firebase client and Admin project IDs must match'
                );
            }
        }
    } else if (splitPresent.length === splitNames.length) {
        if (splitValues.FIREBASE_PROJECT_ID !== clientProjectId) {
            invalid(
                'FIREBASE_PROJECT_ID',
                'project_mismatch',
                'Firebase client and Admin project IDs must match'
            );
        }
        if (
            !validEmail(splitValues.FIREBASE_CLIENT_EMAIL) ||
            !splitValues.FIREBASE_CLIENT_EMAIL.endsWith('.gserviceaccount.com')
        ) {
            invalid('FIREBASE_CLIENT_EMAIL', 'invalid_format', 'Firebase Admin email is invalid');
        }
        if (!validPrivateKey(splitValues.FIREBASE_PRIVATE_KEY)) {
            invalid('FIREBASE_PRIVATE_KEY', 'invalid_format', 'Firebase Admin private key is invalid');
        }
    }

    const credentialsKey = value('ORDENAI_CREDENTIALS_KEY', { placeholder: false });
    const cronSecret = value('CRON_SECRET', { placeholder: false });
    const demoSessionSecret = value('ORDENAI_DEMO_SESSION_SECRET', { placeholder: false });
    if (credentialsKey && !strongSecret(credentialsKey)) {
        invalid('ORDENAI_CREDENTIALS_KEY', 'weak_secret', 'Credential-encryption key is too weak');
    }
    if (cronSecret && !strongSecret(cronSecret)) {
        invalid('CRON_SECRET', 'weak_secret', 'Cron authentication secret is too weak');
    }
    if (demoSessionSecret && !strongSecret(demoSessionSecret)) {
        invalid('ORDENAI_DEMO_SESSION_SECRET', 'weak_secret', 'Demo-session signing secret is too weak');
    }
    if (credentialsKey && cronSecret && credentialsKey === cronSecret) {
        invalid('SECRET_SEPARATION', 'secret_reuse', 'Encryption and cron secrets must be different');
    }

    const publicUrl = value('ORDENAI_PUBLIC_URL');
    const publicOrigin = value('ORDENAI_PUBLIC_ORIGIN');
    if (publicUrl && !exactOrigin(publicUrl)) {
        invalid('ORDENAI_PUBLIC_URL', 'invalid_origin', 'Public URL must be an exact HTTPS origin');
    }
    if (publicOrigin && !exactOrigin(publicOrigin)) {
        invalid('ORDENAI_PUBLIC_ORIGIN', 'invalid_origin', 'Public origin must be an exact HTTPS origin');
    }
    if (target === 'production' && publicUrl && publicOrigin && publicUrl !== publicOrigin) {
        invalid(
            'ORDENAI_PUBLIC_ORIGIN',
            'origin_mismatch',
            'Production public URL and canonical origin must match'
        );
    }
    const allowedOriginsRaw = value('ORDENAI_ALLOWED_ORIGINS');
    const allowedOrigins = allowedOriginsRaw
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);
    if (
        allowedOriginsRaw &&
        (
            allowedOrigins.length === 0 ||
            allowedOrigins.some((origin) => !exactOrigin(origin) || origin.includes('*'))
        )
    ) {
        invalid(
            'ORDENAI_ALLOWED_ORIGINS',
            'invalid_origins',
            'Allowed origins must be comma-separated exact HTTPS origins'
        );
    }
    if (
        publicUrl &&
        exactOrigin(publicUrl) &&
        !allowedOrigins.includes(publicUrl.replace(/\/$/, ''))
    ) {
        invalid(
            'ORDENAI_ALLOWED_ORIGINS',
            'public_origin_missing',
            'Allowed origins must include the deployment public URL'
        );
    }

    const region = value('FIRESTORE_REGION');
    if (region && !/^[a-z][a-z0-9-]{2,30}$/.test(region)) {
        invalid('FIRESTORE_REGION', 'invalid_format', 'Firestore region is invalid');
    }

    const appCheck = value('ORDENAI_REQUIRE_APP_CHECK').toLowerCase();
    const mfa = value('ORDENAI_REQUIRE_PRIVILEGED_MFA').toLowerCase();
    const twilioSignatures = value('REQUIRE_TWILIO_SIGNATURE').toLowerCase();
    const legacyChannelOrders = value(
        'ORDENAI_ALLOW_LEGACY_CHANNEL_ORDERS',
        { required: false }
    ).toLowerCase();
    const automaticActivation = value(
        'ORDENAI_AUTO_ACTIVATION_ENABLED',
        { required: false }
    ).toLowerCase();
    for (const [name, configured] of [
        ['ORDENAI_REQUIRE_APP_CHECK', appCheck],
        ['ORDENAI_REQUIRE_PRIVILEGED_MFA', mfa],
        ['REQUIRE_TWILIO_SIGNATURE', twilioSignatures],
        ['ORDENAI_ALLOW_LEGACY_CHANNEL_ORDERS', legacyChannelOrders],
        ['ORDENAI_AUTO_ACTIVATION_ENABLED', automaticActivation],
    ]) {
        if (configured && !BOOLEAN_VALUES.has(configured)) {
            invalid(name, 'invalid_boolean', 'Security toggle must be true or false');
        }
    }
    if (target === 'production' && appCheck !== 'true') {
        invalid('ORDENAI_REQUIRE_APP_CHECK', 'required_true', 'Production App Check enforcement must be true');
    }
    if (mfa !== 'true') {
        invalid('ORDENAI_REQUIRE_PRIVILEGED_MFA', 'required_true', 'Privileged MFA enforcement must be true');
    }
    if (twilioSignatures !== 'true') {
        invalid('REQUIRE_TWILIO_SIGNATURE', 'required_true', 'Twilio signature enforcement must be true');
    }
    if (target === 'production' && legacyChannelOrders === 'true') {
        invalid(
            'ORDENAI_ALLOW_LEGACY_CHANNEL_ORDERS',
            'legacy_escape_hatch',
            'Legacy non-enterprise channel orders must be disabled in production'
        );
    }
    if (automaticActivation === 'false') {
        warnings.push(staticIssue(
            'ORDENAI_AUTO_ACTIVATION_ENABLED',
            'activation_paused',
            'New workspace activation is paused; existing active organizations remain available'
        ));
    }
    const appCheckSiteKey = value('VITE_FIREBASE_APPCHECK_SITE_KEY', {
        required: appCheck === 'true',
    });
    if (
        appCheckSiteKey &&
        (
            appCheckSiteKey.length < 20 ||
            !/^[A-Za-z0-9_-]+$/.test(appCheckSiteKey)
        )
    ) {
        invalid('VITE_FIREBASE_APPCHECK_SITE_KEY', 'invalid_format', 'App Check site key is invalid');
    }
    if (target === 'preview' && appCheck === 'false') {
        warnings.push(staticIssue(
            'ORDENAI_REQUIRE_APP_CHECK',
            'preview_parity',
            'Preview does not exercise production App Check enforcement'
        ));
    }

    const serverDsn = value('SENTRY_DSN');
    const clientDsn = value('VITE_SENTRY_DSN');
    if (serverDsn && !validDsn(serverDsn)) {
        invalid('SENTRY_DSN', 'invalid_format', 'Server Sentry DSN is invalid');
    }
    if (clientDsn && !validDsn(clientDsn)) {
        invalid('VITE_SENTRY_DSN', 'invalid_format', 'Client Sentry DSN is invalid');
    }
    const serverSampleRate = value('SENTRY_TRACES_SAMPLE_RATE');
    const clientSampleRate = value('VITE_SENTRY_TRACES_SAMPLE_RATE');
    if (serverSampleRate && !sampleRate(serverSampleRate)) {
        invalid('SENTRY_TRACES_SAMPLE_RATE', 'invalid_rate', 'Server trace rate must be between 0 and 1');
    }
    if (clientSampleRate && !sampleRate(clientSampleRate)) {
        invalid('VITE_SENTRY_TRACES_SAMPLE_RATE', 'invalid_rate', 'Client trace rate must be between 0 and 1');
    }
    const appRelease = value('VITE_APP_RELEASE');
    if (appRelease && (appRelease.length > 200 || /\s/.test(appRelease))) {
        invalid('VITE_APP_RELEASE', 'invalid_format', 'Release identifier is invalid');
    }

    const aiProvider = value('ORDENAI_AI_PRIMARY').toLowerCase();
    const aiFallback = value('ORDENAI_AI_FALLBACK').toLowerCase();
    if (aiProvider && !AI_PROVIDERS.has(aiProvider)) {
        invalid('ORDENAI_AI_PRIMARY', 'invalid_provider', 'AI provider selection is invalid');
    }
    if (aiFallback && !BOOLEAN_VALUES.has(aiFallback)) {
        invalid('ORDENAI_AI_FALLBACK', 'invalid_boolean', 'AI fallback must be true or false');
    }
    const cerebrasKey = value('CEREBRAS_API_KEY', {
        required: aiProvider === 'cerebras' || aiFallback === 'true',
        placeholder: false,
    });
    const deepseekKey = value('DEEPSEEK_API_KEY', {
        required: aiProvider === 'deepseek' || aiFallback === 'true',
        placeholder: false,
    });
    for (const [name, configured] of [
        ['CEREBRAS_API_KEY', cerebrasKey],
        ['DEEPSEEK_API_KEY', deepseekKey],
    ]) {
        if (configured && (configured.length < 20 || isPlaceholder(configured))) {
            invalid(name, 'invalid_secret', 'Provider credential is invalid');
        }
    }
    for (const exposedName of [
        'VITE_AI_PROVIDER',
        'VITE_AI_FALLBACK',
        'VITE_CEREBRAS_API_KEY',
        'VITE_DEEPSEEK_API_KEY',
        'VITE_TWILIO_AUTH_TOKEN',
        'VITE_TELEGRAM_BOT_TOKEN',
    ]) {
        if (value(exposedName, { required: false, placeholder: false })) {
            invalid(
                exposedName,
                'public_secret',
                'AI routing and server credentials must never use a VITE-prefixed variable'
            );
        }
    }

    const twilioToken = value('TWILIO_AUTH_TOKEN', {
        required: false,
        placeholder: false,
    });
    if (twilioToken && (twilioToken.length < 20 || isPlaceholder(twilioToken))) {
        invalid('TWILIO_AUTH_TOKEN', 'invalid_secret', 'Twilio fallback credential is invalid');
    }
    const telegramToken = value('TELEGRAM_BOT_TOKEN', {
        required: false,
        placeholder: false,
    });
    if (telegramToken && !/^\d{5,15}:[A-Za-z0-9_-]{20,}$/.test(telegramToken)) {
        invalid('TELEGRAM_BOT_TOKEN', 'invalid_secret', 'Telegram credential format is invalid');
    }
    const whatsappNumber = value('VITE_WHATSAPP_NUMBER', {
        required: false,
    });
    if (whatsappNumber && !/^\d{8,15}$/.test(whatsappNumber)) {
        invalid('VITE_WHATSAPP_NUMBER', 'invalid_format', 'WhatsApp number must contain country-code digits only');
    }

    const vercelEnvironment = value('VERCEL_ENV', { required: false });
    if (vercelEnvironment && vercelEnvironment !== target) {
        invalid('VERCEL_ENV', 'target_mismatch', 'VERCEL_ENV does not match the validation target');
    }

    const secretValues = [
        credentialsKey,
        cronSecret,
        demoSessionSecret,
        cerebrasKey,
        deepseekKey,
        twilioToken,
        telegramToken,
    ].filter(Boolean);
    if (new Set(secretValues).size !== secretValues.length) {
        invalid('SECRET_SEPARATION', 'secret_reuse', 'Security credentials must not reuse the same value');
    }

    const uniqueIssues = [...new Map(
        issues.map((issue) => [`${issue.name}:${issue.code}`, issue])
    ).values()];
    return {
        ok: uniqueIssues.length === 0,
        target,
        checkedVariableCount: checked.size,
        issueCount: uniqueIssues.length,
        warningCount: warnings.length,
        issues: uniqueIssues,
        warnings,
    };
}

export function formatValidationReport(report, { json = false } = {}) {
    if (json) return `${JSON.stringify(report, null, 2)}\n`;
    const lines = [
        `Environment validation ${report.ok ? 'PASSED' : 'FAILED'} for ${report.target}.`,
        `Checked ${report.checkedVariableCount} variable names; ${report.issueCount} issue(s); ${report.warningCount} warning(s).`,
    ];
    for (const issue of report.issues) {
        lines.push(`ERROR ${issue.name} [${issue.code}]: ${issue.message}`);
    }
    for (const warning of report.warnings) {
        lines.push(`WARN ${warning.name} [${warning.code}]: ${warning.message}`);
    }
    return `${lines.join('\n')}\n`;
}

async function loadEnvironment(options) {
    if (!options.envFile) return { ...process.env };
    const source = await readFile(resolve(options.envFile), 'utf8');
    return {
        ...process.env,
        ...parseEnvironmentFile(source),
    };
}

async function main() {
    const options = parseArguments(process.argv.slice(2));
    const report = validateEnvironment(
        await loadEnvironment(options),
        options.target
    );
    const output = formatValidationReport(report, { json: options.json });
    (report.ok ? process.stdout : process.stderr).write(output);
    process.exitCode = report.ok ? 0 : 1;
}

const isMain = process.argv[1] &&
    pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
    main().catch((error) => {
        process.stderr.write(`Environment validation failed: ${error.message}\n`);
        process.exitCode = 1;
    });
}
