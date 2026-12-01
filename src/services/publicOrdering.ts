import type {
    CreateOrderCommand,
    EnterpriseOrder,
    PublicCatalog,
} from '../types/enterprise';
import type { ReservationStatus } from '../types';
import { getAppCheckToken } from './firebase';

interface ApiEnvelope {
    ok?: boolean;
    code?: string;
    error?: string;
    requestId?: string;
}

export interface PublicOrderContext {
    orgId: string;
    locationId: string;
    catalogSlug: string;
    catalogRevision: string;
}

export interface PublicOrderReceipt {
    orderId: string;
    trackingToken: string | null;
    paymentLink: string | null;
    order: EnterpriseOrder;
}

export interface PublicReservationCommand {
    date: string;
    time: string;
    guests: number;
    customer: {
        name: string;
        phone: string;
        email?: string;
        marketingConsent?: boolean;
    };
    notes?: string;
    locale?: string;
    tableId?: string;
}

export interface PublicReservationSummary {
    id: string;
    status: ReservationStatus;
    date: string;
    time: string;
    guests: number;
    durationMinutes: number;
    timezone: string;
    tableId: string;
    tableName: string;
}

export interface PublicReservationReceipt {
    created: boolean;
    replayed: boolean;
    confirmationToken: string | null;
    reservation: PublicReservationSummary;
}

interface StoredOrderReceiptCapabilities {
    orderId: string;
    trackingToken: string;
    paymentLink: string | null;
    savedAt: number;
}

const RECEIPT_STORAGE_PREFIX = 'ordenai.public-order-receipt.v1';
const RECEIPT_TTL_MS = 24 * 60 * 60 * 1000;
const receiptMemory = new Map<string, StoredOrderReceiptCapabilities>();

async function apiHeaders(extra: Record<string, string> = {}) {
    const appCheckToken = await getAppCheckToken();
    return {
        ...extra,
        ...(appCheckToken ? { 'X-Firebase-AppCheck': appCheckToken } : {}),
    };
}

async function parseResponse<T extends ApiEnvelope>(response: Response): Promise<T> {
    const payload = await response.json() as T;
    if (!response.ok) {
        throw new Error(payload.error || 'The request could not be completed');
    }
    return payload;
}

function isOpaqueTrackingToken(value: unknown): value is string {
    return typeof value === 'string' && value.length >= 32 && value.length <= 256;
}

function receiptStorageKey(
    context: PublicOrderContext,
    idempotencyKey: string
) {
    return [
        RECEIPT_STORAGE_PREFIX,
        encodeURIComponent(context.orgId),
        encodeURIComponent(context.locationId),
        encodeURIComponent(idempotencyKey),
    ].join(':');
}

function getReceiptStorage(): Storage | null {
    try {
        return typeof window === 'undefined' ? null : window.sessionStorage;
    } catch {
        return null;
    }
}

function readStoredReceipt(key: string): StoredOrderReceiptCapabilities | null {
    const memoryReceipt = receiptMemory.get(key);
    if (
        memoryReceipt &&
        Date.now() - memoryReceipt.savedAt <= RECEIPT_TTL_MS
    ) {
        return memoryReceipt;
    }
    receiptMemory.delete(key);

    const storage = getReceiptStorage();
    if (!storage) return null;
    try {
        const parsed = JSON.parse(
            storage.getItem(key) || 'null'
        ) as Partial<StoredOrderReceiptCapabilities> | null;
        if (
            !parsed ||
            typeof parsed.orderId !== 'string' ||
            !isOpaqueTrackingToken(parsed.trackingToken) ||
            typeof parsed.savedAt !== 'number' ||
            Date.now() - parsed.savedAt > RECEIPT_TTL_MS
        ) {
            storage.removeItem(key);
            return null;
        }
        const receipt: StoredOrderReceiptCapabilities = {
            orderId: parsed.orderId,
            trackingToken: parsed.trackingToken,
            paymentLink: typeof parsed.paymentLink === 'string'
                ? parsed.paymentLink
                : null,
            savedAt: parsed.savedAt,
        };
        receiptMemory.set(key, receipt);
        return receipt;
    } catch {
        return null;
    }
}

function storeReceipt(
    key: string,
    receipt: StoredOrderReceiptCapabilities
) {
    receiptMemory.set(key, receipt);
    const storage = getReceiptStorage();
    if (!storage) return;
    try {
        storage.setItem(key, JSON.stringify(receipt));
    } catch {
        // A successful order must remain successful when browser storage is
        // blocked or full. The in-memory receipt still covers same-page retries.
    }
}

