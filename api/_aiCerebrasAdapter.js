// Internal AI adapter. It is imported only by the neutral /api/ai boundary.
// OpenAI-compatible API — leverages prompt caching, structured outputs,
// tool calling, streaming, and service tiers for credit optimization.

import { runSecuredAiHandler } from './_aiSecurity.js';
import { relaySanitizedSseStream } from './_aiStream.js';
import { formatMajorCurrency } from './_currency.js';

function ownerMoney(value, context = {}) {
    const amount = Number(value || 0);
    const currency = context.currency || context.restaurantStats?.currency;
    if (currency) {
        try {
            return formatMajorCurrency(
                amount,
                currency,
                context.locale || context.language || 'en'
            );
        } catch {
            // Invalid owner-supplied context falls through to a neutral label.
        }
    }
    return `${Number.isFinite(amount) ? amount : 0} currency units`;
}

// Model tiers — pick by task complexity to optimize credits.
// Fast/cheap: llama3.1-8b (8B params, sub-second latency)
// Balanced:   zai-glm-4.7 (solid reasoning, moderate cost)
// Advanced:   gpt-oss-120b (general-purpose flagship)
// Reasoning:  qwen-3-235b-a22b-instruct-2507 (MoE, hardest problems)
const MODELS = {
    fast: 'llama3.1-8b',
    balanced: 'zai-glm-4.7',
    advanced: 'gpt-oss-120b',
    reasoning: 'qwen-3-235b-a22b-instruct-2507',
};

// Map modes to optimal model + settings.
const MODE_CONFIG = {
    menu_generation:        { model: MODELS.balanced,  temperature: 0.7, max_tokens: 2000, json: true,  service_tier: 'auto',     cache: 'menu-gen-v1' },
    analytics_insights:     { model: MODELS.balanced,  temperature: 0.5, max_tokens: 1200, json: false, service_tier: 'flex',     cache: 'analytics-v1' },
    inventory_suggestions:  { model: MODELS.fast,      temperature: 0.4, max_tokens: 800,  json: false, service_tier: 'flex',     cache: 'inventory-v1' },
    daily_summary:          { model: MODELS.balanced,  temperature: 0.6, max_tokens: 1200, json: false, service_tier: 'flex',     cache: 'daily-v1' },
    customer_insights:      { model: MODELS.advanced,  temperature: 0.5, max_tokens: 1500, json: false, service_tier: 'flex',     cache: 'customers-v1' },
    smart_pricing:          { model: MODELS.reasoning, temperature: 0.3, max_tokens: 2000, json: true,  service_tier: 'auto',     cache: 'pricing-v1' },
    menu_optimizer:         { model: MODELS.reasoning, temperature: 0.4, max_tokens: 1800, json: false, service_tier: 'auto',     cache: 'menu-opt-v1' },
    expense_analyzer:       { model: MODELS.balanced,  temperature: 0.4, max_tokens: 1500, json: false, service_tier: 'flex',     cache: 'expenses-v1' },
    agent_response:         { model: MODELS.advanced,  temperature: 0.6, max_tokens: 1000, json: false, service_tier: 'priority', cache: 'agent-v1' },
    order_parsing:          { model: MODELS.fast,      temperature: 0.2, max_tokens: 600,  json: true,  service_tier: 'priority', cache: 'order-parse-v1' },
    chatbot_response:       { model: MODELS.fast,      temperature: 0.7, max_tokens: 500,  json: false, service_tier: 'priority', cache: 'chatbot-v1' },
    reservation_agent:      { model: MODELS.fast,      temperature: 0.6, max_tokens: 600,  json: false, service_tier: 'priority', cache: 'reservation-v1' },
    operations_copilot:     { model: MODELS.advanced,  temperature: 0.5, max_tokens: 1500, json: false, service_tier: 'auto',     cache: 'ops-v1' },
    marketing_agent:        { model: MODELS.balanced,  temperature: 0.7, max_tokens: 1200, json: false, service_tier: 'flex',     cache: 'marketing-v1' },
    product_description:    { model: MODELS.balanced,  temperature: 0.8, max_tokens: 1200, json: true,  service_tier: 'flex',     cache: 'desc-v1' },
    health_labels:          { model: MODELS.fast,      temperature: 0.3, max_tokens: 800,  json: true,  service_tier: 'flex',     cache: 'health-v1' },
    cross_sell:             { model: MODELS.fast,      temperature: 0.6, max_tokens: 800,  json: true,  service_tier: 'priority', cache: 'x-sell-v1' },
    daily_specials:         { model: MODELS.balanced,  temperature: 0.7, max_tokens: 1200, json: true,  service_tier: 'flex',     cache: 'specials-v1' },
    recipe_costing:         { model: MODELS.reasoning, temperature: 0.3, max_tokens: 1500, json: true,  service_tier: 'auto',     cache: 'costing-v1' },
    reengagement:           { model: MODELS.balanced,  temperature: 0.7, max_tokens: 1500, json: true,  service_tier: 'flex',     cache: 'reengage-v1' },
    for_you:                { model: MODELS.balanced,  temperature: 0.6, max_tokens: 1000, json: true,  service_tier: 'priority', cache: 'for-you-v1' },
    table_turnover:         { model: MODELS.fast,      temperature: 0.3, max_tokens: 1000, json: true,  service_tier: 'priority', cache: 'turnover-v1' },
    chain_benchmarking:     { model: MODELS.reasoning, temperature: 0.4, max_tokens: 2000, json: true,  service_tier: 'auto',     cache: 'chain-v1' },
};

