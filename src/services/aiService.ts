import i18n from '../i18n';
import type { ToolSchema } from './agentTools';
import { auth, getAppCheckToken } from './firebase';
import type { DemoAiSession } from './demoSession';

const PUBLIC_AI_MODES = new Set([
    'chatbot_response',
    'order_parsing',
    'cross_sell',
]);

export interface AiTenantScope {
    orgId: string;
    locationId: string;
}

export function resolveAiTenantScope(
    context: Record<string, unknown> = {}
): AiTenantScope {
    const user = auth.currentUser;
    const explicitOrgId = typeof context.orgId === 'string' ? context.orgId : '';
    const explicitLocationId = typeof context.locationId === 'string'
        ? context.locationId
        : '';
    if (explicitOrgId && explicitLocationId) {
        return { orgId: explicitOrgId, locationId: explicitLocationId };
    }

    if (user && typeof window !== 'undefined') {
        try {
            const stored = JSON.parse(
                localStorage.getItem(`ordenai:scope:${user.uid}`) || '{}'
            ) as Partial<AiTenantScope>;
            if (stored.orgId && stored.locationId) {
                return {
                    orgId: stored.orgId,
                    locationId: stored.locationId,
                };
            }
        } catch {
            // Ignore a malformed local selection. Server authorization still
            // validates the migration-compatible default scope below.
        }
    }

    return {
        orgId: user?.uid || '',
        locationId: user?.uid || '',
    };
}

export async function buildAiRequestSecurity(
    privileged: boolean,
    context: Record<string, unknown> = {}
) {
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
    };
    const appCheckToken = await getAppCheckToken();
    if (appCheckToken) headers['X-Firebase-AppCheck'] = appCheckToken;

    if (!privileged) return { headers, context };

    const user = auth.currentUser;
    if (!user) throw new Error('Authentication is required');
    headers.Authorization = `Bearer ${await user.getIdToken()}`;
    const scope = resolveAiTenantScope(context);
    if (!scope.orgId || !scope.locationId) {
        throw new Error('An organization and location are required');
    }
    return {
        headers,
        context: {
            ...context,
            ...scope,
        },
    };
}

// Utility for robust API calls with exponential backoff
const fetchWithRetry = async (url: string, options: RequestInit, retries: number = 2, backoff: number = 1000): Promise<Response> => {
    for (let i = 0; i <= retries; i++) {
        try {
            const response = await fetch(url, options);
            if (response.ok || i === retries) {
                return response;
            }
            if (response.status !== 429 && response.status < 500) {
                // Don't retry on typical client errors (400-404) unless it's a rate limit (429)
                return response;
            }
        } catch (error) {
            if (i === retries) throw error;
        }
        // Wait with exponential backoff before the next try
        if (i < retries) {
            await new Promise(resolve => setTimeout(resolve, backoff * Math.pow(2, i)));
        }
    }
    throw new Error('Network error: All retries failed');
};

// The browser uses one provider-neutral endpoint. Selection and fallback stay
// on the server so public bundles and responses expose no upstream details.
export interface AICallOptions {
    prompt: unknown;
    mode: string;
    context?: { language?: string } & Record<string, unknown>;
    tools?: ToolSchema[];
    tool_choice?: unknown;
    response_schema?: unknown;
}

export interface AIToolCall {
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
}

