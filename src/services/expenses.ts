import { auth } from './firebase';
import type { Expense, ExpenseCategory } from '../types';

export interface ExpenseScope {
    orgId: string;
    locationId: string;
}

export interface ExpenseWriteInput {
    orgId?: string;
    locationId?: string;
    restaurantId?: string;
    category: ExpenseCategory;
    amount?: number;
    amountMinor?: number;
    currency?: string;
    description: string;
    date: string;
    recurring?: boolean;
    recurrenceInterval?: 'daily' | 'weekly' | 'monthly';
    receiptUrl?: string;
    idempotencyKey?: string;
}

interface ExpenseEnvelope {
    ok?: boolean;
    code?: string;
    error?: string;
    requestId?: string;
    expenses?: ExpensePayload[];
    expense?: ExpensePayload;
}

interface ExpensePayload {
    id: string;
    orgId: string;
    locationId: string;
    restaurantId?: string;
    category: ExpenseCategory;
    amountMinor: number;
    amount?: number;
    currency: string;
    description: string;
    date: string;
    recurring?: boolean;
    recurrenceInterval?: 'daily' | 'weekly' | 'monthly';
    receiptUrl?: string;
    status?: 'active' | 'voided';
    voided?: boolean;
    createdAt?: string | Date | null;
    updatedAt?: string | Date | null;
}

type Unsubscribe = () => void;

function normalizeScope(scope: ExpenseScope): ExpenseScope {
    return {
        orgId: String(scope.orgId || ''),
        locationId: String(scope.locationId || ''),
    };
}

function scopeFromWrite(input: {
    orgId?: string;
    locationId?: string;
    restaurantId?: string;
}): ExpenseScope {
    return {
        orgId: String(input.orgId || ''),
        locationId: String(input.locationId || ''),
    };
}

function parseDate(value: string | Date | null | undefined): Date {
    if (value instanceof Date) return value;
    const date = value ? new Date(value) : new Date();
    return Number.isFinite(date.getTime()) ? date : new Date();
}

export function currencyFractionDigits(currency: string): number {
    const digits = new Intl.NumberFormat('en', {
        style: 'currency',
        currency,
    }).resolvedOptions().maximumFractionDigits;
    if (
        typeof digits !== 'number' ||
        !Number.isSafeInteger(digits) ||
        digits < 0 ||
        digits > 4
    ) {
        throw new Error('Currency minor-unit precision is not supported');
    }
    return digits;
}

export function majorToMinor(amount: number, currency: string): number {
    if (!Number.isFinite(amount)) throw new Error('Expense amount is invalid');
    const scaled = amount * (10 ** currencyFractionDigits(currency));
    if (!Number.isSafeInteger(Math.round(scaled))) {
        throw new Error('Expense amount is outside the supported range');
    }
    return Math.round(scaled);
}

export function minorToMajor(amountMinor: number, currency: string): number {
    if (!Number.isSafeInteger(amountMinor)) {
        throw new Error('Expense amount must use integer minor units');
    }
    return amountMinor / (10 ** currencyFractionDigits(currency));
}

function mapExpense(payload: ExpensePayload): Expense {
    return {
        id: payload.id,
        orgId: payload.orgId,
        locationId: payload.locationId,
        restaurantId: payload.restaurantId || payload.locationId,
        category: payload.category,
        amountMinor: payload.amountMinor,
        amount: payload.amount ?? minorToMajor(payload.amountMinor, payload.currency),
        currency: payload.currency,
        description: payload.description,
        date: payload.date,
        recurring: Boolean(payload.recurring),
        recurrenceInterval: payload.recurrenceInterval,
        receiptUrl: payload.receiptUrl,
        status: payload.status || 'active',
        voided: Boolean(payload.voided),
        createdAt: parseDate(payload.createdAt),
        updatedAt: payload.updatedAt ? parseDate(payload.updatedAt) : undefined,
    };
}