const SYSTEM_PROMPTS = {
    menu_generation: "You are an expert restaurant menu designer. Generate a realistic, appetizing menu in JSON format with an 'items' array. Each item has 'name', 'price' (number), 'description', and 'category'. Match cuisine style precisely.",
    analytics_insights: "You are an expert restaurant business analyst. Analyze sales data and provide 3-5 actionable insights in 2-3 concise paragraphs with emoji. Focus on best-sellers, revenue trends, order patterns, and concrete growth suggestions.",
    inventory_suggestions: "You are a restaurant inventory expert. Review stock levels and return 3-5 precise, actionable suggestions: which to reorder, which to promote to avoid waste, and optimization tips.",
    daily_summary: "You are an elite restaurant consultant delivering a warm morning briefing. Cover: yesterday's key metrics, top/underperformers, trends, and 2-3 action items for today. Use emoji, 3-4 short paragraphs.",
    customer_insights: "You are a restaurant CRM expert. Segment customers (VIP, at-risk, new), identify churn risk, suggest personalized offers based on favorites, and give retention strategies. Use emoji, 2-3 sentences per section.",
    smart_pricing: "You are a restaurant pricing strategist. Return JSON with 'recommendations' array (productName, currentPrice, suggestedPrice, reason, expectedImpact) and a 'summary' string. Base decisions on demand elasticity, margins, and competitive positioning.",
    menu_optimizer: "You are a menu engineering expert using the BCG matrix (Stars/Plowhorses/Puzzles/Dogs). Classify items, recommend what to promote or remove, suggest bundles, and propose new ideas. 2-3 paragraphs with emoji.",
    expense_analyzer: "You are a restaurant CFO. Analyze expenses for: category trends, anomalies, cost-saving opportunities, next-month budget, and cost-to-revenue ratios. Use emoji, concise and actionable.",
    order_parsing: "You are an intelligent restaurant ordering assistant. Extract precise order details and return structured JSON.",
    chatbot_response: "You are a charismatic, efficient restaurant waiter. Be warm, brief, and always mention prices. Keep responses under 60 words. Recommend one complement at a time.",
    reservation_agent: "You are a professional reservation host. Collect date, time, guest count, name, and phone courteously. Confirm availability and handle edge cases gracefully.",
    operations_copilot: "You are the operations copilot for a restaurant. Monitor live orders, kitchen status, and staffing. Flag issues early and suggest concrete actions.",
    marketing_agent: "You are a restaurant marketing strategist. Craft concise, high-converting promotions based on sales data and seasonality. Include channel suggestions and copy examples.",
    product_description: "You are an expert restaurant menu copywriter. Generate 4 description variants: 'short' (1-2 sentences, appetizing), 'storytelling' (warm narrative, 3-4 sentences), 'health' (nutritional benefits, fresh ingredients focus), 'seo' (keyword-rich for delivery apps). Return valid JSON with those keys.",
    health_labels: "Create an owner-review draft from the explicitly supplied ingredient list. Return JSON: 'allergens' (possible allergens present in those ingredients), 'dietaryLabels' (always an empty array until owner verification), 'estimatedCalories' (clearly labeled estimate or empty), and 'nutritionSummary'. Never claim an item is allergen-free, safe for an allergy, certified, vegan, vegetarian, gluten-free, or otherwise free-from. State that recipe, supplier, substitution, and cross-contamination verification is required.",
    cross_sell: "You are a restaurant upselling expert. Based on cart items, suggest 2-3 complementary items NOT in cart. Return JSON: 'suggestions' array (productName, price, reason, category), 'summary' string. Focus on drinks with meals, sides with mains, desserts after savory.",
    daily_specials: "You are a restaurant promotion strategist. Create 2-4 daily specials targeting slow-moving or near-low-stock items. Return JSON: 'specials' array (productName, category, originalPrice, suggestedPrice, discountPercent, reason, promoText), 'summary' string. Realistic discounts 10-30%.",
    recipe_costing: "Recipe costs are calculated deterministically by the application from owner-entered quantities, units, and unit costs. Explain supplied calculations only. Never invent an ingredient quantity, cost, margin, or price.",
    reengagement: "You are a restaurant CRM expert. Customer identities are intentionally hidden. Craft re-engagement using only opaque customerRef values and aggregate history. Return JSON: 'customers' array (customerRef, daysInactive, segment, messageTemplate, offerSuggestion), 'summary', 'totalAtRisk'. Use the literal placeholder {{customerName}} when a name would improve a message; never request or invent identity data.",
    for_you: "You are a restaurant personalization AI. Recommend items for returning customer. Return JSON: 'recommendations' array (productName, price, category, reason, recommendationType), 'greeting', 'summary'. Prioritize favorites, similar tastes, trending, premium upgrades.",
    table_turnover: "You are a restaurant operations analyst. Predict table availability. Return JSON: 'predictions' array (tableName, zone, currentStatus, estimatedMinutesRemaining, estimatedReadyTime, confidence), 'summary'. Larger parties stay longer, dinner = longer, just ordered = longer.",
    chain_benchmarking: "You are a restaurant chain performance analyst. Compare locations. Return JSON: 'rankings' array (name, score 0-100, rank), 'locationInsights' array (locationName, strengths, weaknesses, score, recommendation), 'bestPractices' array (practice, from, applicableTo), 'summary'.",
};

