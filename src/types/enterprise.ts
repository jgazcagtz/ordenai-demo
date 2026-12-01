import type { BusinessType, BusinessCapabilities } from '../../shared/businessProfiles';

export type SaleUnit = 'each' | 'kg' | 'g' | 'l' | 'ml';
export type InventoryMode = 'untracked' | 'direct' | 'recipe';
export interface RetailItemFields {
    sku?: string; barcode?: string; brand?: string; packLabel?: string;
    inventoryMode?: InventoryMode; saleUnit?: SaleUnit; quantityScale?: number;
}
export interface CatalogPagination { nextCursor: string | null; totalItems: number | null; pageSize: number; pageCount?: number; }
export interface FulfillmentWindowPolicy { allowAsap: boolean; windows: Array<{ id: string; label: string; daysOfWeek: number[]; startTime: string; endTime: string }>; }
export interface FulfillmentWindowSnapshot { id: string; label: string; date: string; startTime: string; endTime: string; timezone: string; startsAt: string; endsAt: string; }
export interface DeliveryPolicy { feeMinor: number; minimumOrderMinor: number; maxAdvanceDays?: number; zones?: Array<{id: string; name: string; feeMinor: number; minimumOrderMinor: number}>; fulfillmentWindows?: Partial<Record<'pickup' | 'delivery', FulfillmentWindowPolicy>>; }

export const ENTERPRISE_SCHEMA_VERSION = 1 as const;

export type OrganizationStatus = 'active' | 'suspended' | 'closed';

export type OrganizationRole =
    | 'org_owner'
    | 'org_admin'
    | 'location_manager'
    | 'cashier'
    | 'server'
    | 'kitchen'
    | 'analyst';

export type MembershipStatus = 'invited' | 'active' | 'suspended' | 'revoked';

export interface Organization {
    businessType?: BusinessType;
    capabilities?: BusinessCapabilities;
    capabilityOverrides?: Partial<BusinessCapabilities>;
    id: string;
    name: string;
    status: OrganizationStatus;
    homeRegion: string;
    defaultLocale: string;
    defaultCurrency: string;
    schemaVersion: typeof ENTERPRISE_SCHEMA_VERSION;
    legacyOwnerUid?: string;
    createdAt: Date | string;
    updatedAt: Date | string;
}

export interface Location {
    businessType?: BusinessType;
    capabilities?: BusinessCapabilities;
    capabilityOverrides?: Partial<BusinessCapabilities>;
    id: string;
    orgId: string;
    name: string;
    slug: string;
    country: string;
    timezone: string;
    currency: string;
    locale: string;
    taxMode: 'exclusive' | 'inclusive' | 'none';
    taxRateBps: number;
    publishState: 'draft' | 'published' | 'paused';
    fulfillmentMethods?: Array<'dine_in' | 'pickup' | 'delivery'>;
    businessHours?: BusinessHours;
    legacyRestaurantId?: string;
    schemaVersion: typeof ENTERPRISE_SCHEMA_VERSION;
    createdAt: Date | string;
    updatedAt: Date | string;
}

export interface OrganizationMembership {
    orgId: string;
    userId: string;
    role: OrganizationRole;
    locationIds: string[];
    status: MembershipStatus;
    invitedBy?: string;
    invitedAt?: Date | string;
    activatedAt?: Date | string;
    updatedAt: Date | string;
}

export interface OrganizationInvitation {
    id: string;
    orgId: string;
    email: string;
    role: Exclude<OrganizationRole, 'org_owner'>;
    locationIds: string[];
    status: 'pending' | 'accepted' | 'expired' | 'revoked';
    invitedBy: string;
    expiresAt: Date | string;
    acceptedBy?: string;
    acceptedAt?: Date | string;
    createdAt: Date | string;
    updatedAt: Date | string;
}

export type EnterpriseOrderSource = 'web' | 'whatsapp' | 'telegram' | 'dashboard';

export type EnterpriseOrderStatus =
    | 'pending'
    | 'accepted'
    | 'preparing'
    | 'ready'
    | 'completed'
    | 'rejected'
    | 'cancelled';

