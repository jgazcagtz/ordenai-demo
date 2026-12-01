import { auth } from './firebase';

export type RetailAction = 'cash_open' | 'cash_close' | 'cash_in' | 'cash_out' | 'collect' | 'refund' |
    'credit_limit' | 'credit_sale' | 'deposit_in' | 'deposit_return' | 'service_create' | 'service_update';
export interface RetailRow {
    id: string; createdAt: string; updatedAt: string; currency: string;
    action?: RetailAction; amountMinor?: number; actorUid?: string; status?: string;
    expectedMinor?: number; countedMinor?: number; differenceMinor?: number;
    customerId?: string; orderId?: string; paidMinor?: number; balanceMinor?: number;
    limitMinor?: number; creditNotesMinor?: number; refundedMinor?: number;
    heldMinor?: number; returnedMinor?: number; label?: string; title?: string; contact?: string;
    requestedAt?: string; quoteMinor?: number; version?: number; note?: string;
    method?: string; reference?: string; changeMinor?: number; cashDeltaMinor?: number;
    totalMinor?: number; customerName?: string; name?: string; phone?: string;
    items?: Array<{ productId: string; name: string; quantity: number; quantityScaled?: number; quantityScale?: number; saleUnit?: string }>;
}
export interface RetailWorkspace { rows: RetailRow[]; nextCursor: string | null; session: RetailRow | null }
export interface RetailResult { operationId: string; replayed: boolean; event: RetailRow; orderAccount?: RetailRow; session?: RetailRow }
export async function retailRequest<T>(scope: { orgId: string; locationId: string }, command: Record<string, unknown>, write = false): Promise<T> {
    const user = auth.currentUser;
    if (!user) throw new Error('auth_required');
    const input = { ...command, ...scope };
    const response = await fetch(write ? '/api/v1/retail' : `/api/v1/retail?${new URLSearchParams(input as Record<string, string>)}`, {
        method: write ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${await user.getIdToken()}`, ...(write ? { 'Content-Type': 'application/json' } : {}) },
        ...(write ? { body: JSON.stringify(input) } : {}),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.code || data.error || 'retail_request_failed');
    return data as T;
}
