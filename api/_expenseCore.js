import { createHash } from 'node:crypto';
import { getAdminDb } from './_firebaseAdmin.js';

const SCHEMA_VERSION = 1;
const MAX_LIST_RESULTS = 500;
const MAX_RANGE_DAYS = 366;
const MAX_AMOUNT_MINOR = 999_999_999_999;
const EXPENSE_CATEGORIES = new Set([
    'ingredients',
    'rent',
    'utilities',
    'payroll',
    'marketing',
    'equipment',
    'maintenance',
    'other',
]);
const RECURRENCE_INTERVALS = new Set(['daily', 'weekly', 'monthly']);

export class ExpenseCoreError extends Error {
    constructor(statusCode, code, message) {
        super(message);
        this.name = 'ExpenseCoreError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

function expenseError(statusCode, code, message) {
    throw new ExpenseCoreError(statusCode, code, message);
}

function cleanIdentifier(value, field) {
    const identifier = String(value || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(identifier)) {
        expenseError(400, 'invalid_expense_scope', `A valid ${field} is required`);
    }
    return identifier;
}

function cleanIdempotencyKey(value) {
    const key = String(value || '').trim();
    if (
        key.length < 8 ||
        key.length > 128 ||
        !/^[a-zA-Z0-9._:-]+$/.test(key)
    ) {
        expenseError(
            400,
            'idempotency_key_required',
            'A valid idempotency key is required'
        );
    }
    return key;
}

function cleanText(value, field, maxLength, { required = true } = {}) {
    if (value === undefined || value === null) {
        if (required) expenseError(400, 'invalid_expense', `${field} is required`);
        return '';
    }
    if (typeof value !== 'string') {
        expenseError(400, 'invalid_expense', `${field} must be text`);
    }
    const text = value.normalize('NFC').trim();
    if (
        text.length > maxLength ||
        /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text) ||
        (required && !text)
    ) {
        expenseError(400, 'invalid_expense', `${field} is invalid`);
    }
    return text;
}

function cleanDate(value, field = 'date') {
    const text = String(value || '');
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (!match) {
        expenseError(400, 'invalid_expense_date', `${field} must use YYYY-MM-DD`);
    }
    const date = new Date(Date.UTC(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3])
    ));
    if (
        date.getUTCFullYear() !== Number(match[1]) ||
        date.getUTCMonth() !== Number(match[2]) - 1 ||
        date.getUTCDate() !== Number(match[3])
    ) {
        expenseError(400, 'invalid_expense_date', `${field} is not a calendar date`);
    }
    return text;
}

function rangeDays(startDate, endDate) {
    const start = cleanDate(startDate, 'startDate');
    const end = cleanDate(endDate, 'endDate');
    if (start > end) {
        expenseError(
            400,
            'invalid_expense_date_range',
            'startDate must not be after endDate'
        );
    }
    const days = Math.floor(
        (Date.parse(`${end}T00:00:00.000Z`) -
            Date.parse(`${start}T00:00:00.000Z`)) /
        86_400_000
    ) + 1;
    if (days > MAX_RANGE_DAYS) {
        expenseError(
            400,
            'expense_date_range_too_large',
            `Expense ranges are limited to ${MAX_RANGE_DAYS} days`
        );
    }
    return { startDate: start, endDate: end };
}

function cleanCurrency(value) {
    const currency = String(value || '').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
        expenseError(
            422,
            'invalid_expense_currency',
            'Currency must be an ISO 4217 code'
        );
    }
    return currency;
}

function currencyFractionDigits(value) {
    const currency = cleanCurrency(value);
    let digits;
    try {
        digits = new Intl.NumberFormat('en', {
            style: 'currency',
            currency,
        }).resolvedOptions().maximumFractionDigits;
    } catch {
        expenseError(
            422,
            'invalid_expense_currency',
            'Currency must be an ISO 4217 code'
        );
    }
    if (!Number.isSafeInteger(digits) || digits < 0 || digits > 4) {
        expenseError(
            422,
            'unsupported_expense_currency',
            'Currency minor-unit precision is not supported'
        );
    }
    return digits;
}

function cleanAmountMinor(value) {
    const amountMinor = Number(value);
    if (
        !Number.isSafeInteger(amountMinor) ||
        amountMinor <= 0 ||
        amountMinor > MAX_AMOUNT_MINOR
    ) {
        expenseError(
            422,
            'invalid_expense_amount',
            'Expense amount must be positive integer minor units'
        );
    }
    return amountMinor;
}

