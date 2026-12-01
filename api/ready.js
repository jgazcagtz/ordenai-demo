import { getAdminDb } from './_firebaseAdmin.js';
import { validateEnvironment } from '../scripts/validate-environment.mjs';

const READY_TIMEOUT_MS = 2_500;

async function withTimeout(promise, timeoutMs) {
    let timer;
    try {
        return await Promise.race([
            promise,
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('readiness_timeout')), timeoutMs);
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}

export function runtimeConfigurationStatus(environment = process.env) {
    const target = environment.VERCEL_ENV;
    if (target !== 'production' && target !== 'preview') {
        return {
            required: false,
            ok: true,
            target: 'local',
            issueCount: 0,
            warningCount: 0,
        };
    }
    const report = validateEnvironment(environment, target);
    return {
        required: true,
        ok: report.ok,
        target,
        issueCount: report.issueCount,
        warningCount: report.warningCount,
    };
}

export default async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        return res.status(405).json({ ok: false, code: 'method_not_allowed' });
    }

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
        const configuration = runtimeConfigurationStatus();
        if (!configuration.ok) {
            if (req.method === 'HEAD') return res.status(503).end();
            return res.status(503).json({
                ok: false,
                code: 'configuration_unavailable',
            });
        }
        await withTimeout(getAdminDb().collection('_readiness').limit(1).get(), READY_TIMEOUT_MS);
        if (req.method === 'HEAD') return res.status(204).end();
        return res.status(200).json({ ok: true });
    } catch {
        if (req.method === 'HEAD') return res.status(503).end();
        return res.status(503).json({ ok: false, code: 'service_unavailable' });
    }
}