export function reconcilePublicOrderReceipt(
    context: PublicOrderContext,
    idempotencyKey: string,
    receipt: PublicOrderReceipt
): PublicOrderReceipt {
    const key = receiptStorageKey(context, idempotencyKey);
    if (isOpaqueTrackingToken(receipt.trackingToken)) {
        storeReceipt(key, {
            orderId: receipt.orderId,
            trackingToken: receipt.trackingToken,
            paymentLink: receipt.paymentLink,
            savedAt: Date.now(),
        });
        return receipt;
    }

    const stored = readStoredReceipt(key);
    if (!stored || stored.orderId !== receipt.orderId) {
        return {
            ...receipt,
            trackingToken: null,
        };
    }
    return {
        ...receipt,
        trackingToken: stored.trackingToken,
        paymentLink: receipt.paymentLink || stored.paymentLink,
    };
}

export async function fetchPublicCatalog(slug: string, options?: { page?: number; allPages?: boolean; search?: string; cursor?: string }): Promise<PublicCatalog> {
    const safeSlug = encodeURIComponent(slug.trim().toLowerCase());
    const query = new URLSearchParams({ ...(options?.page ? { page: String(options.page) } : {}), ...(options?.search ? { search: options.search } : {}), ...(options?.cursor ? { cursor: options.cursor } : {}) });
    const suffix = query.size ? `?${query}` : '';
    // Published catalog reads are public and rate-limited by the server. Browsing
    // must not depend on attestation used by protected order and reservation calls.
    const response = await fetch(`/api/v1/public/locations/${safeSlug}/catalog${suffix}`);
    const payload = await parseResponse<ApiEnvelope & { catalog: PublicCatalog }>(response);
    const catalog = payload.catalog;
    if (options && !options.allPages) return catalog;
    type Page = PublicCatalog & { pagination?: { nextCursor?: string | null } };
    let cursor = (catalog as Page).pagination?.nextCursor;
    const seen = new Set<string>();
    while (cursor) {
        if (seen.has(cursor) || catalog.items.length > 10_000) throw new Error('catalog_pagination_invalid');
        seen.add(cursor);
        const nextQuery = new URLSearchParams({ cursor, pageSize: '100', ...(options?.search ? { search: options.search } : {}) });
        const next = await fetch(`/api/v1/public/locations/${safeSlug}/catalog?${nextQuery}`);
        const page = await parseResponse<ApiEnvelope & { catalog: Page }>(next);
        if (page.catalog.revision !== catalog.revision || page.catalog.orgId !== catalog.orgId || page.catalog.locationId !== catalog.locationId) throw new Error('catalog_changed');
        catalog.items.push(...page.catalog.items);
        cursor = page.catalog.pagination?.nextCursor;
    }
    return catalog;
}

export async function createPublicOrder(
    context: PublicOrderContext,
    command: Omit<CreateOrderCommand, keyof PublicOrderContext | 'source' | 'idempotencyKey'>,
    idempotencyKey: string
): Promise<PublicOrderReceipt> {
    const response = await fetch('/api/v1/public/orders', {
        method: 'POST',
        headers: await apiHeaders({
            'Content-Type': 'application/json',
            'X-Idempotency-Key': idempotencyKey,
        }),
        body: JSON.stringify({
            ...context,
            ...command,
            source: 'web',
            idempotencyKey,
        }),
    });
    const receipt = await parseResponse<ApiEnvelope & PublicOrderReceipt>(response);
    return reconcilePublicOrderReceipt(context, idempotencyKey, receipt);
}

export async function createPublicReservation(
    context: PublicOrderContext,
    command: PublicReservationCommand,
    idempotencyKey: string
): Promise<PublicReservationReceipt> {
    const response = await fetch('/api/v1/public/reservations', {
        method: 'POST',
        headers: await apiHeaders({
            'Content-Type': 'application/json',
            'X-Idempotency-Key': idempotencyKey,
        }),
        body: JSON.stringify({
            ...context,
            ...command,
            idempotencyKey,
        }),
    });
    return parseResponse<ApiEnvelope & PublicReservationReceipt>(response);
}

export async function fetchPublicOrderStatus(
    orderId: string,
    trackingToken: string
): Promise<EnterpriseOrder> {
    const response = await fetch(
        `/api/v1/public/orders/${encodeURIComponent(orderId)}/status?token=${encodeURIComponent(trackingToken)}`,
        { headers: await apiHeaders() }
    );
    const payload = await parseResponse<ApiEnvelope & { order: EnterpriseOrder }>(response);
    return payload.order;
}

export function makeTrackingReference(
    orderId: string,
    trackingToken: string | null
) {
    if (!orderId.trim() || !isOpaqueTrackingToken(trackingToken)) return null;
    return `${orderId}.${trackingToken}`;
}

export function parseTrackingReference(value: string) {
    const normalized = value.trim();
    const separator = normalized.indexOf('.');
    if (separator < 1) return null;
    const orderId = normalized.slice(0, separator);
    const trackingToken = normalized.slice(separator + 1);
    if (!orderId || trackingToken.length < 32) return null;
    return { orderId, trackingToken };
}
