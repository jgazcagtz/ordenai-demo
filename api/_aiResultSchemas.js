const TEXT_MODES = new Set([
    'chatbot_response',
    'analytics_insights',
    'inventory_suggestions',
    'daily_summary',
    'customer_insights',
    'menu_optimizer',
    'expense_analyzer',
    'agent_response',
    'reservation_agent',
    'operations_copilot',
    'marketing_agent',
]);

const ARRAY_FIELDS = {
    menu_generation: ['items'],
    smart_pricing: ['recommendations'],
    product_description: [],
    health_labels: ['allergens', 'dietaryLabels'],
    cross_sell: ['suggestions'],
    daily_specials: ['specials'],
    recipe_costing: ['ingredientBreakdown'],
    reengagement: ['customers'],
    for_you: ['recommendations'],
    table_turnover: ['predictions'],
    chain_benchmarking: ['rankings', 'locationInsights', 'bestPractices'],
};

function record(value) {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value
        : null;
}

function boundedString(value, maximum = 8_000) {
    return typeof value === 'string'
        ? value.normalize('NFC').slice(0, maximum)
        : '';
}

function boundedValue(value, depth = 0) {
    if (depth > 6) return null;
    if (typeof value === 'string') return boundedString(value);
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'boolean' || value === null) return value;
    if (Array.isArray(value)) {
        return value.slice(0, 100).map((entry) => boundedValue(entry, depth + 1));
    }
    const source = record(value);
    if (!source) return null;
    return Object.fromEntries(
        Object.entries(source).slice(0, 100).map(([key, entry]) => [
            key.slice(0, 80),
            boundedValue(entry, depth + 1),
        ])
    );
}

function validToolCalls(result) {
    const source = record(result);
    if (!source || !Array.isArray(source.tool_calls)) return false;
    return source.tool_calls.length <= 20 && source.tool_calls.every((call) => {
        const row = record(call);
        const fn = record(row?.function);
        return Boolean(
            boundedString(row?.id, 128) &&
            boundedString(fn?.name, 80) &&
            typeof fn?.arguments === 'string' &&
            fn.arguments.length <= 16_000
        );
    });
}

function validProductDescriptions(result) {
    const source = record(result);
    return Boolean(source) && ['short', 'storytelling', 'health', 'seo']
        .every((key) => typeof source[key] === 'string');
}

function validReengagement(result) {
    const source = record(result);
    return Boolean(source) && Array.isArray(source.customers) &&
        source.customers.length <= 100 &&
        source.customers.every((entry) => {
            const customer = record(entry);
            return /^customer-[a-z0-9_-]{1,64}$/i.test(
                boundedString(customer?.customerRef, 80)
            ) && customer?.phone === undefined &&
                customer?.email === undefined &&
                customer?.customerName === undefined;
        });
}

function safeDefault(mode) {
    if (TEXT_MODES.has(mode)) return { content: '' };
    if (mode === 'order_parsing') return null;
    if (mode === 'product_description') {
        return { short: '', storytelling: '', health: '', seo: '' };
    }
    if (mode === 'health_labels') {
        return {
            allergens: [],
            dietaryLabels: [],
            estimatedCalories: '',
            nutritionSummary: '',
        };
    }
    const fields = ARRAY_FIELDS[mode] || ['items'];
    return Object.fromEntries(fields.map((field) => [field, []]));
}

export function validateAiResult(mode, result) {
    let valid = false;
    if (validToolCalls(result)) {
        valid = true;
    } else if (TEXT_MODES.has(mode)) {
        valid = typeof record(result)?.content === 'string';
    } else if (mode === 'order_parsing') {
        valid = result === null || Array.isArray(record(result)?.products);
    } else if (mode === 'product_description') {
        valid = validProductDescriptions(result);
    } else if (mode === 'reengagement') {
        valid = validReengagement(result);
    } else {
        const fields = ARRAY_FIELDS[mode];
        const source = record(result);
        valid = Boolean(source && fields?.every((field) =>
            Array.isArray(source[field]) && source[field].length <= 100
        ));
    }

    if (!valid) {
        return {
            valid: false,
            result: safeDefault(mode),
            warnings: ['ai_result_repaired'],
        };
    }
    const normalized = boundedValue(result);
    if (mode === 'health_labels' && normalized) {
        normalized.dietaryLabels = [];
    }
    return { valid: true, result: normalized, warnings: [] };
}

export const AI_RESULT_SCHEMA_VERSION = '1.0';

export const __test__ = { safeDefault, validToolCalls };