function cleanCategory(value) {
    const category = String(value || '').trim().toLowerCase();
    if (!EXPENSE_CATEGORIES.has(category)) {
        expenseError(422, 'invalid_expense_category', 'Expense category is invalid');
    }
    return category;
}

function cleanRecurring(value) {
    if (value === undefined) return false;
    if (typeof value !== 'boolean') {
        expenseError(422, 'invalid_expense_recurrence', 'recurring must be boolean');
    }
    return value;
}

function cleanRecurrenceInterval(value, recurring) {
    if (!recurring) return null;
    if (value === undefined || value === null || value === '') return 'monthly';
    const interval = String(value).trim().toLowerCase();
    if (!RECURRENCE_INTERVALS.has(interval)) {
        expenseError(
            422,
            'invalid_expense_recurrence',
            'Recurrence interval is invalid'
        );
    }
    return interval;
}

function cleanReceiptUrl(value) {
    if (value === undefined || value === null || value === '') return null;
    const text = cleanText(value, 'receiptUrl', 2_048);
    let parsed;
    try {
        parsed = new URL(text);
    } catch {
        expenseError(422, 'invalid_expense_receipt', 'Receipt URL is invalid');
    }
    if (parsed.protocol !== 'https:') {
        expenseError(422, 'invalid_expense_receipt', 'Receipt URL must use HTTPS');
    }
    return parsed.toString();
}

function digest(value) {
    return createHash('sha256').update(String(value)).digest('hex');
}

function deterministicId(...parts) {
    return digest(parts.join('\u0000')).slice(0, 40);
}

function asDate(value) {
    if (value?.toDate instanceof Function) return value.toDate();
    if (value instanceof Date) return value;
    const parsed = value ? new Date(value) : null;
    return parsed && Number.isFinite(parsed.getTime()) ? parsed : null;
}

function serializeExpense(id, expense) {
    const fractionDigits = currencyFractionDigits(expense.currency);
    return {
        id,
        orgId: expense.orgId,
        locationId: expense.locationId,
        restaurantId: expense.restaurantId || expense.locationId,
        category: expense.category,
        amountMinor: expense.amountMinor,
        amount: expense.amountMinor / (10 ** fractionDigits),
        currency: expense.currency,
        description: expense.description,
        date: expense.date,
        recurring: Boolean(expense.recurring),
        ...(expense.recurrenceInterval
            ? { recurrenceInterval: expense.recurrenceInterval }
            : {}),
        ...(expense.receiptUrl ? { receiptUrl: expense.receiptUrl } : {}),
        status: expense.status || 'active',
        voided: expense.status === 'voided' || expense.voided === true,
        createdAt: asDate(expense.createdAt) || null,
        updatedAt: asDate(expense.updatedAt) || null,
        schemaVersion: Number(expense.schemaVersion || SCHEMA_VERSION),
    };
}

async function loadLocationCurrency(target, orgId, locationId) {
    const locationRef = target.collection('locations').doc(locationId);
    const snapshot = await locationRef.get();
    const location = snapshot.data() || {};
    if (!snapshot.exists || location.orgId !== orgId) {
        expenseError(404, 'expense_location_not_found', 'Location was not found');
    }
    return cleanCurrency(location.currency);
}

function normalizedCreate(command, locationCurrency) {
    const orgId = cleanIdentifier(command.orgId, 'organization');
    const locationId = cleanIdentifier(command.locationId, 'location');
    const suppliedCurrency = command.currency
        ? cleanCurrency(command.currency)
        : locationCurrency;
    if (suppliedCurrency !== locationCurrency) {
        expenseError(
            409,
            'expense_currency_mismatch',
            'Expense currency must match the location currency'
        );
    }
    const recurring = cleanRecurring(command.recurring);
    return {
        orgId,
        locationId,
        currency: locationCurrency,
        category: cleanCategory(command.category),
        amountMinor: cleanAmountMinor(command.amountMinor),
        description: cleanText(command.description, 'description', 500),
        date: cleanDate(command.date),
        recurring,
        recurrenceInterval: cleanRecurrenceInterval(
            command.recurrenceInterval,
            recurring
        ),
        receiptUrl: cleanReceiptUrl(command.receiptUrl),
    };
}

