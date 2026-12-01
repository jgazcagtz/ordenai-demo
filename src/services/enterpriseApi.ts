import type {
    CreateOrderCommand,
    CatalogItem,
    CatalogItemOverride,
    CatalogScheduleWindow,
    CatalogWorkspace,
    EnterpriseOrder,
    EnterpriseOrderStatus,
    KdsMutationCommand,
    KdsTicket,
    KdsWorkspace,
    KitchenStation,
    Location,
    Organization,
    OrganizationInvitation,
    OrganizationMembership,
    OrganizationRole,
} from '../types/enterprise';
import { auth } from './firebase';
import type { BusinessType, BusinessCapabilities } from '../../shared/businessProfiles.js';

interface ApiEnvelope {
    ok?: boolean;
    code?: string;
    error?: string;
    requestId?: string;
}

export class EnterpriseApiError extends Error {
    readonly code?: string;
    readonly status: number;
    readonly requestId?: string;

    constructor(message: string, status: number, payload?: ApiEnvelope) {
        super(message);
        this.name = 'EnterpriseApiError';
        this.status = status;
        this.code = payload?.code;
        this.requestId = payload?.requestId;
    }
}

async function authenticatedHeaders(extra: Record<string, string> = {}) {
    const user = auth.currentUser;
    if (!user) {
        throw new EnterpriseApiError('Authentication is required', 401, {
            code: 'auth_required',
        });
    }
    const token = await user.getIdToken();
    return {
        Authorization: `Bearer ${token}`,
        ...extra,
    };
}

async function parseResponse<T extends ApiEnvelope>(response: Response): Promise<T> {
    const payload = await response.json().catch(() => ({
        error: 'The server returned an invalid response',
    })) as T;
    if (!response.ok) {
        throw new EnterpriseApiError(
            payload.error || 'The request could not be completed',
            response.status,
            payload
        );
    }
    return payload;
}

async function enterpriseFetch<T extends ApiEnvelope>(
    url: string,
    options: RequestInit = {}
): Promise<T> {
    const headers = await authenticatedHeaders(
        options.body ? { 'Content-Type': 'application/json' } : {}
    );
    return parseResponse<T>(await fetch(url, {
        ...options,
        headers: {
            ...headers,
            ...(options.headers || {}),
        },
    }));
}

export interface BootstrapOrganizationInput {
    businessType?: BusinessType;
    capabilityOverrides?: Partial<BusinessCapabilities>;
    organizationName: string;
    locationName: string;
    slug: string;
    country: string;
    timezone: string;
    currency: string;
    locale: string;
}

export type AuthenticatedOrderContext = Pick<
    CreateOrderCommand,
    'orgId' | 'locationId' | 'catalogSlug' | 'catalogRevision'
>;

export async function bootstrapOrganization(input: BootstrapOrganizationInput) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        organization: Pick<Organization, 'id' | 'name' | 'status'>;
        location: Location;
        membership: OrganizationMembership;
    }>(
        '/api/v1/organizations/bootstrap',
        {
            method: 'POST',
            body: JSON.stringify(input),
        }
    );
}

export async function updateBusinessProfile(orgId: string, locationId: string, businessType: BusinessType) {
    return enterpriseFetch<ApiEnvelope>(
        `/api/v1/organizations/${encodeURIComponent(orgId)}/locations/${encodeURIComponent(locationId)}/business-profile`,
        { method: 'PUT', body: JSON.stringify({ businessType, capabilityOverrides: {} }) }
    );
}

export interface DemoDraftImportInput {
    schemaVersion: 1;
    draftId: string;
    idempotencyKey: string;
    configuration: Record<string, unknown>;
    categories: string[];
    products: Array<Record<string, unknown>>;
}

export async function importDemoDraft(
    orgId: string,
    locationId: string,
    input: DemoDraftImportInput
) {
    return enterpriseFetch<ApiEnvelope & {
        replayed: boolean;
        receiptId: string;
        imported: {
            configuration: number;
            categories: number;
            products: number;
        };
        warnings: string[];
    }>(
        `/api/v1/organizations/${encodeURIComponent(orgId)}` +
        `/locations/${encodeURIComponent(locationId)}/demo-import`,
        {
            method: 'POST',
            headers: { 'X-Idempotency-Key': input.idempotencyKey },
            body: JSON.stringify(input),
        }
    );
}

