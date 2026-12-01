import { useTranslation } from 'react-i18next';
import type { BusinessHours, CreateOrderCommand, DeliveryPolicy, FulfillmentWindowSnapshot } from '../../types/enterprise';
import { availableFulfillmentWindows, localDateAt } from '../../../shared/fulfillmentWindows.js';
import type { ScheduleSelection } from '../../utils/fulfillmentSchedule';
import { formatFulfillmentWindow, formatRequestedInstant } from '../../utils/fulfillmentSchedule';

export function FulfillmentWindowSummary({ window: selected, type, requestedAt, timezone = 'UTC' }: { window?: FulfillmentWindowSnapshot | null; type?: CreateOrderCommand['fulfillment']['type']; requestedAt?: string; timezone?: string }) {
    const { t, i18n } = useTranslation();
    if (type === 'dine_in') return null;
    const legacyTime = requestedAt ? formatRequestedInstant(requestedAt, timezone, i18n.language) : '';
    if (!selected && requestedAt && !legacyTime) return null;
    return <div className="space-y-1 text-sm" data-fulfillment-window-summary>
        <p className="font-semibold">{t('schedule.requested_time', 'Requested time')}: {selected ? selected.label : legacyTime || t('schedule.asap', 'As soon as possible')}</p>
        {selected && <p><time dateTime={selected.startsAt}>{formatFulfillmentWindow(selected, i18n.language)}</time></p>}
        {selected && <p className="text-[color:var(--text-secondary)]">{t('schedule.request_notice', 'This is a requested fulfillment window. The business confirms your order.')}</p>}
    </div>;
}

export default function FulfillmentSchedule({ policy, type, timezone, businessHours, value, onChange, fieldClassName }: {
    policy?: DeliveryPolicy | null; type: CreateOrderCommand['fulfillment']['type']; timezone: string;
    businessHours?: BusinessHours;
    value: ScheduleSelection; onChange: (value: ScheduleSelection) => void; fieldClassName: string;
}) {
    const { t } = useTranslation();
    if (type === 'dine_in') return null;
    const configured = policy?.fulfillmentWindows?.[type];
    const mode = configured?.allowAsap === false ? 'window' : value.mode;
    if (!configured?.windows.length && configured?.allowAsap !== false && value.mode === 'asap') return null;
    const today = localDateAt(new Date(), timezone);
    const lastDate = new Date(`${today}T12:00:00Z`);
    lastDate.setUTCDate(lastDate.getUTCDate() + (policy?.maxAdvanceDays ?? 30));
    const windows = availableFulfillmentWindows(policy || {}, type, value.date, timezone, new Date(), businessHours);
    const selectedAvailable = windows.some(window => window.id === value.windowId);
    return <div className="space-y-3" data-fulfillment-schedule>
        <label className="block">{t('schedule.when', 'When would you like your order?')}<select data-schedule-mode className={fieldClassName} value={mode} onChange={event => onChange({ ...value, mode: event.target.value as ScheduleSelection['mode'], windowId: '' })}>
            {configured?.allowAsap !== false && <option value="asap">{t('schedule.asap', 'As soon as possible')}</option>}
            <option value="window">{t('schedule.choose_window', 'Choose a time window')}</option>
        </select></label>
        {mode === 'window' && <>
            <p className="text-sm">{t('schedule.timezone', 'Times are shown in the business timezone')}: <strong>{timezone}</strong></p>
            <label className="block">{t('schedule.date', 'Date')}<input data-schedule-date className={fieldClassName} type="date" required min={today} max={lastDate.toISOString().slice(0, 10)} value={value.date} onChange={event => onChange({ ...value, mode: 'window', date: event.target.value, windowId: '' })}/></label>
            <label className="block">{t('schedule.window', 'Time window')}<select data-schedule-window className={fieldClassName} required value={selectedAvailable ? value.windowId : ''} onChange={event => onChange({ ...value, mode: 'window', windowId: event.target.value })}>
                <option value="">{t('schedule.select_window', 'Select a time window')}</option>
                {windows.map(window => <option key={window.id} value={window.id}>{window.label} · {window.startTime}–{window.endTime}</option>)}
            </select></label>
            {!windows.length && <p role="status" className="text-sm">{t('schedule.no_windows', 'No available windows on this date. Choose another date.')}</p>}
            <p className="text-sm text-[color:var(--text-secondary)]">{t('schedule.request_notice', 'This is a requested fulfillment window. The business confirms your order.')}</p>
        </>}
    </div>;
}