export type PaymentHandoffStatus =
    | 'not_required'
    | 'link_available'
    | 'link_opened'
    | 'awaiting_external_confirmation'
    | 'confirmed_external'
    | 'expired'
    | 'failed';

export interface CreateOrderItemCommand {
    productId: string;
    quantity?: number;
    quantityScaled?: number;
    saleUnit?: SaleUnit;
    modifierIds?: string[];
    notes?: string;
}

export interface CreateOrderCommand {
    orgId: string;
    locationId: string;
    catalogSlug: string;
    catalogRevision: string;
    source: EnterpriseOrderSource;
    idempotencyKey: string;
    quoteId?: string;
    quoteToken?: string;
    locale: string;
    items: CreateOrderItemCommand[];
    customer?: {
        name?: string;
        phone?: string;
        email?: string;
        marketingConsent?: boolean;
    };
    fulfillment: {
        type: 'dine_in' | 'pickup' | 'delivery';
        tableId?: string;
        reservationId?: string;
        address?: string;
        deliveryZoneId?: string;
        requestedAt?: string;
        requestedDate?: string;
        windowId?: string;
        notes?: string;
    };
    payment?: {
        method: 'cash' | 'payment_link' | 'other';
        handoffProvider?: string;
    };
}

export interface EnterpriseOrderItemSnapshot extends RetailItemFields {
    lineId?: string;
    quantityScaled?: number;
    productId: string;
    name: string;
    quantity: number;
    unitPriceMinor: number;
    modifiersMinor: number;
    lineTotalMinor: number;
    modifierIds: string[];
    modifiers: Array<{
        id: string;
        name: string;
        priceMinor: number;
    }>;
    notes?: string;
}

export interface EnterpriseOrder {
    id: string;
    orgId: string;
    locationId: string;
    schemaVersion: typeof ENTERPRISE_SCHEMA_VERSION;
    source: EnterpriseOrderSource;
    status: EnterpriseOrderStatus;
    paymentStatus: PaymentHandoffStatus;
    currency: string;
    timezone: string;
    locale: string;
    catalogSlug: string;
    catalogRevision: string;
    items: EnterpriseOrderItemSnapshot[];
    subtotalMinor: number;
    taxMinor: number;
    deliveryFeeMinor?: number;
    totalCostMinor?: number;
    totalMinor: number;
    customer?: {
        name?: string;
        phone?: string;
        email?: string;
        marketingConsent: boolean;
    };
    fulfillment: CreateOrderCommand['fulfillment'];
    fulfillmentWindow?: FulfillmentWindowSnapshot | null;
    createdAt: Date | string | null;
    updatedAt: Date | string | null;
}

export interface PublicCatalogItem extends RetailItemFields {
    id: string;
    name: string;
    description?: string;
    imageUrl?: string;
    categoryId?: string;
    priceMinor: number;
    available: boolean;
    modifiers?: Array<{
        id: string;
        name: string;
        priceMinor: number;
        available: boolean;
    }>;
}

export interface PublicCatalog {
    businessType?: BusinessType;
    capabilities?: BusinessCapabilities;
    capabilityOverrides?: Partial<BusinessCapabilities>;
    slug: string;
    orgId: string;
    locationId: string;
    published: boolean;
    revision: string;
    locale: string;
    currency: string;
    timezone: string;
    taxMode: Location['taxMode'];
    taxRateBps: number;
    fulfillmentMethods: Array<'dine_in' | 'pickup' | 'delivery'>;
    businessHours: BusinessHours;
    location: {
        name: string;
        description?: string;
        address?: string;
        phone?: string;
        email?: string;
        logoUrl?: string;
        primaryColor?: string;
    };
    paymentHandoffs?: Array<{
        provider: string;
        label: string;
        enabled: boolean;
    }>;
    items: PublicCatalogItem[];
    pagination?: CatalogPagination;
    deliveryPolicy?: DeliveryPolicy | null;
}

export type KdsItemStatus =
    | 'queued'
    | 'preparing'
    | 'ready'
    | 'served'
    | 'recalled';

export type KdsTicketStatus = 'queued' | 'preparing' | 'ready' | 'recalled';

export type KdsSlaState = 'on_track' | 'warning' | 'breached' | 'met';