export async function createDashboardOrder(
    command: Omit<CreateOrderCommand, 'source'>,
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        orderId: string;
        order: EnterpriseOrder;
    }>('/api/v1/orders', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
            ...command,
            source: 'dashboard',
            idempotencyKey,
        }),
    });
}

export async function updateOrderStatus(input: {
    orderId: string;
    orgId: string;
    locationId: string;
    status: EnterpriseOrderStatus;
}) {
    return enterpriseFetch<ApiEnvelope & {
        changed: boolean;
        replayed: boolean;
        order: EnterpriseOrder;
    }>(`/api/v1/orders/${encodeURIComponent(input.orderId)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
            orgId: input.orgId,
            locationId: input.locationId,
            status: input.status,
        }),
    });
}

export type ReservationStatusCommand =
    | 'confirmed'
    | 'seated'
    | 'completed'
    | 'cancelled'
    | 'no-show';

export async function updateReservationStatus(input: {
    reservationId: string;
    orgId: string;
    locationId: string;
    status: ReservationStatusCommand;
}) {
    return enterpriseFetch<ApiEnvelope & {
        changed: boolean;
        replayed: boolean;
        reservation: {
            id: string;
            status: ReservationStatusCommand;
            date: string;
            time: string;
            guests: number;
            tableId: string;
            tableName: string;
        };
    }>(`/api/v1/reservations/${encodeURIComponent(input.reservationId)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
            orgId: input.orgId,
            locationId: input.locationId,
            status: input.status,
        }),
    });
}

export interface CreateDashboardReservationInput {
    orgId: string;
    locationId: string;
    date: string;
    time: string;
    guests: number;
    customer: {
        name: string;
        phone: string;
        email?: string;
        marketingConsent?: boolean;
    };
    tableId?: string;
    notes?: string;
    locale?: string;
}

export async function createDashboardReservation(
    input: CreateDashboardReservationInput,
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        confirmationToken: string | null;
        reservation: {
            id: string;
            status: ReservationStatusCommand;
            date: string;
            time: string;
            guests: number;
            durationMinutes: number;
            timezone: string;
            tableId: string;
            tableName: string;
        };
    }>('/api/v1/reservations', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
            ...input,
            idempotencyKey,
        }),
    });
}

export type InventoryAdjustmentReason =
    | 'count'
    | 'waste'
    | 'adjustment';

export async function adjustInventory(input: {
    orgId: string;
    locationId: string;
    productId: string;
    quantityDelta: number;
    reason: InventoryAdjustmentReason;
    note?: string;
    idempotencyKey: string;
}) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        productId: string;
        previousQuantity: number;
        stockQuantity: number;
        ledgerId: string;
    }>('/api/v1/inventory/adjustments', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': input.idempotencyKey },
        body: JSON.stringify(input),
    });
}

export type InventoryCanonicalUnit = 'each' | 'g' | 'ml';

export interface InventoryIngredient {
    id: string;
    orgId: string;
    name: string;
    sku: string;
    canonicalUnit: InventoryCanonicalUnit;
    quantityScale: number;
    reorderPointScaled: number;
    reorderQuantityScaled: number;
    active: boolean;
    createdAt: string | null;
    updatedAt: string | null;
    schemaVersion: number;
}

export interface InventorySupplier {
    id: string;
    orgId: string;
    name: string;
    currency: string;
    active: boolean;
    leadTimeDays: number;
    createdAt: string | null;
    updatedAt: string | null;
    schemaVersion: number;
}

export interface InventoryStock {
    id: string;
    orgId: string;
    locationId: string;
    ingredientId: string;
    canonicalUnit: InventoryCanonicalUnit;
    quantityScale: number;
    currency: string;
    quantityScaled: number;
    inventoryValueMinor: number;
    averageCostPerCanonicalUnitMinor: number;
    updatedAt: string | null;
    schemaVersion: number;
}

export interface InventoryRecipeItem {
    ingredientId: string;
    name: string;
    quantityScaled: number;
    canonicalUnit: InventoryCanonicalUnit;
    quantityScale: number;
}

export interface InventoryRecipe {
    id: string;
    orgId: string;
    locationId: string;
    productId: string;
    yieldQuantityScaled: number;
    yieldScale: number;
    revision: number;
    items: InventoryRecipeItem[];
    updatedAt: string | null;
    schemaVersion: number;
}

