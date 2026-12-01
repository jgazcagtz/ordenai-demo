import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useOrganization } from '../hooks/useOrganization';
import { retailRequest, type RetailAction, type RetailResult, type RetailRow, type RetailWorkspace } from '../services/retail';
import { currencyInputStep, formatMinorCurrency, majorToMinor } from '../utils/currency';
import { normalizeBusinessProfile } from '../../shared/businessProfiles.js';

const retailLabels = {
    title: 'Cash and payments', servicesTitle: 'Service requests',
    intro: 'Record received payments, reconcile cash, and track customer balances.',
    serviceIntro: 'Track inquiries and quotes. A requested date is not a confirmed appointment.',
    ledger: 'Activity', sessions: 'Cash sessions', accounts: 'Order balances', credit: 'Customer credit', deposits: 'Returnable deposits', services: 'Requests',
    cash_open: 'Open register', cash_close: 'Close register', cash_in: 'Cash in', cash_out: 'Cash out',
    collect: 'Record payment', refund: 'Refund or return', credit_limit: 'Set credit limit', credit_sale: 'Charge to customer credit',
    deposit_in: 'Receive deposit', deposit_return: 'Return deposit', service_create: 'New request', service_update: 'Update request',
    action: 'Operation', amount: 'Amount', tendered: 'Cash received', method: 'Payment method', cash: 'Cash', transfer: 'Bank transfer', card: 'Card terminal',
    reference: 'Bank or terminal reference', confirmed: 'I confirmed this payment or refund in my bank or terminal.',
    order: 'Order', customer: 'Customer', select: 'Select…', note: 'Reason or notes', label: 'Returnable item', deposit: 'Deposit',
    service: 'Service request', contact: 'Customer contact', requestedAt: 'Requested date and time', status: 'Status',
    new: 'New', quoted: 'Quoted', in_progress: 'In progress', ready: 'Ready', completed: 'Completed', cancelled: 'Cancelled',
    submit: 'Save operation', saving: 'Saving…', saved: 'Operation recorded', retry: 'Retry the same operation',
    expected: 'Expected cash', closed: 'No open register', open: 'Open', closed_session: 'Closed', balance: 'Outstanding', limit: 'Credit limit',
    paid: 'Collected', refunded: 'Money refunded', change: 'Change due', empty: 'No records yet.',
    more: 'Load more', refresh: 'Refresh', export: 'Export visible records', customers: 'Manage customers',
    restock: 'Return sellable stock', waste: 'Do not restock returned goods', returnQty: 'Quantity to return',
    review: 'Review the amount and selected order before saving. Transfer and card entries record a payment you verified externally.',
    closeHelp: 'Enter the cash you counted. The difference is recorded with this session.',
    scopeChanged: 'The business location changed. Review the operation before submitting again.',
    error: 'The operation could not be completed. Refresh the records and review the details.',
    recorded: 'Recorded', counted: 'Counted cash', difference: 'Difference', stockUnit: 'Sale unit',
};

