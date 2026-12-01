import { useTranslation } from 'react-i18next';

export interface RetailProductDetails {
    sku: string;
    barcode: string;
    brand: string;
    packLabel: string;
    saleUnit: 'each' | 'kg' | 'g' | 'l' | 'ml';
    inventoryMode: 'untracked' | 'direct' | 'recipe';
}

export default function RetailProductFields({ value, onChange }: {
    value: RetailProductDetails; onChange: (next: RetailProductDetails) => void;
}) {
    const { t } = useTranslation();
    const field = 'w-full min-h-11 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] p-3';
    return <fieldset className="grid gap-4 sm:grid-cols-2"><legend className="mb-3 text-lg font-bold">{t('commerce.product_details', 'Product details')}</legend>
        {(['sku', 'barcode', 'brand', 'packLabel'] as const).map(key => <label key={key} className="block">{t(`commerce.${key}`, key)}<input className={field} maxLength={key === 'packLabel' ? 120 : 80} value={value[key]} onChange={event => onChange({ ...value, [key]: event.target.value })}/></label>)}
        <label>{t('commerce.sale_unit', 'Sale unit')}<select className={field} value={value.saleUnit} onChange={event => onChange({ ...value, saleUnit: event.target.value as RetailProductDetails['saleUnit'] })}>{['each', 'kg', 'g', 'l', 'ml'].map(unit => <option key={unit} value={unit}>{unit === 'each' ? t('commerce.each', 'each') : unit}</option>)}</select></label>
        <label>{t('commerce.inventory_mode', 'Stock tracking')}<select className={field} value={value.inventoryMode} onChange={event => onChange({ ...value, inventoryMode: event.target.value as RetailProductDetails['inventoryMode'] })}>{['untracked', 'direct', 'recipe'].map(mode => <option key={mode} value={mode}>{t(`commerce.${mode}`, mode)}</option>)}</select></label>
        <p className="text-sm sm:col-span-2">{t('commerce.unit_price_notice', 'The price applies to one sale unit. Each pack or size with its own stock needs a separate SKU.')}</p>
    </fieldset>;
}