export type InventoryPurchaseOrderStatus =
    | 'draft'
    | 'submitted'
    | 'partially_received'
    | 'received'
    | 'cancelled';

export interface InventoryPurchaseOrder {
    id: string;
    orgId: string;
    locationId: string;
    supplierId: string;
    supplierSnapshot: {
        id: string;
        name: string;
        currency: string;
    };
    currency: string;
    status: InventoryPurchaseOrderStatus;
    reference: string;
    note: string;
    estimatedTotalMinor: number;
    receivedTotalMinor: number;
    items: Array<{
        ingredientId: string;
        name: string;
        canonicalUnit: InventoryCanonicalUnit;
        quantityScale: number;
        orderedQuantityScaled: number;
        receivedQuantityScaled: number;
        estimatedCostMinor: number;
        enteredQuantity: string;
        enteredUnit: string;
    }>;
    createdAt: string | null;
    submittedAt: string | null;
    receivedAt: string | null;
    cancelledAt: string | null;
    updatedAt: string | null;
    schemaVersion: number;
}

export interface InventoryStockCount {
    id: string;
    orgId: string;
    locationId: string;
    status: 'open' | 'completed' | 'cancelled';
    note: string;
    items: Array<{
        ingredientId: string;
        name: string;
        canonicalUnit: InventoryCanonicalUnit;
        quantityScale: number;
        expectedQuantityScaled: number;
        countedQuantityScaled: number | null;
        varianceQuantityScaled: number | null;
        ledgerId: string;
    }>;
    startedAt: string | null;
    completedAt: string | null;
    cancelledAt: string | null;
    updatedAt: string | null;
    schemaVersion: number;
}

export interface InventoryReorderSignal {
    ingredientId: string;
    name: string;
    canonicalUnit: InventoryCanonicalUnit;
    quantityScale: number;
    quantityScaled: number;
    reorderPointScaled: number;
    reorderQuantityScaled: number;
    status: 'out_of_stock' | 'low_stock';
}

export interface InventoryWorkspace {
    directStocks?: Array<{ id: string; productId: string; saleUnit: string; quantityScale: number; quantityScaled: number; inventoryValueMinor: number; currency: string; availableQuantityScaled?: number; lotTracking?: boolean; lots?: Array<{ id: string; label: string; expiresOn: string; quantityScaled: number }> }>;
    pagination?: { pageSize: number; totalItems: number | null; nextCursor: string | null };
    orgId: string;
    locationId: string;
    currency: string;
    ingredients: InventoryIngredient[];
    suppliers: InventorySupplier[];
    stocks: InventoryStock[];
    recipes: InventoryRecipe[];
    purchaseOrders: InventoryPurchaseOrder[];
    stockCounts: InventoryStockCount[];
    reorderSignals: InventoryReorderSignal[];
    unitConversions: Array<{
        unit: string;
        canonicalUnit: InventoryCanonicalUnit;
        sourceScale: number;
    }>;
}

export async function getInventoryWorkspace(input: {
    orgId: string;
    locationId: string;
    pageSize?: number;
    cursor?: string;
}) {
    const query = new URLSearchParams(Object.entries(input).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
    const payload = await enterpriseFetch<ApiEnvelope & {
        workspace: InventoryWorkspace;
    }>(`/api/v1/inventory/workspace?${query.toString()}`);
    return payload.workspace;
}

export async function adjustDirectStock(input: {
    orgId: string; locationId: string; productId: string; reason: 'count' | 'receiving' | 'waste' | 'adjustment';
    quantityDeltaScaled?: number; countedQuantityScaled?: number; expectedQuantityScaled?: number;
    inventoryValueDeltaMinor?: number; idempotencyKey: string; note?: string;
    lotTracking?: boolean; lot?: { id: string; label: string; expiresOn: string }; lotId?: string;
}) {
    return enterpriseFetch<ApiEnvelope & { created: boolean; replayed: boolean }>('/api/v1/inventory/adjustments', {
        method: 'POST', headers: { 'X-Idempotency-Key': input.idempotencyKey }, body: JSON.stringify(input),
    });
}

export async function createInventoryIngredient(
    input: {
        orgId: string;
        locationId: string;
        name: string;
        sku?: string;
        canonicalUnit: InventoryCanonicalUnit;
        reorderPointScaled?: number;
        reorderQuantityScaled?: number;
    },
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        ingredient: InventoryIngredient;
    }>('/api/v1/inventory/ingredients', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ ...input, idempotencyKey }),
    });
}

