import type { BusinessType, BusinessCapabilities } from '../../shared/businessProfiles.js';
import type { CreateOrderCommand, FulfillmentWindowSnapshot } from './enterprise';
export type UserRole = 'superadmin' | 'owner' | 'client' | 'waiter' | 'kitchen' | 'cashier';

export type LocalizedText = Record<string, string>;

export interface User {
    uid: string;
    email: string;
    role: UserRole;
    displayName?: string;
    restaurantId?: string; // If owner
}

export interface Category {
    id: string;
    name: string;
    localizedNames?: LocalizedText;
    description?: string;
    localizedDescriptions?: LocalizedText;
    icon?: string;
    color?: string;
    order: number;
    restaurantId: string;
    createdAt: Date;
}

export interface Product {
    barcode?: string;
    brand?: string;
    packLabel?: string;
    inventoryMode?: 'untracked' | 'direct' | 'recipe';
    saleUnit?: 'each' | 'kg' | 'g' | 'l' | 'ml';
    quantityScale?: number;
    id: string;
    name: string;
    localizedNames?: LocalizedText;
    price: number;
    category: string;
    localizedCategories?: LocalizedText;
    categoryId?: string;
    description?: string;
    localizedDescriptions?: LocalizedText;
    imageUrl?: string;
    available: boolean;
    restaurantId: string;
    createdAt?: Date;
    // Inventory management
    stockQuantity?: number;
    lowStockThreshold?: number;
    trackInventory?: boolean;
    sku?: string;
}

export interface OrderItem {
    productId: string;
    name: string;
    quantity: number;
    quantityScaled?: number;
    saleUnit?: string;
    modifierIds?: string[];
    modifiers?: { id: string; name?: string; priceMinor?: number }[];
    notes?: string;
    price: number;
    unitPriceMinor?: number;
    modifiersMinor?: number;
    lineTotalMinor?: number;
    imageUrl?: string;
    // Snapshot of product details at time of order
}

export type OrderSourceChannel = 'web' | 'whatsapp' | 'telegram' | 'dashboard';

export interface OrderConversationMessage {
    role: 'customer' | 'assistant' | 'user' | 'bot' | 'system';
    content: string;
    createdAt?: Date | null;
    metadata?: Record<string, unknown>;
}

export interface Order {
    id: string;
    userId: string;
    restaurantId: string;
    items: OrderItem[];
    total: number;
    subtotalMinor?: number;
    taxMinor?: number;
    totalMinor?: number;
    currency?: string;
    timezone?: string;
    locale?: string;
    orgId?: string;
    locationId?: string;
    schemaVersion?: number;
    status: 'pending' | 'pending_confirmation' | 'confirmed' | 'accepted' | 'preparing' | 'ready' | 'delivered' | 'completed' | 'rejected' | 'cancelled';
    createdAt: Date;
    updatedAt?: Date;
    paymentMethod: 'cash' | 'paypal' | 'mercado_pago';
    orderType: 'dine-in' | 'delivery' | 'pickup';
    deliveryAddress?: string;
    fulfillment?: CreateOrderCommand['fulfillment'];
    fulfillmentWindow?: FulfillmentWindowSnapshot | null;
    customerName: string;
    customerPhone: string;
    notes?: string;
    whatsappConfirmationSent?: boolean;
    // Restaurant management
    tableId?: string;
    tableName?: string;
    waiterId?: string;
    waiterName?: string;
    estimatedTime?: number; // minutes
    completedAt?: Date;
    sourceChannel?: OrderSourceChannel;
    sourceLabel?: string;
    channelIntegrationId?: string;
    channelConversationId?: string;
    channelCustomerId?: string;
    providerMetadata?: Record<string, unknown>;
    conversationTranscript?: OrderConversationMessage[];
}

// ─── Table / Floor Management ───────────────────────────────────────────────

export type TableStatus = 'available' | 'occupied' | 'reserved' | 'maintenance';

export interface Table {
    id: string;
    number: number;
    name: string; // e.g. "Mesa 1", "Terraza A2"
    zone: string; // e.g. "Interior", "Terraza", "Bar"
    seats: number;
    status: TableStatus;
    restaurantId: string;
    currentOrderId?: string;
    currentReservationId?: string;
    positionX?: number; // for floor plan editor (future)
    positionY?: number;
    createdAt: Date;
    updatedAt?: Date;
}

// ─── Reservations ───────────────────────────────────────────────────────────

export type ReservationStatus = 'confirmed' | 'seated' | 'completed' | 'cancelled' | 'no-show';

