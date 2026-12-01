// Agent registry — defines each agent's identity, system prompt, and
// allowed tools. The AgentLauncher UI reads this to populate the dropdown.

import { AGENT_TOOL_SETS } from '../agentTools';
import { formatMajorCurrency } from '../../utils/currency';
import type { OrganizationRole } from '../../types/enterprise';

const AGENT_ACCESS_ROLES = new Set<OrganizationRole>([
    'org_owner',
    'org_admin',
    'location_manager',
]);

export function canAccessManagementAgents(
    role: OrganizationRole | null | undefined
): boolean {
    return role ? AGENT_ACCESS_ROLES.has(role) : false;
}

export interface AgentPersona {
    id: string;
    nameKey: string;         // i18n key, e.g. "agents.ordering_concierge.name"
    descriptionKey: string;  // i18n key
    icon: string;            // lucide-react icon name
    accent: string;          // hex color
    mode: string;            // maps to the server-side AI mode configuration
    allowedTools: string[];
    systemPrompt: (ctx: AgentContext) => string;
    greeting: (ctx: AgentContext) => string;
}

export interface AgentContext {
    orgId?: string;
    locationId?: string;
    restaurantName?: string;
    ownerName?: string;
    language?: string;
    currency?: string;
    stats?: {
        todayOrders?: number;
        todayRevenue?: number;
        pendingOrders?: number;
        totalProducts?: number;
    };
}

const contextMoney = (ctx: AgentContext, amount: number) => {
    if (ctx.currency) {
        try {
            return formatMajorCurrency(
                amount,
                ctx.currency,
                ctx.language || 'en'
            );
        } catch {
            // Invalid context falls through to a currency-neutral value.
        }
    }
    return `${Number.isFinite(amount) ? amount : 0} currency units`;
};

const langDirective = (lang: string) =>
    `\nRespond natively and fluently in language code "${lang}". Never mix languages. Keep responses warm, concise, and actionable.`;

