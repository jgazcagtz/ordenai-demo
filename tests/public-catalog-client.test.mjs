import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const firebase = { calls: 0, async getAppCheckToken() { this.calls++; throw new Error('app_check_denied'); } };
globalThis.__publicCatalogFirebase = firebase;
async function loadService(file, firebaseImport) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
        .replace(firebaseImport, 'const getAppCheckToken = () => globalThis.__publicCatalogFirebase.getAppCheckToken(); const auth = {currentUser:null};');
    return import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
}
const service = await loadService('../src/services/publicOrdering.ts', /import \{ getAppCheckToken \} from '.\/firebase';/);
const commerce = await loadService('../src/services/commerce.ts', /import \{ auth, getAppCheckToken \} from '.\/firebase';/);
const catalog = { slug: 'public-shop', revision: 'published-r1', orgId: 'org-1', locationId: 'shop-1', items: [{ id: 'first' }], pagination: { nextCursor: null } };
const response = value => ({ ok: true, async json() { return { ok: true, catalog: structuredClone(value) }; } });
let requests;
test.beforeEach(() => {
    firebase.calls = 0;
    requests = [];
    globalThis.fetch = async (url, options) => { requests.push({ url, options }); return response(catalog); };
});

test('published catalog browsing succeeds when attestation would reject and never requests a token', async () => {
    const result = await service.fetchPublicCatalog(' Public-Shop ', { page: 1 });
    assert.deepEqual(result.items, catalog.items);
    assert.equal(firebase.calls, 0);
    assert.deepEqual(requests, [{ url: '/api/v1/public/locations/public-shop/catalog?page=1', options: undefined }]);
});

test('catalog search and every additional immutable page remain independent of attestation', async () => {
    globalThis.fetch = async (url, options) => {
        requests.push({ url, options });
        return response(requests.length === 1 ? { ...catalog, pagination: { nextCursor: 'next-page' } } : { ...catalog, items: [{ id: 'second' }] });
    };
    const result = await service.fetchPublicCatalog('public-shop', { allPages: true, search: 'rice & beans' });
    assert.deepEqual(result.items.map(item => item.id), ['first', 'second']);
    assert.equal(firebase.calls, 0);
    assert.equal(requests.length, 2);
    const first = new URL(requests[0].url, 'https://example.test');
    const next = new URL(requests[1].url, 'https://example.test');
    assert.equal(first.searchParams.get('search'), 'rice & beans');
    assert.equal(next.searchParams.get('search'), 'rice & beans');
    assert.equal(next.searchParams.get('cursor'), 'next-page');
    assert.equal(next.searchParams.get('pageSize'), '100');
    assert.ok(requests.every(request => request.options === undefined));
});

test('direct public page and search cursor requests do not initialize attestation', async () => {
    await service.fetchPublicCatalog('public-shop', { page: 2, cursor: 'revision-cursor', search: '75000001' });
    const url = new URL(requests[0].url, 'https://example.test');
    assert.equal(url.searchParams.get('page'), '2');
    assert.equal(url.searchParams.get('cursor'), 'revision-cursor');
    assert.equal(url.searchParams.get('search'), '75000001');
    assert.equal(firebase.calls, 0);
});

test('unauthenticated catalog pagination still rejects changed revision or tenant scope', async () => {
    for (const property of ['revision', 'orgId', 'locationId']) {
        let calls = 0;
        globalThis.fetch = async () => response(++calls === 1 ? { ...catalog, pagination: { nextCursor: 'next-page' } } : { ...catalog, [property]: 'changed' });
        await assert.rejects(service.fetchPublicCatalog('public-shop'), /catalog_changed/);
    }
    assert.equal(firebase.calls, 0);
});

test('public catalog errors remain visible instead of silently showing unpublished or stale data', async () => {
    globalThis.fetch = async () => ({ ok: false, async json() { return { error: 'Catalog is not published' }; } });
    await assert.rejects(service.fetchPublicCatalog('public-shop'), /Catalog is not published/);
    assert.equal(firebase.calls, 0);
});

test('orders, reservations, quotes and existing status requests still await attestation and fail before fetch when denied', async () => {
    const context = { orgId: 'org-1', locationId: 'shop-1', catalogSlug: 'public-shop', catalogRevision: 'published-r1' };
    const command = { locale: 'es-MX', items: [], fulfillment: { type: 'pickup' } };
    await assert.rejects(service.createPublicOrder(context, command, 'test-00000001'), /app_check_denied/);
    await assert.rejects(service.createPublicReservation(context, { date: '2026-09-07', time: '12:00', guests: 1, customer: { name: 'Test' } }, 'test-00000002'), /app_check_denied/);
    await assert.rejects(commerce.requestCommerceQuote({ ...context, ...command, source: 'web', idempotencyKey: 'test-00000003' }), /app_check_denied/);
    await assert.rejects(service.fetchPublicOrderStatus('test-order', 'test-reference'), /app_check_denied/);
    assert.equal(firebase.calls, 4);
    assert.deepEqual(requests, []);
});