export async function createInventorySupplier(
    input: {
        orgId: string;
        locationId: string;
        name: string;
        currency: string;
        leadTimeDays: number;
    },
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        supplier: InventorySupplier;
    }>('/api/v1/inventory/suppliers', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ ...input, idempotencyKey }),
    });
}

export async function saveInventoryRecipe(
    input: {
        orgId: string;
        locationId: string;
        productId: string;
        yieldQuantityScaled: number;
        items: Array<{
            ingredientId: string;
            quantityScaled: number;
        }>;
    },
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        recipe: InventoryRecipe;
    }>('/api/v1/inventory/recipes', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ ...input, idempotencyKey }),
    });
}

export async function receiveInventory(
    input: {
        orgId: string;
        locationId: string;
        supplierId: string;
        currency: string;
        reference?: string;
        note?: string;
        items: Array<{
            ingredientId: string;
            quantityScaled: number;
            totalCostMinor: number;
        }>;
    },
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        receivingId: string;
        currency: string;
        totalCostMinor: number;
        movements: Array<{
            ingredientId: string;
            previousQuantityScaled: number;
            quantityScaled: number;
            ledgerId: string;
        }>;
    }>('/api/v1/inventory/receivings', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ ...input, idempotencyKey }),
    });
}

export async function adjustIngredientInventory(
    input: {
        orgId: string;
        locationId: string;
        ingredientId: string;
        quantityDeltaScaled: number;
        reason: InventoryAdjustmentReason;
        note?: string;
    },
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        ingredientId: string;
        previousQuantityScaled: number;
        quantityScaled: number;
        ledgerId: string;
    }>('/api/v1/inventory/adjustments', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ ...input, idempotencyKey }),
    });
}

export async function transferInventory(
    input: {
        orgId: string;
        sourceLocationId: string;
        destinationLocationId: string;
        ingredientId: string;
        quantityScaled: number;
        note?: string;
    },
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        transferId: string;
        ingredientId: string;
        sourceLocationId: string;
        destinationLocationId: string;
        quantityScaled: number;
        sourceQuantityScaled: number;
        destinationQuantityScaled: number;
        sourceLedgerId: string;
        destinationLedgerId: string;
    }>('/api/v1/inventory/transfers', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ ...input, idempotencyKey }),
    });
}

export async function createInventoryPurchaseOrder(
    input: {
        orgId: string;
        locationId: string;
        supplierId: string;
        currency: string;
        reference?: string;
        note?: string;
        items: Array<{
            ingredientId: string;
            quantity: string;
            unit: string;
            estimatedCostMinor: number;
        }>;
    },
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        purchaseOrder: InventoryPurchaseOrder;
    }>('/api/v1/inventory/purchase-orders', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
            ...input,
            action: 'create',
            idempotencyKey,
        }),
    });
}

export async function transitionInventoryPurchaseOrder(
    input: {
        orgId: string;
        locationId: string;
        purchaseOrderId: string;
        action: 'submit' | 'cancel';
    },
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        purchaseOrder: InventoryPurchaseOrder;
    }>('/api/v1/inventory/purchase-orders', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ ...input, idempotencyKey }),
    });
}

export async function receiveInventoryPurchaseOrder(
    input: {
        orgId: string;
        locationId: string;
        purchaseOrderId: string;
        reference?: string;
        note?: string;
        items: Array<{
            ingredientId: string;
            quantity: string;
            unit: string;
            totalCostMinor: number;
        }>;
    },
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        receivingId: string;
        purchaseOrder: InventoryPurchaseOrder;
    }>('/api/v1/inventory/purchase-orders', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
            ...input,
            action: 'receive',
            idempotencyKey,
        }),
    });
}

export async function startInventoryStockCount(
    input: {
        orgId: string;
        locationId: string;
        ingredientIds: string[];
        note?: string;
    },
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        stockCount: InventoryStockCount;
    }>('/api/v1/inventory/stock-counts', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
            ...input,
            action: 'start',
            idempotencyKey,
        }),
    });
}

