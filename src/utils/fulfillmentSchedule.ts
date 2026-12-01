import type { BusinessHours, CreateOrderCommand, DeliveryPolicy, FulfillmentWindowSnapshot } from '../types/enterprise';
import { availableFulfillmentWindows, localDateAt } from '../../shared/fulfillmentWindows.js';

export interface ScheduleSelection { mode: 'asap' | 'window'; date: string; windowId: string; }

export function formatFulfillmentWindow(window: FulfillmentWindowSnapshot, locale: string): string {
    const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: window.timezone }).format(new Date(window.startsAt));
    return `${date} · ${window.startTime}–${window.endTime} · ${window.timezone}`;
}

export function formatRequestedInstant(requestedAt: string, timezone: string, locale: string): string {
    if (!Number.isFinite(Date.parse(requestedAt))) return '';
    return `${new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(new Date(requestedAt))} · ${timezone}`;
}

export function initialSchedule(policy: DeliveryPolicy | null | undefined, type: CreateOrderCommand['fulfillment']['type'], timezone: string, now = new Date()): ScheduleSelection {
    return { mode: type !== 'dine_in' && policy?.fulfillmentWindows?.[type]?.allowAsap === false ? 'window' : 'asap', date: localDateAt(now, timezone), windowId: '' };
}

export function restoreSchedule(fulfillment: CreateOrderCommand['fulfillment'], policy: DeliveryPolicy | null | undefined, timezone: string, now = new Date()): ScheduleSelection {
    if (fulfillment.requestedDate || fulfillment.windowId) return { mode: 'window', date: fulfillment.requestedDate || '', windowId: fulfillment.windowId || '' };
    return initialSchedule(policy, fulfillment.type, timezone, now);
}

export function scheduleCommandFields(selection: ScheduleSelection, type: CreateOrderCommand['fulfillment']['type'], policy: DeliveryPolicy | null | undefined, timezone: string, now = new Date(), businessHours?: BusinessHours): Pick<CreateOrderCommand['fulfillment'], 'requestedDate' | 'windowId'> {
    if (type === 'dine_in') return {};
    if (selection.mode === 'asap') {
        if (policy?.fulfillmentWindows?.[type]?.allowAsap === false) throw new Error('fulfillment_window_required');
        return {};
    }
    const windows = availableFulfillmentWindows(policy || {}, type, selection.date, timezone, now, businessHours);
    if (!windows.some(window => window.id === selection.windowId)) throw new Error('fulfillment_window_unavailable');
    // The server resolves the business's local date and window to UTC. Never use the browser timezone.
    return { requestedDate: selection.date, windowId: selection.windowId };
}