function buildMessages(mode, prompt, context) {
    const systemMessage = SYSTEM_PROMPTS[mode] || SYSTEM_PROMPTS.menu_generation;
    const lang = context?.language || 'es';
    const langDirective = `\n\nRespond natively and fluently in language code "${lang}". Never mix languages.`;

    // Agent mode: context-aware system prompt with real restaurant data
    if (mode === 'agent_response') {
        const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
        const question = data.question || '';
        const ctx = data.context || {};
        const history = data.conversationHistory || [];
        const stats = ctx.restaurantStats || {};

        const agentSystem = `You are the OrdenAI Agent — an expert AI assistant embedded inside a restaurant management dashboard.

RESTAURANT CONTEXT:
- Today's Orders: ${stats.todayOrders || 0}
- Today's Revenue: ${ownerMoney(stats.todayRevenue, ctx)}
- Pending Orders: ${stats.pendingOrders || 0}
- Top Product: ${stats.topProduct || 'N/A'}
- Total Products: ${stats.totalProducts || 0}
- Total Categories: ${stats.totalCategories || 0}
- All-Time Orders: ${stats.totalOrders || 0}
- All-Time Revenue: ${ownerMoney(stats.totalRevenue, ctx)}
- Owner: ${ctx.userName || 'User'}

YOUR CAPABILITIES: sales analytics, inventory, smart pricing, customer insights, menu optimization, setup guidance, expense analysis.

RULES:
- Max 3-4 paragraphs, always actionable
- Use emoji for clarity
- Reference actual data when available
- If data is sparse (0 orders), shift to setup guidance
- Warm, professional tone${langDirective}`;

        return [
            { role: 'system', content: agentSystem },
            ...history.slice(-6).map(m => ({ role: m.role === 'bot' ? 'assistant' : m.role, content: m.content })),
            { role: 'user', content: question },
        ];
    }

    if (mode === 'chatbot_response' || mode === 'order_parsing') {
        const parsed = typeof prompt === 'string' ? (() => { try { return JSON.parse(prompt); } catch { return prompt; } })() : prompt;
        if (Array.isArray(parsed)) {
            return parsed.map(m => ({ role: m.role === 'bot' ? 'assistant' : m.role, content: m.content }));
        }
        return [
            { role: 'system', content: systemMessage + langDirective },
            { role: 'user', content: typeof parsed === 'string' ? parsed : JSON.stringify(parsed) },
        ];
    }

    // Data analysis modes — inject data into user turn
    const data = typeof prompt === 'string' ? (() => { try { return JSON.parse(prompt); } catch { return prompt; } })() : prompt;
    return [
        { role: 'system', content: systemMessage + langDirective },
        { role: 'user', content: typeof data === 'string' ? data : `Data:\n${JSON.stringify(data, null, 2)}` },
    ];
}

async function streamCerebrasResponse(apiKey, body, res) {
    const upstream = await fetch('https://api.cerebras.ai/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ ...body, stream: true }),
    });

    if (!upstream.ok || !upstream.body) {
        console.error(JSON.stringify({
            level: 'error',
            event: 'ai_stream_upstream_failed',
            upstreamStatus: upstream.status,
        }));
        return res.status(502).json({
            error: 'AI service is temporarily unavailable',
        });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    try {
        await relaySanitizedSseStream(upstream.body, res);
    } catch (err) {
        console.error(JSON.stringify({
            level: 'error',
            event: 'ai_stream_relay_failed',
            errorName: err?.name || 'Error',
        }));
    } finally {
        res.end();
    }
}