export async function finalizeInventoryStockCount(
    input: {
        orgId: string;
        locationId: string;
        countId: string;
        items: Array<{
            ingredientId: string;
            quantity: string;
            unit: string;
        }>;
    },
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        stockCount: InventoryStockCount;
    }>('/api/v1/inventory/stock-counts', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
            ...input,
            action: 'finalize',
            idempotencyKey,
        }),
    });
}

export async function listMemberships(orgId: string) {
    const payload = await enterpriseFetch<ApiEnvelope & {
        memberships: OrganizationMembership[];
    }>(`/api/v1/organizations/${encodeURIComponent(orgId)}/memberships`);
    return payload.memberships;
}

export interface CreateOrganizationLocationInput {
    name: string;
    slug: string;
    country: string;
    timezone: string;
    currency: string;
    locale: string;
    taxMode: Location['taxMode'];
    taxRateBps: number;
}

export async function listLocations(orgId: string) {
    const payload = await enterpriseFetch<ApiEnvelope & {
        locations: Location[];
    }>(`/api/v1/organizations/${encodeURIComponent(orgId)}/locations`);
    return payload.locations;
}

export async function createLocation(
    orgId: string,
    input: CreateOrganizationLocationInput
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        location: Location;
    }>(`/api/v1/organizations/${encodeURIComponent(orgId)}/locations`, {
        method: 'POST',
        body: JSON.stringify(input),
    });
}

export type ActivationReadinessCheckId =
    | 'catalog_items'
    | 'business_hours'
    | 'fulfillment_methods'
    | 'contact_information'
    | 'organization_defaults'
    | 'location_defaults'
    | 'payment_handoff'
    | 'staff_invitation'
    | 'channel_verification'
    | 'canonical_test_order';

export interface ActivationReadinessCheck {
    id: ActivationReadinessCheckId;
    kind: 'blocker' | 'recommendation';
    status: 'complete' | 'action_required';
    evidence: {
          locale?: string;
          country?: string;
          currency?: string;
        timezone?: string;
        homeRegion?: string;
        locationPublishState?: string;
        itemCount?: number;
        availableItemCount?: number;
        daysConfigured?: number;
        methods?: string[];
        providers?: string[];
        invitationCount?: number;
        channels?: string[];
        canonicalOrderCount?: number;
    };
}

export interface ActivationReadiness {
    organization: {
        id: string;
        name: string;
        status: string;
    };
    location: {
        id: string;
        name: string;
        slug: string;
    };
    summary: {
        completed: number;
        total: number;
        blockersCompleted: number;
        blockersTotal: number;
        canPublish: boolean;
    };
    canPublish: boolean;
    publishBlockers: ActivationReadinessCheck[];
    recommendations: ActivationReadinessCheck[];
    checks: ActivationReadinessCheck[];
    actorRole: OrganizationRole | 'platform_admin';
    checkedAt: string;
    requestId?: string;
}

export async function getActivationReadiness(
    orgId: string,
    locationId: string
) {
    return enterpriseFetch<ApiEnvelope & ActivationReadiness>(
        `/api/v1/organizations/${encodeURIComponent(orgId)}` +
        `/locations/${encodeURIComponent(locationId)}/readiness`
    );
}

export interface CreateInvitationInput {
    email: string;
    role: Exclude<OrganizationRole, 'org_owner'>;
    locationIds: string[];
    expiresInHours?: number;
}

export interface InvitationReceipt {
    invitationId: string;
    token: string;
    expiresAt: string;
    invitation: Pick<
        OrganizationInvitation,
        'orgId' | 'email' | 'role' | 'locationIds' | 'status'
    >;
}

export async function createInvitation(orgId: string, input: CreateInvitationInput) {
    return enterpriseFetch<ApiEnvelope & InvitationReceipt>(
        `/api/v1/organizations/${encodeURIComponent(orgId)}/invitations`,
        {
            method: 'POST',
            body: JSON.stringify(input),
        }
    );
}

export async function acceptInvitation(input: {
    orgId: string;
    invitationId: string;
    token: string;
}) {
    return enterpriseFetch<ApiEnvelope & {
        accepted: boolean;
        membership: OrganizationMembership;
    }>('/api/v1/invitations/accept', {
        method: 'POST',
        body: JSON.stringify(input),
    });
}

