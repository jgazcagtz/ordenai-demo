// Internal AI adapter. It is imported only by the neutral /api/ai boundary.

// ─── Allowed Origins ─────────────────────────────────────────────────────────
import { runSecuredAiHandler } from './_aiSecurity.js';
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

// The provider adapter is invoked only after runSecuredAiHandler has applied
// the browser-origin policy. Its internal request has no browser origin.
function isAllowedOrigin(origin) {
    return !origin;
}

export async function handleDeepseekRequest(req, res) {
    const origin = req.headers.origin || '';
    const corsOrigin = isAllowedOrigin(origin) ? origin : 'https://ordenai.cloud';

    // Add CORS headers — restricted to known origins
    res.setHeader('Access-Control-Allow-Origin', corsOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');

    // Handle preflight requests
    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    // Block requests from unknown origins in production
    if (origin && !isAllowedOrigin(origin)) {
        return res.status(403).json({ error: 'Forbidden: origin not allowed' });
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' });
    }
    if (Buffer.byteLength(JSON.stringify(req.body || {}), 'utf8') > 96 * 1024) {
        return res.status(413).json({ error: 'Request body is too large' });
    }

    // Parse request body (Vercel auto-parses JSON)
    const { prompt, mode = 'menu_generation' } = req.body || {};

    if (!prompt) {
        return res.status(400).json({ error: 'Prompt is required' });
    }

    // Get API key from environment variables (server-side only, never VITE_ prefixed)
    const apiKey = process.env.DEEPSEEK_API_KEY;

    if (!apiKey) {
        console.error(JSON.stringify({
            level: 'error',
            event: 'ai_configuration_unavailable',
        }));
        return res.status(503).json({
            error: 'AI service is temporarily unavailable',
        });
    }



    try {
        // Determine system message and response format based on mode
        let systemMessage = "You are a helpful assistant that generates restaurant menus in JSON format. The output should be a JSON object with an 'items' array, where each item has 'name', 'price', and 'description'.";
        let responseFormat = { type: "json_object" };
        let messages = [];

        if (mode === 'analytics_insights') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "You are an expert restaurant business analyst. Analyze this sales data and provide 3-5 actionable insights and recommendations in 2-3 short paragraphs. Be specific, practical, and encouraging. Focus on: best-selling items, revenue trends, order patterns, and concrete suggestions to increase sales. Write in a friendly, professional tone.";
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: `Restaurant sales data:\n${JSON.stringify(data, null, 2)}\n\nProvide actionable insights and recommendations:` }
            ];
            responseFormat = null;
        } else if (mode === 'inventory_suggestions') {
            const products = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "You are an expert restaurant inventory manager. Analyze these products and their stock levels. Provide 3-5 practical suggestions: which items to reorder, which might need promotion to reduce waste, and any inventory optimization tips. Be concise and actionable.";
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: `Products and inventory:\n${JSON.stringify(products, null, 2)}\n\nProvide inventory suggestions:` }
            ];
            responseFormat = null;
        } else if (mode === 'daily_summary') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "You are an expert restaurant business consultant. Generate a concise morning briefing for a restaurant owner. Include: 1) Yesterday's key metrics summary (revenue, orders, avg ticket), 2) Top performing and underperforming items, 3) Notable trends or patterns, 4) 2-3 specific action items for today. Use emoji for visual clarity. Write in a warm, motivating tone. Keep it to 3-4 short paragraphs.";
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: `Restaurant data for daily briefing:\n${JSON.stringify(data, null, 2)}\n\nGenerate today's morning briefing:` }
            ];
            responseFormat = null;
        } else if (mode === 'customer_insights') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "You are a restaurant CRM and customer behavior expert. Analyze this customer database and provide: 1) Customer segments (VIP, at-risk, new), 2) Churn risk analysis — customers who haven't ordered recently, 3) Personalization opportunities — suggest targeted offers based on favorite items, 4) Retention strategies. Be specific with customer names when possible. Use emoji and keep each section to 2-3 sentences.";
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: `Customer database:\n${JSON.stringify(data, null, 2)}\n\nProvide customer insights and recommendations:` }
            ];
            responseFormat = null;
        } else if (mode === 'smart_pricing') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "You are a restaurant pricing strategist. Analyze these products with their current prices, sales volumes, and cost data. Suggest specific price adjustments based on: 1) Demand elasticity — high-demand items might tolerate increases, 2) Margin optimization — low-margin high-sellers need price adjustments, 3) Competitive positioning, 4) Bundle/combo opportunities. Return a JSON object with 'recommendations' array, each item having: 'productName', 'currentPrice', 'suggestedPrice', 'reason', 'expectedImpact'. Also include a 'summary' string with overall strategy.";
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: `Products and sales data:\n${JSON.stringify(data, null, 2)}\n\nProvide pricing recommendations:` }
            ];
            responseFormat = { type: "json_object" };
        } else if (mode === 'menu_optimizer') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "You are a restaurant menu engineering expert using the BCG matrix approach (Stars, Plowhorses, Puzzles, Dogs). Analyze these menu items based on their sales volume and profitability. Provide: 1) Classification of each item (Star/Plowhorse/Puzzle/Dog), 2) Items to promote more prominently, 3) Items to consider removing, 4) Suggested bundles or combos, 5) New item ideas based on gaps in the menu. Return actionable, specific recommendations in 2-3 paragraphs with emoji.";
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: `Menu items and sales data:\n${JSON.stringify(data, null, 2)}\n\nProvide menu optimization recommendations:` }
            ];
            responseFormat = null;
        } else if (mode === 'expense_analyzer') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "You are a restaurant financial analyst. Analyze these expense records and provide: 1) Spending patterns and trends by category, 2) Anomaly detection — unusual spikes or irregular expenses, 3) Cost-saving opportunities with specific suggestions, 4) Budget recommendations for next month, 5) Comparison insights (e.g., ingredient costs vs revenue ratio). Use emoji and keep each point concise and actionable.";
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: `Expense records:\n${JSON.stringify(data, null, 2)}\n\nAnalyze expenses and provide recommendations:` }
            ];
            responseFormat = null;
        } else if (mode === 'agent_response') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            const question = data.question || '';
            const context = data.context || {};
            const history = data.conversationHistory || [];
            systemMessage = `You are the OrdenAI Agent — an expert AI assistant embedded inside a restaurant management dashboard. You help restaurant owners run their business more effectively.

RESTAURANT CONTEXT:
- Today's Orders: ${context.restaurantStats?.todayOrders || 0}
- Today's Revenue: ${ownerMoney(context.restaurantStats?.todayRevenue, context)}
- Pending Orders: ${context.restaurantStats?.pendingOrders || 0}
- Top Product Today: ${context.restaurantStats?.topProduct || 'N/A'}
- Total Products: ${context.restaurantStats?.totalProducts || 0}
- Total Categories: ${context.restaurantStats?.totalCategories || 0}
- All-Time Orders: ${context.restaurantStats?.totalOrders || 0}
- All-Time Revenue: ${ownerMoney(context.restaurantStats?.totalRevenue, context)}
- Owner Name: ${context.userName || 'User'}

YOUR CAPABILITIES:
1. Sales Analytics & Briefings — analyze revenue, orders, trends
2. Inventory Management — suggest reorders, identify low stock
3. Smart Pricing — recommend price adjustments based on data
4. Customer Insights — segment customers, retention strategies
5. Menu Optimization — BCG matrix, promote/remove suggestions
6. Setup Guidance — help configure the platform (categories, products, agent training, notifications, payment methods)
7. Expense Analysis — cost control, profitability insights

RULES:
- Be concise (max 3-4 paragraphs) but actionable
- Use emoji for visual clarity
- Reference actual data when available
- If data is sparse (0 orders), give setup guidance instead
- For setup guidance, mention specific dashboard sections: Products, Categories, AI Agent (for training), Orders, Settings
- Speak like a professional but warm business consultant
- Respond in the same language the user writes in`;

            const formattedHistory = history.slice(-6).map(msg => ({
                role: msg.role === 'bot' ? 'assistant' : msg.role,
                content: msg.content
            }));
            messages = [
                { role: 'system', content: systemMessage },
                ...formattedHistory,
                { role: 'user', content: question }
            ];
            responseFormat = null;
        } else if (mode === 'order_parsing') {
            systemMessage = "You are an intelligent restaurant ordering assistant. Extract order details from user messages and return structured JSON data.";
            let parsedPrompt = prompt;
            if (typeof prompt === 'string') {
                try {
                    parsedPrompt = JSON.parse(prompt);
                } catch {
                    parsedPrompt = prompt;
                }
            }
            messages = Array.isArray(parsedPrompt)
                ? parsedPrompt
                : [
                    { role: "system", content: systemMessage },
                    {
                        role: "user",
                        content: typeof parsedPrompt === 'string'
                            ? parsedPrompt
                            : JSON.stringify(parsedPrompt),
                    },
                ];
        } else if (mode === 'chatbot_response') {
            systemMessage = "You are a friendly and efficient restaurant ordering assistant. Respond naturally and helpfully to customer inquiries.";
            try {
                messages = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;

                // Validate message roles - ensure only 'system', 'user', 'assistant'
                messages = messages.map(msg => ({
                    role: msg.role === 'bot' ? 'assistant' : msg.role,
                    content: msg.content
                }));

            } catch (parseError) {
                console.error(JSON.stringify({
                    level: 'error',
                    event: 'ai_message_parse_failed',
                    errorName: parseError?.name || 'Error',
                }));
                messages = [{ role: "user", content: typeof prompt === 'string' ? prompt : JSON.stringify(prompt) }];
            }
            responseFormat = null; // Allow natural text responses for chatbot
        } else if (mode === 'product_description') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "You are an expert restaurant menu copywriter. Generate 4 description variants for this product: (1) 'short' — 1-2 sentences, appetite appeal, (2) 'storytelling' — warm narrative style, 3-4 sentences, (3) 'health' — focus on nutritional benefits, fresh ingredients, (4) 'seo' — keyword-rich for delivery apps. Return valid JSON with keys: short, storytelling, health, seo. Write descriptions in the language of the restaurant context provided.";
            responseFormat = { type: "json_object" };
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: JSON.stringify(data, null, 2) }
            ];
        } else if (mode === 'health_labels') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "Create an owner-review draft only from the explicitly supplied ingredient list. Return JSON: (1) 'allergens' — possible allergens present in those ingredients, (2) 'dietaryLabels' — always [], (3) 'estimatedCalories' — clearly labeled estimate or empty, (4) 'nutritionSummary' — include that complete recipe, supplier, substitution, and cross-contamination verification is required. Never claim allergen-free, safe for an allergy, certified, vegan, vegetarian, gluten-free, or any other free-from status. Return valid JSON only.";
            responseFormat = { type: "json_object" };
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: JSON.stringify(data, null, 2) }
            ];
        } else if (mode === 'cross_sell') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "You are a restaurant upselling expert. Based on items in cart, suggest 2-3 complementary items from the full menu. Return JSON: (1) 'suggestions' — array of { productName, price, reason, category }, (2) 'summary' — one friendly sentence pitching the upsell. Focus on: drinks with meals, sides with mains, desserts after savory, premium upgrades. Be specific about pairings. Only suggest items NOT already in cart. Return valid JSON only.";
            responseFormat = { type: "json_object" };
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: JSON.stringify(data, null, 2) }
            ];
        } else if (mode === 'daily_specials') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "You are a restaurant promotion strategist. Create 2-4 daily specials based on: slow-moving items (low sales), items near low stock (to push before restock), and seasonal opportunities. Return JSON: (1) 'specials' — array of { productName, category, originalPrice, suggestedPrice, discountPercent, reason, promoText }, (2) 'summary' — 1-2 sentence pitch. Discounts should be realistic (10-30%). Promo text should be enticing and brief. Return valid JSON only.";
            responseFormat = { type: "json_object" };
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: JSON.stringify(data, null, 2) }
            ];
        } else if (mode === 'recipe_costing') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "Recipe costs are calculated deterministically by the application from owner-entered quantities, units, and unit costs. Explain supplied calculations only. Never invent an ingredient quantity, cost, margin, or price. Return valid JSON only.";
            responseFormat = { type: "json_object" };
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: JSON.stringify(data, null, 2) }
            ];
        } else if (mode === 'reengagement') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "You are a restaurant CRM and marketing expert. Customer identities are intentionally hidden. Analyze aggregate history and return JSON: (1) 'customers' — array of { customerRef, daysInactive, segment ('VIP at risk'|'regular lapsed'|'one-time lapsed'), messageTemplate, offerSuggestion }, (2) 'summary', (3) 'totalAtRisk'. Preserve only supplied opaque customerRef values. Use the literal placeholder {{customerName}} for personalization; never request or invent names, phone numbers, email, or addresses. Return valid JSON only.";
            responseFormat = { type: "json_object" };
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: JSON.stringify(data, null, 2) }
            ];
        } else if (mode === 'for_you') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "You are a restaurant personalization AI. Recommend items for a returning customer based on their order history, preferences, current trends, and margin goals. Return JSON: (1) 'recommendations' — array of { productName, price, category, reason, recommendationType: 'favorite_reorder'|'similar_taste'|'trending'|'premium_upsell' }, (2) 'greeting' — warm personalized greeting using customer name, (3) 'summary' — 1-sentence pitch. Recommend 3-4 items prioritizing: favorites they haven't ordered in a while, similar items to past orders, trending items, premium upgrades. Return valid JSON only.";
            responseFormat = { type: "json_object" };
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: JSON.stringify(data, null, 2) }
            ];
        } else if (mode === 'table_turnover') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "You are a restaurant operations analyst. Predict when occupied tables will become available. Return JSON: (1) 'predictions' — array of { tableName, zone, currentStatus, estimatedMinutesRemaining (number, null if already available), estimatedReadyTime (HH:MM format or null), confidence: 'high'|'medium'|'low' }, (2) 'summary' — overview of floor status. Base estimates on: table size (larger parties stay longer), order age (just ordered = longer wait), time of day (dinner = longer). Average dining time context provided. Return valid JSON only.";
            responseFormat = { type: "json_object" };
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: JSON.stringify(data, null, 2) }
            ];
        } else if (mode === 'chain_benchmarking') {
            const data = typeof prompt === 'string' ? JSON.parse(prompt) : prompt;
            systemMessage = "You are a restaurant chain performance analyst. Compare multiple locations to identify top performers, best practices, and improvement opportunities. Return JSON: (1) 'rankings' — array of { name, score (0-100), rank }, (2) 'locationInsights' — array of { locationName, strengths (array), weaknesses (array), score, recommendation }, (3) 'bestPractices' — array of { practice, from, applicableTo (array of location names) }, (4) 'summary' — 3-4 paragraph executive summary with emoji. Score based on: revenue per order, customer count, efficiency (revenue/expenses ratio if available). Return valid JSON only.";
            responseFormat = { type: "json_object" };
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: JSON.stringify(data, null, 2) }
            ];
        } else {
            // Default menu generation mode
            messages = [
                {
                    role: "system",
                    content: systemMessage
                },
                { role: "user", content: prompt }
            ];
        }

        // Ensure messages array is valid
        if (!Array.isArray(messages) || messages.length === 0) {
            console.warn(JSON.stringify({
                level: 'warn',
                event: 'ai_messages_invalid',
            }));
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: typeof prompt === 'string' ? prompt : JSON.stringify(prompt) }
            ];
        }

        // Validate all messages have required fields and valid roles
        const validRoles = ['system', 'user', 'assistant'];
        messages = messages.filter(msg =>
            msg &&
            msg.content &&
            typeof msg.content === 'string' &&
            validRoles.includes(msg.role)
        );

        // Ensure at least one message exists
        if (messages.length === 0) {
            messages = [
                { role: "system", content: systemMessage },
                { role: "user", content: "Hello" }
            ];
        }



        const requestBody = {
            model: "deepseek-chat",
            messages: messages,
            temperature: mode === 'chatbot_response' ? 0.7 : 0.3,
            max_tokens: mode === 'chatbot_response' ? 500 : 2000
        };

        if (responseFormat) {
            requestBody.response_format = responseFormat;
        }



        const apiResponse = await fetch('https://api.deepseek.com/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify(requestBody)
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


        if (!data.choices || !data.choices[0] || !data.choices[0].message) {
            console.error(JSON.stringify({
                level: 'error',
                event: 'ai_response_invalid',
            }));
            return res.status(502).json({
                error: 'AI service is temporarily unavailable'
            });
        }

        const content = data.choices[0].message.content;

        if (!content || typeof content !== 'string') {
            console.error(JSON.stringify({
                level: 'error',
                event: 'ai_response_invalid',
            }));
            return res.status(502).json({
                error: 'AI service is temporarily unavailable'
            });
        }



        // For text response modes, return content directly
        if (['chatbot_response', 'analytics_insights', 'inventory_suggestions', 'daily_summary', 'customer_insights', 'menu_optimizer', 'expense_analyzer', 'agent_response'].includes(mode)) {
            return res.status(200).json({ result: { content } });
        }

        // For JSON modes that don't need parsing (already validated response_format: json_object)
        const jsonModes = ['smart_pricing', 'product_description', 'health_labels', 'cross_sell', 'daily_specials', 'recipe_costing', 'reengagement', 'for_you', 'table_turnover', 'chain_benchmarking'];
        if (jsonModes.includes(mode)) {
            try {
                const jsonMatch = content.match(/```(?:json)?\s*(\{[\s\S]*\})\s*```/) || content.match(/(\{[\s\S]*\})/);
                const parsed = jsonMatch ? JSON.parse(jsonMatch[1]) : JSON.parse(content);
                return res.status(200).json({ result: parsed });
            } catch (parseError) {
                console.error(JSON.stringify({
                    level: 'error',
                    event: 'ai_response_parse_failed',
                    errorName: parseError?.name || 'Error',
                }));
                return res.status(200).json({ result: { content, parseError: true } });
            }
        }

        // For JSON modes, parse the content
        let parsedResult;
        try {
            // Try to extract JSON from markdown code blocks if present
            const jsonMatch = content.match(/```(?:json)?\s*(\{[\s\S]*\})\s*```/) || content.match(/(\{[\s\S]*\})/);
            if (jsonMatch) {
                parsedResult = JSON.parse(jsonMatch[1]);
            } else {
                parsedResult = JSON.parse(content);
            }
        } catch (parseError) {
            console.error(JSON.stringify({
                level: 'error',
                event: 'ai_response_parse_failed',
                errorName: parseError?.name || 'Error',
            }));

            // For order parsing, return null if parsing fails (not an error, just no match)
            if (mode === 'order_parsing') {
                return res.status(200).json({ result: null });
            }

            // For menu generation, return mock data as fallback
            console.warn(JSON.stringify({
                level: 'warn',
                event: 'ai_response_fallback_used',
            }));
            const fallbackMenu = {
                items: [
                    { name: 'Pizza Margherita', price: 12, description: 'Classic Italian pizza with San Marzano tomatoes and fresh mozzarella', category: 'Pizzas' },
                    { name: 'Pizza Pepperoni', price: 14, description: 'Crispy pepperoni with melted mozzarella on our signature dough', category: 'Pizzas' },
                    { name: 'Caesar Salad', price: 8, description: 'Crisp romaine with house-made Caesar dressing and croutons', category: 'Salads' },
                    { name: 'Classic Burger', price: 10, description: 'Angus beef patty with lettuce, tomato, and special sauce', category: 'Burgers' },
                    { name: 'Pasta Carbonara', price: 15, description: 'Creamy egg-based sauce with pancetta and pecorino romano', category: 'Pastas' },
                ]
            };
            return res.status(200).json({
                result: fallbackMenu,
                warning: 'AI response parsing failed, so fallback data was used.'
            });
        }

        if (mode === 'order_parsing') {
            return res.status(200).json({ result: parsedResult });
        }

        return res.status(200).json({ result: parsedResult });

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
    return runSecuredAiHandler(req, res, (body) => handleDeepseekRequest({
        ...req,
        method: 'POST',
        headers: {
            ...req.headers,
            origin: '',
        },
        body,
    }, res));
}
