// Agent tool definitions and execution layer for server-routed function calls.
//
// The server returns neutral tool_calls. This module:
//   1) Exposes JSON schemas for each tool (sent to the API as `tools`).
//   2) Executes requested tools against Firestore services.
//   3) Returns tool results that can be fed back to the model.

import { getOrders } from './orders';
import {
    createDashboardReservation,
    getCatalogWorkspace,
    saveCatalogItem,
    saveCatalogOverride,
    updateOrderStatus as updateCanonicalOrderStatus,
} from './enterpriseApi';
import { getReservationsByDate } from './reservations';
import { getTables } from './tables';
import { addExpense, getExpensesByDateRange } from './expenses';
import { db } from './firebase';
import { collection, query, where, getDocs, orderBy, limit as fbLimit } from 'firebase/firestore';
import { getErrorMessage } from '../utils/errors';
import { formatMinorCurrency, majorToMinor, minorToMajor } from '../utils/currency';
import type { ExpenseCategory } from '../types';

export interface ToolSchema {
    type: 'function';
    function: {
        name: string;
        description: string;
        parameters: Record<string, unknown>;
    };
}

export interface ToolCall {
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
}

export interface ToolResult {
    tool_call_id: string;
    role: 'tool';
    name: string;
    content: string;
}

export interface ToolExecutionScope {
    orgId: string;
    locationId: string;
}

// ─── Tool Schemas ───────────────────────────────────────────────────────────

export const TOOL_SCHEMAS: Record<string, ToolSchema> = {
    list_products: {
        type: 'function',
        function: {
            name: 'list_products',
            description: 'List all products in the restaurant menu. Use when the user asks about the menu, what is available, or wants product counts.',
            parameters: {
                type: 'object',
                properties: {
                    restaurantId: { type: 'string', description: 'Restaurant identifier' },
                    category: { type: 'string', description: 'Optional category filter' },
                },
                required: ['restaurantId'],
            },
        },
    },
    add_product: {
        type: 'function',
        function: {
            name: 'add_product',
            description: 'Add a new product to the menu. Use when the owner wants to create a new menu item.',
            parameters: {
                type: 'object',
                properties: {
                    restaurantId: { type: 'string' },
                    name: { type: 'string' },
                    price: { type: 'number' },
                    category: { type: 'string' },
                    description: { type: 'string' },
                    available: { type: 'boolean', description: 'Defaults to true' },
                },
                required: ['restaurantId', 'name', 'price', 'category'],
            },
        },
    },
    update_product_price: {
        type: 'function',
        function: {
            name: 'update_product_price',
            description: 'Update the price of an existing product. Destructive — requires confirmation.',
            parameters: {
                type: 'object',
                properties: {
                    productId: { type: 'string' },
                    newPrice: { type: 'number' },
                },
                required: ['productId', 'newPrice'],
            },
        },
    },
    list_orders: {
        type: 'function',
        function: {
            name: 'list_orders',
            description: 'List recent orders, optionally filtered by status. Use for operations questions.',
            parameters: {
                type: 'object',
                properties: {
                    restaurantId: { type: 'string' },
                    status: { type: 'string', enum: ['pending', 'accepted', 'preparing', 'ready', 'completed', 'rejected', 'cancelled'] },
                    limit: { type: 'number', description: 'Max orders to return, default 20' },
                },
                required: ['restaurantId'],
            },
        },
    },
    update_order_status: {
        type: 'function',
        function: {
            name: 'update_order_status',
            description: 'Change the status of an order. Destructive — requires confirmation.',
            parameters: {
                type: 'object',
                properties: {
                    orderId: { type: 'string' },
                    status: { type: 'string', enum: ['pending', 'accepted', 'preparing', 'ready', 'completed', 'rejected', 'cancelled'] },
                },
                required: ['orderId', 'status'],
            },
        },
    },
    create_reservation: {
        type: 'function',
        function: {
            name: 'create_reservation',
            description: 'Create a new reservation on behalf of a customer.',
            parameters: {
                type: 'object',
                properties: {
                    restaurantId: { type: 'string' },
                    customerName: { type: 'string' },
                    customerPhone: { type: 'string' },
                    date: { type: 'string', description: 'YYYY-MM-DD' },
                    time: { type: 'string', description: 'HH:MM' },
                    guests: { type: 'number' },
                    notes: { type: 'string' },
                },
                required: ['restaurantId', 'customerName', 'customerPhone', 'date', 'time', 'guests'],
            },
        },
    },
    list_reservations: {
        type: 'function',
        function: {
            name: 'list_reservations',
            description: 'List reservations, optionally filtered by date.',
            parameters: {
                type: 'object',
                properties: {
                    restaurantId: { type: 'string' },
                    date: { type: 'string', description: 'YYYY-MM-DD' },
                },
                required: ['restaurantId'],
            },
        },
    },
    list_tables: {
        type: 'function',
        function: {
            name: 'list_tables',
            description: 'List all tables with availability status.',
            parameters: {
                type: 'object',
                properties: { restaurantId: { type: 'string' } },
                required: ['restaurantId'],
            },
        },
    },
    list_customers: {
        type: 'function',
        function: {
            name: 'list_customers',
            description: 'List customer database with aggregated stats (orders, spend).',
            parameters: {
                type: 'object',
                properties: { restaurantId: { type: 'string' }, limit: { type: 'number' } },
                required: ['restaurantId'],
            },
        },
    },
    list_expenses: {
        type: 'function',
        function: {
            name: 'list_expenses',
            description: 'List recent expenses, optionally filtered by category or date range.',
            parameters: {
                type: 'object',
                properties: {
                    restaurantId: { type: 'string' },
                    category: { type: 'string' },
                    startDate: { type: 'string' },
                    endDate: { type: 'string' },
                },
                required: ['restaurantId'],
            },
        },
    },
    add_expense: {
        type: 'function',
        function: {
            name: 'add_expense',
            description: 'Record a new expense.',
            parameters: {
                type: 'object',
                properties: {
                    restaurantId: { type: 'string' },
                    category: { type: 'string' },
                    amount: { type: 'number' },
                    description: { type: 'string' },
                    date: { type: 'string', description: 'YYYY-MM-DD' },
                },
                required: ['restaurantId', 'category', 'amount'],
            },
        },
    },
    get_categories: {
        type: 'function',
        function: {
            name: 'get_categories',
            description: 'List all menu categories.',
            parameters: {
                type: 'object',
                properties: { restaurantId: { type: 'string' } },
                required: ['restaurantId'],
            },
        },
    },
};