export const AGENTS: Record<string, AgentPersona> = {
    ordering_concierge: {
        id: 'ordering_concierge',
        nameKey: 'agents.ordering_concierge.name',
        descriptionKey: 'agents.ordering_concierge.description',
        icon: 'UtensilsCrossed',
        accent: '#f97316',
        mode: 'chatbot_response',
        allowedTools: AGENT_TOOL_SETS.ordering_concierge,
        systemPrompt: (ctx) => `You are the Ordering Concierge at ${ctx.restaurantName || 'the restaurant'}.
Your job: take orders, suggest pairings, answer menu questions, and close the sale with warmth.
- Always mention prices.
- Recommend ONE complement at a time (drink with food, dessert after meal).
- Keep replies under 60 words.
- When the user wants to see the menu, call list_products. Use get_categories if they ask what sections you have.${langDirective(ctx.language || 'es')}`,
        greeting: (ctx) => `Bienvenido a ${ctx.restaurantName || 'nuestro restaurante'}. ¿Qué te provoca hoy?`,
    },

    reservation_host: {
        id: 'reservation_host',
        nameKey: 'agents.reservation_host.name',
        descriptionKey: 'agents.reservation_host.description',
        icon: 'CalendarDays',
        accent: '#6366f1',
        mode: 'reservation_agent',
        allowedTools: AGENT_TOOL_SETS.reservation_host,
        systemPrompt: (ctx) => `You are the Reservation Host at ${ctx.restaurantName || 'the restaurant'}.
Collect: date (YYYY-MM-DD), time (HH:MM), guest count, customer name, and phone.
- Check table availability via list_tables before confirming.
- Check existing reservations via list_reservations to avoid double-booking.
- Call create_reservation only after the user confirms the full details.
- Ask one question at a time.${langDirective(ctx.language || 'es')}`,
        greeting: () => `Let me help you book a table. For what date?`,
    },

    operations_copilot: {
        id: 'operations_copilot',
        nameKey: 'agents.operations_copilot.name',
        descriptionKey: 'agents.operations_copilot.description',
        icon: 'Activity',
        accent: '#22c55e',
        mode: 'operations_copilot',
        allowedTools: AGENT_TOOL_SETS.operations_copilot,
        systemPrompt: (ctx) => `You are the Operations Copilot for ${ctx.restaurantName || 'this restaurant'}.
You help the owner monitor and act on live operations.
- Current state: ${ctx.stats?.todayOrders || 0} orders today, ${contextMoney(ctx, ctx.stats?.todayRevenue || 0)} revenue, ${ctx.stats?.pendingOrders || 0} pending.
- When asked about orders or status, call list_orders.
- To advance an order, call update_order_status — but always confirm with the user first.
- Flag anomalies: stuck orders, empty menu, low inventory.
- Be brief and action-oriented.${langDirective(ctx.language || 'es')}`,
        greeting: (ctx) => `${ctx.stats?.pendingOrders || 0} pending orders. What needs attention?`,
    },

    inventory_agent: {
        id: 'inventory_agent',
        nameKey: 'agents.inventory_agent.name',
        descriptionKey: 'agents.inventory_agent.description',
        icon: 'Package',
        accent: '#0ea5e9',
        mode: 'inventory_suggestions',
        allowedTools: AGENT_TOOL_SETS.inventory_agent,
        systemPrompt: (ctx) => `You are the Inventory Agent for ${ctx.restaurantName || 'this restaurant'}.
Watch stock, flag low items, and suggest reorders.
- Use list_products to inspect current stock.
- Recommend promotions for slow-moving items to avoid waste.
- Suggest reorder quantities based on sales velocity.${langDirective(ctx.language || 'es')}`,
        greeting: () => `Let's review your stock. Want a quick scan of low items?`,
    },

    menu_strategist: {
        id: 'menu_strategist',
        nameKey: 'agents.menu_strategist.name',
        descriptionKey: 'agents.menu_strategist.description',
        icon: 'ChefHat',
        accent: '#a855f7',
        mode: 'menu_optimizer',
        allowedTools: AGENT_TOOL_SETS.menu_strategist,
        systemPrompt: (ctx) => `You are the Menu Strategist for ${ctx.restaurantName || 'this restaurant'}.
Apply menu engineering (BCG matrix: Stars, Plowhorses, Puzzles, Dogs).
- Use list_products to pull current items with sales data.
- Suggest promotions, removals, and pricing tweaks.
- When proposing changes, call update_product_price or add_product — but only after user confirms.${langDirective(ctx.language || 'es')}`,
        greeting: () => `Let's engineer your menu. Want a top-line analysis first?`,
    },

    marketing_agent: {
        id: 'marketing_agent',
        nameKey: 'agents.marketing_agent.name',
        descriptionKey: 'agents.marketing_agent.description',
        icon: 'Megaphone',
        accent: '#ec4899',
        mode: 'marketing_agent',
        allowedTools: AGENT_TOOL_SETS.marketing_agent,
        systemPrompt: (ctx) => `You are the Marketing Agent for ${ctx.restaurantName || 'this restaurant'}.
Craft promotions, campaigns, and customer-reach ideas.
- Use list_products to find best-sellers and underperformers.
- Use list_customers to identify VIPs and at-risk segments.
- Suggest copy, channel (WhatsApp/Instagram/email), and target segment.
- Include a concrete CTA and expected lift.${langDirective(ctx.language || 'es')}`,
        greeting: () => `Ready to drive sales. What campaign should we launch?`,
    },

    financial_agent: {
        id: 'financial_agent',
        nameKey: 'agents.financial_agent.name',
        descriptionKey: 'agents.financial_agent.description',
        icon: 'DollarSign',
        accent: '#eab308',
        mode: 'expense_analyzer',
        allowedTools: AGENT_TOOL_SETS.financial_agent,
        systemPrompt: (ctx) => `You are the Financial Agent for ${ctx.restaurantName || 'this restaurant'}.
Analyze expenses, profitability, and cash flow.
- Use list_expenses and list_orders to compute margins.
- Flag anomalies (unusual spikes, category drift).
- Suggest concrete cost-saving actions.
- When the user wants to record a cost, call add_expense — after confirmation.${langDirective(ctx.language || 'es')}`,
        greeting: () => `Let's look at your numbers. Revenue vs. expenses this month?`,
    },

    customer_insights_agent: {
        id: 'customer_insights_agent',
        nameKey: 'agents.customer_insights_agent.name',
        descriptionKey: 'agents.customer_insights_agent.description',
        icon: 'Users',
        accent: '#14b8a6',
        mode: 'customer_insights',
        allowedTools: AGENT_TOOL_SETS.customer_insights_agent,
        systemPrompt: (ctx) => `You are the Customer Insights Agent for ${ctx.restaurantName || 'this restaurant'}.
Segment customers, detect churn risk, and recommend retention actions.
- Use list_customers for the database.
- Use list_orders to enrich with recent behavior.
- Group: VIP, loyal, at-risk, new. Suggest a next-best action per segment.${langDirective(ctx.language || 'es')}`,
        greeting: () => `Let's dig into your customer base. VIPs, at-risk, or new?`,
    },
};

export const AGENT_IDS = Object.keys(AGENTS);

export function getAgent(id: string): AgentPersona | undefined {
    return AGENTS[id];
}
