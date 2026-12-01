import { db } from './firebase';
import {
    collection,
    getDocs,
    onSnapshot,
    query,
    where,
} from 'firebase/firestore';
import type {
    DocumentData,
    Query,
    QueryDocumentSnapshot,
    Unsubscribe,
} from 'firebase/firestore';
import type { Customer } from '../types';
import {
    listCrmCustomers,
    suppressCrmCustomer,
    updateCrmCustomer,
    upsertCrmCustomer,
} from './enterpriseApi';
import { majorToMinor, minorToMajor } from '../utils/currency';
import type {
    CrmCustomerRecord,
    CustomerConsentSource,
    CustomerConsentStatus,
} from './enterpriseApi';

const COLLECTION = 'customers';

export interface CustomerScope {
    orgId: string;
    locationId: string;
    legacyRestaurantId?: string;
}

function toDate(value: unknown): Date | undefined {
    if (!value) return undefined;
    const candidate = typeof (value as { toDate?: () => Date }).toDate === 'function'
        ? (value as { toDate: () => Date }).toDate()
        : new Date(value as string | number | Date);
    return Number.isFinite(candidate.getTime()) ? candidate : undefined;
}

function normalizeConsentStatus(data: Record<string, unknown>): CustomerConsentStatus {
    if (
        data.consentStatus === 'unknown' ||
        data.consentStatus === 'opted_in' ||
        data.consentStatus === 'opted_out'
    ) {
        return data.consentStatus;
    }
    if (data.marketingOptOut === true) return 'opted_out';
    if (data.marketingConsent === true) return 'opted_in';
    return 'unknown';
}

function customerFromData(id: string, data: Record<string, unknown>): Customer {
    const currency = typeof data.currency === 'string' ? data.currency : undefined;
    const scoped = Boolean(data.orgId || data.locationId);
    let totalSpentMinor = Number.isSafeInteger(data.totalSpentMinor)
        ? Number(data.totalSpentMinor)
        : undefined;
    if (totalSpentMinor === undefined && currency) {
        totalSpentMinor = Math.max(
            0,
            majorToMinor(Number(data.totalSpent || 0), currency)
        );
    } else if (totalSpentMinor === undefined && !scoped) {
        // Truly unscoped legacy records historically used two decimals.
        totalSpentMinor = Math.max(
            0,
            majorToMinor(Number(data.totalSpent || 0), 'USD')
        );
    }
    const totalSpent = totalSpentMinor !== undefined && currency
        ? minorToMajor(totalSpentMinor, currency)
        : Math.max(0, Number(data.totalSpent || 0));
    return {
        id,
        orgId: typeof data.orgId === 'string' ? data.orgId : undefined,
        locationId: typeof data.locationId === 'string' ? data.locationId : undefined,
        restaurantId: String(data.restaurantId || data.locationId || ''),
        name: String(data.name || ''),
        phone: String(data.phone || ''),
        email: typeof data.email === 'string' ? data.email : undefined,
        totalOrders: Math.max(0, Number(data.totalOrders || 0)),
        totalSpentMinor,
        totalSpent,
        currency,
        lastOrderDate: toDate(data.lastOrderDate),
        firstOrderDate: toDate(data.firstOrderDate),
        favoriteItems: Array.isArray(data.favoriteItems)
            ? data.favoriteItems.map(String).slice(0, 10)
            : [],
        notes: typeof data.notes === 'string' ? data.notes : undefined,
        tags: Array.isArray(data.tags) ? data.tags.map(String).slice(0, 10) : [],
        consentStatus: normalizeConsentStatus(data),
        consentSource: typeof data.consentSource === 'string'
            ? data.consentSource
            : undefined,
        marketingConsent: data.marketingConsent === true,
        marketingOptOut: data.marketingOptOut === true,
        suppressed: data.suppressed === true,
        suppressionReason: typeof data.suppressionReason === 'string'
            ? data.suppressionReason
            : undefined,
        createdAt: toDate(data.createdAt) || new Date(0),
        updatedAt: toDate(data.updatedAt),
    };
}

function customerFromSnapshot(
    snapshot: QueryDocumentSnapshot<DocumentData>
): Customer {
    return customerFromData(snapshot.id, snapshot.data());
}

function customerFromApi(customer: CrmCustomerRecord): Customer {
    return customerFromData(
        customer.id,
        customer as unknown as Record<string, unknown>
    );
}

function sortedCustomers(customers: Customer[]) {
    return [...customers].sort((left, right) => {
        const orderDelta = right.totalOrders - left.totalOrders;
        return orderDelta || left.id.localeCompare(right.id);
    });
}

function scopedCustomer(customer: Customer, scope: CustomerScope) {
    return (
        customer.orgId === scope.orgId &&
        customer.locationId === scope.locationId
    ) || (
        !customer.orgId &&
        customer.restaurantId === scope.locationId
    );
}

/**
 * Real-time reads remain a compatibility enhancement while all customer
 * mutations and the authoritative initial list flow through the versioned API.
 */
