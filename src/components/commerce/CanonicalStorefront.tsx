import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Package, Search, ShoppingBag, MessageCircle, Plus, Trash2, Camera } from 'lucide-react';
import type { ChatbotConfig, OrderItem, Product } from '../../types';
import type { CreateOrderCommand, EnterpriseOrder, PublicCatalog, PublicCatalogItem } from '../../types/enterprise';
import { createDashboardOrder } from '../../services/enterpriseApi';
import { createPublicOrder, fetchPublicCatalog, fetchPublicOrderStatus, makeTrackingReference, parseTrackingReference } from '../../services/publicOrdering';
import { requestCommerceQuote, readCounterQueue, writeCounterQueue, type CommerceQuote, type PendingCounterOrder } from '../../services/commerce';
import { formatMinorCurrency, minorToMajor } from '../../utils/currency';
import { Modal } from '../ui/Modal';
import Chatbot from '../Chatbot';
import { buildCatalogMetadata, catalogOpeningHours } from '../../../shared/catalogSeo.js';
import PublicOrderAmendment from './PublicOrderAmendment';
import FulfillmentSchedule, { FulfillmentWindowSummary } from './FulfillmentSchedule';
import { initialSchedule, restoreSchedule, scheduleCommandFields } from '../../utils/fulfillmentSchedule';
import CameraBarcodeScanner from './CameraBarcodeScanner';

type Item = PublicCatalogItem & { sku?: string; barcode?: string; brand?: string; packLabel?: string; saleUnit?: string; quantityScale?: number; stockAvailability?: string };
type Line = { name?: string; quantityScale?: number; modifierNames?: string[]; productId: string; modifierIds: string[]; quantityScaled: number; saleUnit: string; notes: string };
const isOrderable = (item: Item) => item.available !== false && item.stockAvailability !== 'out_of_stock';
const lineKey = (line: Pick<Line, 'productId' | 'modifierIds' | 'notes'>) => JSON.stringify([line.productId, [...line.modifierIds].sort(), line.notes]);
const field = 'w-full min-h-11 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] p-3 text-[color:var(--text-primary)]';
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[color:var(--border-color)] px-4 py-2 font-semibold disabled:opacity-50';