function randomIdempotencyKey(): string {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
        return crypto.randomUUID();
    }
    return `expense-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function requestExpenses(
    url: string,
    options: RequestInit = {}
): Promise<ExpenseEnvelope> {
    const user = auth.currentUser;
    if (!user) throw new Error('Authentication is required');
    const token = await user.getIdToken();
    const response = await fetch(url, {
        ...options,
        headers: {
            Authorization: `Bearer ${token}`,
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...(options.headers || {}),
        },
    });
    const payload = await response.json().catch(() => ({
        error: 'The server returned an invalid response',
    })) as ExpenseEnvelope;
    if (!response.ok) {
        throw new Error(payload.error || 'Expense request failed');
    }
    return payload;
}

export async function getExpensesByDateRange(
    scopeInput: ExpenseScope,
    startDate: string,
    endDate: string
): Promise<Expense[]> {
    const scope = normalizeScope(scopeInput);
    const query = new URLSearchParams({
        orgId: scope.orgId,
        locationId: scope.locationId,
        startDate,
        endDate,
    });
    const payload = await requestExpenses(`/api/v1/expenses?${query.toString()}`);
    return (payload.expenses || []).map(mapExpense);
}

/**
 * The API remains the authority. Polling keeps the existing dashboard
 * subscription UX without reopening direct Firestore access.
 */
export function subscribeToExpenses(
    scopeInput: ExpenseScope,
    callback: (expenses: Expense[]) => void,
    onError?: (error: Error) => void,
    range?: { startDate: string; endDate: string }
): Unsubscribe {
    const scope = normalizeScope(scopeInput);
    let active = true;
    let loading = false;
    const now = new Date();
    const startDate = range?.startDate || `${now.getFullYear()}-01-01`;
    const endDate = range?.endDate || `${now.getFullYear()}-12-31`;
    const refresh = async () => {
        if (!active || loading) return;
        loading = true;
        try {
            const expenses = await getExpensesByDateRange(scope, startDate, endDate);
            if (active) callback(expenses);
        } catch (error) {
            if (active) {
                onError?.(error instanceof Error ? error : new Error(String(error)));
            }
        } finally {
            loading = false;
        }
    };
    void refresh();
    const interval = typeof window !== 'undefined'
        ? window.setInterval(() => void refresh(), 30_000)
        : null;
    const onFocus = () => void refresh();
    if (typeof window !== 'undefined') window.addEventListener('focus', onFocus);
    return () => {
        active = false;
        if (interval !== null) window.clearInterval(interval);
        if (typeof window !== 'undefined') {
            window.removeEventListener('focus', onFocus);
        }
    };
}

export async function addExpense(input: ExpenseWriteInput): Promise<Expense> {
    const scope = scopeFromWrite(input);
    const amountMinor = input.amountMinor ?? (
        input.amount !== undefined && input.currency
            ? majorToMinor(input.amount, input.currency)
            : Number.NaN
    );
    if (!Number.isSafeInteger(amountMinor)) {
        throw new Error('Expense amountMinor and currency are required');
    }
    const idempotencyKey = input.idempotencyKey || randomIdempotencyKey();
    const payload = await requestExpenses('/api/v1/expenses', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
            ...scope,
            category: input.category,
            amountMinor,
            currency: input.currency,
            description: input.description,
            date: input.date,
            recurring: input.recurring,
            recurrenceInterval: input.recurrenceInterval,
            receiptUrl: input.receiptUrl,
            idempotencyKey,
        }),
    });
    if (!payload.expense) throw new Error('The expense was not returned');
    return mapExpense(payload.expense);
}

export async function updateExpense(
    id: string,
    updates: Partial<Expense> & ExpenseScope
): Promise<Expense> {
    const payload = await requestExpenses(
        `/api/v1/expenses/${encodeURIComponent(id)}`,
        {
            method: 'PATCH',
            body: JSON.stringify({
                orgId: updates.orgId,
                locationId: updates.locationId,
                category: updates.category,
                amountMinor: updates.amountMinor ??
                    (updates.amount === undefined || !updates.currency
                        ? undefined
                        : majorToMinor(updates.amount, updates.currency)),
                currency: updates.currency,
                description: updates.description,
                date: updates.date,
                recurring: updates.recurring,
                recurrenceInterval: updates.recurrenceInterval,
                receiptUrl: updates.receiptUrl,
            }),
        }
    );
    if (!payload.expense) throw new Error('The expense was not returned');
    return mapExpense(payload.expense);
}

export async function deleteExpense(
    id: string,
    scope: ExpenseScope,
    reason = 'user_requested'
): Promise<Expense> {
    const payload = await requestExpenses(
        `/api/v1/expenses/${encodeURIComponent(id)}`,
        {
            method: 'DELETE',
            body: JSON.stringify({ ...scope, reason }),
        }
    );
    if (!payload.expense) throw new Error('The expense was not returned');
    return mapExpense(payload.expense);
}

export async function getMonthlyExpensesSummary(
    scope: ExpenseScope,
    year: number,
    month: number
): Promise<{ total: number; byCategory: Record<string, number> }> {
    const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
    const lastDay = new Date(year, month, 0).getDate();
    const endDate =
        `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    const expenses = await getExpensesByDateRange(scope, startDate, endDate);
    return {
        total: expenses.reduce((sum, expense) => sum + expense.amount, 0),
        byCategory: expenses.reduce((categories, expense) => {
            categories[expense.category] =
                (categories[expense.category] || 0) + expense.amount;
            return categories;
        }, {} as Record<string, number>),
    };
}
