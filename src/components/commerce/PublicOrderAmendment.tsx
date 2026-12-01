import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { decideOrderAmendment, getPublicAmendment, type OrderAmendment } from '../../services/orderAmendments';
import AmendmentSummary from './AmendmentSummary';
interface Props { orderId: string; trackingToken: string; onChanged?: () => void }
export default function PublicOrderAmendment(props: Props) {
  return <PublicOrderAmendmentView key={`${props.orderId}:${props.trackingToken}`} {...props}/>;
}
function PublicOrderAmendmentView({ orderId, trackingToken, onChanged }: Props) {
  const { t } = useTranslation(); const [amendment, setAmendment] = useState<OrderAmendment | null>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [message, setMessage] = useState('');
  const operation = useRef<{ amendmentId: string; decision: 'accept' | 'reject'; idempotencyKey: string } | null>(null);
  const generation = useRef(0);
  const refresh = useCallback(async () => { const revision = generation.current; try { const result = await getPublicAmendment(orderId, trackingToken); if (revision === generation.current) { setAmendment(result.amendment?.status === 'proposed' ? result.amendment : null); setError(''); } } catch { if (revision === generation.current) setError(t('retail.amend_load_failed', 'Changes could not be checked. Refresh to try again.')); } }, [orderId, trackingToken, t]);
  useEffect(() => { generation.current += 1; void refresh(); const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 15000); return () => { generation.current += 1; window.clearInterval(timer); }; }, [refresh]);
  async function decide(decision: 'accept' | 'reject') {
    if (!amendment || busy) return;
    const revision = generation.current;
    if (!operation.current || operation.current.amendmentId !== amendment.id || operation.current.decision !== decision) operation.current = { amendmentId: amendment.id, decision, idempotencyKey: crypto.randomUUID() };
    setBusy(true); setError('');
    try { await decideOrderAmendment(orderId, { ...operation.current, trackingToken }); if (revision !== generation.current) return; operation.current = null; setAmendment(null); setMessage(t(decision === 'accept' ? 'retail.amend_accepted' : 'retail.amend_rejected', decision === 'accept' ? 'Updated order approved. No payment has been taken by this action.' : 'Change declined. The original order remains.')); onChanged?.(); }
    catch (problem) { if (revision === generation.current) setError(problem instanceof Error && /expired|changed|stale|conflict/.test(problem.message) ? t('retail.amend_stale', 'This proposal changed or expired. Refresh and ask the business for a new proposal.') : t('retail.amend_retry', 'Confirmation could not be verified. Retry the same choice safely.')); }
    finally { setBusy(false); }
  }
  if (!amendment && !error && !message) return null;
  const expired = amendment ? new Date(amendment.expiresAt).getTime() <= Date.now() : false;
  return <section className="space-y-3 rounded-xl border border-orange-400 p-4" aria-label={t('retail.amend_customer_title', 'Review an order change')}><h2 className="font-bold">{t('retail.amend_customer_title', 'Review an order change')}</h2>{error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}{amendment && <><p>{t('retail.amend_customer_notice', 'The business proposed a substitution or final weight. Review both totals before choosing. Fulfillment waits for your decision.')}</p><AmendmentSummary amendment={amendment}/>{expired && <p role="status">{t('retail.amend_stale', 'This proposal changed or expired. Refresh and ask the business for a new proposal.')}</p>}<div className="flex flex-wrap gap-3"><button className="min-h-11 rounded-lg bg-orange-700 px-4 text-white disabled:opacity-50" disabled={busy || expired} onClick={() => void decide('accept')}>{t('retail.amend_accept', 'Approve updated order')}</button><button className="min-h-11 rounded-lg border px-4" disabled={busy} onClick={() => void decide('reject')}>{t('retail.amend_reject', 'Keep original order')}</button></div></>}<button className="min-h-11 underline" disabled={busy} onClick={() => void refresh()}>{t('retail.amend_refresh', 'Refresh changes')}</button></section>;
}
