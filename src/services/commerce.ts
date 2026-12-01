import { auth, getAppCheckToken } from './firebase';
import type { CreateOrderCommand, EnterpriseOrderItemSnapshot, FulfillmentWindowSnapshot } from '../types/enterprise';

export interface CommerceQuote {
    quoteId: string;
    quoteToken: string;
    expiresAt: string;
    catalogRevision: string;
    currency: string;
    items: EnterpriseOrderItemSnapshot[];
    subtotalMinor: number;
    taxMinor: number;
    deliveryFeeMinor: number;
    totalMinor: number;
    fulfillmentWindow?: FulfillmentWindowSnapshot | null;
    timezone?: string;
}

export async function requestCommerceQuote(command: CreateOrderCommand, counter = false): Promise<CommerceQuote> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (counter) {
        if (!auth.currentUser) throw new Error('auth_required');
        headers.Authorization = `Bearer ${await auth.currentUser.getIdToken()}`;
    } else {
        const token = await getAppCheckToken();
        if (token) headers['X-Firebase-AppCheck'] = token;
    }
    const response = await fetch(counter ? '/api/v1/quotes' : '/api/v1/public/quotes', {
        method: 'POST', headers, body: JSON.stringify(command),
    });
    const payload = await response.json();
    if (!response.ok || !payload.quote) throw new Error(payload.code || payload.error || 'quote_failed');
    return payload.quote;
}

export interface PendingCounterOrder {
    id: string;
    createdAt: number;
    status: 'pending' | 'review';
    command: CreateOrderCommand;
}

/** An offline draft is never represented as a completed sale or stock movement. */
function queueKey(orgId: string, locationId: string) {
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('auth_required');
    return `ordenai.counter.v1:${encodeURIComponent(uid)}:${encodeURIComponent(orgId)}:${encodeURIComponent(locationId)}`;
}

export function readCounterQueue(orgId: string, locationId: string): PendingCounterOrder[] {
    const raw = localStorage.getItem(queueKey(orgId, locationId));
    if (!raw) return [];
    const entries: unknown = JSON.parse(raw);
    if (!Array.isArray(entries) || entries.length > 50) throw new Error('invalid_offline_queue');
    const valid = entries.filter((entry): entry is PendingCounterOrder =>
        entry && typeof entry.id === 'string' && Number.isFinite(entry.createdAt) &&
        ['pending', 'review'].includes(entry.status) && entry.command?.orgId === orgId &&
        entry.command?.locationId === locationId && entry.command?.source === 'dashboard'
    );
    if (valid.length !== entries.length) throw new Error('invalid_offline_queue');
    // Older versions cached a quote and offered bulk sync. Every restored draft now
    // requires a current quote and an individual confirmation before creating a sale.
    return valid.map(entry => ({ id: entry.id, createdAt: entry.createdAt, status: 'review', command: entry.command }));
}

export function writeCounterQueue(orgId: string, locationId: string, entries: PendingCounterOrder[]) {
    if (entries.length > 50) throw new Error('offline_queue_full');
    localStorage.setItem(queueKey(orgId, locationId), JSON.stringify(entries.map(entry => ({ id: entry.id, createdAt: entry.createdAt, status: 'review', command: entry.command }))));
}