export const subscribeToCustomers = (
    scopeOrRestaurantId: CustomerScope | string,
    callback: (customers: Customer[]) => void,
    onError?: (error: Error) => void
): Unsubscribe => {
    const legacyOnly = typeof scopeOrRestaurantId === 'string';
    const scope: CustomerScope = legacyOnly
        ? {
            orgId: scopeOrRestaurantId,
            locationId: scopeOrRestaurantId,
            legacyRestaurantId: scopeOrRestaurantId,
        }
        : scopeOrRestaurantId;
    const queryBuckets = new Map<string, Customer[]>();
    const unsubscribes: Unsubscribe[] = [];
    const emit = () => {
        const customers = new Map<string, Customer>();
        for (const bucket of queryBuckets.values()) {
            for (const customer of bucket) {
                if (
                    customer.suppressed !== true &&
                    (legacyOnly || scopedCustomer(customer, scope))
                ) {
                    customers.set(customer.id, customer);
                }
            }
        }
        callback(sortedCustomers([...customers.values()]));
    };
    const subscribe = (
        key: string,
        customerQuery: Query<DocumentData>
    ) => {
        unsubscribes.push(onSnapshot(customerQuery, (snapshot) => {
            queryBuckets.set(key, snapshot.docs.map(customerFromSnapshot));
            emit();
        }, (error) => {
            console.error('Error subscribing to customers:', error);
            onError?.(error);
        }));
    };

    if (legacyOnly) {
        subscribe('legacy', query(
            collection(db, COLLECTION),
            where('restaurantId', '==', scope.locationId)
        ));
    } else {
        subscribe('location', query(
            collection(db, COLLECTION),
            where('locationId', '==', scope.locationId)
        ));
        // Additive legacy records belong only to the UID-preserving default
        // location. Branches must never query the owner's full legacy scope.
        if (
            scope.legacyRestaurantId &&
            scope.legacyRestaurantId === scope.locationId
        ) {
            subscribe('legacy', query(
                collection(db, COLLECTION),
                where('restaurantId', '==', scope.legacyRestaurantId)
            ));
        }
    }

    return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
};

export async function listCustomers(
    scope: CustomerScope,
    options: { includeSuppressed?: boolean; limit?: number } = {}
) {
    const customers = await listCrmCustomers(scope, options);
    return sortedCustomers(customers.map(customerFromApi));
}

export async function getCustomerByPhone(
    scope: CustomerScope,
    phone: string
): Promise<Customer | null> {
    const normalizedPhone = phone.replace(/\D/g, '');
    const customers = await listCustomers(scope, { limit: 250 });
    return customers.find((customer) =>
        customer.phone.replace(/\D/g, '') === normalizedPhone
    ) || null;
}

export interface UpsertCustomerInput extends CustomerScope {
    name: string;
    phone?: string;
    email?: string;
    notes?: string;
    tags?: string[];
    consentStatus: CustomerConsentStatus;
    consentSource?: CustomerConsentSource;
}

export async function upsertCustomer(
    input: UpsertCustomerInput,
    idempotencyKey = crypto.randomUUID()
): Promise<Customer> {
    const result = await upsertCrmCustomer(input, idempotencyKey);
    return customerFromApi(result.customer);
}

export async function updateCustomerNotes(
    scope: CustomerScope,
    customerId: string,
    notes: string,
    idempotencyKey = crypto.randomUUID()
): Promise<Customer> {
    const result = await updateCrmCustomer(customerId, {
        orgId: scope.orgId,
        locationId: scope.locationId,
        notes,
    }, idempotencyKey);
    return customerFromApi(result.customer);
}

export async function suppressCustomer(
    scope: CustomerScope,
    customerId: string,
    reason:
        | 'customer_request'
        | 'privacy_request'
        | 'duplicate'
        | 'invalid_contact'
        | 'other',
    idempotencyKey = crypto.randomUUID()
): Promise<Customer> {
    const result = await suppressCrmCustomer(customerId, {
        orgId: scope.orgId,
        locationId: scope.locationId,
        reason,
    }, idempotencyKey);
    return customerFromApi(result.customer);
}

export async function getCustomerOrderHistory(
    scope: CustomerScope,
    customerPhone: string
) {
    const normalizedPhone = customerPhone.replace(/\D/g, '');
    const snapshot = await getDocs(query(
        collection(db, 'orders'),
        where('locationId', '==', scope.locationId)
    ));
    return snapshot.docs
        .filter((order) => {
            const data = order.data();
            if (data.orgId !== scope.orgId || data.locationId !== scope.locationId) {
                return false;
            }
            const phone = String(
                data.customer?.phone || data.customerPhone || ''
            ).replace(/\D/g, '');
            return phone === normalizedPhone;
        })
        .map((order) => ({
            id: order.id,
            ...order.data(),
            createdAt: toDate(order.data().createdAt) || new Date(0),
        }))
        .sort((left, right) =>
            right.createdAt.getTime() - left.createdAt.getTime()
        );
}
