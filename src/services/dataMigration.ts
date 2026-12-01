import type { ChatbotConfig, Product } from '../types';
import { importDemoDraft } from './enterpriseApi';

interface DemoConfigPreview {
    restaurantName?: string;
    hasWebsite: boolean;
    hasTrainingData: boolean;
    whatsappEnabled: boolean;
}

function localId(key: string, prefix: string): string {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const value = `${prefix}-${crypto.randomUUID()}`;
    localStorage.setItem(key, value);
    return value;
}

export async function importDemoDataToWorkspace(
    orgId: string,
    locationId: string
): Promise<{
    success: boolean;
    replayed: boolean;
    receiptId: string;
    importedProducts: number;
    warnings: string[];
}> {
    const configuration = JSON.parse(
        localStorage.getItem('demo_chatbot_config') || '{}'
    ) as Partial<ChatbotConfig>;
    const products = JSON.parse(
        localStorage.getItem('demo_products') || '[]'
    ) as Product[];
    const draftId = localId('demo_session_id', 'demo');
    const idempotencyKey = localId(
        'demo_import_idempotency_key',
        'demo-import'
    );
    const categories = [...new Set(
        products.map((product) => product.category).filter(Boolean)
    )];
    const receipt = await importDemoDraft(orgId, locationId, {
        schemaVersion: 1,
        draftId,
        idempotencyKey,
        configuration: configuration as Record<string, unknown>,
        categories,
        products: products.map((product) => ({
            id: product.id,
            name: product.name,
            description: product.description,
            imageUrl: product.imageUrl,
            category: product.category,
            price: product.price,
            available: product.available,
        })),
    });
    // Clear only after the server returns a stable receipt. A failed request
    // keeps both the draft and idempotency key for a safe retry.
    clearDemoData();
    return {
        success: true,
        replayed: receipt.replayed,
        receiptId: receipt.receiptId,
        importedProducts: receipt.imported.products,
        warnings: receipt.warnings,
    };
}

export function hasDemoDataToMigrate(): boolean {
    return localStorage.getItem('demo_chatbot_config') !== null ||
        localStorage.getItem('demo_products') !== null;
}

export function clearDemoData(): void {
    localStorage.removeItem('demo_chatbot_config');
    localStorage.removeItem('demo_session_id');
    localStorage.removeItem('demo_products');
    localStorage.removeItem('demo_import_idempotency_key');
}

export function getDemoDataSummary(): {
    hasConfig: boolean;
    hasProducts: boolean;
    productCount: number;
    configPreview: DemoConfigPreview | null;
} {
    const hasConfig = localStorage.getItem('demo_chatbot_config') !== null;
    const hasProducts = localStorage.getItem('demo_products') !== null;
    let productCount = 0;
    let configPreview: DemoConfigPreview | null = null;
    if (hasProducts) {
        try {
            const products = JSON.parse(localStorage.getItem('demo_products') || '[]');
            productCount = Array.isArray(products) ? products.length : 0;
        } catch {
            productCount = 0;
        }
    }
    if (hasConfig) {
        try {
            const config = JSON.parse(
                localStorage.getItem('demo_chatbot_config') || '{}'
            ) as Partial<ChatbotConfig>;
            configPreview = {
                restaurantName: config.restaurantName,
                hasWebsite: Boolean(config.restaurantWebsite),
                hasTrainingData: Boolean(config.trainingData?.length),
                whatsappEnabled: Boolean(config.whatsappEnabled),
            };
        } catch {
            configPreview = null;
        }
    }
    return { hasConfig, hasProducts, productCount, configPreview };
}
