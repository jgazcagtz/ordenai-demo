import { readFile } from 'node:fs/promises';

function parseEnv(source) {
    const values = {};
    for (const rawLine of source.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const separator = line.indexOf('=');
        if (separator < 1) continue;
        const name = line.slice(0, separator).trim();
        let value = line.slice(separator + 1).trim();
        if (
            (value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))
        ) value = value.slice(1, -1);
        values[name] = value;
    }
    return values;
}

function argument(name) {
    const prefix = `--${name}=`;
    const item = process.argv.slice(2).find((value) => value.startsWith(prefix));
    return item ? item.slice(prefix.length) : '';
}

const envFile = argument('env-file') || '.env';
const fileValues = await readFile(envFile, 'utf8')
    .then(parseEnv)
    .catch(() => ({}));
const value = (name) => String(process.env[name] || fileValues[name] || '').trim();
const apiKey = value('VITE_FIREBASE_API_KEY');
const authDomain = value('VITE_FIREBASE_AUTH_DOMAIN').toLowerCase();
const projectId = value('VITE_FIREBASE_PROJECT_ID');
const requestedOrigin = argument('origin') ||
    value('ORDENAI_PUBLIC_ORIGIN') ||
    value('ORDENAI_PUBLIC_URL');

if (!apiKey || !authDomain || !projectId) {
    console.error('Firebase Auth readiness FAILED: missing client Firebase configuration.');
    process.exitCode = 1;
} else {
    const failures = [];
    let authorizedDomains = [];
    const configResponse = await fetch(
        `https://www.googleapis.com/identitytoolkit/v3/relyingparty/getProjectConfig?key=${encodeURIComponent(apiKey)}`
    );
    const configBody = await configResponse.json().catch(() => ({}));
    if (!configResponse.ok) {
        failures.push(`project configuration is unavailable (${configBody?.error?.message || configResponse.status})`);
    } else {
        authorizedDomains = Array.isArray(configBody.authorizedDomains)
            ? configBody.authorizedDomains.map((domain) => String(domain).toLowerCase())
            : [];
        if (!authorizedDomains.includes(authDomain)) {
            failures.push('VITE_FIREBASE_AUTH_DOMAIN is not an authorized Firebase Auth domain');
        }
        if (requestedOrigin) {
            let hostname = '';
            try {
                hostname = new URL(requestedOrigin).hostname.toLowerCase();
            } catch {
                failures.push('the requested public origin is not a valid absolute URL');
            }
            if (hostname && !authorizedDomains.includes(hostname)) {
                failures.push(`${hostname} is missing from Firebase Auth authorized domains`);
            }
        }
    }

    const probeEmail = `ordenai-auth-readiness-${Date.now()}@invalid.example`;
    const signInResponse = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
        {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                email: probeEmail,
                password: 'NotARealOrdenAIPassword-2026!',
                returnSecureToken: true,
            }),
        }
    );
    const signInBody = await signInResponse.json().catch(() => ({}));
    const providerResult = String(signInBody?.error?.message || '');
    const expectedInvalidCredential = /EMAIL_NOT_FOUND|INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS/.test(providerResult);
    if (!expectedInvalidCredential) {
        failures.push(
            providerResult === 'OPERATION_NOT_ALLOWED'
                ? 'Email/password sign-in is disabled in Firebase Auth'
                : `Email/password provider probe failed (${providerResult || signInResponse.status})`
        );
    }

    if (failures.length) {
        console.error(`Firebase Auth readiness FAILED for ${projectId}:`);
        failures.forEach((failure) => console.error(`- ${failure}`));
        process.exitCode = 1;
    } else {
        console.log(
            `Firebase Auth readiness OK for ${projectId}: email/password enabled; ` +
            `${authorizedDomains.length} authorized domain(s) checked` +
            (requestedOrigin ? '; public origin authorized.' : '.')
        );
    }
}
