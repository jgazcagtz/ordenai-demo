import { getCatalogWorkspace, saveCatalogItem } from './enterpriseApi';
import { majorToMinor } from '../utils/currency';
import type { CatalogWorkspaceItem } from '../types/enterprise';
import type { RetailProductDetails } from '../components/commerce/RetailProductFields';

export const MAX_CANONICAL_CATALOG_IMPORT_ITEMS = 5000;
const IMPORT_BATCH_SIZE = 5;
export interface CatalogImportItem extends Partial<RetailProductDetails> {
    name: string; price: number | string; description?: string; category?: string;
    imageUrl?: string; available?: boolean; currency?: string;
}
export interface CatalogImportResult { success: number; failed: number; errors: string[] }
type Scope = { orgId: string; locationId: string; currency: string };
export interface CatalogImportRow {
    row: number; action: 'create' | 'update'; status: 'ready' | 'saved' | 'failed';
    selected?: boolean;
    previousPriceMinor?: number; error?: string; item: Parameters<typeof saveCatalogItem>[0];
}
export interface CatalogImportPreview { rows: CatalogImportRow[]; errors: string[] }

async function stableId(scope: Scope, identity: string) {
    const bytes = new TextEncoder().encode(JSON.stringify([scope.orgId, identity.toLowerCase()]));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return 'csv-' + Array.from(new Uint8Array(digest)).map(value => value.toString(16).padStart(2, '0')).join('').slice(0, 40);
}
export async function prepareCatalogImport(input: Scope & { items: CatalogImportItem[] }): Promise<CatalogImportPreview> {
    if (!input.orgId || !input.locationId || !input.items.length || input.items.length > MAX_CANONICAL_CATALOG_IMPORT_ITEMS) throw new Error('invalid_import_scope_or_size');
    const existing: CatalogWorkspaceItem[] = [];
    let cursor: string | undefined; const cursors = new Set<string>();
    do {
        const workspace = await getCatalogWorkspace({ orgId: input.orgId, locationId: input.locationId, pageSize: 100, ...(cursor ? { cursor } : {}) });
        existing.push(...workspace.items);
        cursor = (workspace as typeof workspace & { pagination?: { nextCursor?: string | null } }).pagination?.nextCursor || undefined;
        if (cursor && cursors.has(cursor)) throw new Error('invalid_catalog_pagination');
        if (cursor) cursors.add(cursor);
    } while (cursor);
    const rows: CatalogImportRow[] = [], errors: string[] = [], used = new Set<string>();
    for (const [index, source] of input.items.entries()) {
        try {
            const name = source.name.trim(); const priceMinor = majorToMinor(source.price, input.currency);
            if (!name || priceMinor < 0 || (source.currency && source.currency.toUpperCase() !== input.currency.toUpperCase())) throw new Error('invalid_name_price_or_currency');
            const identity = source.sku ? `sku:${source.sku}` : source.barcode ? `barcode:${source.barcode}` : JSON.stringify([name, source.category || 'Uncategorized']);
            const generatedId = await stableId(input, identity);
            const matches = existing.filter(item => source.sku ? item.sku?.toLowerCase() === source.sku.toLowerCase() : source.barcode ? item.barcode === source.barcode : item.id === generatedId || item.name.toLowerCase() === name.toLowerCase() && item.categoryId === (source.category || 'Uncategorized'));
            if (matches.length > 1) throw new Error('ambiguous_identity_use_sku');
            const previous = matches[0];
            const itemId = previous?.id || generatedId;
            if (used.has(itemId)) throw new Error('duplicate_item_in_file'); used.add(itemId);
            const saleUnit = source.saleUnit || previous?.saleUnit || 'each';
            rows.push({ row: index + 2, action: previous ? 'update' : 'create', status: 'ready', previousPriceMinor: previous?.priceMinor, item: {
                orgId: input.orgId, locationId: input.locationId, itemId, name, priceMinor,
                categoryId: source.category ?? previous?.categoryId ?? 'Uncategorized',
                description: source.description ?? previous?.description ?? '', imageUrl: source.imageUrl ?? previous?.imageUrl ?? '',
                available: source.available ?? previous?.available ?? true,
                sku: source.sku ?? previous?.sku ?? '', barcode: source.barcode ?? previous?.barcode ?? '',
                brand: source.brand ?? previous?.brand ?? '', packLabel: source.packLabel ?? previous?.packLabel ?? '',
                saleUnit, quantityScale: saleUnit === 'each' ? 1 : 1000, inventoryMode: source.inventoryMode || previous?.inventoryMode || 'untracked',
                schedule: previous?.schedule || null, modifiers: previous?.modifiers || [],
            } });
        } catch (error) { errors.push('Row ' + (index + 2) + ': ' + (error instanceof Error ? error.message : String(error))); }
    }
    return { rows, errors };
}
export async function applyCatalogImport(preview: CatalogImportPreview, onProgress?: (rows: CatalogImportRow[]) => void): Promise<CatalogImportResult> {
    if (preview.errors.length) return { success: 0, failed: preview.rows.length, errors: preview.errors };
    const rows = preview.rows.map(row => ({ ...row }));
    for (let offset = 0; offset < rows.length; offset += IMPORT_BATCH_SIZE) {
        await Promise.all(rows.slice(offset, offset + IMPORT_BATCH_SIZE).map(async row => {
            if (row.status === 'saved' || row.selected === false) return;
            try { await saveCatalogItem(row.item); row.status = 'saved'; row.error = undefined; }
            catch (error) { row.status = 'failed'; row.error = error instanceof Error ? error.message : String(error); }
        }));
        onProgress?.(rows.map(row => ({ ...row })));
    }
    return { success: rows.filter(row => row.status === 'saved').length, failed: rows.filter(row => row.selected !== false && row.status === 'failed').length,
        errors: rows.filter(row => row.selected !== false && row.error).map(row => 'Row ' + row.row + ': ' + row.error) };
}
export async function importCanonicalCatalogItems(input: Scope & { items: CatalogImportItem[] }): Promise<CatalogImportResult> {
    try { return await applyCatalogImport(await prepareCatalogImport(input)); }
    catch (error) { return { success: 0, failed: input.items.length, errors: [error instanceof Error ? error.message : String(error)] }; }
}