export default function CanonicalStorefront({ catalog, counter = false, config, onRefresh }: {
    catalog: PublicCatalog; counter?: boolean; config?: ChatbotConfig; onRefresh?: () => void;
}) {
    const { t, i18n } = useTranslation();
    const c = (key: string, fallback: string) => t(`commerce.${key}`, fallback);
    const money = (minor: number) => formatMinorCurrency(minor, catalog.currency, i18n.language);
    const [search, setSearch] = useState('');
    const [scannerOpen, setScannerOpen] = useState(false);
    const [category, setCategory] = useState('');
    const [visible, setVisible] = useState(40);
    const [searchCatalog, setSearchCatalog] = useState<PublicCatalog | null>(null);
    const [searchBusy, setSearchBusy] = useState(false);
    const searchGeneration = useRef(0);
    const [cart, setCart] = useState<Line[]>([]);
    const [selected, setSelected] = useState<Item | null>(null);
    const [options, setOptions] = useState<string[]>([]);
    const [quantity, setQuantity] = useState('1');
    const [itemNotes, setItemNotes] = useState('');
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [address, setAddress] = useState('');
    const [deliveryZoneId, setDeliveryZoneId] = useState('');
    const [fulfillment, setFulfillment] = useState<CreateOrderCommand['fulfillment']['type']>(catalog.fulfillmentMethods[0] || 'pickup');
    const [schedule, setSchedule] = useState(() => initialSchedule(catalog.deliveryPolicy, catalog.fulfillmentMethods[0] || 'pickup', catalog.timezone));
    const [payment, setPayment] = useState('cash');
    const [review, setReview] = useState<{ quote: CommerceQuote; command: CreateOrderCommand } | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [chatOpen, setChatOpen] = useState(false);
    const [receipt, setReceipt] = useState<{ order: EnterpriseOrder; reference: string | null; paymentLink: string | null } | null>(null);
    const [reference, setReference] = useState('');
    const [tracked, setTracked] = useState<EnterpriseOrder | null>(null);
    const [trackedAccess, setTrackedAccess] = useState<{ orderId: string; trackingToken: string } | null>(null);
    const [queue, setQueue] = useState<PendingCounterOrder[]>([]);
    const [pendingOrigin, setPendingOrigin] = useState<PendingCounterOrder | null>(null);
    const requestId = useRef(0);
    const attempt = useRef({ signature: '', key: '' });
    const searchRef = useRef<HTMLInputElement>(null);
    const products = (search.trim() && searchCatalog?.revision === catalog.revision ? searchCatalog.items : catalog.items) as Item[];
    const productMap = new Map(products.map(item => [item.id, item]));
    const available = products.filter(isOrderable);
    const currentProduct = (id: string) => catalog.items.find(item => item.id === id) as Item | undefined || productMap.get(id);
    const selectedIsOrderable = selected ? !!currentProduct(selected.id) && isOrderable(currentProduct(selected.id)!) : false;
    const unavailableLabel = t('products.unavailable', 'Unavailable');
    const filtered = products.filter(item => (!category || item.categoryId === category) &&
        [item.name, item.sku, item.barcode, item.brand, item.packLabel].some(value => value?.toLocaleLowerCase().includes(search.toLocaleLowerCase().trim())));
    const invalidate = () => { requestId.current++; setReview(null); setError(''); setNotice(''); };
    const pendingText = c('pending_notice', 'Saved on this device. Pending sync; no sale, payment or stock change is confirmed.');
    useEffect(() => {
        if (counter) return;
        const generation = ++searchGeneration.current;
        const timer = window.setTimeout(() => {
            if (!search.trim()) { setSearchCatalog(null); setSearchBusy(false); return; }
            setSearchBusy(true);
            void fetchPublicCatalog(catalog.slug, { search: search.trim() }).then(result => {
                if (generation !== searchGeneration.current) return;
                if (result.orgId !== catalog.orgId || result.locationId !== catalog.locationId || result.revision !== catalog.revision) throw new Error('catalog_changed');
                setSearchCatalog(result);
            }).catch(() => { if (generation === searchGeneration.current) setError(t('commerce.catalog_error', 'The catalog could not be loaded.')); })
                .finally(() => { if (generation === searchGeneration.current) setSearchBusy(false); });
        }, 350);
        return () => { window.clearTimeout(timer); searchGeneration.current++; };
    }, [counter, search, catalog.slug, catalog.orgId, catalog.locationId, catalog.revision, t]);
    const loadMore = async () => {
        if (search.trim() && searchCatalog?.pagination?.nextCursor && visible + 40 > searchCatalog.items.length) {
            const generation = searchGeneration.current; setSearchBusy(true);
            try {
                const next = await fetchPublicCatalog(catalog.slug, { search: search.trim(), cursor: searchCatalog.pagination.nextCursor });
                if (generation !== searchGeneration.current) return;
                if (next.revision !== catalog.revision) throw new Error('catalog_changed');
                setSearchCatalog(current => current ? { ...next, items: [...current.items, ...next.items] } : next);
            } catch { setError(t('commerce.catalog_error', 'The catalog could not be loaded.')); }
            finally { setSearchBusy(false); }
        }
        setVisible(value => value + 40);
    };
    useEffect(() => {
        if (!counter) return;
        queueMicrotask(() => {
            try { setQueue(readCounterQueue(catalog.orgId, catalog.locationId)); }
            catch { setError(c('queue_error', 'Pending orders could not be read. Keep this device data and contact support.')); }
        });
    // The component remounts for a different user/location.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [counter, catalog.orgId, catalog.locationId]);
    const persistQueue = (next: PendingCounterOrder[]) => {
        writeCounterQueue(catalog.orgId, catalog.locationId, next); setQueue(next);
    };
    const add = (item: Item, modifierIds: string[] = [], amount = 1, notes = '') => {
        const current = currentProduct(item.id);
        if (!current || !isOrderable(current)) { setError(unavailableLabel); setSelected(null); return; }
        item = current;
        const scale = item.quantityScale || (item.saleUnit && item.saleUnit !== 'each' ? 1000 : 1);
        const scaled = Math.round(amount * scale);
        if (!Number.isSafeInteger(scaled) || scaled <= 0 || Math.abs(scaled / scale - amount) > 0.0000001) {
            setError(c('invalid_quantity', 'Enter a valid quantity.')); return;
        }
        const next = { name: item.name, quantityScale: scale, modifierNames: modifierIds.map(id => item.modifiers?.find(option => option.id === id)?.name || id), productId: item.id, modifierIds: [...modifierIds].sort(), quantityScaled: scaled, saleUnit: item.saleUnit || 'each', notes };
        invalidate();
        setCart(current => {
            const key = lineKey(next);
            return current.some(line => lineKey(line) === key)
                ? current.map(line => lineKey(line) === key ? { ...line, quantityScaled: line.quantityScaled + scaled } : line)
                : [...current, next];
        });
        setSelected(null);
        setNotice(`${item.name}: ${c('added', 'Added to basket')}`);
    };
    const choose = (item: Item) => {
        const current = currentProduct(item.id);
        if (!current || !isOrderable(current)) { setError(unavailableLabel); return; }
        item = current;
        if (item.modifiers?.length || (item.saleUnit && item.saleUnit !== 'each')) {
            setSelected(item); setOptions([]); setQuantity('1'); setItemNotes('');
        } else add(item);
    };
    const command = (): CreateOrderCommand => {
        const details = {
            orgId: catalog.orgId, locationId: catalog.locationId, catalogSlug: catalog.slug,
            catalogRevision: catalog.revision, source: counter ? 'dashboard' as const : 'web' as const,
            locale: i18n.language,
            items: cart.map(line => ({ productId: line.productId, quantityScaled: line.quantityScaled,
                saleUnit: line.saleUnit, modifierIds: line.modifierIds, ...(line.notes ? { notes: line.notes } : {}) })),
            customer: { name: name.trim(), phone: phone.trim(), marketingConsent: false },
            fulfillment: { type: fulfillment, ...scheduleCommandFields(schedule, fulfillment, catalog.deliveryPolicy, catalog.timezone, new Date(), catalog.businessHours), ...(fulfillment === 'delivery' ? { address: address.trim(), ...(deliveryZoneId ? { deliveryZoneId } : {}) } : {}) },
            payment: payment === 'cash' ? { method: 'cash' as const } : { method: 'payment_link' as const, handoffProvider: payment },
        };
        const signature = JSON.stringify(details);
        if (attempt.current.signature !== signature) attempt.current = { signature, key: `${counter ? 'counter' : 'web'}-${crypto.randomUUID()}` };
        return { ...details, idempotencyKey: pendingOrigin?.id || attempt.current.key } as CreateOrderCommand;
    };
    const quoteCart = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!cart.length || !catalog.fulfillmentMethods.includes(fulfillment)) return;
        invalidate(); const generation = requestId.current;
        setBusy(true);
        try {
            const input = command();
            const quote = await requestCommerceQuote(input, counter);
            if (generation === requestId.current) setReview({ quote, command: input });
        } catch (failure) { setError(failure instanceof Error && /fulfillment_(window|time)/.test(failure.message) ? t('schedule.unavailable', 'This time window is no longer available. Choose another date or time and review again.') : c('quote_error', 'Prices or availability could not be verified. Refresh the catalog and review your basket again.')); }
        finally { setBusy(false); }
    };
    const submit = async (input: CreateOrderCommand, quote: CommerceQuote) => {
        const quoted = { ...input, quoteId: quote.quoteId, quoteToken: quote.quoteToken };
        if (counter) {
            const result = await createDashboardOrder(quoted, input.idempotencyKey);
            return { order: result.order, reference: null, paymentLink: null };
        }
        const result = await createPublicOrder({ orgId: input.orgId, locationId: input.locationId, catalogSlug: input.catalogSlug, catalogRevision: input.catalogRevision }, quoted, input.idempotencyKey);
        return { order: result.order, reference: makeTrackingReference(result.orderId, result.trackingToken), paymentLink: result.paymentLink };
    };
    const confirm = async () => {
        if (!review || busy) return;
        setBusy(true); setError('');
        try {
            setReceipt(await submit(review.command, review.quote));
            if (pendingOrigin) {
                try { persistQueue(queue.filter(entry => entry.id !== pendingOrigin.id)); }
                catch { setNotice(c('queue_cleanup', 'The sale is recorded. Pending data could not be cleared; retrying the same draft recovers this sale.')); }
                setPendingOrigin(null);
            }
            setCart([]); setReview(null); setName(''); setPhone(''); setAddress(''); attempt.current = { signature: '', key: '' };
            setSchedule(initialSchedule(catalog.deliveryPolicy, fulfillment, catalog.timezone));
        } catch {
            setReview(null);
            setError(c('order_error', 'The order is not confirmed. Review a fresh quote before retrying; your basket is preserved.'));
        } finally { setBusy(false); }
    };
    const savePending = () => {
        try {
            const input = command();
            // Offline scope is deliberately limited to walk-in, cash, pickup drafts.
            if (!counter || fulfillment !== 'pickup' || payment !== 'cash' || name.trim() || phone.trim()) {
                setError(c('offline_scope', 'Offline drafts support walk-in cash pickup orders only.')); return;
            }
            if (!queue.some(entry => entry.id === input.idempotencyKey)) persistQueue([...queue, {
                id: input.idempotencyKey, createdAt: Date.now(), status: 'review', command: input,
            }]);
            setCart([]); setReview(null); attempt.current = { signature: '', key: '' }; setNotice(pendingText);
            setSchedule(initialSchedule(catalog.deliveryPolicy, fulfillment, catalog.timezone));
        } catch (failure) { setError(failure instanceof Error && /fulfillment_(window|time)/.test(failure.message) ? t('schedule.unavailable', 'This time window is no longer available. Choose another date or time and review again.') : c('queue_error', 'Pending orders could not be saved. Keep the basket and retry.')); }
    };
    const reviewPending = (entry: PendingCounterOrder) => {
        if (cart.length) { setError(c('finish_basket', 'Finish the current basket before opening a pending draft.')); return; }
        invalidate();
        setCart(entry.command.items.map(item => ({ productId: item.productId, modifierIds: item.modifierIds || [], quantityScaled: item.quantityScaled ?? (item.quantity || 1), saleUnit: item.saleUnit || 'each', notes: item.notes || '' })));
        setFulfillment('pickup'); setPayment('cash');
        setSchedule(restoreSchedule(entry.command.fulfillment, catalog.deliveryPolicy, catalog.timezone));
        setPendingOrigin(entry);
        // Keep the pending record until its replacement has actually been confirmed.
        attempt.current = { signature: '', key: entry.id };
        setNotice(c('review_pending', 'Pending drafts need a fresh quote and your confirmation.'));
    };
    const track = async () => {
        const parsed = parseTrackingReference(reference.trim());
        if (!parsed) { setError(c('tracking_error', 'Check the complete private tracking reference.')); return; }
        setBusy(true); setError('');
        try { setTracked(await fetchPublicOrderStatus(parsed.orderId, parsed.trackingToken)); setTrackedAccess(parsed); }
        catch { setError(c('tracking_error', 'The order could not be found. Check the private reference.')); }
        finally { setBusy(false); }
    };
    const totalLines = cart.length;
    const receiptAccess = receipt?.reference ? parseTrackingReference(receipt.reference) : null;
    const hours = catalogOpeningHours(catalog);
    const basketRef = useRef<HTMLHeadingElement>(null);
    return <section className="mx-auto w-full max-w-7xl space-y-5 p-3 text-[color:var(--text-primary)] sm:p-6" dir={i18n.language.startsWith('ar') ? 'rtl' : 'ltr'}>
        <header className="flex flex-wrap items-center justify-between gap-3">
            <div><h1 className="text-2xl font-bold break-words">{counter ? c('counter', 'Counter sale') : catalog.location.name}</h1><p className="text-sm text-[color:var(--text-secondary)]">{catalog.location.address}</p></div>
            {config && <button className={button} onClick={() => setChatOpen(true)}><MessageCircle size={18}/>{c('assistant', 'Ask the assistant')}</button>}
            <button className={button} onClick={() => basketRef.current?.focus()}><ShoppingBag size={18}/>{c('basket', 'Basket')} ({totalLines})</button>
        </header>
        {catalog.location.phone && <a className="inline-flex min-h-11 items-center underline" href={`tel:${catalog.location.phone.replace(/[^+0-9]/g, '')}`}>{catalog.location.phone}</a>}
        {hours.length > 0 && <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm">{hours.map((entry, index) => <div className="flex gap-2" key={`${entry.day}:${index}`}><dt>{entry.label}</dt><dd>{entry.opens}–{entry.closes}</dd></div>)}</dl>}
        {catalog.taxMode === 'exclusive' && <p className="text-sm">{buildCatalogMetadata(catalog, '').priceBeforeTax}</p>}
        {error && <div role="alert" className="rounded-xl border border-red-400 bg-red-500/10 p-3">{error}{onRefresh && <button className={`${button} ms-2`} onClick={onRefresh}>{c('refresh', 'Refresh catalog')}</button>}</div>}
        <p role="status" aria-live="polite" className="text-sm">{notice}</p>
        {counter && queue.length > 0 && <aside className="rounded-xl border border-amber-400 bg-amber-500/10 p-4 space-y-3"><h2 className="font-bold">{c('pending', 'Pending sync')} ({queue.length})</h2><p>{pendingText}</p>{queue.map(entry => <div key={entry.id} className="flex flex-wrap items-center gap-2"><span>{new Date(entry.createdAt).toLocaleString(i18n.language)}</span><button className={button} onClick={() => reviewPending(entry)}>{c('review', 'Review order')}</button></div>)}</aside>}
        {receipt && <aside className="rounded-2xl border border-emerald-500 bg-emerald-500/10 p-4 space-y-3" role="status"><h2 className="font-bold">{c('recorded', 'Order recorded')}</h2><p>#{receipt.order.id} · {money(receipt.order.totalMinor)}</p><FulfillmentWindowSummary window={receipt.order.fulfillmentWindow} requestedAt={receipt.order.fulfillment.requestedAt} timezone={receipt.order.timezone || catalog.timezone} type={receipt.order.fulfillment.type}/>{receipt.order.items.map((line, index) => <p key={index}>{line.name} × {line.quantity} · {money(line.lineTotalMinor)}</p>)}{counter && <a className={button} href={`/owner/retail?orderId=${encodeURIComponent(receipt.order.id)}`}>{c('collect', 'Record payment')}</a>}<p>{c('recorded_notice', 'Your order is recorded. The business will confirm availability and preparation.')}</p>{receipt.reference && <><p>{c('private_reference', 'Private tracking reference')}</p><code className="block break-all text-xs">{receipt.reference}</code><button className={button} onClick={() => { setReference(receipt.reference!); void navigator.clipboard.writeText(receipt.reference!).catch(() => setError(c('copy_error', 'Select and copy the reference manually.'))); }}>{c('copy', 'Copy reference')}</button></>}{receipt.paymentLink && <><p>{c('payment_pending', 'Payment is completed on the provider website and is not confirmed yet.')}</p><a className={button} href={receipt.paymentLink} target="_blank" rel="noopener noreferrer">{c('pay_link', 'Open payment link')}</a></>}</aside>}
        {!counter && receiptAccess && <PublicOrderAmendment key={`receipt:${receiptAccess.orderId}`} {...receiptAccess} onChanged={() => { void fetchPublicOrderStatus(receiptAccess.orderId, receiptAccess.trackingToken).then(order => setReceipt(current => current ? { ...current, order } : current)).catch(() => setError(c('tracking_error', 'The order could not be loaded.'))); }}/>}
        {!counter && tracked && trackedAccess && trackedAccess.orderId !== receiptAccess?.orderId && <PublicOrderAmendment key={`tracked:${trackedAccess.orderId}`} {...trackedAccess} onChanged={() => { void fetchPublicOrderStatus(trackedAccess.orderId, trackedAccess.trackingToken).then(setTracked).catch(() => setError(c('tracking_error', 'The order could not be loaded.'))); }}/>}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,23rem)]">
            <div className="min-w-0 space-y-4">
                <div className="flex flex-wrap items-end gap-2"><label className="min-w-0 flex-1 basis-48"><span className="mb-2 flex items-center gap-2 font-semibold"><Search size={18}/>{c('search', 'Search name, SKU or scan barcode')}</span><input ref={searchRef} className={field} value={search} onChange={event => { setSearch(event.target.value); setVisible(40); }} onKeyDown={event => { if (event.key === 'Enter') { const exact = available.filter(item => item.barcode === search.trim() || item.sku === search.trim()); if (exact.length === 1) { event.preventDefault(); choose(exact[0]); setSearch(''); } } }}/></label><button type="button" data-camera-open className={button} onClick={() => setScannerOpen(true)}><Camera size={18} aria-hidden="true" />{t('scanner.action')}</button></div>
                <label className="block"><span className="sr-only">{c('category', 'Category')}</span><select className={field} value={category} onChange={event => { setCategory(event.target.value); setVisible(40); }}><option value="">{c('all', 'All products')}</option>{[...new Set(products.map(item => item.categoryId).filter(Boolean))].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
                <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-3">{filtered.slice(0, visible).map(item => <article id={`product-${item.id}`} key={item.id} className="min-w-0 rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-4 flex flex-col gap-2">{item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" className="aspect-[4/3] w-full rounded-xl object-cover"/> : <Package className="my-2 text-[color:var(--text-muted)]" size={32}/>}<h2 className="font-bold break-words">{item.name}</h2><p className="text-sm">{[item.brand, item.packLabel].filter(Boolean).join(' · ')}</p><p className="text-sm text-[color:var(--text-secondary)]">{item.description}</p><p className="mt-auto font-semibold">{money(item.priceMinor)}{item.saleUnit && item.saleUnit !== 'each' ? ` / ${item.saleUnit}` : ''}</p><button className={`${button} bg-[color:var(--accent-color)] text-white`} disabled={!isOrderable(item)} onClick={() => choose(item)} aria-label={`${isOrderable(item) ? c('add', 'Add') : unavailableLabel} ${item.name}`}>{isOrderable(item) && <Plus size={18}/>} {isOrderable(item) ? c('add', 'Add') : unavailableLabel}</button></article>)}</div>
                {searchBusy && <p role="status">{c('loading', 'Loading…')}</p>}
                {!filtered.length && !searchBusy && <p>{c('no_products', 'No matching products.')}</p>}
                {(filtered.length > visible || !!searchCatalog?.pagination?.nextCursor) && <button className={button} disabled={searchBusy} onClick={() => void loadMore()}>{c('load_more', 'Load more')}</button>}
            </div>
            <form data-commerce-checkout className="min-w-0 space-y-4 rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-4 self-start" onSubmit={event => void quoteCart(event)}>
                <h2 ref={basketRef} tabIndex={-1} className="text-xl font-bold">{c('basket', 'Basket')}</h2>
                {!cart.length && <p>{c('empty', 'Your basket is empty.')}</p>}
                {cart.map(line => { const item = productMap.get(line.productId); const scale = item?.quantityScale || line.quantityScale || (line.saleUnit === 'each' ? 1 : 1000); return <div key={lineKey(line)} className="space-y-2 border-b border-[color:var(--border-color)] pb-3"><p className="font-semibold">{item?.name || line.name || line.productId}</p><p className="text-sm">{(line.modifierNames || line.modifierIds.map(id => item?.modifiers?.find(modifier => modifier.id === id)?.name || id)).join(', ')} {line.notes}</p><div className="flex items-center gap-2"><label className="min-w-0 flex-1"><span className="sr-only">{c('quantity', 'Quantity')} {item?.name}</span><input className={field} type="number" min={1/scale} step={1/scale} value={line.quantityScaled/scale} onChange={event => { const scaled = Math.round(Number(event.target.value)*scale); if (Number.isSafeInteger(scaled) && scaled > 0) { invalidate(); setCart(current => current.map(row => lineKey(row) === lineKey(line) ? { ...row, quantityScaled: scaled } : row)); } }}/></label><span>{line.saleUnit === 'each' ? c('each', 'each') : line.saleUnit}</span><button type="button" className={button} aria-label={`${c('remove', 'Remove')} ${item?.name}`} onClick={() => { invalidate(); setCart(current => current.filter(row => lineKey(row) !== lineKey(line))); }}><Trash2 size={18}/></button></div></div>; })}
                {cart.length > 0 && <fieldset disabled={busy} className="space-y-3"><p className="text-sm">{c('quote_notice', 'Review current prices, tax and delivery fees before confirming.')}</p><label className="block">{c('fulfillment', 'Receive your order')}<select className={field} value={fulfillment} onChange={event => { invalidate(); const next = event.target.value as typeof fulfillment; setFulfillment(next); setSchedule(initialSchedule(catalog.deliveryPolicy, next, catalog.timezone)); }}>{catalog.fulfillmentMethods.map(value => <option key={value} value={value}>{c(value, value)}</option>)}</select></label><FulfillmentSchedule policy={catalog.deliveryPolicy} type={fulfillment} timezone={catalog.timezone} businessHours={catalog.businessHours} value={schedule} onChange={value => { invalidate(); setSchedule(value); }} fieldClassName={field}/><label className="block">{c('name', 'Name')}{counter ? ` (${c('optional', 'optional')})` : ''}<input className={field} autoComplete="name" maxLength={120} required={!counter} value={name} onChange={event => { invalidate(); setName(event.target.value); }}/></label><label className="block">{c('phone', 'Phone')}{counter && fulfillment !== 'delivery' ? ` (${c('optional', 'optional')})` : ''}<input className={field} type="tel" autoComplete="tel" maxLength={30} required={!counter || fulfillment === 'delivery'} value={phone} onChange={event => { invalidate(); setPhone(event.target.value); }}/></label>{fulfillment === 'delivery' && <label className="block">{c('address', 'Delivery address')}<textarea className={field} required minLength={10} maxLength={500} value={address} onChange={event => { invalidate(); setAddress(event.target.value); }}/></label>}{fulfillment === 'delivery' && !!catalog.deliveryPolicy?.zones?.length && <label className="block">{c('delivery_zone', 'Delivery zone')}<select className={field} required value={deliveryZoneId} onChange={event => { invalidate(); setDeliveryZoneId(event.target.value); }}><option value="">—</option>{catalog.deliveryPolicy.zones.map(zone => <option key={zone.id} value={zone.id}>{zone.name} · {money(zone.feeMinor)}</option>)}</select></label>}<label className="block">{c('payment', 'Payment')}<select className={field} value={payment} onChange={event => { invalidate(); setPayment(event.target.value); }}><option value="cash">{c('cash', 'Cash')}</option>{catalog.paymentHandoffs?.filter(option => option.enabled).map(option => <option key={option.provider} value={option.provider}>{option.label}</option>)}</select></label><button type="submit" className={`${button} w-full bg-[color:var(--accent-color)] text-white`} disabled={busy || !catalog.fulfillmentMethods.length}>{busy ? c('loading', 'Loading…') : c('review', 'Review order')}</button>{counter && <button type="button" className={`${button} w-full`} onClick={savePending}>{c('save_pending', 'Save pending draft on this device')}</button>}</fieldset>}
            </form>
        </div>
        {!counter && <details className="rounded-xl border border-[color:var(--border-color)] p-4"><summary className="min-h-11 cursor-pointer font-semibold">{c('track', 'Track an order')}</summary><label className="block">{c('private_reference', 'Private tracking reference')}<input className={field} value={reference} onChange={event => setReference(event.target.value)}/></label><button className={`${button} mt-3`} disabled={busy} onClick={() => void track()}>{c('track', 'Track an order')}</button>{tracked && <div role="status" className="mt-3 space-y-2"><p>#{tracked.id} · {t(`pages.orders.status_${tracked.status}`, tracked.status)} · {money(tracked.totalMinor)}</p><FulfillmentWindowSummary window={tracked.fulfillmentWindow} requestedAt={tracked.fulfillment.requestedAt} timezone={tracked.timezone || catalog.timezone} type={tracked.fulfillment.type}/></div>}</details>}
        <Modal open={!!selected} onClose={() => setSelected(null)} title={selected?.name} size="sm">{selected && <form className="space-y-4 p-4" onSubmit={event => { event.preventDefault(); add(selected, options, Number(quantity), itemNotes.trim()); }}><p>{money(selected.priceMinor)} / {selected.saleUnit || c('each', 'each')}</p>{selected.modifiers?.filter(option => option.available).map(option => <label key={option.id} className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={options.includes(option.id)} onChange={event => setOptions(current => event.target.checked ? [...current, option.id] : current.filter(id => id !== option.id))}/>{option.name} (+{money(option.priceMinor)})</label>)}<label className="block">{c('quantity', 'Quantity')}<input className={field} type="number" required min={1/(selected.quantityScale || 1)} step={1/(selected.quantityScale || 1)} value={quantity} onChange={event => setQuantity(event.target.value)}/></label><label className="block">{c('notes', 'Notes')}<input className={field} maxLength={300} value={itemNotes} onChange={event => setItemNotes(event.target.value)}/></label>{!selectedIsOrderable && <p role="status">{unavailableLabel}</p>}<button className={`${button} w-full`} type="submit" disabled={!selectedIsOrderable}>{c('add', 'Add')}</button></form>}</Modal>
        <Modal open={!!review} onClose={() => { if (!busy) setReview(null); }} title={c('review', 'Review order')} size="sm" closeOnBackdrop={!busy} closeOnEscape={!busy}>{review && <div className="space-y-4 p-4"><FulfillmentWindowSummary window={review.quote.fulfillmentWindow} requestedAt={review.command.fulfillment.requestedAt} timezone={review.quote.timezone || catalog.timezone} type={review.command.fulfillment.type}/>{review.quote.items.map((line, index) => <div key={index} className="flex justify-between gap-3"><span>{line.name} × {line.quantity}{line.modifiers?.length ? ` (${line.modifiers.map(option => option.name).join(', ')})` : ''}</span><span>{money(line.lineTotalMinor)}</span></div>)}<dl className="grid grid-cols-2 gap-2"><dt>{c('subtotal', 'Subtotal')}</dt><dd className="text-end">{money(review.quote.subtotalMinor)}</dd><dt>{c('tax', 'Tax')}</dt><dd className="text-end">{money(review.quote.taxMinor)}</dd><dt>{c('delivery_fee', 'Delivery fee')}</dt><dd className="text-end">{money(review.quote.deliveryFeeMinor || 0)}</dd><dt className="font-bold">{c('total', 'Total')}</dt><dd className="text-end font-bold">{money(review.quote.totalMinor)}</dd></dl><p className="text-sm">{c('quote_expires', 'Valid until')} {new Date(review.quote.expiresAt).toLocaleTimeString(i18n.language)}</p><button data-commerce-confirm disabled={busy} className={`${button} w-full bg-[color:var(--accent-color)] text-white`} onClick={() => void confirm()}>{busy ? c('loading', 'Loading…') : c('confirm', 'Confirm order')}</button></div>}</Modal>
        <Modal open={chatOpen} onClose={() => setChatOpen(false)} title={c('assistant', 'Ask the assistant')} size="lg">{config && <div className="h-[min(70dvh,650px)]"><Chatbot restaurantId={catalog.locationId} configOverride={config} productsOverride={products.map(item => ({ ...item, category: item.categoryId || '', restaurantId: catalog.locationId, price: minorToMajor(item.priceMinor, catalog.currency) } as Product))} publicOrderContext={{ orgId: catalog.orgId, locationId: catalog.locationId, catalogSlug: catalog.slug, catalogRevision: catalog.revision }} onCheckoutRequested={(items: OrderItem[]) => { items.forEach(line => { const item = productMap.get(line.productId); if (item) add(item, [], line.quantity); }); setChatOpen(false); basketRef.current?.focus(); }}/></div>}</Modal>
        {scannerOpen && <CameraBarcodeScanner onClose={() => setScannerOpen(false)} onResult={value => { setSearch(value); setCategory(''); setVisible(40); window.setTimeout(() => searchRef.current?.focus(), 0); }} />}
    </section>;
}
