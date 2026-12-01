import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getAppCheckToken } from '../../services/firebase';
import type { PublicCatalog } from '../../types/enterprise';
import { catalogOpeningHours } from '../../../shared/catalogSeo.js';

export default function ServiceInquiry({ catalog }: { catalog: PublicCatalog }) {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState<'idle' | 'sent' | 'error'>('idle');
    const attempt = useRef({ body: '', key: '' });
    const hours = catalogOpeningHours(catalog);
    const field = 'w-full min-h-11 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] p-3';
    return <section className="mx-auto max-w-xl p-5 space-y-5 text-[color:var(--text-primary)]"><h1 className="text-2xl font-bold">{catalog.location.name}</h1>{catalog.location.phone && <a className="inline-flex min-h-11 items-center underline" href={`tel:${catalog.location.phone.replace(/[^+0-9]/g, '')}`}>{catalog.location.phone}</a>}{hours.length > 0 && <dl className="flex flex-wrap gap-3 text-sm">{hours.map((entry, index) => <div className="flex gap-2" key={`${entry.day}:${index}`}><dt>{entry.label}</dt><dd>{entry.opens}–{entry.closes}</dd></div>)}</dl>}<p>{t('commerce.inquiry_notice', 'Send your request. The business will contact you; a booking is not confirmed.')}</p><form className="space-y-4" onSubmit={async event => {
        event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
        const date = String(data.get('requestedAt') || '');
        const details = { slug: catalog.slug, name: data.get('name'), contact: data.get('contact'), message: data.get('message'), requestedAt: date ? new Date(date + 'T23:59:00').toISOString() : undefined };
        const body = JSON.stringify(details);
        if (attempt.current.body !== body) attempt.current = { body, key: crypto.randomUUID() };
        setBusy(true); setStatus('idle');
        try {
            const token = await getAppCheckToken();
            const response = await fetch('/api/v1/public/service-requests', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Firebase-AppCheck': token } : {}) }, body: JSON.stringify({ ...details, idempotencyKey: attempt.current.key }) });
            if (!response.ok) throw new Error('inquiry_failed');
            setStatus('sent'); form.reset();
        } catch { setStatus('error'); } finally { setBusy(false); }
    }}><fieldset disabled={busy} className="space-y-4"><label className="block">{t('commerce.name', 'Name')}<input className={field} name="name" required minLength={2} maxLength={120} autoComplete="name"/></label><label className="block">{t('commerce.contact', 'Phone or email')}<input className={field} name="contact" required maxLength={160}/></label><label className="block">{t('commerce.request', 'Your request')}<textarea className={field} name="message" required minLength={5} maxLength={1000}/></label><label className="block">{t('commerce.preferred_date', 'Preferred date (optional)')}<input className={field} type="date" name="requestedAt"/></label><button className={`${field} font-bold bg-[color:var(--accent-color)] text-white`} disabled={busy}>{t('commerce.send_request', 'Send request')}</button></fieldset></form>{status !== 'idle' && <p role={status === 'error' ? 'alert' : 'status'}>{status === 'sent' ? t('commerce.inquiry_sent', 'Request received. Wait for the business to confirm details.') : t('commerce.inquiry_error', 'The request was not confirmed. Please retry.')}</p>}</section>;
}