export type CustomerConsentStatus = 'unknown' | 'opted_in' | 'opted_out';

export type CustomerConsentSource =
    | 'customer_request'
    | 'web_form'
    | 'verbal'
    | 'written'
    | 'import'
    | 'staff_recorded';

export interface CrmCustomerRecord {
    id: string;
    orgId: string | null;
    locationId: string | null;
    restaurantId: string;
    name: string;
    phone: string;
    email: string;
    totalOrders: number;
    totalSpentMinor: number;
    totalSpent: number;
    currency: string;
    favoriteItems: string[];
    notes: string;
    tags: string[];
    consentStatus: CustomerConsentStatus;
    consentSource: string;
    marketingConsent: boolean;
    marketingOptOut: boolean;
    suppressed: boolean;
    suppressionReason: string;
    firstOrderDate: string | null;
    lastOrderDate: string | null;
    createdAt: string | null;
    updatedAt: string | null;
    schemaVersion: number;
}

export interface CrmCustomerScope {
    orgId: string;
    locationId: string;
}

export interface UpsertCrmCustomerInput extends CrmCustomerScope {
    name: string;
    phone?: string;
    email?: string;
    notes?: string;
    tags?: string[];
    consentStatus: CustomerConsentStatus;
    consentSource?: CustomerConsentSource;
}

export interface UpdateCrmCustomerInput extends CrmCustomerScope {
    name?: string;
    phone?: string;
    email?: string;
    notes?: string;
    tags?: string[];
    consentStatus?: CustomerConsentStatus;
    consentSource?: CustomerConsentSource;
}

export async function listCrmCustomers(
    scope: CrmCustomerScope,
    options: { includeSuppressed?: boolean; limit?: number } = {}
) {
    const query = new URLSearchParams({
        orgId: scope.orgId,
        locationId: scope.locationId,
        limit: String(options.limit || 200),
    });
    if (options.includeSuppressed) query.set('includeSuppressed', 'true');
    const payload = await enterpriseFetch<ApiEnvelope & {
        customers: CrmCustomerRecord[];
    }>(`/api/v1/customers?${query.toString()}`);
    return payload.customers;
}

export async function upsertCrmCustomer(
    input: UpsertCrmCustomerInput,
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        customer: CrmCustomerRecord;
    }>('/api/v1/customers', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify(input),
    });
}

export async function updateCrmCustomer(
    customerId: string,
    input: UpdateCrmCustomerInput,
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        changed: boolean;
        replayed: boolean;
        customer: CrmCustomerRecord;
    }>(`/api/v1/customers/${encodeURIComponent(customerId)}`, {
        method: 'PATCH',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify(input),
    });
}

export async function suppressCrmCustomer(
    customerId: string,
    input: CrmCustomerScope & {
        reason:
            | 'customer_request'
            | 'privacy_request'
            | 'duplicate'
            | 'invalid_contact'
            | 'other';
    },
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        changed: boolean;
        replayed: boolean;
        customer: CrmCustomerRecord;
    }>(`/api/v1/customers/${encodeURIComponent(customerId)}/suppress`, {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify(input),
    });
}

export async function getKdsWorkspace(input: {
    orgId: string;
    locationId: string;
}) {
    const query = new URLSearchParams(input);
    const payload = await enterpriseFetch<ApiEnvelope & {
        workspace: KdsWorkspace;
    }>(`/api/v1/kds/workspace?${query.toString()}`);
    return payload.workspace;
}

export async function saveKitchenStation(
    input: {
        orgId: string;
        locationId: string;
        stationId?: string;
        name: string;
        code: string;
        active?: boolean;
        isDefault?: boolean;
        sortOrder?: number;
        routing: {
            productIds: string[];
            categoryIds: string[];
        };
        sla: {
            warningMinutes: number;
            criticalMinutes: number;
        };
    },
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        replayed: boolean;
        station: KitchenStation;
    }>('/api/v1/kds/stations', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify(input),
    });
}

export async function mutateKdsTicket(
    input: KdsMutationCommand,
    idempotencyKey: string
) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        changed: boolean;
        replayed: boolean;
        ticket: KdsTicket;
    }>('/api/v1/kds/mutations', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify(input),
    });
}

