import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

// Execute the actual TypeScript service with an isolated API boundary.
const source = await readFile(new URL('../src/services/catalogImport.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
    .replace(/import \{ getCatalogWorkspace, saveCatalogItem \} from '.\/enterpriseApi';/, 'const {getCatalogWorkspace, saveCatalogItem} = globalThis.__catalogImportApi;')
    .replace(/import \{ majorToMinor \} from '..\/utils\/currency';/, 'const majorToMinor = (value) => { if (!Number.isFinite(Number(value)) || Number(value) < 0) throw new Error("invalid_price"); return Math.round(Number(value) * 100); };');
let workspace, writes, failed;
globalThis.__catalogImportApi = {
    async getCatalogWorkspace(input) { return typeof workspace === 'function' ? workspace(input) : workspace; },
    async saveCatalogItem(item) { writes.push(structuredClone(item)); if (failed.has(item.itemId)) throw new Error('connection_lost'); return { item }; },
};
const service = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
const scope = { orgId: 'org-one', locationId: 'shop-one', currency: 'MXN' };
test.beforeEach(() => { workspace = { items: [] }; writes = []; failed = new Set(); });
test('SKU update preserves canonical ID, modifiers, schedule and omitted retail fields', async () => {
    workspace = { items: [{ id: 'existing', name: 'Old name', sku: 'MILK-1', barcode: '75001', brand: 'Brand', packLabel: '1 L', inventoryMode: 'direct', saleUnit: 'each', priceMinor: 2500, categoryId: 'Dairy', modifiers: [{ id: 'cold', name: 'Cold', priceMinor: 100 }], schedule: [{ days: [1], start: '08:00', end: '18:00' }] }] };
    const preview = await service.prepareCatalogImport({ ...scope, items: [{ name: 'Milk', price: '28', sku: 'milk-1' }] });
    assert.deepEqual(preview.errors, []); assert.equal(preview.rows[0].action, 'update');
    const item = preview.rows[0].item; assert.equal(item.itemId, 'existing'); assert.equal(item.priceMinor, 2800);
    assert.equal(item.barcode, '75001'); assert.equal(item.inventoryMode, 'direct'); assert.equal(item.packLabel, '1 L'); assert.deepEqual(item.modifiers, workspace.items[0].modifiers); assert.deepEqual(item.schedule, workspace.items[0].schedule);
});
test('new identities stay stable across interruption and retries skip confirmed rows', async () => {
    const input = { ...scope, items: [{ name: 'Rice', price: 20, sku: 'RICE' }, { name: 'Beans', price: 30, sku: 'BEANS' }] };
    let preview = await service.prepareCatalogImport(input); const ids = preview.rows.map(row => row.item.itemId);
    assert.deepEqual((await service.prepareCatalogImport(input)).rows.map(row => row.item.itemId), ids);
    failed.add(ids[1]); let outcome = await service.applyCatalogImport(preview, rows => { preview = { ...preview, rows }; });
    assert.equal(outcome.success, 1); assert.equal(outcome.failed, 1); failed.clear();
    outcome = await service.applyCatalogImport(preview); assert.equal(outcome.success, 2);
    assert.deepEqual(writes.map(item => item.itemId), [ids[0], ids[1], ids[1]]);
});
test('SKU lookup includes later catalog pages and rejects ambiguous identities', async () => {
    workspace = input => input.cursor ? { items: [{ id: 'page-two', sku: 'P2', name: 'Later item', priceMinor: 100 }] } : { items: [], pagination: { nextCursor: 'second' } };
    let preview = await service.prepareCatalogImport({ ...scope, items: [{ name: 'Later item', price: 2, sku: 'P2' }] });
    assert.equal(preview.rows[0].item.itemId, 'page-two');
    workspace = { items: [{ id: 'a', sku: 'DUP' }, { id: 'b', sku: 'DUP' }] };
    preview = await service.prepareCatalogImport({ ...scope, items: [{ name: 'Duplicate', price: 2, sku: 'DUP' }] });
    assert.equal(preview.rows.length, 0); assert.match(preview.errors[0], /ambiguous/);
});
test('currency mismatch blocks the reviewed import before any mutation', async () => {
    const preview = await service.prepareCatalogImport({ ...scope, items: [{ name: 'Rice', price: 2, currency: 'USD' }] });
    assert.equal(preview.errors.length, 1); await service.applyCatalogImport(preview); assert.deepEqual(writes, []);
});
test('imports without SKU recognize previously created uncategorized products', async () => {
    const input = { ...scope, items: [{ name: 'Rice', price: 20 }] };
    const first = await service.prepareCatalogImport(input);
    workspace = { items: [{ ...first.rows[0].item, id: first.rows[0].item.itemId, brand: 'Preserve me' }] };
    const again = await service.prepareCatalogImport(input);
    assert.equal(again.rows[0].action, 'update'); assert.equal(again.rows[0].item.brand, 'Preserve me');
});
test('reviewed selection excludes updates and permits later selection without replaying saved creates', async () => {
    workspace = { items: [{ id: 'milk', sku: 'MILK', name: 'Milk', priceMinor: 2000 }] };
    let preview = await service.prepareCatalogImport({ ...scope, items: [{ name: 'Milk', sku: 'MILK', price: 25 }, { name: 'Rice', sku: 'RICE', price: 30 }] });
    preview.rows = preview.rows.map(row => ({ ...row, selected: row.action === 'create' }));
    let result = await service.applyCatalogImport(preview, rows => { preview = { ...preview, rows }; });
    assert.equal(result.success, 1); assert.equal(result.failed, 0);
    assert.deepEqual(writes.map(item => item.sku), ['RICE']);
    assert.equal(preview.rows[0].status, 'ready');
    preview.rows[0].selected = true;
    result = await service.applyCatalogImport(preview);
    assert.equal(result.success, 2); assert.deepEqual(writes.map(item => item.sku), ['RICE', 'MILK']);
});
test('deselected failed rows are not retried or reported as attempted failures', async () => {
    let preview = await service.prepareCatalogImport({ ...scope, items: [{ name: 'Rice', sku: 'RICE', price: 30 }] });
    failed.add(preview.rows[0].item.itemId);
    await service.applyCatalogImport(preview, rows => { preview = { ...preview, rows }; });
    preview.rows[0].selected = false;
    const result = await service.applyCatalogImport(preview);
    assert.deepEqual(result, { success: 0, failed: 0, errors: [] });
    assert.equal(writes.length, 1);
});