// Tools that mutate state and need explicit user confirmation before execution.
export const DESTRUCTIVE_TOOLS = new Set([
    'add_product',
    'update_product_price',
    'update_order_status',
    'create_reservation',
    'add_expense',
]);

// ─── Tool Sets per Agent ────────────────────────────────────────────────────

export const AGENT_TOOL_SETS: Record<string, string[]> = {
    ordering_concierge: ['list_products', 'get_categories'],
    reservation_host: ['list_tables', 'list_reservations', 'create_reservation'],
    operations_copilot: ['list_orders', 'update_order_status', 'list_products', 'list_tables'],
    inventory_agent: ['list_products', 'list_expenses'],
    menu_strategist: [
        'list_products',
        'get_categories',
        'add_product',
        'update_product_price',
    ],
    marketing_agent: ['list_products', 'list_customers', 'list_orders'],
    financial_agent: ['list_expenses', 'list_orders', 'add_expense'],
    customer_insights_agent: ['list_customers', 'list_orders'],
};

export function getToolsForAgent(agentId: string): ToolSchema[] {
    const toolNames = AGENT_TOOL_SETS[agentId] || [];
    return toolNames.map(n => TOOL_SCHEMAS[n]).filter(Boolean);
}

// ─── Tool Executor ──────────────────────────────────────────────────────────

type ToolArgs = Record<string, unknown>;

const asString = (value: unknown): string => typeof value === 'string' ? value : '';
const asNumber = (value: unknown): number => typeof value === 'number' ? value : Number(value);
const EXPENSE_CATEGORIES = new Set<ExpenseCategory>([
    'ingredients',
    'rent',
    'utilities',
    'payroll',
    'marketing',
    'equipment',
    'maintenance',
    'other',
]);

function stableAgentId(prefix: string, callId: string): string {
    const normalized = callId.toLowerCase().replace(/[^a-z0-9._:-]+/g, '-');
    return `${prefix}-${normalized || 'action'}`.slice(0, 120);
}