export async function createExpense(command, actor, {
    db = getAdminDb(),
    now = new Date(),
} = {}) {
    const orgId = cleanIdentifier(command.orgId, 'organization');
    const locationId = cleanIdentifier(command.locationId, 'location');
    const idempotencyKey = cleanIdempotencyKey(command.idempotencyKey);
    const receiptId = deterministicId('expense-create', orgId, locationId, idempotencyKey);
    const expenseId = deterministicId('expense', orgId, locationId, idempotencyKey);
    const receiptRef = db.collection('expenseIdempotency').doc(receiptId);
    const expenseRef = db.collection('expenses').doc(expenseId);
    const locationRef = db.collection('locations').doc(locationId);
    const auditRef = db.collection('auditEvents').doc();

    return db.runTransaction(async (transaction) => {
        const receiptSnapshot = await transaction.get(receiptRef);
        const locationSnapshot = await transaction.get(locationRef);
        const location = locationSnapshot.data() || {};
        if (!locationSnapshot.exists || location.orgId !== orgId) {
            expenseError(404, 'expense_location_not_found', 'Location was not found');
        }
        const normalized = normalizedCreate(command, cleanCurrency(location.currency));
        const requestHash = digest(JSON.stringify(normalized));

        if (receiptSnapshot.exists) {
            const receipt = receiptSnapshot.data() || {};
            if (
                receipt.orgId !== orgId ||
                receipt.locationId !== locationId ||
                receipt.requestHash !== requestHash
            ) {
                expenseError(
                    409,
                    'idempotency_conflict',
                    'The idempotency key was already used for another expense'
                );
            }
            const existingSnapshot = await transaction.get(expenseRef);
            if (!existingSnapshot.exists) {
                expenseError(
                    409,
                    'expense_receipt_incomplete',
                    'The expense receipt is incomplete'
                );
            }
            return {
                created: false,
                replayed: true,
                expense: serializeExpense(expenseId, existingSnapshot.data()),
            };
        }

        const record = {
            ...normalized,
            restaurantId: locationId,
            status: 'active',
            voided: false,
            createdBy: actor?.uid || null,
            updatedBy: actor?.uid || null,
            createdAt: now,
            updatedAt: now,
            schemaVersion: SCHEMA_VERSION,
        };
        transaction.create(expenseRef, record);
        transaction.create(receiptRef, {
            orgId,
            locationId,
            operation: 'create',
            expenseId,
            requestHash,
            actorUid: actor?.uid || null,
            createdAt: now,
            expiresAt: new Date(now.getTime() + 30 * 86_400_000),
            schemaVersion: SCHEMA_VERSION,
        });
        transaction.create(auditRef, {
            orgId,
            locationId,
            type: 'expense.created',
            expenseId,
            actorUid: actor?.uid || null,
            actorRole: actor?.role || null,
            amountMinor: record.amountMinor,
            currency: record.currency,
            requestId: command.requestId || null,
            createdAt: now,
            schemaVersion: SCHEMA_VERSION,
        });
        return {
            created: true,
            replayed: false,
            expense: serializeExpense(expenseId, record),
        };
    });
}

