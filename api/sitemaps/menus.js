import { getAdminDb } from '../_firebaseAdmin.js';
import { organizationAcceptsOrders } from '../_orderCore.js';

const DEFAULT_ORIGIN = 'https://ordenai.cloud';
const PAGE_SIZE = 1000;
const MAX_URLS = 50_000;

async function activeCatalogs(db, documents) {
    const refs = new Map();
    for (const doc of documents) {
        const data = doc.data() || {};
        for (const [collection, id] of [['organizations', data.orgId], ['locations', data.locationId]]) {
            if (/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(id || '')) refs.set(`${collection}/${id}`, db.collection(collection).doc(id));
        }
    }
    const scope = new Map();
    const references = [...refs.values()];
    for (let start = 0; start < references.length; start += 400) {
        for (const snapshot of await db.getAll(...references.slice(start, start + 400))) scope.set(snapshot.ref.path, snapshot);
    }
    return documents.filter(doc => {
        const data = doc.data() || {};
        const organization = scope.get(`organizations/${data.orgId}`);
        const location = scope.get(`locations/${data.locationId}`);
        const details = location?.data();
        return organization?.exists && organizationAcceptsOrders(organization.data()) && location?.exists &&
            details.orgId === data.orgId && details.publishState === 'published' && details.slug === doc.id;
    });
}

function xmlEscape(value) {
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&apos;');
}

function publicOrigin() {
    try {
        const parsed = new URL(process.env.ORDENAI_PUBLIC_ORIGIN || DEFAULT_ORIGIN);
        return parsed.protocol === 'https:' ? parsed.origin : DEFAULT_ORIGIN;
    } catch {
        return DEFAULT_ORIGIN;
    }
}

export default async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.statusCode = 405;
        res.setHeader('Allow', 'GET, HEAD');
        res.end();
        return;
    }

    try {
        const db = getAdminDb();
        const rows = [];
        let scanned = 0;
        let cursor = null;
        while (scanned < MAX_URLS) {
            let query = db.collection('publicCatalogs')
                .where('published', '==', true)
                .orderBy('__name__')
                .select('orgId', 'locationId', 'updatedAt')
                .limit(Math.min(PAGE_SIZE, MAX_URLS - scanned));
            if (cursor) query = query.startAfter(cursor);
            const snapshot = await query.get();
            if (snapshot.empty) break;
            scanned += snapshot.docs.length;
            rows.push(...await activeCatalogs(db, snapshot.docs));
            cursor = snapshot.docs.at(-1);
            if (snapshot.docs.length < PAGE_SIZE) break;
        }

        const origin = publicOrigin();
        const urls = rows.map((doc) => {
            const data = doc.data() || {};
            const updated = data.updatedAt?.toDate?.() || null;
            return `  <url><loc>${xmlEscape(
                `${origin}/menu/${encodeURIComponent(doc.id)}`
            )}</loc>${updated
                ? `<lastmod>${updated.toISOString()}</lastmod>`
                : ''}<changefreq>daily</changefreq><priority>0.8</priority></url>`;
        }).join('\n');
        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>`;
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.setHeader(
            'Cache-Control',
            'public, max-age=0, s-maxage=900, stale-while-revalidate=3600'
        );
        res.end(req.method === 'HEAD' ? '' : xml);
    } catch {
        res.statusCode = 503;
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(req.method === 'HEAD'
            ? ''
            : '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>');
    }
}