export async function executeTool(
    call: ToolCall,
    scope?: ToolExecutionScope
): Promise<ToolResult> {
    const { id, function: fn } = call;
    let args: ToolArgs = {};
    try {
        const parsed = JSON.parse(fn.arguments || '{}');
        args = parsed && typeof parsed === 'object' ? parsed as ToolArgs : {};
    } catch {
        return toolError(id, fn.name, 'Invalid arguments JSON');
    }

    try {
        let content: unknown;
        if (!scope?.orgId || !scope.locationId) {
            return toolError(
                id,
                fn.name,
                'Organization and location scope are required'
            );
        }
        const suppliedRestaurantId = asString(args.restaurantId);
        if (suppliedRestaurantId && suppliedRestaurantId !== scope.locationId) {
            return toolError(
                id,
                fn.name,
                'Tool scope does not match the active location'
            );
        }
        switch (fn.name) {
            case 'list_products': {
                const workspace = await getCatalogWorkspace(scope);
                const products = workspace.items.map(({ effective }) => ({
                    id: effective.id,
                    name: effective.name,
                    description: effective.description,
                    category: effective.categoryId,
                    categoryId: effective.categoryId,
                    price: minorToMajor(
                        effective.priceMinor,
                        effective.currency
                    ),
                    priceMinor: effective.priceMinor,
                    currency: effective.currency,
                    formattedPrice: formatMinorCurrency(
                        effective.priceMinor,
                        effective.currency
                    ),
                    available: effective.available,
                    modifiers: effective.modifiers,
                }));
                content = args.category
                    ? products.filter(product =>
                        product.category.toLowerCase() ===
                        asString(args.category).toLowerCase()
                    )
                    : products;
                break;
            }
            case 'add_product': {
                const workspace = await getCatalogWorkspace(scope);
                const name = asString(args.name).trim();
                const categoryId = asString(args.category).trim();
                const price = asNumber(args.price);
                if (!name || !categoryId || !Number.isFinite(price) || price < 0) {
                    return toolError(id, fn.name, 'Name, category, and a valid price are required');
                }
                const itemId = stableAgentId('agent-item', id);
                const receipt = await saveCatalogItem({
                    ...scope,
                    itemId,
                    name,
                    categoryId,
                    description: asString(args.description),
                    priceMinor: majorToMinor(price, workspace.currency),
                    available: args.available !== false,
                    modifiers: [],
                });
                content = {
                    ok: true,
                    action: 'catalog.item_saved',
                    scope,
                    resourceId: receipt.item.id,
                    created: receipt.created,
                    idempotencyKey: itemId,
                };
                break;
            }
            case 'update_product_price': {
                const workspace = await getCatalogWorkspace(scope);
                const itemId = asString(args.productId).trim();
                const newPrice = asNumber(args.newPrice);
                if (!workspace.items.some(item => item.id === itemId)) {
                    return toolError(id, fn.name, 'The product does not exist in this location');
                }
                if (!Number.isFinite(newPrice) || newPrice < 0) {
                    return toolError(id, fn.name, 'A valid price is required');
                }
                await saveCatalogOverride({
                    ...scope,
                    itemId,
                    priceMinor: majorToMinor(newPrice, workspace.currency),
                });
                content = {
                    ok: true,
                    action: 'catalog.price_updated',
                    scope,
                    resourceId: itemId,
                    idempotencyKey: stableAgentId('agent-price', id),
                };
                break;
            }
            case 'list_orders': {
                const orders = await getOrders(scope.locationId);
                const filtered = args.status ? orders.filter(o => o.status === args.status) : orders;
                content = filtered.slice(0, asNumber(args.limit || 20)).map(order => ({
                    id: order.id,
                    status: order.status,
                    source: order.sourceChannel,
                    currency: order.currency,
                    totalMinor: order.totalMinor,
                    createdAt: order.createdAt,
                    fulfillmentType: order.orderType,
                    items: order.items?.slice(0, 50).map(item => ({
                        productId: item.productId,
                        productName: item.name,
                        quantity: item.quantity,
                        lineTotalMinor: item.lineTotalMinor,
                    })),
                }));
                break;
            }
            case 'update_order_status': {
                await updateCanonicalOrderStatus({
                    orderId: asString(args.orderId),
                    orgId: scope.orgId,
                    locationId: scope.locationId,
                    status: asString(args.status) as Parameters<
                        typeof updateCanonicalOrderStatus
                    >[0]['status'],
                });
                content = { ok: true };
                break;
            }
            case 'create_reservation': {
                const receipt = await createDashboardReservation({
                    orgId: scope.orgId,
                    locationId: scope.locationId,
                    date: asString(args.date),
                    time: asString(args.time),
                    guests: asNumber(args.guests),
                    customer: {
                        name: asString(args.customerName),
                        phone: asString(args.customerPhone),
                    },
                    notes: asString(args.notes),
                }, crypto.randomUUID());
                content = { ok: true, id: receipt.reservation.id };
                break;
            }
            case 'list_reservations': {
                if (args.date) {
                    const reservations = await getReservationsByDate(scope.locationId, asString(args.date));
                    content = reservations.map(reservation => ({
                        id: reservation.id,
                        date: reservation.date,
                        time: reservation.time,
                        guests: reservation.guests,
                        status: reservation.status,
                        tableId: reservation.tableId,
                    }));
                } else {
                    const qs = await getDocs(query(
                        collection(db, 'reservations'),
                        where('restaurantId', '==', scope.locationId),
                        orderBy('date', 'desc'),
                        fbLimit(50)
                    ));
                    content = qs.docs.map(d => {
                        const reservation = d.data();
                        return {
                            id: d.id,
                            date: reservation.date,
                            time: reservation.time,
                            guests: reservation.guests,
                            status: reservation.status,
                            tableId: reservation.tableId,
                        };
                    });
                }
                break;
            }
            case 'list_tables': {
                content = await getTables(scope.locationId);
                break;
            }
            case 'list_customers': {
                const qs = await getDocs(query(
                    collection(db, 'customers'),
                    where('restaurantId', '==', scope.locationId),
                    orderBy('totalSpent', 'desc'),
                    fbLimit(asNumber(args.limit || 50))
                ));
                content = qs.docs.map((document, index) => {
                    const customer = document.data();
                    return {
                        customerRef: `customer-${String(index + 1).padStart(3, '0')}`,
                        totalOrders: Number(customer.totalOrders || 0),
                        totalSpent: Number(customer.totalSpent || 0),
                        daysInactive: Number(customer.daysInactive || 0),
                        lastOrderDate: String(customer.lastOrderDate || ''),
                        favoriteItems: Array.isArray(customer.favoriteItems)
                            ? customer.favoriteItems.slice(0, 20).map(String)
                            : [],
                    };
                });
                break;
            }
            case 'list_expenses': {
                const now = new Date();
                const start = asString(args.startDate) || new Date(now.getFullYear(), now.getMonth() - 2, 1).toISOString().slice(0, 10);
                const end = asString(args.endDate) || now.toISOString().slice(0, 10);
                const expenses = await getExpensesByDateRange(scope, start, end);
                content = args.category
                    ? expenses.filter(e => e.category === args.category)
                    : expenses;
                break;
            }
            case 'add_expense': {
                const workspace = await getCatalogWorkspace(scope);
                const category = asString(args.category) as ExpenseCategory;
                const amount = asNumber(args.amount);
                if (!EXPENSE_CATEGORIES.has(category)) {
                    return toolError(id, fn.name, 'A supported expense category is required');
                }
                if (!Number.isFinite(amount) || amount < 0) {
                    return toolError(id, fn.name, 'A valid expense amount is required');
                }
                const expense = await addExpense({
                    ...scope,
                    category,
                    amount,
                    currency: workspace.currency,
                    description: asString(args.description) || 'Agent-recorded expense',
                    date: asString(args.date) || new Date().toISOString().slice(0, 10),
                    idempotencyKey: stableAgentId('agent-expense', id),
                });
                content = {
                    ok: true,
                    action: 'expense.created',
                    scope,
                    resourceId: expense.id,
                    amountMinor: expense.amountMinor,
                    currency: expense.currency,
                    idempotencyKey: stableAgentId('agent-expense', id),
                };
                break;
            }
            case 'get_categories': {
                const workspace = await getCatalogWorkspace(scope);
                const counts = workspace.items.reduce((result, item) => {
                    const categoryId = item.effective.categoryId || 'menu';
                    result.set(
                        categoryId,
                        (result.get(categoryId) || 0) + 1
                    );
                    return result;
                }, new Map<string, number>());
                content = Array.from(counts, ([id, productCount]) => ({
                    id,
                    name: id,
                    productCount,
                }));
                break;
            }
            default:
                return toolError(id, fn.name, `Unknown tool: ${fn.name}`);
        }
        return {
            tool_call_id: id,
            role: 'tool',
            name: fn.name,
            content: JSON.stringify(content).slice(0, 8000),
        };
    } catch (error: unknown) {
        return toolError(id, fn.name, getErrorMessage(error));
    }
}

function toolError(id: string, name: string, message: string): ToolResult {
    return {
        tool_call_id: id,
        role: 'tool',
        name,
        content: JSON.stringify({ error: message }),
    };
}