export interface KitchenStation {
    id: string;
    orgId: string;
    locationId: string;
    name: string;
    code: string;
    active: boolean;
    isDefault: boolean;
    sortOrder: number;
    routing: {
        productIds: string[];
        categoryIds: string[];
    };
    sla: {
        warningMinutes: number;
        criticalMinutes: number;
    };
    createdAt: string | null;
    updatedAt: string | null;
    schemaVersion: typeof ENTERPRISE_SCHEMA_VERSION;
}

export interface KdsTicketItem {
    id: string;
    sourceIndex: number;
    productId: string;
    name: string;
    quantity: number;
    notes: string;
    stationId: string;
    status: KdsItemStatus;
    queuedAt: string | null;
    startedAt: string | null;
    readyAt: string | null;
    servedAt: string | null;
    recalledAt: string | null;
    updatedAt: string | null;
    overrideReason: string;
}

export interface KdsTicket {
    id: string;
    orgId: string;
    locationId: string;
    shortId: string;
    canonicalStatus: EnterpriseOrderStatus;
    source: EnterpriseOrderSource;
    customerName: string;
    fulfillment: {
        type: string;
        tableId: string;
        tableName: string;
        notes: string;
    };
    items: KdsTicketItem[];
    ticketStatus: KdsTicketStatus;
    sla: {
        warningMinutes: number;
        criticalMinutes: number;
        state: KdsSlaState;
    };
    recalledAt: string | null;
    recalledBy: string;
    createdAt: string | null;
    updatedAt: string | null;
}

export interface KdsWorkspace {
    orgId: string;
    locationId: string;
    timezone: string;
    stations: KitchenStation[];
    tickets: KdsTicket[];
    serverTime: string;
    refreshAfterMs: number;
}

export type KdsMutationAction =
    | 'item_transition'
    | 'item_reroute'
    | 'ticket_recall'
    | 'manager_override';

export interface KdsMutationCommand {
    orgId: string;
    locationId: string;
    orderId: string;
    action: KdsMutationAction;
    itemId?: string;
    stationId?: string;
    status?: KdsItemStatus;
    reason?: string;
}

export interface CatalogScheduleWindow {
    days: number[];
    start: string;
    end: string;
}

export type BusinessDay =
    | 'sunday'
    | 'monday'
    | 'tuesday'
    | 'wednesday'
    | 'thursday'
    | 'friday'
    | 'saturday';

export type BusinessHours = Record<
    BusinessDay,
    Array<{ start: string; end: string }>
>;

export interface CatalogModifier {
    id: string;
    name: string;
    priceMinor: number;
    available: boolean;
}

export interface CatalogModifierOverride {
    id: string;
    priceMinor?: number;
    available?: boolean;
}

export interface CatalogItemOverride {
    itemId: string;
    priceMinor?: number;
    available?: boolean;
    schedule?: CatalogScheduleWindow[] | null;
    modifiers: CatalogModifierOverride[];
}

export interface CatalogItem extends RetailItemFields {
    id: string;
    name: string;
    description: string;
    imageUrl: string;
    categoryId: string;
    priceMinor: number;
    currency: string;
    available: boolean;
    schedule?: CatalogScheduleWindow[];
    modifiers: CatalogModifier[];
    source?: 'legacy' | 'organization';
}

export interface CatalogWorkspaceItem extends CatalogItem {
    override: CatalogItemOverride | null;
    currencyOverride: {
        required: boolean;
        complete: boolean;
        itemPriceMissing: boolean;
        missingModifierIds: string[];
        baseCurrency: string;
        locationCurrency: string;
    };
    effective: CatalogItem;
}

export interface CatalogWorkspace {
    orgId: string;
    locationId: string;
    slug: string;
    currency: string;
    timezone: string;
    publishState: string;
    revision: string;
    publishedAt: string | null;
    items: CatalogWorkspaceItem[];
    pagination?: CatalogPagination;
}

export interface OrderQuote { quoteId: string; quoteToken: string; expiresAt: string; catalogRevision: string; currency: string; timezone: string; items: EnterpriseOrderItemSnapshot[]; subtotalMinor: number; taxMinor: number; deliveryFeeMinor: number; totalMinor: number; fulfillmentWindow?: FulfillmentWindowSnapshot | null; }