export interface Reservation {
    id: string;
    restaurantId: string;
    customerName: string;
    customerPhone: string;
    customerEmail?: string;
    date: string; // YYYY-MM-DD
    time: string; // HH:mm
    guests: number;
    tableId?: string;
    tableName?: string;
    status: ReservationStatus;
    notes?: string;
    source: 'dashboard' | 'chatbot' | 'phone';
    createdAt: Date;
    updatedAt?: Date;
}

// ─── Customer CRM ───────────────────────────────────────────────────────────

export interface Customer {
    id: string;
    restaurantId: string;
    orgId?: string;
    locationId?: string;
    name: string;
    phone: string;
    email?: string;
    totalOrders: number;
    totalSpent: number;
    totalSpentMinor?: number;
    currency?: string;
    lastOrderDate?: Date;
    firstOrderDate?: Date;
    favoriteItems?: string[];
    notes?: string;
    tags?: string[]; // e.g. "VIP", "frequent", "new"
    consentStatus?: 'unknown' | 'opted_in' | 'opted_out';
    consentSource?: string;
    marketingConsent?: boolean;
    marketingOptOut?: boolean;
    suppressed?: boolean;
    suppressionReason?: string;
    createdAt: Date;
    updatedAt?: Date;
}

// ─── Expenses & P&L ─────────────────────────────────────────────────────────

export type ExpenseCategory = 'ingredients' | 'rent' | 'utilities' | 'payroll' | 'marketing' | 'equipment' | 'maintenance' | 'other';

export interface Expense {
    id: string;
    restaurantId: string;
    orgId: string;
    locationId: string;
    category: ExpenseCategory;
    amount: number;
    amountMinor: number;
    currency: string;
    description: string;
    date: string; // YYYY-MM-DD
    recurring?: boolean;
    recurrenceInterval?: 'daily' | 'weekly' | 'monthly';
    receiptUrl?: string;
    status?: 'active' | 'voided';
    voided?: boolean;
    createdAt: Date;
    updatedAt?: Date;
}

// ─── Notifications ──────────────────────────────────────────────────────────

export type NotificationType = 'new_order' | 'order_status' | 'low_stock' | 'reservation' | 'customer' | 'system';

export interface Notification {
    id: string;
    restaurantId: string;
    type: NotificationType;
    title: string;
    message: string;
    read: boolean;
    metadata?: Record<string, unknown>;
    createdAt: Date;
}

export interface ChatbotConfig {
    businessType?: BusinessType;
    capabilities?: BusinessCapabilities;
    id: string;
    restaurantId: string;
    name: string;
    userId?: string; // User who owns this chatbot

    // Restaurant Information
    restaurantName?: string;
    restaurantAddress?: string;
    restaurantPhone?: string;
    restaurantEmail?: string;
    restaurantWebsite?: string;
    socialLinks?: {
        facebook?: string;
        instagram?: string;
        twitter?: string;
        tiktok?: string;
    };

    // WhatsApp Configuration
    whatsappEnabled: boolean;
    whatsappNumber: string;
    whatsappMessage?: string;

    // Payment Configuration
    paymentMethods: {
        cash: boolean;
        paypal: {
            enabled: boolean;
            link: string;
        };
        mercadoPago: {
            enabled: boolean;
            link: string;
        };
    };

    // Order Type Configuration
    orderTypes: {
        dineIn: boolean;
        delivery: boolean;
        pickup: boolean;
    };

    // UI Customization
    welcomeMessage: string;
    primaryColor?: string;
    logoUrl?: string;
    customInstructions?: string;
    trainingData?: string[];
    defaultLanguage?: string;
    supportedLanguages?: string[];
    autoDetectLanguage?: boolean;
    currencyCode?: string;
    kioskModeEnabled?: boolean;

    // Metadata
    isActive: boolean;
    deployedUrl?: string;
    publicSlug?: string;
    publicUrl?: string;
    createdAt: Date;
    updatedAt: Date;
}

// ─── Telegram Integration ───────────────────────────────────────────────────

export type ChannelIntegrationStatus =
    | 'active'
    | 'disabled'
    | 'setup_error'
    | 'webhook_failed'
    | 'webhook_manual_required'
    | 'sender_inactive';

export interface ChannelIntegration {
    id: string;
    restaurantId: string;
    channel: 'whatsapp' | 'telegram';
    provider: 'twilio' | 'telegram';
    status: ChannelIntegrationStatus;
    setupMode?: 'manual_webhook' | 'api_key' | string;
    webhookPath?: string;
    webhookSecretConfigured?: boolean;
    lastVerificationResult?: {
        ok: boolean;
        message: string;
        checkedAt?: string;
    } | null;
    lastInboundAt?: Date | string | null;
    accountSid?: string;
    apiKeySid?: string;
    senderSid?: string;
    senderId?: string;
    senderStatus?: string;
    senderProfileName?: string;
    botId?: number | string;
    botUsername?: string;
    botFirstName?: string;
}
