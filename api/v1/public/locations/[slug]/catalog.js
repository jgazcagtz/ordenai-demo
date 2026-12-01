import { loadPublishedCatalogItems, commerceError } from '../../../../_commercePrimitives.js';
import { annotatePublicInventory } from '../../../../_publicInventory.js';
import { sanitizePublicCatalog } from '../../../../_orderCore.js';
import { getAdminDb } from '../../../../_firebaseAdmin.js';
import {
    enforceRateLimit,
    getClientIp,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    sendJson,
} from '../../../../_enterpriseApi.js';
import { resolveOrBootstrapPublicCatalog } from '../../../../_legacyPublicCatalog.js';

function routeSlug(req) {
    if (typeof req.query?.slug === 'string') return req.query.slug;
    const pathname = new URL(req.url || '/', 'https://ordenai.cloud').pathname;
    return decodeURIComponent(pathname.split('/').filter(Boolean).at(-2) || '');
}

export async function readPublicCatalogPage(req, resolved, { db }) {
    const params = new URL(req.url || '/', 'https://ordenai.cloud').searchParams;
    const cursor = String(req.query?.cursor || params.get('cursor') || '');
    const pageSize = Number(req.query?.pageSize || params.get('pageSize') || 100);
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 200) commerceError('invalid_page_size', 'Page size must be an integer from 1 to 200');
    const search = String(req.query?.search || params.get('search') || '').trim().toLocaleLowerCase('en').slice(0, 160);
    const requestedPage = req.query?.page || params.get('page');
    const pageNumber = requestedPage === null || requestedPage === undefined ? 1 : Number(requestedPage);
    if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > (resolved.catalog.pageCount || 1)) commerceError('catalog_page_not_found', 'Catalog page not found', 404);
    let offset = pageNumber - 1;
    if (cursor) {
        let parsed;
        try { parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString()); } catch { commerceError('invalid_cursor', 'Invalid catalog cursor'); }
        if (parsed.revision !== resolved.catalog.revision || parsed.search !== search) commerceError('catalog_revision_changed', 'Refresh the catalog to load more items', 409);
        offset = Number(parsed.offset);
        if (!Number.isSafeInteger(offset) || offset < 0) commerceError('invalid_cursor', 'Invalid catalog cursor');
    }
    let catalog = resolved.publicCatalog;
    if (resolved.catalog.pageCount && !search) {
        const pageIndex = offset;
        const hydrated = await loadPublishedCatalogItems(resolved.catalog, { db, pageIndex });
        catalog = sanitizePublicCatalog(resolved.slug, hydrated);
        catalog.pagination = { totalItems: resolved.catalog.totalItems, pageSize: catalog.items.length, nextCursor: pageIndex + 1 < resolved.catalog.pageCount ? Buffer.from(JSON.stringify({ revision: resolved.catalog.revision, search, offset: pageIndex + 1 })).toString('base64url') : null };
    } else if (search || cursor || params.has('pageSize') || req.query?.pageSize) {
        const hydrated = await loadPublishedCatalogItems(resolved.catalog, { db });
        let matching = hydrated.items || [];
        if (search) matching = matching.filter(item => [item.name, item.sku, item.barcode, item.brand, item.packLabel].some(value => String(value || '').toLocaleLowerCase('en').includes(search)));
        matching = matching.filter(item => item.available !== false);
        catalog = sanitizePublicCatalog(resolved.slug, { ...hydrated, items: matching.slice(offset, offset + pageSize) });
        catalog.pagination = { totalItems: matching.length, pageSize, nextCursor: offset + pageSize < matching.length ? Buffer.from(JSON.stringify({ revision: resolved.catalog.revision, search, offset: offset + pageSize })).toString('base64url') : null };
    }
    catalog = await annotatePublicInventory(catalog, { db });
    return catalog;
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['GET'] });
    if (!prepared.ok) return;

    try {
        const db = getAdminDb();
        await enforceRateLimit({
            db,
            scope: 'public_catalog',
            subject: getClientIp(req),
            limit: 120,
        });

        const resolved = await resolveOrBootstrapPublicCatalog(routeSlug(req), { db });
        const catalog = await readPublicCatalogPage(req, resolved, { db });
        sendJson(res, 200, {
            ok: true,
            catalog,
            requestId: prepared.requestId,
        }, {
            cacheControl: 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