export default function RetailOperationsPage() {
    const [searchParams] = useSearchParams();
    const initialOrderId = searchParams.get('orderId') || '';
    const { t, i18n } = useTranslation();
    const { activeOrganization, activeLocation, role } = useOrganization();
    const orgId = activeOrganization?.id || ''; const locationId = activeLocation?.id || '';
    const currency = activeLocation?.currency || 'MXN';
    const serviceMode = normalizeBusinessProfile(activeLocation || {}, activeOrganization || {}).businessType === 'services';
    const manager = ['org_owner', 'org_admin', 'location_manager'].includes(role || '');
    const tr = (key: keyof typeof retailLabels) => t(`retail.${key}`, { defaultValue: retailLabels[key] });
    const [view, setView] = useState(serviceMode ? 'services' : 'ledger');
    const [workspace, setWorkspace] = useState<RetailWorkspace>({ rows: [], nextCursor: null, session: null });
    const [orders, setOrders] = useState<RetailRow[]>([]); const [customers, setCustomers] = useState<RetailRow[]>([]);
    const [action, setAction] = useState<RetailAction>(serviceMode ? 'service_create' : 'collect');
    const [form, setForm] = useState<Record<string, string>>({ method: 'cash' });
    const [confirmed, setConfirmed] = useState(false); const [restock, setRestock] = useState(false);
    const [returnQuantities, setReturnQuantities] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [receipt, setReceipt] = useState<RetailResult | null>(null);
    const pending = useRef<{ scope: string; command: Record<string, unknown> } | null>(null);
    const scopeKey = `${orgId}:${locationId}`; const currentScope = useRef(scopeKey); currentScope.current = scopeKey;
    const format = (value = 0, code = currency) => formatMinorCurrency(value, code, i18n.language);
    const refresh = useCallback(async (cursor = '') => {
        if (!orgId || !locationId) return;
        const key = `${orgId}:${locationId}`;
        try {
            const data = await retailRequest<RetailWorkspace>({ orgId, locationId }, { view, ...(cursor ? { cursor } : {}) });
            if (currentScope.current !== key) return;
            setWorkspace(old => ({ ...data, rows: cursor ? [...old.rows, ...data.rows] : data.rows })); setError('');
        } catch (err) { if (currentScope.current === key) setError(err instanceof Error ? err.message : 'retail_request_failed'); }
    }, [orgId, locationId, view]);
    useEffect(() => { void refresh(); }, [refresh]);
    useEffect(() => {
        setView(serviceMode ? 'services' : 'ledger'); setAction(serviceMode ? 'service_create' : 'collect');
        setForm({ method: 'cash', orderId: initialOrderId }); setReceipt(null); setError(''); setConfirmed(false); setRestock(false);
        setWorkspace({ rows: [], nextCursor: null, session: null }); setCustomers([]); setOrders([]); pending.current = null;
        if (!orgId || !locationId || serviceMode || role === 'analyst') return;
        let cancelled = false;
        void Promise.all([
            retailRequest<RetailWorkspace>({ orgId, locationId }, { view: 'orders', limit: '100' }),
            retailRequest<RetailWorkspace>({ orgId, locationId }, { view: 'customers', limit: '100' }),
        ]).then(([recent, people]) => { if (!cancelled) { setOrders(recent.rows); setCustomers(people.rows); } })
            .catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : 'retail_request_failed'); });
        return () => { cancelled = true; };
    }, [orgId, locationId, serviceMode, initialOrderId, role]);
    const edit = (key: string, value: string) => { setForm(old => ({ ...old, [key]: value })); pending.current = null; setReceipt(null); };
    const selectedOrder = orders.find(order => order.id === form.orderId);
    const returnMap = new Map<string, NonNullable<RetailRow['items']>[number]>();
    for (const item of selectedOrder?.items || []) {
        const prior = returnMap.get(item.productId);
        returnMap.set(item.productId, { ...item, quantity: (prior?.quantity || 0) + item.quantity,
            quantityScaled: (prior?.quantityScaled || 0) + (item.quantityScaled || item.quantity * (item.quantityScale || 1)) });
    }
    const returnProducts = [...returnMap.values()];
    const selectedService = workspace.rows.find(row => row.id === form.serviceRequestId);
    const save = async (retry = false) => {
        if (busy || !orgId || !locationId) return;
        const key = scopeKey;
        setBusy(true); setError(''); setReceipt(null);
        try {
            let command: Record<string, unknown>;
            if (retry && pending.current?.scope === key) command = pending.current.command;
            else {
                command = { ...form, action, currency, confirmed, idempotencyKey: crypto.randomUUID() };
                if (!['credit_sale', 'service_create'].includes(action)) command.amountMinor = majorToMinor(form.amount || '0', currency);
                delete command.amount;
                if (action === 'collect' && form.method === 'cash') command.tenderedMinor = majorToMinor(form.tendered || form.amount || '0', currency);
                if (action === 'service_update') { command.expectedVersion = selectedService?.version; command.quoteMinor = form.amount ? majorToMinor(form.amount, currency) : null; }
                if (form.requestedAt) command.requestedAt = new Date(form.requestedAt).toISOString();
                if (action === 'refund' && selectedOrder) {
                    command.returnDisposition = restock ? 'restock' : 'waste';
                    command.items = returnProducts.filter(item => Number(returnQuantities[item.productId]) > 0).map(item => {
                        const scale = item.quantityScale || (item.saleUnit && item.saleUnit !== 'each' ? 1000 : 1);
                        const value = returnQuantities[item.productId];
                        if (!(scale === 1 ? /^\d+$/ : /^\d+(?:\.\d{1,3})?$/).test(value)) throw new Error('invalid_return');
                        const [whole, fraction = ''] = value.split('.');
                        return { productId: item.productId, quantityScaled: Number(whole) * scale + (scale === 1 ? 0 : Number(fraction.padEnd(3, '0'))) };
                    });
                }
                pending.current = { scope: key, command };
            }
            const result = await retailRequest<RetailResult>({ orgId, locationId }, command, true);
            if (currentScope.current !== key) return;
            pending.current = null; setReceipt(result); setForm({ method: 'cash' }); setConfirmed(false); setReturnQuantities({}); setRestock(false);
            await refresh();
        } catch (err) { if (currentScope.current === key) setError(err instanceof Error ? err.message : 'retail_request_failed'); }
        finally { setBusy(false); }
    };
    const input = (name: string, label: keyof typeof retailLabels, type = 'text', required = true) => <label className="grid gap-1 text-sm" key={name}>
        <span>{tr(label)}</span><input className="rounded-xl border border-gray-300 bg-transparent p-3 dark:border-gray-600" name={name} type={type} required={required}
            value={form[name] || ''} onChange={event => edit(name, event.target.value)} {...(type === 'number' ? { min: 0, step: currencyInputStep(currency), inputMode: 'decimal' as const } : {})} />
    </label>;
    const select = (name: string, label: keyof typeof retailLabels, options: Array<{ id: string; label: string }>) => <label className="grid gap-1 text-sm">
        <span>{tr(label)}</span><select required className="rounded-xl border border-gray-300 bg-white p-3 text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-white" value={form[name] || ''} onChange={event => edit(name, event.target.value)}>
            <option value="">{tr('select')}</option>{options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select></label>;
    const actions: RetailAction[] = serviceMode ? ['service_create', 'service_update'] : ['collect', 'cash_open', 'cash_close', 'cash_in', ...(manager ? ['cash_out', 'refund', 'credit_limit'] as RetailAction[] : []), 'credit_sale', 'deposit_in', 'deposit_return'];
    const tabs = serviceMode ? ['services'] : ['ledger', 'sessions', 'accounts', 'credit', 'deposits'];
    const paymentAction = action === 'collect' || action === 'refund';
    const needsCustomer = ['credit_limit', 'credit_sale', 'deposit_in'].includes(action);
    const exportRows = () => {
        const fields = ['id', 'createdAt', 'action', 'currency', 'amountMinor', 'orderId', 'customerId', 'method', 'reference', 'cashDeltaMinor', 'expectedMinor', 'countedMinor', 'differenceMinor', 'balanceMinor'];
        const cell = (value: unknown) => `"${String(value ?? '').replace(/^[=+@-]/, "'$&").replaceAll('"', '""')}"`;
        const csv = [fields.join(','), ...workspace.rows.map(row => fields.map(field => cell((row as unknown as Record<string, unknown>)[field])).join(','))].join('\r\n');
        const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
        const link = document.createElement('a'); link.href = url; link.download = `ordenai-${view}-${new Date().toISOString().slice(0, 10)}.csv`; link.click(); URL.revokeObjectURL(url);
    };
    return <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <header><h1 className="text-2xl font-bold">{tr(serviceMode ? 'servicesTitle' : 'title')}</h1><p className="mt-2 text-gray-500 dark:text-gray-400">{tr(serviceMode ? 'serviceIntro' : 'intro')}</p></header>
        {!serviceMode && <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 p-4 dark:border-gray-700"><p>{workspace.session ? `${tr('expected')}: ${format(workspace.session.expectedMinor, workspace.session.currency)}` : tr('closed')}</p>{manager && <Link className="underline" to="/owner/customers">{tr('customers')}</Link>}</div>}
        {error && <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-red-700"><p>{t(`retail.errors.${error}`, { defaultValue: tr('error') })}</p>{pending.current && <button className="mt-2 underline" disabled={busy} onClick={() => void save(true)}>{tr('retry')}</button>}</div>}
        {receipt && <div role="status" className="rounded-xl border border-green-300 bg-green-50 p-4 text-green-700"><p>{tr('saved')} · {receipt.operationId.slice(0, 12)}</p><p>{tr(receipt.event.action || action)}: {format(receipt.event.amountMinor, receipt.event.currency)}</p>{receipt.event.changeMinor != null && <p>{tr('change')}: {format(receipt.event.changeMinor, receipt.event.currency)}</p>}{receipt.orderAccount && <p>{tr('balance')}: {format(receipt.orderAccount.balanceMinor, receipt.orderAccount.currency)}</p>}</div>}
        {role !== 'analyst' && <form className="space-y-4 rounded-2xl border border-gray-200 p-4 dark:border-gray-700" onSubmit={event => { event.preventDefault(); void save(); }}>
            <label className="grid gap-1 text-sm"><span>{tr('action')}</span><select className="rounded-xl border border-gray-300 bg-white p-3 text-gray-900 dark:bg-gray-900 dark:text-white" value={action} onChange={event => { setAction(event.target.value as RetailAction); setForm({ method: 'cash' }); setConfirmed(false); pending.current = null; if (event.target.value === 'service_update') setView('services'); if (event.target.value === 'deposit_return') setView('deposits'); }}>
                {actions.map(value => <option key={value} value={value}>{tr(value)}</option>)}</select></label>
            <div className="grid gap-4 sm:grid-cols-2">
                {(paymentAction || action === 'credit_sale') && <>{input('orderId', 'order')}<select aria-label={tr('order')} className="rounded-xl border border-gray-300 bg-white p-3 text-gray-900 dark:bg-gray-900 dark:text-white" value={orders.some(order => order.id === form.orderId) ? form.orderId : ''} onChange={event => edit('orderId', event.target.value)}><option value="">{tr('select')}</option>{orders.map(order => <option key={order.id} value={order.id}>{order.customerName || order.id.slice(0, 10)} · {format(order.totalMinor, order.currency)} · {order.status}</option>)}</select></>}
                {needsCustomer && select('customerId', 'customer', customers.map(customer => ({ id: customer.id, label: `${customer.name} · ${customer.phone}` })))}
                {action === 'deposit_return' && select('depositId', 'deposit', workspace.rows.filter(row => (row.heldMinor || 0) > (row.returnedMinor || 0)).map(row => ({ id: row.id, label: `${row.label} · ${format((row.heldMinor || 0) - (row.returnedMinor || 0), row.currency)}` })))}
                {action === 'deposit_in' && input('label', 'label')}
                {action === 'service_create' && <>{input('title', 'service')}{input('contact', 'contact')}{input('requestedAt', 'requestedAt', 'datetime-local', false)}</>}
                {action === 'service_update' && <>{select('serviceRequestId', 'service', workspace.rows.filter(row => !['completed', 'cancelled'].includes(row.status || '')).map(row => ({ id: row.id, label: `${row.title} · ${row.contact}` })))}{select('status', 'status', ['new', 'quoted', 'in_progress', 'ready', 'completed', 'cancelled'].map(status => ({ id: status, label: tr(status as keyof typeof retailLabels) })))}</>}
                {!['credit_sale', 'service_create'].includes(action) && input('amount', action === 'cash_close' ? 'counted' : 'amount', 'number', action !== 'service_update')}
                {paymentAction && select('method', 'method', ['cash', 'transfer', 'card'].map(method => ({ id: method, label: tr(method as keyof typeof retailLabels) })))}
                {action === 'collect' && form.method === 'cash' && input('tendered', 'tendered', 'number', false)}
                {paymentAction && form.method !== 'cash' && input('reference', 'reference')}
                {input('note', 'note', 'text', ['refund', 'cash_in', 'cash_out'].includes(action))}
            </div>
            {paymentAction && form.method !== 'cash' && <label className="flex items-start gap-3"><input type="checkbox" required checked={confirmed} onChange={event => { setConfirmed(event.target.checked); pending.current = null; }} /><span>{tr('confirmed')}</span></label>}
            {action === 'refund' && selectedOrder && <fieldset className="space-y-3"><label className="flex gap-3"><input type="checkbox" checked={restock} onChange={event => { setRestock(event.target.checked); pending.current = null; }} /><span>{tr(restock ? 'restock' : 'waste')}</span></label>{returnProducts.map(item => <label className="grid gap-1 text-sm" key={item.productId}><span>{item.name} · {tr('returnQty')} ({item.saleUnit || 'each'})</span><input type="number" min="0" max={item.quantity} step={item.saleUnit && item.saleUnit !== 'each' ? '0.001' : '1'} className="rounded-xl border p-3 dark:bg-gray-900" value={returnQuantities[item.productId] || ''} onChange={event => { setReturnQuantities(old => ({ ...old, [item.productId]: event.target.value })); pending.current = null; }} /></label>)}</fieldset>}
            <p className="text-sm text-gray-500 dark:text-gray-400">{tr(action === 'cash_close' ? 'closeHelp' : serviceMode ? 'serviceIntro' : 'review')}</p>
            <button disabled={busy} className="rounded-xl bg-blue-600 px-5 py-3 font-semibold text-white disabled:opacity-50">{tr(busy ? 'saving' : 'submit')}</button>
        </form>}
        <section className="space-y-4"><div className="flex flex-wrap gap-2">{tabs.map(tab => <button key={tab} onClick={() => setView(tab)} aria-pressed={view === tab} className={`rounded-xl border px-3 py-2 ${view === tab ? 'bg-blue-600 text-white' : 'border-gray-300 dark:border-gray-600'}`}>{tr(tab as keyof typeof retailLabels)}</button>)}<button className="px-3 py-2 underline" onClick={() => void refresh()}>{tr('refresh')}</button><button className="px-3 py-2 underline" onClick={exportRows}>{tr('export')}</button></div>
            {workspace.rows.length === 0 && <p>{tr('empty')}</p>}
            <div className="grid gap-3 sm:grid-cols-2">{workspace.rows.map(row => <article key={row.id} className="min-w-0 space-y-2 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
                <h2 className="break-words font-semibold">{row.title || row.label || (row.action ? tr(row.action) : row.orderId || customers.find(customer => customer.id === row.customerId)?.name || row.customerId || row.id.slice(0, 12))}</h2>
                <p className="text-sm text-gray-500">{new Date(row.createdAt).toLocaleString(i18n.language, { timeZone: activeLocation?.timezone || 'UTC' })}{row.status ? ` · ${tr((row.status === 'closed' ? 'closed_session' : row.status) as keyof typeof retailLabels)}` : ''}</p>
                {row.contact && <p className="break-words">{row.contact}</p>}{row.note && <p className="break-words">{row.note}</p>}
                {([['amountMinor', 'recorded'], ['balanceMinor', 'balance'], ['paidMinor', 'paid'], ['refundedMinor', 'refunded'], ['limitMinor', 'limit'], ['expectedMinor', 'expected'], ['countedMinor', 'counted'], ['differenceMinor', 'difference']] as const).map(([field, label]) => row[field] != null && <p key={field}>{tr(label)}: {format(row[field], row.currency)}</p>)}
                {row.heldMinor != null && <p>{tr('balance')}: {format(row.heldMinor - (row.returnedMinor || 0), row.currency)}</p>}
                {row.requestedAt && <p>{tr('requestedAt')}: {new Date(row.requestedAt).toLocaleString(i18n.language)}</p>}{row.quoteMinor != null && <p>{tr('quoted')}: {format(row.quoteMinor, row.currency)}</p>}
                <p className="break-all text-xs text-gray-500">{row.id}</p>
            </article>)}</div>{workspace.nextCursor && <button className="rounded-xl border px-4 py-2" onClick={() => void refresh(workspace.nextCursor || '')}>{tr('more')}</button>}
        </section>
    </main>;
}
