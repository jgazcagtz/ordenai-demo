import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/services/commerce.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
    .replace(/import \{ auth, getAppCheckToken \} from '.\/firebase';/, 'const {auth,getAppCheckToken} = globalThis.__commerceFirebase;');
const auth = { currentUser: { uid: 'owner-a', async getIdToken() { return 'owner-token'; } } };
globalThis.__commerceFirebase = { auth, async getAppCheckToken() { return 'app-check'; } };
const service = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
let stored;
test.beforeEach(() => {
    stored = new Map();
    globalThis.localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
    auth.currentUser = { uid: 'owner-a', async getIdToken() { return 'owner-token'; } };
});
const command = { orgId: 'org', locationId: 'shop', source: 'dashboard', idempotencyKey: 'stable-key', catalogRevision: 'r1', customer: { name: '', phone: '' }, fulfillment: { type: 'pickup' }, payment: { method: 'cash' }, items: [{ productId: 'rice', quantityScaled: 500, saleUnit: 'kg', modifierIds: ['bag'] }] };
const entry = { id: 'stable-key', createdAt: 1, status: 'review', command };
test('pending drafts keep exact identity and fractional command and isolate user, organization and location', () => {
    service.writeCounterQueue('org', 'shop', [entry]);
    assert.deepEqual(service.readCounterQueue('org', 'shop'), [entry]);
    assert.deepEqual(service.readCounterQueue('org', 'other'), []);
    assert.deepEqual(service.readCounterQueue('other', 'shop'), []);
    auth.currentUser.uid = 'owner-b'; assert.deepEqual(service.readCounterQueue('org', 'shop'), []);
    auth.currentUser = null; assert.throws(() => service.readCounterQueue('org', 'shop'), /auth_required/);
});
test('corrupt, wrong-scope and oversized queues are surfaced without silently losing drafts', () => {
    service.writeCounterQueue('org', 'shop', [entry]); const key = [...stored.keys()][0];
    stored.set(key, '{bad-json'); assert.throws(() => service.readCounterQueue('org', 'shop'));
    stored.set(key, JSON.stringify([{ ...entry, command: { ...command, orgId: 'other' } }])); assert.throws(() => service.readCounterQueue('org', 'shop'), /invalid_offline_queue/);
    assert.throws(() => service.writeCounterQueue('org', 'shop', Array(51).fill(entry)), /offline_queue_full/);
    stored.set(key, JSON.stringify(Array(51).fill(entry))); assert.throws(() => service.readCounterQueue('org', 'shop'), /invalid_offline_queue/);
});
test('quote request preserves complete command and authenticates public and counter endpoints separately', async () => {
    const requests = [];
    globalThis.fetch = async (url, options) => { requests.push({ url, ...options }); return { ok: true, async json() { return { quote: { quoteId: 'q', totalMinor: 1508 } }; } }; };
    await service.requestCommerceQuote(command, true); await service.requestCommerceQuote({ ...command, source: 'web' });
    assert.equal(requests[0].url, '/api/v1/quotes'); assert.equal(requests[0].headers.Authorization, 'Bearer owner-token');
    assert.deepEqual(JSON.parse(requests[0].body), command);
    assert.equal(requests[1].url, '/api/v1/public/quotes'); assert.equal(requests[1].headers['X-Firebase-AppCheck'], 'app-check'); assert.equal(requests[1].headers.Authorization, undefined);
});
test('server price or stock conflict never becomes an accepted quote', async () => {
    globalThis.fetch = async () => ({ ok: false, async json() { return { code: 'catalog_changed' }; } });
    await assert.rejects(service.requestCommerceQuote(command, true), /catalog_changed/);
});

test('offline draft and fresh quote retain the requested business-local date and window', async () => {
    const scheduled = { ...command, fulfillment: { type: 'pickup', requestedDate: '2026-09-06', windowId: 'morning' } };
    service.writeCounterQueue('org', 'shop', [{ ...entry, command: scheduled }]);
    const restored = service.readCounterQueue('org', 'shop')[0];
    assert.deepEqual(restored.command.fulfillment, scheduled.fulfillment);
    globalThis.fetch = async (_url, options) => {
        assert.deepEqual(JSON.parse(options.body).fulfillment, scheduled.fulfillment);
        return { ok: true, async json() { return { quote: { quoteId: 'scheduled-quote', fulfillmentWindow: { timezone: 'America/Mexico_City', date: '2026-09-06' } } }; } };
    };
    const quote = await service.requestCommerceQuote(restored.command, true);
    assert.equal(quote.fulfillmentWindow.timezone, 'America/Mexico_City');
});

test('legacy pending entries lose cached quotes and can only return through fresh individual review', () => {
    service.writeCounterQueue('org', 'shop', [entry]);
    const key = [...stored.keys()][0];
    const cached = { ...entry, status: 'pending', quote: { quoteId: 'old-quote', quoteToken: 'old-token', expiresAt: '2099-01-01T00:00:00Z' } };
    stored.set(key, JSON.stringify([cached]));
    const restored = service.readCounterQueue('org', 'shop')[0];
    assert.equal(restored.status, 'review');
    assert.equal(restored.quote, undefined);
    assert.deepEqual(restored.command, command);
    service.writeCounterQueue('org', 'shop', [cached]);
    assert.equal(JSON.parse(stored.get(key))[0].quote, undefined);
    assert.equal(JSON.parse(stored.get(key))[0].status, 'review');
});