export async function getCatalogWorkspace(input: {
    orgId: string;
    locationId: string;
    pageSize?: number;
    cursor?: string;
    lookup?: string;
    search?: string;
}) {
    const query = new URLSearchParams(Object.entries(input).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
    const payload = await enterpriseFetch<ApiEnvelope & { workspace: CatalogWorkspace }>(`/api/v1/catalog/workspace?${query.toString()}`);
    const workspace = payload.workspace;
    if (input.pageSize || input.cursor || input.lookup || input.search) return workspace;
    const seen = new Set<string>();
    let cursor = workspace.pagination?.nextCursor;
    while (cursor) {
        if (seen.has(cursor)) throw new Error('invalid_catalog_pagination');
        seen.add(cursor);
        const nextQuery = new URLSearchParams({ orgId: input.orgId, locationId: input.locationId, pageSize: '100', cursor });
        const next = await enterpriseFetch<ApiEnvelope & { workspace: CatalogWorkspace }>(`/api/v1/catalog/workspace?${nextQuery}`);
        workspace.items.push(...next.workspace.items);
        cursor = next.workspace.pagination?.nextCursor;
    }
    return workspace;
}

export interface LocationPaymentHandoff {
    provider: string;
    label: string;
    url: string;
    enabled: boolean;
}

export async function getLocationPaymentHandoffs(input: {
    orgId: string;
    locationId: string;
}) {
    const query = new URLSearchParams(input);
    const payload = await enterpriseFetch<ApiEnvelope & {
        settings: {
            orgId: string;
            locationId: string;
            paymentHandoffs: LocationPaymentHandoff[];
        };
    }>(`/api/v1/location-settings/payment-handoffs?${query.toString()}`);
    return payload.settings;
}

export async function saveLocationPaymentHandoffs(input: {
    orgId: string;
    locationId: string;
    paymentHandoffs: LocationPaymentHandoff[];
}) {
    return enterpriseFetch<ApiEnvelope & {
        saved: boolean;
        publicMetadataSynchronized: boolean;
        settings: {
            orgId: string;
            locationId: string;
            paymentHandoffs: LocationPaymentHandoff[];
        };
    }>('/api/v1/location-settings/payment-handoffs', {
        method: 'PUT',
        body: JSON.stringify(input),
    });
}

export async function saveCatalogItem(input: {
    orgId: string;
    locationId: string;
    itemId: string;
    name: string;
    description?: string;
    imageUrl?: string;
    categoryId?: string;
    priceMinor: number;
    available: boolean;
    schedule?: CatalogScheduleWindow[] | null;
    modifiers?: CatalogItem['modifiers'];
    sku?: string;
    barcode?: string;
    brand?: string;
    packLabel?: string;
    inventoryMode?: 'untracked' | 'direct' | 'recipe';
    saleUnit?: 'each' | 'kg' | 'g' | 'l' | 'ml';
    quantityScale?: number;
}) {
    return enterpriseFetch<ApiEnvelope & {
        created: boolean;
        item: CatalogItem;
    }>('/api/v1/catalog/items', {
        method: 'POST',
        body: JSON.stringify(input),
    });
}

export async function saveCatalogOverride(input: {
    orgId: string;
    locationId: string;
    itemId: string;
    priceMinor?: number;
    available?: boolean;
    schedule?: CatalogScheduleWindow[] | null;
    modifiers?: CatalogItemOverride['modifiers'];
}) {
    return enterpriseFetch<ApiEnvelope & {
        saved: boolean;
        override: CatalogItemOverride;
    }>('/api/v1/catalog/overrides', {
        method: 'PUT',
        body: JSON.stringify(input),
    });
}

export async function publishCatalog(input: {
    orgId: string;
    locationId: string;
}) {
    return enterpriseFetch<ApiEnvelope & {
        published: boolean;
        replayed: boolean;
        revision: string;
    }>('/api/v1/catalog/publication', {
        method: 'POST',
        body: JSON.stringify(input),
    });
}

export async function unpublishCatalog(input: {
    orgId: string;
    locationId: string;
}) {
    return enterpriseFetch<ApiEnvelope & {
        published: boolean;
        replayed: boolean;
    }>('/api/v1/catalog/publication', {
        method: 'DELETE',
        body: JSON.stringify(input),
    });
}