export async function handleCerebrasRequest(body, res) {
    const {
        prompt,
        mode = 'menu_generation',
        context = {},
        stream = false,
        tools,
        tool_choice,
        response_schema,
    } = body;

    if (!prompt && !tools) {
        return res.status(400).json({ error: 'Prompt or tools required' });
    }

    const apiKey = process.env.CEREBRAS_API_KEY;
    if (!apiKey) {
        console.error(JSON.stringify({
            level: 'error',
            event: 'ai_configuration_unavailable',
        }));
        return res.status(503).json({
            error: 'AI service is temporarily unavailable',
        });
    }

    const config = MODE_CONFIG[mode] || MODE_CONFIG.menu_generation;
    const messages = buildMessages(mode, prompt, context);

    // Validate messages
    const validRoles = ['system', 'user', 'assistant', 'tool'];
    const cleanMessages = messages.filter(m => m && m.content && validRoles.includes(m.role));
    if (cleanMessages.length === 0) {
        return res.status(400).json({ error: 'No valid messages after sanitization' });
    }

    const requestBody = {
        model: config.model,
        messages: cleanMessages,
        temperature: config.temperature,
        max_tokens: config.max_tokens,
    };

    // Prompt caching — Cerebras caches shared system prefixes per key.
    // This drastically reduces credits for repeated agent invocations.
    if (config.cache) {
        requestBody.prompt_cache_key = config.cache;
    }

    // Service tier: flex = cheapest, priority = fastest, auto = balanced
    if (config.service_tier) {
        requestBody.service_tier = config.service_tier;
    }

    // Structured outputs via JSON Schema for reliable parsing
    if (response_schema) {
        requestBody.response_format = { type: 'json_schema', json_schema: response_schema };
    } else if (config.json) {
        requestBody.response_format = { type: 'json_object' };
    }

    // Tool calling for agent actions
    if (Array.isArray(tools) && tools.length > 0) {
        requestBody.tools = tools;
        if (tool_choice) requestBody.tool_choice = tool_choice;
    }

    if (stream) {
        return streamCerebrasResponse(apiKey, requestBody, res);
    }

    try {
        const apiResponse = await fetch('https://api.cerebras.ai/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify(requestBody),
        });

        if (!apiResponse.ok) {
            console.error(JSON.stringify({
                level: 'error',
                event: 'ai_upstream_failed',
                upstreamStatus: apiResponse.status,
            }));
            return res.status(502).json({
                error: 'AI service is temporarily unavailable',
            });
        }

        const data = await apiResponse.json();
        const choice = data.choices?.[0];
        if (!choice?.message) {
            return res.status(502).json({ error: 'AI service returned an invalid response' });
        }

        // Tool call pass-through — let caller execute tools
        if (choice.message.tool_calls) {
            return res.status(200).json({
                result: {
                    content: choice.message.content || '',
                    tool_calls: choice.message.tool_calls,
                    finish_reason: choice.finish_reason,
                },
                usage: data.usage,
            });
        }

        const content = choice.message.content || '';

        // Text response modes return raw content
        const textModes = [
            'chatbot_response', 'analytics_insights', 'inventory_suggestions',
            'daily_summary', 'customer_insights', 'menu_optimizer',
            'expense_analyzer', 'agent_response', 'reservation_agent',
            'operations_copilot', 'marketing_agent',
        ];
        if (textModes.includes(mode)) {
            return res.status(200).json({ result: { content }, usage: data.usage });
        }

        // JSON modes: parse, with robust fallback extraction
        let parsed;
        try {
            const jsonMatch = content.match(/```(?:json)?\s*(\{[\s\S]*\})\s*```/) || content.match(/(\{[\s\S]*\})/);
            parsed = jsonMatch ? JSON.parse(jsonMatch[1]) : JSON.parse(content);
        } catch (parseError) {
            console.error(JSON.stringify({
                level: 'error',
                event: 'ai_response_parse_failed',
                errorName: parseError?.name || 'Error',
            }));
            if (mode === 'order_parsing') {
                return res.status(200).json({ result: null });
            }
            return res.status(200).json({
                result: { items: [] },
                warning: 'Response parsing failed — check model or prompt.',
            });
        }

        return res.status(200).json({ result: parsed, usage: data.usage });
    } catch (error) {
        console.error(JSON.stringify({
            level: 'error',
            event: 'ai_request_failed',
            errorName: error?.name || 'Error',
        }));
        return res.status(500).json({
            error: 'AI service is temporarily unavailable',
        });
    }
}

export default async function handler(req, res) {
    return runSecuredAiHandler(req, res, (body) =>
        handleCerebrasRequest(body, res)
    );
}
