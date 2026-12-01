import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useOrganization } from '../hooks/useOrganization';
import { auth } from '../services/firebase';
import { currencyInputStep, majorToMinor, minorToMajor } from '../utils/currency';
import { normalizeBusinessProfile } from '../../shared/businessProfiles.js';
import { normalizeFulfillmentWindows, type FulfillmentWindows, type FulfillmentWindowDefinition } from '../../shared/fulfillmentWindows.js';

interface Zone { id: string; name: string; fee: string; minimum: string }
interface Policy { feeMinor: number; minimumOrderMinor: number; maxAdvanceDays: number; zones: Array<{ id: string; name: string; feeMinor?: number; minimumOrderMinor?: number }>; fulfillmentWindows?: FulfillmentWindows }

export default function DeliveryPolicySettings() {
    const { t, i18n } = useTranslation();
    const { activeLocation, activeOrganization } = useOrganization();
    const capabilities = normalizeBusinessProfile(activeLocation, activeOrganization).capabilities;
    const enabled = capabilities.orders && (capabilities.delivery || capabilities.pickup);
    const orgId = activeOrganization?.id || '', locationId = activeLocation?.id || '';
    const currency = activeLocation?.currency || 'MXN';
    const [fee, setFee] = useState('0'), [minimum, setMinimum] = useState('0');
    const [days, setDays] = useState(30), [zones, setZones] = useState<Zone[]>([]);
    const [windows, setWindows] = useState<FulfillmentWindows>(() => normalizeFulfillmentWindows());
    const [loaded, setLoaded] = useState(false), [saving, setSaving] = useState(false);
    const [error, setError] = useState(''), [notice, setNotice] = useState('');
    const request = useCallback(async (policy?: Policy) => {
        const token = await auth.currentUser?.getIdToken();
        if (!token) throw new Error(t('business.sign_in_required', 'Sign in to continue.'));
        const response = await fetch(`/api/v1/locations/delivery-policy?orgId=${encodeURIComponent(orgId)}&locationId=${encodeURIComponent(locationId)}`, {
            method: policy ? 'PUT' : 'GET',
            headers: { Authorization: `Bearer ${token}`, ...(policy ? { 'Content-Type': 'application/json' } : {}) },
            ...(policy ? { body: JSON.stringify({ orgId, locationId, policy }) } : {}),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(['invalid_delivery_policy', 'fulfillment_window_outside_hours'].includes(result.code)
            ? t('business.window_invalid', 'Check window names, weekdays and times. Every window must fit within your opening hours.')
            : t('business.delivery_error', 'Delivery settings could not be saved.'));
        return result.policy as Policy;
    }, [orgId, locationId, t]);
    useEffect(() => {
        if (!enabled || !orgId || !locationId) return;
        let cancelled = false;
        setLoaded(false); setError(''); setNotice('');
        void request().then((policy) => {
            if (cancelled) return;
            setFee(String(minorToMajor(policy.feeMinor, currency)));
            setMinimum(String(minorToMajor(policy.minimumOrderMinor, currency)));
            setDays(policy.maxAdvanceDays);
            setWindows(normalizeFulfillmentWindows(policy.fulfillmentWindows));
            setZones(policy.zones.map((zone) => ({ id: zone.id, name: zone.name, fee: String(minorToMajor(zone.feeMinor ?? policy.feeMinor, currency)), minimum: String(minorToMajor(zone.minimumOrderMinor ?? policy.minimumOrderMinor, currency)) })));
            setLoaded(true);
        }).catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason)); });
        return () => { cancelled = true; };
    }, [currency, enabled, locationId, orgId, request]);
    if (!enabled) return null;
    const input = 'min-h-11 min-w-0 w-full rounded-lg border bg-[var(--bg-primary)] px-3';
    const editWindow = (type: 'pickup' | 'delivery', id: string, patch: Partial<FulfillmentWindowDefinition>) => setWindows(current => ({ ...current, [type]: { ...current[type], windows: current[type].windows.map(window => window.id === id ? { ...window, ...patch } : window) } }));
    const save = async (event: React.FormEvent) => {
        event.preventDefault(); setSaving(true); setError(''); setNotice('');
        try {
            await request({ feeMinor: majorToMinor(fee, currency), minimumOrderMinor: majorToMinor(minimum, currency), maxAdvanceDays: days, fulfillmentWindows: windows, zones: zones.map((zone) => ({ id: zone.id, name: zone.name.trim(), feeMinor: majorToMinor(zone.fee, currency), minimumOrderMinor: majorToMinor(zone.minimum, currency) })) });
            setNotice(t('business.delivery_saved', 'Delivery settings saved. Review and republish your catalog to refresh the delivery options.'));
        } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
        finally { setSaving(false); }
    };
    return <section className="dashboard-card mb-5" aria-labelledby="delivery-policy-heading">
        <h2 id="delivery-policy-heading" className="text-lg font-bold">{t('business.fulfillment_settings', 'Pickup and delivery settings')}</h2>
        <form onSubmit={(event) => void save(event)} className="mt-4 grid gap-4">
            <div className="grid gap-4 sm:grid-cols-3">
                {capabilities.delivery && <label className="grid gap-2 text-sm">{t('business.delivery_fee', 'Delivery fee')} ({currency})<input className={input} type="number" min="0" step={currencyInputStep(currency)} required value={fee} onChange={(event) => setFee(event.target.value)} /></label>}
                {capabilities.delivery && <label className="grid gap-2 text-sm">{t('business.delivery_minimum', 'Minimum order')}<input className={input} type="number" min="0" step={currencyInputStep(currency)} required value={minimum} onChange={(event) => setMinimum(event.target.value)} /></label>}
                <label className="grid gap-2 text-sm">{t('business.advance_days', 'Maximum advance days')}<input className={input} type="number" min="0" max="365" required value={days} onChange={(event) => setDays(Number(event.target.value))} /></label>
            </div>
            {capabilities.delivery && zones.map((zone, index) => <fieldset key={zone.id} className="grid gap-3 rounded-xl border p-3 sm:grid-cols-3">
                <legend className="px-2 text-sm font-semibold">{t('business.delivery_zone', 'Delivery area')} {index + 1}</legend>
                <label className="grid gap-2 text-sm">{t('business.area_name', 'Area name')}<input className={input} required maxLength={100} value={zone.name} onChange={(event) => setZones((rows) => rows.map((row) => row.id === zone.id ? { ...row, name: event.target.value } : row))} /></label>
                <label className="grid gap-2 text-sm">{t('business.delivery_fee', 'Delivery fee')}<input className={input} type="number" min="0" required step={currencyInputStep(currency)} value={zone.fee} onChange={(event) => setZones((rows) => rows.map((row) => row.id === zone.id ? { ...row, fee: event.target.value } : row))} /></label>
                <label className="grid gap-2 text-sm">{t('business.delivery_minimum', 'Minimum order')}<input className={input} type="number" min="0" required step={currencyInputStep(currency)} value={zone.minimum} onChange={(event) => setZones((rows) => rows.map((row) => row.id === zone.id ? { ...row, minimum: event.target.value } : row))} /></label>
                <button type="button" className="min-h-11 text-left text-sm underline" onClick={() => setZones((rows) => rows.filter((row) => row.id !== zone.id))}>{t('business.remove_area', 'Remove area')}</button>
            </fieldset>)}
            <p className="text-sm">{t('business.window_help', 'Windows are requested times, not capacity reservations. Use same-day windows within your opening hours. Times use the location timezone:')} <strong>{activeLocation?.timezone}</strong></p>
            <p className="text-sm">{t('business.channel_windows_help', 'Customers choose scheduled windows in the online catalog. If a window is required, WhatsApp and Telegram provide its link; customers select their products and time there. Chat baskets are not transferred.')}</p>
            {(['pickup', 'delivery'] as const).filter(type => capabilities[type]).map(type => <fieldset key={type} className="grid min-w-0 gap-3 rounded-xl border p-3">
                <legend className="px-2 font-semibold">{t(`commerce.${type}`, type === 'pickup' ? 'Pickup' : 'Delivery')}</legend>
                <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={windows[type].allowAsap} onChange={event => setWindows(current => ({ ...current, [type]: { ...current[type], allowAsap: event.target.checked } }))} />{t('business.allow_asap', 'Allow requests as soon as possible during opening hours')}</label>
                {windows[type].windows.map(window => <div key={window.id} className="grid min-w-0 gap-3 rounded-lg border p-3 sm:grid-cols-3">
                    <label className="grid gap-2 text-sm">{t('business.window_name', 'Window name')}<input className={input} required maxLength={80} value={window.label} onChange={event => editWindow(type, window.id, { label: event.target.value })} /></label>
                    <label className="grid gap-2 text-sm">{t('business.window_start', 'Starts at')}<input className={input} type="time" required value={window.startTime} onChange={event => editWindow(type, window.id, { startTime: event.target.value })} /></label>
                    <label className="grid gap-2 text-sm">{t('business.window_end', 'Ends at')}<input className={input} type="time" required value={window.endTime} onChange={event => editWindow(type, window.id, { endTime: event.target.value })} /></label>
                    <fieldset className="min-w-0 sm:col-span-3"><legend className="text-sm">{t('business.window_days', 'Days offered')}</legend><div className="flex flex-wrap gap-x-4 gap-y-1">{[0, 1, 2, 3, 4, 5, 6].map(day => <label key={day} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={window.daysOfWeek.includes(day)} onChange={event => editWindow(type, window.id, { daysOfWeek: event.target.checked ? [...window.daysOfWeek, day] : window.daysOfWeek.filter(value => value !== day) })} />{new Intl.DateTimeFormat(i18n.language, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 8, 6 + day)))}</label>)}</div></fieldset>
                    <button type="button" className="min-h-11 text-start text-sm underline" onClick={() => setWindows(current => ({ ...current, [type]: { ...current[type], windows: current[type].windows.filter(row => row.id !== window.id) } }))}>{t('business.remove_window', 'Remove window')}</button>
                </div>)}
                <button type="button" className="min-h-11 justify-self-start rounded-xl border px-4" disabled={!loaded || saving || windows[type].windows.length >= 20} onClick={() => setWindows(current => ({ ...current, [type]: { ...current[type], windows: [...current[type].windows, { id: `window-${crypto.randomUUID()}`, label: '', daysOfWeek: [1, 2, 3, 4, 5], startTime: '09:00', endTime: '11:00' }] } }))}>{t('business.add_window', 'Add time window')}</button>
            </fieldset>)}
            <div className="flex flex-wrap gap-3">
                {capabilities.delivery && <button type="button" className="min-h-11 rounded-xl border px-4" disabled={!loaded || saving || zones.length >= 20} onClick={() => setZones((rows) => [...rows, { id: `zone-${crypto.randomUUID()}`, name: '', fee, minimum }])}>{t('business.add_area', 'Add delivery area')}</button>}
                <button className="min-h-11 rounded-xl bg-[var(--accent-color)] px-4 font-semibold text-white disabled:opacity-50" disabled={!loaded || saving}>{saving ? t('dashboard.saving', 'Saving…') : t('dashboard.save', 'Save')}</button>
            </div>
            {error && <p role="alert" className="text-sm">{error}</p>}
            {notice && <p role="status" className="text-sm">{notice}</p>}
        </form>
    </section>;
}
