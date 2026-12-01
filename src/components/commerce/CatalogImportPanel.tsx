import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseCatalogCsv } from '../../../shared/catalogCsv.js';
import { prepareCatalogImport, applyCatalogImport, type CatalogImportPreview } from '../../services/catalogImport';
import { formatMinorCurrency } from '../../utils/currency';

export default function CatalogImportPanel({ orgId, locationId, currency }: { orgId: string; locationId: string; currency: string }) {
    const { t, i18n } = useTranslation();
    const [preview, setPreview] = useState<CatalogImportPreview | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [result, setResult] = useState('');
    return <section className="space-y-4 rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-4 text-[color:var(--text-primary)]">
        <h1 className="text-2xl font-bold">{t('commerce.import_catalog', 'Import catalog')}</h1>
        <p>{t('commerce.import_notice', 'CSV: name and price are required. SKU or barcode matches update existing products. Missing columns preserve existing details. Prices use a decimal point. Maximum 5,000 rows.')}</p>
        <label className="block font-semibold">CSV<input type="file" accept=".csv,text/csv" disabled={busy} className="mt-2 block min-h-11 w-full rounded-xl border p-3" onChange={async event => {
            const file = event.target.files?.[0]; if (!file) return;
            setBusy(true); setError(''); setResult(''); setPreview(null);
            try {
                if (file.size > 5 * 1024 * 1024) throw new Error('csv_too_large');
                const parsed = parseCatalogCsv(await file.text());
                if (parsed.errors.length) { setError(t('commerce.import_invalid', 'Correct invalid or duplicate rows before importing.') + ' ' + parsed.errors.map(error => error.match(/Row \d+/)?.[0]).filter(Boolean).join(', ')); return; }
                setPreview(await prepareCatalogImport({ orgId, locationId, currency, items: parsed.items }));
            } catch { setError(t('commerce.import_invalid', 'The file could not be prepared. Check its headers, rows, prices and product identifiers.')); }
            finally { setBusy(false); }
        }}/></label>
        {busy && <p role="status">{t('commerce.loading', 'Loading…')}</p>}
        {error && <p role="alert">{error}</p>}
        {preview && <>
            {preview.errors.length > 0 && <p role="alert">{t('commerce.import_invalid', 'Correct invalid or duplicate rows before importing.')} {preview.errors.map(error => error.match(/Row \d+/)?.[0]).filter(Boolean).join(', ')}</p>}
            <fieldset disabled={busy} className="flex flex-wrap gap-2">
                <legend className="mb-2 font-semibold">{t('commerce.import_choose', 'Choose which changes to apply')}</legend>
                {(['all', 'create', 'update'] as const).map(mode => <button key={mode} type="button" className="min-h-11 rounded-xl border px-3 text-sm" onClick={() => setPreview(current => current ? { ...current, rows: current.rows.map(row => row.status === 'saved' ? row : { ...row, selected: mode === 'all' || row.action === mode }) } : current)}>{t(`commerce.import_select_${mode}`)}</button>)}
            </fieldset>
            <p>{t('commerce.create', 'Create')}: {preview.rows.filter(row => row.action === 'create').length} · {t('commerce.update', 'Update')}: {preview.rows.filter(row => row.action === 'update').length} · {t('commerce.saved', 'Saved')}: {preview.rows.filter(row => row.status === 'saved').length}</p>
            <div className="max-h-96 overflow-auto"><table className="w-full text-start text-sm"><thead><tr><th className="p-2 text-start">{t('commerce.import_include', 'Include')}</th>{['name', 'sku', 'price', 'status'].map(key => <th key={key} className="p-2 text-start">{key === 'price' ? t('products.price') : key === 'status' ? t('commerce.status', 'Status') : t(`commerce.${key}`, key)}</th>)}</tr></thead><tbody>{preview.rows.map(row => <tr key={row.row} className="border-t border-[color:var(--border-color)]"><td className="p-2"><label className="flex min-h-11 min-w-11 items-center justify-center"><input type="checkbox" className="h-5 w-5" aria-label={`${t('commerce.import_include', 'Include')}: ${row.item.name}`} disabled={busy || row.status === 'saved'} checked={row.selected !== false || row.status === 'saved'} onChange={event => setPreview(current => current ? { ...current, rows: current.rows.map(candidate => candidate.row === row.row ? { ...candidate, selected: event.target.checked } : candidate) } : current)} /></label></td><td className="p-2">{row.item.name}</td><td className="p-2">{row.item.sku || row.item.barcode || '—'}</td><td className="p-2">{row.previousPriceMinor !== undefined && <span>{formatMinorCurrency(row.previousPriceMinor, currency, i18n.language)} → </span>}{formatMinorCurrency(row.item.priceMinor, currency, i18n.language)}</td><td className="p-2">{t(`commerce.${row.status === 'ready' ? row.action : row.status}`, row.status)}</td></tr>)}</tbody></table></div>
            <button disabled={busy || preview.errors.length > 0 || preview.rows.every(row => row.status === 'saved' || row.selected === false)} className="min-h-11 rounded-xl bg-[color:var(--accent-color)] px-5 py-3 font-bold text-white disabled:opacity-50" onClick={async () => {
                setBusy(true); setError('');
                try {
                    const outcome = await applyCatalogImport(preview, rows => setPreview(current => current ? { ...current, rows } : current));
                    setResult(`${t('commerce.saved', 'Saved')}: ${outcome.success} · ${t('commerce.failed', 'Failed')}: ${outcome.failed}`);
                } catch { setError(t('commerce.import_retry', 'Some products were not confirmed. Retry the remaining rows; confirmed products will not be duplicated.')); }
                finally { setBusy(false); }
            }}>{t('commerce.apply_import', 'Apply reviewed changes / retry remaining rows')}</button>
            <p className="text-sm">{t('commerce.import_retry', 'The same file can be selected again after interruption. Product IDs remain stable and confirmed rows are not duplicated.')}</p>
        </>}
        {result && <p role="status">{result}</p>}
    </section>;
}
