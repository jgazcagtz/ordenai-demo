import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { adjustDirectStock, getCatalogWorkspace, getInventoryWorkspace, EnterpriseApiError, type InventoryWorkspace } from '../../services/enterpriseApi';
import type { CatalogWorkspaceItem } from '../../types/enterprise';
import { formatMinorCurrency, majorToMinor } from '../../utils/currency';
import { Modal } from '../ui/Modal';

type Stock = NonNullable<InventoryWorkspace['directStocks']>[number];
const field = 'min-h-11 w-full rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] p-3';
const button = 'min-h-11 rounded-xl border border-[color:var(--border-color)] px-4 py-2 disabled:opacity-50';
export function DirectStockPanel({ orgId, locationId }: { orgId: string; locationId: string }) {
    const { t, i18n } = useTranslation();
    const c = (key: string, fallback: string) => t(`commerce.${key}`, fallback);
    const [items, setItems] = useState<CatalogWorkspaceItem[]>([]);
    const [stocks, setStocks] = useState<Stock[]>([]);
    const [currency, setCurrency] = useState('MXN');
    const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
    const [search, setSearch] = useState(''); const [visible, setVisible] = useState(40);
    const [selected, setSelected] = useState<CatalogWorkspaceItem | null>(null);
    const [reason, setReason] = useState<'receiving' | 'count' | 'waste'>('receiving');
    const [quantity, setQuantity] = useState(''); const [cost, setCost] = useState(''); const [note, setNote] = useState('');
    const [lotTracking, setLotTracking] = useState(false); const [lotId, setLotId] = useState(''); const [lotLabel, setLotLabel] = useState(''); const [expiresOn, setExpiresOn] = useState('');
    const pending = useRef<{ signature: string; command: Parameters<typeof adjustDirectStock>[0] } | null>(null);
    const generation = useRef(0);
    const load = useCallback(async () => {
        const current = ++generation.current; setBusy(true); setError('');
        try {
            const [catalog, initial] = await Promise.all([getCatalogWorkspace({ orgId, locationId }), getInventoryWorkspace({ orgId, locationId, pageSize: 100 })]);
            const all = [...(initial.directStocks || [])]; let cursor = initial.pagination?.nextCursor; const seen = new Set<string>();
            while (cursor) {
                if (seen.has(cursor)) throw new Error('invalid_inventory_pagination'); seen.add(cursor);
                const next = await getInventoryWorkspace({ orgId, locationId, pageSize: 100, cursor }); all.push(...(next.directStocks || [])); cursor = next.pagination?.nextCursor;
            }
            if (current === generation.current) { setItems(catalog.items.filter(item => item.inventoryMode === 'direct')); setStocks(all); setCurrency(initial.currency); }
        } catch { if (current === generation.current) setError(t('commerce.stock_load_error', 'Stock could not be loaded. Refresh and retry.')); }
        finally { if (current === generation.current) setBusy(false); }
    }, [orgId, locationId, t]);
    useEffect(() => { void load(); return () => { generation.current++; }; }, [load]);
    const stock = selected ? stocks.find(row => row.productId === selected.id) : undefined;
    const tracked = stock?.lotTracking || lotTracking;
    const scale = selected?.quantityScale || 1;
    const filtered = items.filter(item => [item.name, item.sku, item.barcode].some(value => value?.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));
    const open = (item: CatalogWorkspaceItem) => {
        setSelected(item); setQuantity(''); setCost(''); setNote(''); setReason('receiving'); setLotTracking(false); setLotId(''); setLotLabel(''); setExpiresOn(''); pending.current = null; setError(''); setNotice('');
    };
    const save = async (event: React.FormEvent) => {
        event.preventDefault(); if (!selected || busy) return;
        const scaled = Math.round(Number(quantity) * scale);
        if (!Number.isSafeInteger(scaled) || scaled < 0 || (reason !== 'count' && scaled === 0) || Math.abs(scaled / scale - Number(quantity)) > 0.0000001) { setError(c('invalid_quantity', 'Enter a valid quantity.')); return; }
        const signature = JSON.stringify([selected.id, reason, quantity, cost, note, tracked, lotId, lotLabel, expiresOn]);
        if (pending.current?.signature !== signature) {
            const expected = tracked && reason !== 'receiving' ? stock?.lots?.find(lot => lot.id === lotId)?.quantityScaled : stock?.quantityScaled || 0;
            pending.current = { signature, command: {
                orgId, locationId, productId: selected.id, reason, note, idempotencyKey: crypto.randomUUID(),
                ...(reason === 'count' ? { countedQuantityScaled: scaled, expectedQuantityScaled: expected || 0 } : { quantityDeltaScaled: reason === 'waste' ? -scaled : scaled }),
                ...(reason === 'receiving' && cost ? { inventoryValueDeltaMinor: majorToMinor(cost, currency) } : {}),
                ...(tracked ? { lotTracking: true, ...(reason === 'receiving' ? { lot: { id: crypto.randomUUID(), label: lotLabel.trim(), expiresOn } } : { lotId }) } : {}),
            } };
        }
        setBusy(true); setError('');
        try {
            await adjustDirectStock(pending.current.command); pending.current = null; setSelected(null); setNotice(c('stock_saved', 'Stock change recorded.')); await load();
        } catch (err) {
            const message = err instanceof EnterpriseApiError ? err.code || err.message : err instanceof Error ? err.message : '';
            const changed = message.includes('inventory_changed');
            const lotProblem = ['inventory_lot_capacity', 'inventory_lot_tracking_requires_empty_stock', 'inventory_lot_conflict', 'insufficient_lot_inventory'].some(code => message.includes(code));
            if (changed) { pending.current = null; await load(); }
            if (lotProblem) { pending.current = null; await load(); }
            setError(changed ? c('stock_conflict', 'Stock changed during your count. Check the current count and submit again.') : lotProblem ? c('lot_error', 'Check the lot and quantity. Tracking requires an empty starting balance; at most 100 active lots are allowed. Reduce or finish an existing lot before retrying.') : c('stock_error', 'The stock change is not confirmed. Retry the same values to recover it safely.'));
        } finally { setBusy(false); }
    };
    return <section className="space-y-4 rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-4 text-[color:var(--text-primary)]">
        <h2 className="text-xl font-bold">{c('direct_stock', 'Product stock')}</h2><p>{c('stock_notice', 'Manage quantities by product and unit. Set inventory mode to Direct stock in the catalog first.')}</p>
        <label className="block">{c('search', 'Search products or scan a barcode')}<input className={field} value={search} onChange={event => { setSearch(event.target.value); setVisible(40); }}/></label>
        <button className={button} disabled={busy} onClick={() => void load()}>{c('refresh', 'Refresh catalog')}</button>
        {busy && <p role="status">{c('loading', 'Loading…')}</p>}{error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{filtered.slice(0, visible).map(item => {
            const row = stocks.find(value => value.productId === item.id); const itemScale = item.quantityScale || 1;
            return <article key={item.id} className="min-w-0 space-y-2 rounded-xl border border-[color:var(--border-color)] p-3"><h3 className="font-bold break-words">{item.name}</h3><p className="break-all text-sm">{item.sku || item.barcode}</p><p>{c('quantity', 'Quantity')}: {(row?.quantityScaled || 0) / itemScale} {item.saleUnit === 'each' ? c('each', 'each') : item.saleUnit}</p>{row?.availableQuantityScaled !== undefined && <p>{c('available_stock', 'Available stock')}: {row.availableQuantityScaled / itemScale}</p>}<p>{c('stock_value', 'Stock value')}: {formatMinorCurrency(row?.inventoryValueMinor || 0, currency, i18n.language)}</p>{row?.lots?.map(lot => <p className="text-sm" key={lot.id}>{lot.label} · {lot.expiresOn} · {lot.quantityScaled / itemScale}</p>)}<button className={button} disabled={busy} onClick={() => open(item)}>{c('update', 'Update')}</button></article>;
        })}</div>{filtered.length > visible && <button className={button} onClick={() => setVisible(value => value + 40)}>{c('load_more', 'Load more')}</button>}
        <Modal open={!!selected} onClose={() => !busy && setSelected(null)} title={selected?.name} closeOnBackdrop={!busy} closeOnEscape={!busy}>
            <form className="space-y-4" onSubmit={save}>
                <label className="block">{c('stock_action', 'Stock operation')}<select className={field} value={reason} onChange={event => { setReason(event.target.value as typeof reason); pending.current = null; }}>{(['receiving', 'count', 'waste'] as const).map(value => <option key={value} value={value}>{c(value, value)}</option>)}</select></label>
                <label className="block">{c('quantity', 'Quantity')} ({selected?.saleUnit === 'each' ? c('each', 'each') : selected?.saleUnit})<input className={field} required type="number" min={reason === 'count' ? 0 : 1 / scale} step={1 / scale} value={quantity} onChange={event => setQuantity(event.target.value)}/></label>
                {reason === 'receiving' && <label className="block">{c('receipt_cost', 'Total receipt cost')} ({currency})<input className={field} type="number" min="0" step="0.01" value={cost} onChange={event => setCost(event.target.value)}/></label>}
                {!stock?.lotTracking && !stock?.quantityScaled && <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={lotTracking} onChange={event => setLotTracking(event.target.checked)}/>{c('lot_tracking', 'Track lots and expiry dates')}</label>}
                {tracked && (reason === 'receiving' ? <><label className="block">{c('lot_label', 'Lot label')}<input className={field} required maxLength={100} value={lotLabel} onChange={event => setLotLabel(event.target.value)}/></label><label className="block">{c('expires_on', 'Expiry date')}<input className={field} type="date" required value={expiresOn} onChange={event => setExpiresOn(event.target.value)}/></label></> : <label className="block">{c('lot_label', 'Lot label')}<select className={field} required value={lotId} onChange={event => setLotId(event.target.value)}><option value="">—</option>{stock?.lots?.map(lot => <option key={lot.id} value={lot.id}>{lot.label} · {lot.expiresOn} · {lot.quantityScaled / scale}</option>)}</select></label>)}
                <label className="block">{c('notes', 'Notes')}<input className={field} maxLength={500} value={note} onChange={event => setNote(event.target.value)}/></label>
                {error && <p role="alert">{error}</p>}<button type="submit" className={button} disabled={busy}>{c('save', 'Save')}</button>
            </form>
        </Modal>
    </section>;
}
