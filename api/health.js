export default function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        return res.status(405).json({ ok: false, code: 'method_not_allowed' });
    }

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method === 'HEAD') return res.status(204).end();

    return res.status(200).json({
        ok: true,
        service: 'ordenai-web',
        version: process.env.VERCEL_GIT_COMMIT_SHA || 'local',
        time: new Date().toISOString(),
    });
}
