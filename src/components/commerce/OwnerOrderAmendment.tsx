import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getCatalogWorkspace } from '../../services/enterpriseApi';
import { amendmentQuantity, getOwnerAmendment, proposeOrderAmendment, type AmendmentState } from '../../services/orderAmendments';
import type { CatalogWorkspaceItem } from '../../types/enterprise';
import AmendmentSummary from './AmendmentSummary';

interface SourceLine { productId: string; name: string; quantity: number; quantityScaled?: number; saleUnit?: string; modifierIds?: string[]; modifiers?: { id: string }[]; notes?: string }
interface DraftLine { productId: string; name: string; quantity: string; saleUnit: string; modifierIds: string[]; notes: string }
export default function OwnerOrderAmendment({ order, orgId, locationId }: { order: { id: string; status: string; items: SourceLine[] }; orgId: string; locationId: string }) {
  const { t } = useTranslation(); const [open, setOpen] = useState(false); const [state, setState] = useState<AmendmentState | null>(null);
  const [lines, setLines] = useState<DraftLine[]>([]); const [products, setProducts] = useState<CatalogWorkspaceItem[]>([]); const [search, setSearch] = useState('');
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const label = (key: string, fallback: string) => t(`retail.amend_${key}`, fallback);
  const inputClass = 'block min-h-11 w-full rounded-lg border bg-[color:var(--bg-primary)] p-2';
  const buttonClass = 'min-h-11 rounded-lg border px-3 disabled:opacity-50';
  if (!['pending_confirmation', 'pending'].includes(order.status)) return null;
  async function load() {
    setOpen(true); setBusy(true); setError('');
    try {
      const [result, catalog] = await Promise.all([getOwnerAmendment(order.id, { orgId, locationId }), getCatalogWorkspace({ orgId, locationId, pageSize: 100 })]);
      setState(result); setProducts(catalog.items);
      setLines(order.items.map(item => ({ productId: item.productId, name: item.name, saleUnit: item.saleUnit || 'each', quantity: String(item.quantityScaled === undefined ? item.quantity : item.quantityScaled / (!item.saleUnit || item.saleUnit === 'each' ? 1 : 1000)), modifierIds: item.modifierIds || item.modifiers?.map(modifier => modifier.id) || [], notes: item.notes || '' })));
    } catch { setError(label('load_failed', 'Changes could not be checked. Refresh to try again.')); }
    finally { setBusy(false); }
  }
  async function findProducts() {
    setBusy(true); setError('');
    try { setProducts((await getCatalogWorkspace({ orgId, locationId, pageSize: 100, search: search.trim() })).items); }
    catch { setError(label('load_failed', 'Changes could not be checked. Refresh to try again.')); }
    finally { setBusy(false); }
  }
  function update(index: number, patch: Partial<DraftLine>) { setLines(current => current.map((line, at) => at === index ? { ...line, ...patch } : line)); }
  async function submit(event: React.FormEvent) {
    event.preventDefault(); if (busy || !state?.canPropose) return;
    const items = lines.map(line => ({ productId: line.productId, quantityScaled: amendmentQuantity(line.quantity, line.saleUnit), saleUnit: line.saleUnit, modifierIds: line.modifierIds, notes: line.notes }));
    if (!items.length || items.some(item => item.quantityScaled === null) || !reason.trim()) { setError(label('invalid', 'Enter a positive quantity for every item and explain the proposed change.')); return; }
    const command = { orgId, locationId, expectedVersion: state.orderVersion, reason: reason.trim(), items: items.map(item => ({ ...item, quantityScaled: item.quantityScaled! })) };
    const signature = JSON.stringify(command);
    if (!attempt.current || attempt.current.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
    setBusy(true); setError('');
    try {
      const result = await proposeOrderAmendment(order.id, { ...command, idempotencyKey: attempt.current.key });
      setState({ ...state, ...result, orderVersion: result.orderVersion ?? result.amendment?.orderVersion ?? state.orderVersion }); attempt.current = null;
    } catch (problem) {
      setError(problem instanceof Error && /expired|changed|stale|conflict/.test(problem.message) ? label('stale', 'This proposal changed or expired. Refresh and ask the business for a new proposal.') : label('proposal_failed', 'The proposal could not be verified. Retry safely, or refresh the order.'));
    } finally { setBusy(false); }
  }
  return <section className="mt-3 space-y-3 rounded-xl border p-3"><button type="button" className={buttonClass} disabled={busy} onClick={() => { if (open) setOpen(false); else void load(); }}>{label('owner_title', 'Substitution or final weight')}</button>{open && <><p className="text-sm">{label('owner_notice', 'Propose changes before accepting or collecting payment. Ask the customer to open their original private tracking receipt to review the new total; no automatic message is sent.')}</p>{error && <p role="alert">{error}</p>}{state?.amendment?.status === 'proposed' && <aside className="space-y-2 rounded-lg border border-orange-400 p-3"><p className="font-bold">{label('waiting', 'Waiting for customer approval')}</p><AmendmentSummary amendment={state.amendment}/></aside>}{state && !state.canPropose && <p role="status">{label('unavailable', 'This order is no longer eligible for changes.')}</p>}{state?.canPropose && <form onSubmit={event => void submit(event)} className="space-y-3"><fieldset disabled={busy} className="space-y-3"><div className="flex flex-wrap gap-2"><label className="min-w-0 flex-1">{label('search', 'Find a replacement product')}<input className={inputClass} value={search} onChange={event => setSearch(event.target.value)}/></label><button type="button" className={buttonClass} onClick={() => void findProducts()}>{label('find', 'Search')}</button></div>{lines.map((line,index) => {
    const item = products.find(product => product.id === line.productId)?.effective;
    return <fieldset key={index} className="space-y-2 rounded-lg border p-3"><legend className="break-words px-1">{line.name}</legend><label>{label('product', 'Product')}<select className={inputClass} value={line.productId} onChange={event => { const chosen = products.find(product => product.id === event.target.value); if (chosen) update(index, { productId: chosen.id, name: chosen.effective.name, saleUnit: chosen.effective.saleUnit || 'each', modifierIds: [], quantity: '1' }); }}><option value={line.productId}>{line.name}</option>{products.filter(product => product.id !== line.productId && product.effective.available !== false).map(product => <option key={product.id} value={product.id}>{product.effective.name}{product.effective.sku ? ` · ${product.effective.sku}` : ''}</option>)}</select></label><label>{label('quantity', 'Final quantity')} ({line.saleUnit})<input className={inputClass} inputMode="decimal" value={line.quantity} onChange={event => update(index,{quantity:event.target.value})}/></label>{item?.modifiers?.filter(modifier => modifier.available !== false).map(modifier => <label key={modifier.id} className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={line.modifierIds.includes(modifier.id)} onChange={event => update(index,{modifierIds: event.target.checked ? [...line.modifierIds,modifier.id] : line.modifierIds.filter(id=>id!==modifier.id)})}/>{modifier.name}</label>)}<button type="button" className={buttonClass} disabled={lines.length <= 1} onClick={() => setLines(current => current.filter((_,at) => at !== index))}>{label('remove', 'Remove item')}</button></fieldset>;
  })}<label className="block">{label('reason', 'Explain the change')}<textarea className={inputClass} required maxLength={500} value={reason} onChange={event => setReason(event.target.value)}/></label><button type="submit" className={`${buttonClass} bg-orange-700 text-white`}>{label('propose', 'Create proposal for customer review')}</button></fieldset></form>}<button type="button" className={buttonClass} disabled={busy} onClick={() => void load()}>{label('refresh', 'Refresh changes')}</button></>}</section>;
}