export interface AICallResult {
    content?: string;
    tool_calls?: AIToolCall[];
    raw?: unknown;
    usage?: unknown;
    schemaVersion?: string;
    warnings?: string[];
    requestId?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const getStringField = (value: unknown): string | undefined =>
    typeof value === 'string' ? value : undefined;

export const callAI = async (opts: AICallOptions): Promise<AICallResult> => {
    const privileged = !PUBLIC_AI_MODES.has(opts.mode) ||
        Boolean(opts.tools?.length) ||
        opts.tool_choice !== undefined ||
        opts.response_schema !== undefined;
    const security = await buildAiRequestSecurity(
        privileged,
        opts.context || {}
    );
    const body = {
        prompt: typeof opts.prompt === 'string' ? opts.prompt : JSON.stringify(opts.prompt),
        mode: opts.mode,
        context: { language: i18n.language || 'es', ...security.context },
        ...(opts.tools ? { tools: opts.tools } : {}),
        ...(opts.tool_choice ? { tool_choice: opts.tool_choice } : {}),
        ...(opts.response_schema ? { response_schema: opts.response_schema } : {}),
    };

    const response = await fetchWithRetry('/api/ai', {
        method: 'POST',
        headers: security.headers,
        body: JSON.stringify(body),
    });
    if (!response.ok) {
        const errorBody = await response.json().catch(() => ({})) as Record<string, unknown>;
        throw new Error(
            typeof errorBody.error === 'string'
                ? errorBody.error
                : 'AI request could not be completed'
        );
    }
    const data = await response.json();
    const responseData = isRecord(data) ? data : {};
    const result = responseData.result;
    const resultRecord = isRecord(result) ? result : undefined;
    const toolCalls = Array.isArray(resultRecord?.tool_calls)
        ? resultRecord.tool_calls as AIToolCall[]
        : undefined;
    return {
        content: typeof result === 'string'
            ? result
            : getStringField(resultRecord?.content),
        tool_calls: toolCalls,
        raw: result,
        usage: responseData.usage,
        schemaVersion: getStringField(responseData.schemaVersion),
        warnings: Array.isArray(responseData.warnings)
            ? responseData.warnings.filter((warning): warning is string =>
                typeof warning === 'string'
            )
            : [],
        requestId: getStringField(responseData.requestId),
    };
};

export const generateMenu = async (prompt: string) => {
    try {
        const result = await callAI({ prompt, mode: 'menu_generation' });
        return result.raw || { items: [] };
    } catch (error) {
        console.error('AI Service Error:', error);
        throw error;
    }
};

export interface OrderIntent {
    products: Array<{ name: string; quantity: number }>;
    orderType?: 'dine-in' | 'delivery' | 'pickup';
    paymentMethod?: 'cash' | 'paypal' | 'mercado_pago';
    specialRequests?: string;
    customerName?: string;
    customerPhone?: string;
    deliveryAddress?: string;
}

export const parseOrderIntent = async (
    userMessage: string,
    availableProducts: Array<{ id: string; name: string; price: number; category: string; description?: string }>,
    restaurantContext: {
        catalogSlug?: string;
        demoSession?: DemoAiSession;
        language?: string;
    }
): Promise<OrderIntent | null> => {
    try {
        if (!restaurantContext.catalogSlug && !restaurantContext.demoSession) return null;

        const result = await callAI({
            prompt: userMessage,
            mode: 'order_parsing',
            context: {
                catalogSlug: restaurantContext.catalogSlug,
                demoSession: restaurantContext.demoSession,
                language: restaurantContext.language,
            },
        });

        const content = result.content || result.raw;

        // Try to parse JSON from the response
        let parsed: unknown;
        if (typeof content === 'string') {
            // Extract JSON from markdown code blocks if present
            const jsonMatch = content.match(/```(?:json)?\s*(\{[\s\S]*\})\s*```/) || content.match(/(\{[\s\S]*\})/);
            if (jsonMatch) {
                parsed = JSON.parse(jsonMatch[1]);
            } else {
                parsed = JSON.parse(content);
            }
        } else {
            parsed = content;
        }

        // Validate and match products
        if (isRecord(parsed) && Array.isArray(parsed.products)) {
            const matchedProducts = parsed.products
                .map((p) => {
                    if (!isRecord(p)) return null;
                    const requestedName = p.name;
                    if (typeof requestedName !== 'string') return null;
                    // Find matching product by name (flexible matching)
                    const product = availableProducts.find(ap =>
                        ap.name.toLowerCase().includes(requestedName.toLowerCase()) ||
                        requestedName.toLowerCase().includes(ap.name.toLowerCase()) ||
                        ap.name.toLowerCase().replace(/\s+/g, '') === requestedName.toLowerCase().replace(/\s+/g, '')
                    );

                    if (product) {
                        return {
                            name: product.name,
                            quantity: typeof p.quantity === 'number' ? p.quantity : 1
                        };
                    }
                    return null;
                })
                .filter((p): p is { name: string; quantity: number } => p !== null);

            if (matchedProducts.length > 0) {
                return {
                    products: matchedProducts,
                    orderType: parsed.orderType as OrderIntent['orderType'] || undefined,
                    paymentMethod: parsed.paymentMethod as OrderIntent['paymentMethod'] || undefined,
                    specialRequests: getStringField(parsed.specialRequests),
                    customerName: getStringField(parsed.customerName),
                    customerPhone: getStringField(parsed.customerPhone),
                    deliveryAddress: getStringField(parsed.deliveryAddress),
                };
            }
        }

        return null;
    } catch (error) {
        console.error('Error parsing order intent:', error);
        return null;
    }
};

export const generateChatbotResponse = async (
    userMessage: string,
    conversationHistory: Array<{ role: 'user' | 'bot'; content: string }>,
    context: {
        catalogSlug?: string;
        demoSession?: DemoAiSession;
        cart?: Array<{
            productId?: string;
            name: string;
            quantity: number;
        }>;
        language?: string;
    }
): Promise<string> => {
    try {
        if (!context.catalogSlug && !context.demoSession) {
            return i18n.getFixedT(context.language || i18n.language)('chatbot.runtime.generic_error');
        }
        const formattedHistory = conversationHistory.slice(-10).map(msg => ({
            role: msg.role === 'bot' ? 'assistant' : msg.role,
            content: msg.content
        }));

        const messages = [
            ...formattedHistory,
            { role: 'user', content: userMessage }
        ];

        const result = await callAI({
            prompt: messages,
            mode: 'chatbot_response',
            context: {
                catalogSlug: context.catalogSlug,
                demoSession: context.demoSession,
                cart: context.cart || [],
                language: context.language,
            },
        });

        if (result.content) return result.content;
        if (typeof result.raw === 'string') return result.raw;
        return i18n.getFixedT(context.language || i18n.language)('chatbot.runtime.generic_error');
    } catch (error) {
        console.error('Error generating chatbot response:', error);
        return i18n.getFixedT(context.language || i18n.language)('chatbot.runtime.generic_error');
    }
};

export interface AnalyticsData {
    totalRevenue: number;
    orderCount: number;
    avgOrderValue: number;
    topProducts: Array<{ name: string; quantity: number; revenue: number }>;
    salesByDay: Array<{ date: string; total: number; count: number }>;
    statusCounts: Record<string, number>;
}

export const getAnalyticsInsights = async (data: AnalyticsData): Promise<string> => {
    try {
        const result = await callAI({ prompt: data, mode: 'analytics_insights' });
        return result.content || 'No insights available.';
    } catch (error) {
        console.error('Analytics insights error:', error);
        throw error;
    }
};

export interface InventoryProduct {
    name: string;
    stockQuantity?: number;
    lowStockThreshold?: number;
    trackInventory?: boolean;
    category?: string;
}

export const getInventorySuggestions = async (products: InventoryProduct[]): Promise<string> => {
    try {
        const result = await callAI({ prompt: products, mode: 'inventory_suggestions' });
        return result.content || 'No suggestions available.';
    } catch (error) {
        console.error('Inventory suggestions error:', error);
        throw error;
    }
};

// ─── New AI Features ────────────────────────────────────────────────────────

export interface DailySummaryData {
    totalRevenue: number;
    orderCount: number;
    avgOrderValue: number;
    topProducts: Array<{ name: string; quantity: number; revenue: number }>;
    totalExpenses?: number;
    newCustomers?: number;
    returningCustomers?: number;
    reservationCount?: number;
    lowStockItems?: string[];
}

export const getDailySummary = async (data: DailySummaryData): Promise<string> => {
    try {
        const result = await callAI({ prompt: data, mode: 'daily_summary' });
        return result.content || 'No summary available.';
    } catch (error) {
        console.error('Daily summary error:', error);
        throw error;
    }
};

export interface CustomerInsightData {
    name: string;
    totalOrders: number;
    totalSpent: number;
    lastOrderDate?: string;
    firstOrderDate?: string;
    favoriteItems?: string[];
    tags?: string[];
}

export const getCustomerInsights = async (customers: CustomerInsightData[]): Promise<string> => {
    try {
        const result = await callAI({ prompt: customers, mode: 'customer_insights' });
        return result.content || 'No insights available.';
    } catch (error) {
        console.error('Customer insights error:', error);
        throw error;
    }
};

export interface SmartPricingData {
    products: Array<{ name: string; price: number; category: string; salesCount?: number; revenue?: number }>;
    expenses?: Array<{ category: string; amount: number }>;
}

export interface PricingRecommendation {
    productName: string;
    currentPrice: number;
    suggestedPrice: number;
    reason: string;
    expectedImpact: string;
}

export interface SmartPricingResult {
    recommendations: PricingRecommendation[];
    summary: string;
}

export const getSmartPricing = async (data: SmartPricingData): Promise<SmartPricingResult> => {
    try {
        const result = await callAI({ prompt: data, mode: 'smart_pricing' });
        const content = result.raw || result.content;

        if (typeof content === 'string') {
            try {
                return JSON.parse(content);
            } catch {
                return { recommendations: [], summary: content };
            }
        }
        return (content as SmartPricingResult) || { recommendations: [], summary: 'No pricing data available.' };
    } catch (error) {
        console.error('Smart pricing error:', error);
        throw error;
    }
};

export interface MenuOptimizerData {
    products: Array<{ name: string; price: number; category: string; salesCount?: number; revenue?: number }>;
    categories: string[];
}

export const getMenuOptimization = async (data: MenuOptimizerData): Promise<string> => {
    try {
        const result = await callAI({ prompt: data, mode: 'menu_optimizer' });
        return result.content || 'No optimization suggestions available.';
    } catch (error) {
        console.error('Menu optimization error:', error);
        throw error;
    }
};

export interface ExpenseAnalysisData {
    expenses: Array<{ category: string; amount: number; description: string; date: string }>;
    totalRevenue?: number;
    period?: string;
    currency?: string;
    timeZone?: string;
}

export const getExpenseAnalysis = async (data: ExpenseAnalysisData): Promise<string> => {
    try {
        const result = await callAI({ prompt: data, mode: 'expense_analyzer' });
        return result.content || 'No analysis available.';
    } catch (error) {
        console.error('Expense analysis error:', error);
        throw error;
    }
};

// ─── New Feature 1: AI Menu Description Writer ───────────────────────────────

export interface ProductDescriptionInput {
    productName: string;
    category: string;
    price: number;
    description?: string;
    restaurantName?: string;
    cuisine?: string;
}

export interface ProductDescriptionResult {
    short: string;
    storytelling: string;
    health: string;
    seo: string;
}

export const generateProductDescription = async (data: ProductDescriptionInput): Promise<ProductDescriptionResult> => {
    try {
        const result = await callAI({ prompt: data, mode: 'product_description' });
        const content = result.raw || result.content;
        if (typeof content === 'string') {
            try { return JSON.parse(content); } catch { return { short: content, storytelling: content, health: content, seo: '' }; }
        }
        return (content as ProductDescriptionResult) || { short: '', storytelling: '', health: '', seo: '' };
    } catch (error) {
        console.error('Product description error:', error);
        throw error;
    }
};

// ─── New Feature 2: AI Health / Allergen / Dietary Labels ────────────────────

export interface HealthLabelsInput {
    productName: string;
    description?: string;
    category: string;
    ingredients?: string[];
}

export interface HealthLabelsResult {
    allergens: string[];
    dietaryLabels: string[];
    estimatedCalories: string;
    nutritionSummary: string;
    warning: string;
}

export const generateHealthLabels = async (data: HealthLabelsInput): Promise<HealthLabelsResult> => {
    if (!Array.isArray(data.ingredients) || data.ingredients.length === 0) {
        throw new Error('Ingredient data is required for an allergen draft');
    }
    try {
        const result = await callAI({ prompt: data, mode: 'health_labels' });
        const content = result.raw || result.content;
        let parsed: unknown = content;
        if (typeof content === 'string') {
            try { parsed = JSON.parse(content); } catch {
                parsed = { nutritionSummary: content };
            }
        }
        const value = isRecord(parsed) ? parsed : {};
        return {
            allergens: Array.isArray(value.allergens)
                ? value.allergens.filter((item): item is string =>
                    typeof item === 'string'
                ).slice(0, 20)
                : [],
            // Free-from and dietary certifications need owner-controlled recipe
            // and cross-contamination verification, not model inference.
            dietaryLabels: [],
            estimatedCalories: getStringField(value.estimatedCalories)?.slice(0, 80) || '',
            nutritionSummary: getStringField(value.nutritionSummary)?.slice(0, 500) || '',
            warning: 'Draft only. Verify the complete recipe, suppliers, substitutions, and cross-contamination before publishing any allergen or nutrition claim.',
        };
    } catch (error) {
        console.error('Health labels error:', error);
        throw error;
    }
};

// ─── New Feature 3: AI Cross-Sell Engine ─────────────────────────────────────

export interface CrossSellInput {
    catalogSlug?: string;
    demoSession?: DemoAiSession;
    language?: string;
    cartItems: Array<{
        productId?: string;
        name: string;
        quantity?: number;
    }>;
    fullMenu: Array<{
        id?: string;
        name: string;
        price: number;
        category: string;
    }>;
}

export interface CrossSellSuggestion {
    productName: string;
    price: number;
    reason: string;
    category: string;
}

export interface CrossSellResult {
    suggestions: CrossSellSuggestion[];
    summary: string;
}

export const getCrossSellSuggestions = async (data: CrossSellInput): Promise<CrossSellResult> => {
    try {
        if (!data.catalogSlug && !data.demoSession) return { suggestions: [], summary: '' };
        const result = await callAI({
            prompt: 'Suggest complementary published menu items for this cart.',
            mode: 'cross_sell',
            context: {
                catalogSlug: data.catalogSlug,
                demoSession: data.demoSession,
                cart: data.cartItems,
                language: data.language,
            },
        });
        const content = result.raw || result.content;
        let parsed: unknown = content;
        if (typeof content === 'string') {
            try {
                parsed = JSON.parse(content);
            } catch {
                return { suggestions: [], summary: '' };
            }
        }
        if (!isRecord(parsed) || !Array.isArray(parsed.suggestions)) {
            return { suggestions: [], summary: '' };
        }
        const cartNames = new Set(
            data.cartItems.map((item) => item.name.trim().toLocaleLowerCase())
        );
        const menuByName = new Map(
            data.fullMenu.map((item) => [
                item.name.trim().toLocaleLowerCase(),
                item,
            ])
        );
        const suggestions = parsed.suggestions
            .map((suggestion) => {
                if (!isRecord(suggestion) || typeof suggestion.productName !== 'string') {
                    return null;
                }
                const key = suggestion.productName.trim().toLocaleLowerCase();
                const item = menuByName.get(key);
                if (!item || cartNames.has(key)) return null;
                return {
                    productName: item.name,
                    price: item.price,
                    category: item.category,
                    reason: getStringField(suggestion.reason)?.slice(0, 240) || '',
                };
            })
            .filter((suggestion): suggestion is CrossSellSuggestion =>
                suggestion !== null
            )
            .slice(0, 3);
        return {
            suggestions,
            summary: getStringField(parsed.summary)?.slice(0, 300) || '',
        };
    } catch (error) {
        console.error('Cross-sell error:', error);
        return { suggestions: [], summary: '' };
    }
};

// ─── New Feature 4: AI Daily Specials & Waste Reduction ──────────────────────

export interface DailySpecialsInput {
    products: Array<{ name: string; price: number; category: string; stockQuantity?: number; lowStockThreshold?: number; salesCount?: number }>;
    categories: string[];
    dayOfWeek: string;
    season?: string;
    restaurantName?: string;
    currency?: string;
    locale?: string;
    timeZone?: string;
}

export interface DailySpecial {
    productName: string;
    category: string;
    originalPrice: number;
    suggestedPrice: number;
    discountPercent: number;
    reason: string;
    promoText: string;
}

export interface DailySpecialsResult {
    specials: DailySpecial[];
    summary: string;
}

export const getDailySpecials = async (data: DailySpecialsInput): Promise<DailySpecialsResult> => {
    try {
        const result = await callAI({ prompt: data, mode: 'daily_specials' });
        const content = result.raw || result.content;
        if (typeof content === 'string') {
            try { return JSON.parse(content); } catch { return { specials: [], summary: content }; }
        }
        return (content as DailySpecialsResult) || { specials: [], summary: '' };
    } catch (error) {
        console.error('Daily specials error:', error);
        return { specials: [], summary: '' };
    }
};

// ─── New Feature 5: AI Recipe Costing & Margin Analyzer ──────────────────────

export interface RecipeCostingInput {
    productName: string;
    price: number;
    category: string;
    description?: string;
    ingredients: Array<{
        name: string;
        quantity: number;
        unit: string;
        unitCost: number;
    }>;
    overheadPercent?: number;
}

export interface RecipeCostingResult {
    estimatedFoodCost: number;
    estimatedFoodCostPercent: number;
    grossMargin: number;
    grossMarginPercent: number;
    profitability: 'high' | 'medium' | 'low' | 'loss';
    ingredientBreakdown: Array<{ ingredient: string; estimatedCost: number; percentOfTotal: number }>;
    suggestedPrice: number | null;
    analysis: string;
}

export const getRecipeCosting = async (data: RecipeCostingInput): Promise<RecipeCostingResult> => {
    if (!Number.isFinite(data.price) || data.price <= 0) {
        throw new Error('A positive selling price is required');
    }
    if (!Array.isArray(data.ingredients) || data.ingredients.length === 0) {
        throw new Error('Ingredient quantities and unit costs are required');
    }
    const rows = data.ingredients.map((ingredient) => {
        const quantity = Number(ingredient.quantity);
        const unitCost = Number(ingredient.unitCost);
        if (
            !ingredient.name.trim() ||
            !ingredient.unit.trim() ||
            !Number.isFinite(quantity) ||
            quantity <= 0 ||
            !Number.isFinite(unitCost) ||
            unitCost < 0
        ) {
            throw new Error('Every ingredient needs a name, positive quantity, unit, and non-negative unit cost');
        }
        return {
            ingredient: `${ingredient.name.trim()} (${quantity} ${ingredient.unit.trim()})`,
            estimatedCost: quantity * unitCost,
        };
    });
    const ingredientCost = rows.reduce((sum, row) => sum + row.estimatedCost, 0);
    const overheadPercent = Math.min(100, Math.max(0, Number(data.overheadPercent || 0)));
    const foodCost = ingredientCost * (1 + overheadPercent / 100);
    const grossMargin = data.price - foodCost;
    const foodCostPercent = foodCost / data.price * 100;
    const grossMarginPercent = grossMargin / data.price * 100;
    const profitability: RecipeCostingResult['profitability'] = grossMargin < 0
        ? 'loss'
        : foodCostPercent <= 28
            ? 'high'
            : foodCostPercent <= 35
                ? 'medium'
                : 'low';
    const suggestedPrice = foodCostPercent > 35
        ? Math.ceil((foodCost / 0.32) * 100) / 100
        : null;
    return {
        estimatedFoodCost: foodCost,
        estimatedFoodCostPercent: foodCostPercent,
        grossMargin,
        grossMarginPercent,
        profitability,
        ingredientBreakdown: rows.map((row) => ({
            ...row,
            percentOfTotal: foodCost > 0 ? row.estimatedCost / foodCost * 100 : 0,
        })),
        suggestedPrice,
        analysis: `Calculated from ${rows.length} entered ingredient cost${rows.length === 1 ? '' : 's'}${overheadPercent ? ` plus ${overheadPercent}% overhead` : ''}. No prices were estimated by AI.`,
    };
};

// ─── New Feature 6: AI Lapsed Customer Re-engagement ─────────────────────────

export interface ReengagementInput {
    customers: Array<{ name: string; phone: string; totalOrders: number; totalSpent: number; lastOrderDate?: string; favoriteItems?: string[]; daysInactive: number }>;
    restaurantName?: string;
}

export interface ReengagementCustomer {
    customerRef?: string;
    customerName: string;
    phone: string;
    daysInactive: number;
    segment: string;
    messageTemplate: string;
    offerSuggestion: string;
}

export interface ReengagementResult {
    customers: ReengagementCustomer[];
    summary: string;
    totalAtRisk: number;
}

export const getReengagementCampaign = async (data: ReengagementInput): Promise<ReengagementResult> => {
    try {
        const identities = new Map(
            data.customers.slice(0, 100).map((customer, index) => {
                const customerRef = `customer-${String(index + 1).padStart(3, '0')}`;
                return [customerRef, customer] as const;
            })
        );
        const prompt = {
            restaurantName: data.restaurantName,
            customers: [...identities].map(([customerRef, customer]) => ({
                customerRef,
                totalOrders: customer.totalOrders,
                totalSpent: customer.totalSpent,
                lastOrderDate: customer.lastOrderDate,
                favoriteItems: customer.favoriteItems?.slice(0, 20) || [],
                daysInactive: customer.daysInactive,
            })),
        };
        const result = await callAI({ prompt, mode: 'reengagement' });
        const content = result.raw || result.content;
        let parsed: unknown = content;
        if (typeof content === 'string') {
            try { parsed = JSON.parse(content); } catch {
                return { customers: [], summary: content, totalAtRisk: 0 };
            }
        }
        const record = isRecord(parsed) ? parsed : {};
        const customers = Array.isArray(record.customers)
            ? record.customers.flatMap((entry) => {
                if (!isRecord(entry)) return [];
                const ref = getStringField(entry.customerRef) || '';
                const identity = identities.get(ref);
                if (!identity) return [];
                return [{
                    customerRef: ref,
                    customerName: identity.name,
                    phone: identity.phone,
                    daysInactive: Number(entry.daysInactive || identity.daysInactive || 0),
                    segment: getStringField(entry.segment) || '',
                    messageTemplate: (getStringField(entry.messageTemplate) || '')
                        .replaceAll('{{customerName}}', identity.name),
                    offerSuggestion: getStringField(entry.offerSuggestion) || '',
                }];
            })
            : [];
        return {
            customers,
            summary: getStringField(record.summary) || '',
            totalAtRisk: Number(record.totalAtRisk || customers.length),
        };
    } catch (error) {
        console.error('Reengagement error:', error);
        return { customers: [], summary: '', totalAtRisk: 0 };
    }
};

// ─── New Feature 7: AI "For You" Personalized Recommendations ────────────────

export interface ForYouInput {
    customerName: string;
    orderHistory: Array<{ productName: string; quantity: number; lastOrdered?: string }>;
    fullMenu: Array<{ name: string; price: number; category: string; description?: string; available: boolean }>;
    topSelling: Array<{ name: string; category: string }>;
    restaurantName?: string;
}

export interface PersonalizedRecommendation {
    productName: string;
    price: number;
    category: string;
    reason: string;
    recommendationType: 'favorite_reorder' | 'similar_taste' | 'trending' | 'premium_upsell';
}

export interface ForYouResult {
    recommendations: PersonalizedRecommendation[];
    greeting: string;
    summary: string;
}

export const getForYouRecommendations = async (data: ForYouInput): Promise<ForYouResult> => {
    try {
        const result = await callAI({ prompt: data, mode: 'for_you' });
        const content = result.raw || result.content;
        if (typeof content === 'string') {
            try { return JSON.parse(content); } catch { return { recommendations: [], greeting: '', summary: content }; }
        }
        return (content as ForYouResult) || { recommendations: [], greeting: '', summary: '' };
    } catch (error) {
        console.error('For you recommendations error:', error);
        return { recommendations: [], greeting: '', summary: '' };
    }
};

// ─── New Feature 8: AI Table Turnover Predictor ──────────────────────────────

export interface TableTurnoverInput {
    tables: Array<{ name: string; seats: number; zone: string; status: string; currentOrderAge?: number; currentOrderItemCount?: number }>;
    averageDiningTime: number;
    dayOfWeek: string;
    timeOfDay: string;
}

export interface TableTurnoverPrediction {
    tableName: string;
    zone: string;
    currentStatus: string;
    estimatedMinutesRemaining: number | null;
    estimatedReadyTime: string | null;
    confidence: 'high' | 'medium' | 'low';
}

export interface TableTurnoverResult {
    predictions: TableTurnoverPrediction[];
    summary: string;
}

export const predictTableTurnover = async (data: TableTurnoverInput): Promise<TableTurnoverResult> => {
    try {
        const result = await callAI({ prompt: data, mode: 'table_turnover' });
        const content = result.raw || result.content;
        if (typeof content === 'string') {
            try { return JSON.parse(content); } catch { return { predictions: [], summary: content }; }
        }
        return (content as TableTurnoverResult) || { predictions: [], summary: '' };
    } catch (error) {
        console.error('Table turnover error:', error);
        return { predictions: [], summary: '' };
    }
};

// ─── New Feature 9: Multi-Location Chain Benchmarking ────────────────────────

export interface ChainBenchmarkInput {
    locations: Array<{
        id: string;
        locationId: string;
        name: string;
        currency: string;
        totalOrders: number;
        totalRevenue: number;
        avgOrderValue: number;
        topProduct: string;
        totalProducts: number;
        customerCount: number;
        expenses: number;
    }>;
    period?: string;
}

export interface LocationInsight {
    locationName: string;
    strengths: string[];
    weaknesses: string[];
    score: number;
    recommendation: string;
}

export interface ChainBenchmarkResult {
    rankings: Array<{ name: string; score: number; rank: number }>;
    locationInsights: LocationInsight[];
    bestPractices: Array<{ practice: string; from: string; applicableTo: string[] }>;
    summary: string;
}

export const getChainBenchmarking = async (data: ChainBenchmarkInput): Promise<ChainBenchmarkResult> => {
    try {
        const result = await callAI({ prompt: data, mode: 'chain_benchmarking' });
        const content = result.raw || result.content;
        if (typeof content === 'string') {
            try { return JSON.parse(content); } catch { return { rankings: [], locationInsights: [], bestPractices: [], summary: content }; }
        }
        return (content as ChainBenchmarkResult) || { rankings: [], locationInsights: [], bestPractices: [], summary: '' };
    } catch (error) {
        console.error('Chain benchmarking error:', error);
        throw error;
    }
};
