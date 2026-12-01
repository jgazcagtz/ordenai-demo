import { useTranslation } from 'react-i18next';
import type { OrderAmendment } from '../../services/orderAmendments';
import { formatMinorCurrency } from '../../utils/currency';
import { FulfillmentWindowSummary } from './FulfillmentSchedule';
export default function AmendmentSummary({ amendment }: { amendment: OrderAmendment }) {
  const { t, i18n } = useTranslation();
  const money = (amount: number, currency: string) => formatMinorCurrency(amount, currency, i18n.language);
  return <div className="space-y-3"><p className="break-words">{amendment.reason}</p><div className="grid gap-3 sm:grid-cols-2">{(['before', 'after'] as const).map(key => {
    const basket = amendment[key];
    return <section key={key} className="rounded-xl border p-3"><h3 className="font-bold">{t(`retail.amend_${key}`, key === 'before' ? 'Original order' : 'Proposed order')}</h3><ul className="space-y-2 py-2">{basket.items.map((line, index) => <li key={index} className="break-words">{line.name} × {line.quantityScaled !== undefined ? line.quantityScaled / (line.saleUnit === 'each' || !line.saleUnit ? 1 : 1000) : line.quantity} {line.saleUnit && line.saleUnit !== 'each' ? line.saleUnit : ''} · {money(line.lineTotalMinor, basket.currency)}{line.modifiers?.length ? <small className="block">{line.modifiers.map(item => item.name || item.id).join(', ')}</small> : null}</li>)}</ul>{basket.fulfillmentWindow && <FulfillmentWindowSummary window={basket.fulfillmentWindow}/>}<dl className="space-y-1 text-sm">{[['subtotalMinor','Subtotal'],['taxMinor','Tax'],['deliveryFeeMinor','Delivery'],['totalMinor','Total']].map(([field,label]) => <div className="flex justify-between gap-3" key={field}><dt>{t(`retail.amend_${field}`, label)}</dt><dd>{money(basket[field as 'totalMinor'], basket.currency)}</dd></div>)}</dl></section>;
  })}</div><p className="text-sm">{t('retail.amend_expires', 'Review by')} {new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(amendment.expiresAt))}</p></div>;
}
