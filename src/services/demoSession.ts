import type { ChatbotConfig, Product } from '../types';
import { getAppCheckToken } from './firebase';

export interface DemoAiSession {
    id: string;
    token: string;
    expiresAt: string;
}

function localizedValue(
    values: Record<string, string> | undefined,
    language: string,
    fallback: string
) {
    const normalized = language.trim();
    const base = normalized.split('-')[0];
    return values?.[normalized] || values?.[base] || fallback;
}

export async function createDemoAiSession(
    configuration: ChatbotConfig,
    products: Product[],
    signal?: AbortSignal
): Promise<DemoAiSession> {
    const language = configuration.defaultLanguage || 'en';
    const appCheckToken = await getAppCheckToken();
    const response = await fetch('/api/v1/public/demo-sessions', {
        method: 'POST',
        signal,
        headers: {
            'Content-Type': 'application/json',
            ...(appCheckToken ? { 'X-Firebase-AppCheck': appCheckToken } : {}),
        },
        body: JSON.stringify({
            configuration: {
                name: configuration.name,
                restaurantName: configuration.restaurantName,
                currencyCode: configuration.currencyCode,
                defaultLanguage: configuration.defaultLanguage,
                orderTypes: configuration.orderTypes,
                customInstructions: configuration.customInstructions,
            },
            products: products.slice(0, 100).map((product) => ({
                id: product.id,
                name: localizedValue(product.localizedNames, language, product.name),
                description: localizedValue(
                    product.localizedDescriptions,
                    language,
                    product.description || ''
                ),
                category: localizedValue(
                    product.localizedCategories,
                    language,
                    product.category
                ),
                price: product.price,
                available: product.available,
            })),
        }),
    });
    const payload = await response.json().catch(() => ({})) as {
        error?: string;
        session?: DemoAiSession;
    };
    if (!response.ok || !payload.session) {
        throw new Error(payload.error || 'The sandbox AI session could not be created');
    }
    return payload.session;
}