export async function updateExpenseRecord(command, actor, {
    db = getAdminDb(),
    now = new Date(),
} = {}) {
    const expenseId = cleanIdentifier(command.expenseId, 'expense');
    const orgId = cleanIdentifier(command.orgId, 'organization');
    const locationId = cleanIdentifier(command.locationId, 'location');
    const expenseRef = db.collection('expenses').doc(expenseId);
    const auditRef = db.collection('auditEvents').doc();

    return db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(expenseRef);
        const existing = snapshot.data() || {};
        if (
            !snapshot.exists ||
            existing.orgId !== orgId ||
            existing.locationId !== locationId
        ) {
            expenseError(404, 'expense_not_found', 'Expense was not found');
        }
        if (existing.status === 'voided' || existing.voided === true) {
            expenseError(409, 'expense_voided', 'A voided expense cannot be edited');
        }
        if (
            command.currency !== undefined &&
            cleanCurrency(command.currency) !== existing.currency
        ) {
            expenseError(
                409,
                'expense_currency_immutable',
                'Expense currency cannot be changed'
            );
        }
        const recurring = command.recurring === undefined
            ? Boolean(existing.recurring)
            : cleanRecurring(command.recurring);
        const patch = {
            category: command.category === undefined
                ? existing.category
                : cleanCategory(command.category),
            amountMinor: command.amountMinor === undefined
                ? existing.amountMinor
                : cleanAmountMinor(command.amountMinor),
            description: command.description === undefined
                ? existing.description
                : cleanText(command.description, 'description', 500),
            date: command.date === undefined
                ? existing.date
                : cleanDate(command.date),
            recurring,
            recurrenceInterval: cleanRecurrenceInterval(
                command.recurrenceInterval === undefined
                    ? existing.recurrenceInterval
                    : command.recurrenceInterval,
                recurring
            ),
            receiptUrl: command.receiptUrl === undefined
                ? existing.receiptUrl || null
                : cleanReceiptUrl(command.receiptUrl),
            updatedBy: actor?.uid || null,
            updatedAt: now,
        };
        transaction.update(expenseRef, patch);
        transaction.create(auditRef, {
            orgId,
            locationId,
            type: 'expense.updated',
            expenseId,
            actorUid: actor?.uid || null,
            actorRole: actor?.role || null,
            changedFields: Object.keys(patch).filter(
                (field) => !['updatedBy', 'updatedAt'].includes(field) &&
                    patch[field] !== existing[field]
            ),
            requestId: command.requestId || null,
            createdAt: now,
            schemaVersion: SCHEMA_VERSION,
        });
        return {
            changed: true,
            expense: serializeExpense(expenseId, { ...existing, ...patch }),
        };
    });
}

export async function voidExpenseRecord(command, actor, {
    db = getAdminDb(),
    now = new Date(),
} = {}) {
    const expenseId = cleanIdentifier(command.expenseId, 'expense');
    const orgId = cleanIdentifier(command.orgId, 'organization');
    const locationId = cleanIdentifier(command.locationId, 'location');
    const expenseRef = db.collection('expenses').doc(expenseId);
    const auditRef = db.collection('auditEvents').doc();

    return db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(expenseRef);
        const existing = snapshot.data() || {};
        if (
            !snapshot.exists ||
            existing.orgId !== orgId ||
            existing.locationId !== locationId
        ) {
            expenseError(404, 'expense_not_found', 'Expense was not found');
        }
        if (existing.status === 'voided' || existing.voided === true) {
            return {
                changed: false,
                replayed: true,
                expense: serializeExpense(expenseId, existing),
            };
        }
        const patch = {
            status: 'voided',
            voided: true,
            voidedBy: actor?.uid || null,
            voidedAt: now,
            updatedBy: actor?.uid || null,
            updatedAt: now,
        };
        transaction.update(expenseRef, patch);
        transaction.create(auditRef, {
            orgId,
            locationId,
            type: 'expense.voided',
            expenseId,
            actorUid: actor?.uid || null,
            actorRole: actor?.role || null,
            reason: cleanText(command.reason || 'user_requested', 'reason', 500),
            requestId: command.requestId || null,
            createdAt: now,
            schemaVersion: SCHEMA_VERSION,
        });
        return {
            changed: true,
            replayed: false,
            expense: serializeExpense(expenseId, { ...existing, ...patch }),
        };
    });
}

export async function listExpenses({
    orgId,
    locationId,
    startDate,
    endDate,
}, {
    db = getAdminDb(),
} = {}) {
    const safeOrgId = cleanIdentifier(orgId, 'organization');
    const safeLocationId = cleanIdentifier(locationId, 'location');
    const range = rangeDays(startDate, endDate);
    await loadLocationCurrency(db, safeOrgId, safeLocationId);
    const snapshot = await db.collection('expenses')
        .where('orgId', '==', safeOrgId)
        .where('locationId', '==', safeLocationId)
        .where('date', '>=', range.startDate)
        .where('date', '<=', range.endDate)
        .orderBy('date', 'desc')
        .limit(MAX_LIST_RESULTS + 1)
        .get();
    if (snapshot.docs.length > MAX_LIST_RESULTS) {
        expenseError(
            409,
            'expense_result_too_large',
            'Use a smaller date range to load expenses'
        );
    }
    return snapshot.docs
        .map((document) => serializeExpense(document.id, document.data()))
        .filter((expense) => expense.status !== 'voided' && !expense.voided);
}

export const __test__ = {
    cleanAmountMinor,
    cleanCurrency,
    cleanDate,
    currencyFractionDigits,
    deterministicId,
    normalizedCreate,
    rangeDays,
    serializeExpense,
};
