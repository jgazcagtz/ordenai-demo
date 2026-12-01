import { db } from './firebase';
import { doc, getDoc, setDoc, updateDoc, serverTimestamp, collection, query, where, getDocs, onSnapshot } from 'firebase/firestore';
import type { Unsubscribe } from 'firebase/firestore';
import type { ChatbotConfig } from '../types';
import { omitUndefined } from '../utils/objects';
import { createDefaultCategories } from './categories';
import { DEFAULT_AGENT_LANGUAGES } from '../utils/languages';

const CHATBOT_CONFIGS_COLLECTION = 'chatbotConfigs';
const FALLBACK_PUBLIC_ORIGIN = 'https://ordenai.cloud';

const normalizeBaseUrl = (baseUrl = '') => baseUrl.replace(/\/$/, '');

const buildPublicUrl = (slug: string, baseUrl = '') => {
    const path = `/menu/${slug}`;
    const origin = normalizeBaseUrl(baseUrl);
    return origin ? `${origin}${path}` : path;
};

const slugify = (value: string) => value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

const makePublicSlug = (config: Partial<ChatbotConfig>, restaurantId: string) => {
    const base = slugify(config.restaurantName || config.name || 'ordenai-agent') || 'ordenai-agent';
    const suffix = slugify(restaurantId).slice(0, 8) || Date.now().toString(36);
    return `${base}-${suffix}`;
};

export const getCanonicalPublicUrl = (
    config: Pick<ChatbotConfig, 'publicSlug' | 'publicUrl' | 'deployedUrl'> | null | undefined,
    baseUrl = FALLBACK_PUBLIC_ORIGIN
) => {
    if (!config) return '';
    if (config.publicSlug) return buildPublicUrl(config.publicSlug, baseUrl);
    if (config.publicUrl) return config.publicUrl;
    if (config.deployedUrl) {
        return config.deployedUrl.startsWith('http')
            ? config.deployedUrl
            : `${normalizeBaseUrl(baseUrl)}${config.deployedUrl}`;
    }
    return '';
};

/**
 * Get chatbot configuration for a restaurant
 */
export async function getChatbotConfig(restaurantId: string, userId?: string): Promise<ChatbotConfig | null> {
    try {
        const docRef = doc(db, CHATBOT_CONFIGS_COLLECTION, restaurantId);
        const docSnap = await getDoc(docRef);

        if (docSnap.exists()) {
            const data = docSnap.data();
            return {
                ...data,
                createdAt: data.createdAt?.toDate() || new Date(),
                updatedAt: data.updatedAt?.toDate() || new Date(),
            } as ChatbotConfig;
        }

        // No config exists. Only attempt to create a default when the
        // caller is the authenticated owner — public/unauthenticated
        // viewers (e.g., customers on /menu/{id}) cannot write here and
        // would just trigger a permission error.
        if (userId && userId === restaurantId) {
            return await createDefaultChatbotConfig(restaurantId, userId);
        }
        return null;
    } catch (error) {
        console.error('Error getting chatbot config:', error);
        return null;
    }
}

/**
 * Create default chatbot configuration for a restaurant
 */
export async function createDefaultChatbotConfig(restaurantId: string, userId?: string): Promise<ChatbotConfig> {
    const defaultConfig: Omit<ChatbotConfig, 'createdAt' | 'updatedAt'> = {
        id: restaurantId,
        restaurantId,
        name: 'Restaurant Chatbot',
        userId: userId || '',

        // Restaurant Information
        restaurantName: '',
        restaurantAddress: '',
        restaurantPhone: '',
        restaurantEmail: '',
        restaurantWebsite: '',
        socialLinks: {
            facebook: '',
            instagram: '',
            twitter: '',
            tiktok: '',
        },

        // WhatsApp Configuration
        whatsappEnabled: false,
        whatsappNumber: '',
        whatsappMessage: 'Hola! Me gustaría confirmar mi pedido:',

        // Payment Configuration
        paymentMethods: {
            cash: true,
            paypal: {
                enabled: false,
                link: '',
            },
            mercadoPago: {
                enabled: false,
                link: '',
            },
        },

        // Order Type Configuration - All enabled by default
        orderTypes: {
            dineIn: true,
            delivery: true,
            pickup: true,
        },

        // UI Customization
        welcomeMessage: '¡Hola! Bienvenido a nuestro restaurante. ¿Qué te gustaría ordenar hoy?',
        primaryColor: '#f97316',
        logoUrl: '',
        customInstructions: '',
        trainingData: [],
        defaultLanguage: 'es',
        supportedLanguages: [...DEFAULT_AGENT_LANGUAGES],
        autoDetectLanguage: true,
        currencyCode: 'MXN',
        kioskModeEnabled: true,

        // Metadata
        isActive: true,
        deployedUrl: '',
        publicSlug: '',
        publicUrl: '',
    };

    try {
        const docRef = doc(db, CHATBOT_CONFIGS_COLLECTION, restaurantId);
        await setDoc(docRef, {
            ...defaultConfig,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
        });

        // Also create default categories for the new restaurant
        try {
            await createDefaultCategories(restaurantId);
        } catch (categoryError) {
            console.warn('Failed to create default categories, but continuing:', categoryError);
            // Don't throw - categories can be created later
        }

        return {
            ...defaultConfig,
            createdAt: new Date(),
            updatedAt: new Date(),
        };
    } catch (error) {
        console.error('Error creating default chatbot config:', error);
        throw error;
    }
}

/**
 * Update chatbot configuration
 */
export async function updateChatbotConfig(
    restaurantId: string,
    updates: Partial<ChatbotConfig>
): Promise<void> {
    try {
        const docRef = doc(db, CHATBOT_CONFIGS_COLLECTION, restaurantId);

        // Remove fields that shouldn't be updated directly
        const updateData = { ...updates };
        delete updateData.id;
        delete updateData.restaurantId;
        delete updateData.createdAt;

        // Filter out undefined values (Firebase doesn't allow undefined)
        const cleanUpdates = omitUndefined(updateData as Record<string, unknown>);

        await updateDoc(docRef, {
            ...cleanUpdates,
            updatedAt: serverTimestamp(),
        });
    } catch (error) {
        console.error('Error updating chatbot config:', error);
        throw error;
    }
}

/**
 * Check if user has a chatbot configuration
 * Note: Since we use userId as restaurantId, each user can only have ONE chatbot
 * This function returns true if the user has any chatbot config (deployed or not)
 * It's mainly used for informational purposes, not for blocking access
 */
export async function userHasChatbot(userId: string): Promise<boolean> {
    try {
        // Ensure userId is valid and not empty
        if (!userId || userId.trim() === '') {
            return false;
        }

        const q = query(
            collection(db, CHATBOT_CONFIGS_COLLECTION),
            where('userId', '==', userId)
        );
        const querySnapshot = await getDocs(q);
        
        // Count documents that have a valid userId matching the user
        // We check for deployed chatbots to determine if they've completed setup
        const validDocs = querySnapshot.docs.filter(doc => {
            const data = doc.data();
            const hasValidUserId = data.userId && data.userId.trim() !== '' && data.userId === userId;
            const isDeployed = data.deployedUrl && data.deployedUrl.trim() !== '';
            return hasValidUserId && isDeployed;
        });
        
        return validDocs.length > 0;
    } catch (error) {
        console.error('Error checking user chatbot:', error);
        return false;
    }
}

/**
 * Get chatbot config by user ID
 */
export async function getChatbotConfigByUserId(userId: string): Promise<ChatbotConfig | null> {
    try {
        // Ensure userId is valid and not empty
        if (!userId || userId.trim() === '') {
            return null;
        }

        const q = query(
            collection(db, CHATBOT_CONFIGS_COLLECTION),
            where('userId', '==', userId)
        );
        const querySnapshot = await getDocs(q);
        
        if (querySnapshot.empty) {
            return null;
        }

        // Find the first document with a valid, non-empty userId that matches
        const validDoc = querySnapshot.docs.find(doc => {
            const data = doc.data();
            return data.userId && data.userId.trim() !== '' && data.userId === userId;
        });

        if (!validDoc) {
            return null;
        }

        const docData = validDoc.data();
        return {
            ...docData,
            id: validDoc.id,
            createdAt: docData.createdAt?.toDate() || new Date(),
            updatedAt: docData.updatedAt?.toDate() || new Date(),
        } as ChatbotConfig;
    } catch (error) {
        console.error('Error getting chatbot config by user ID:', error);
        return null;
    }
}

/**
 * Get chatbot config by stable public slug.
 */
export async function getChatbotConfigByPublicSlug(publicSlug: string): Promise<ChatbotConfig | null> {
    try {
        if (!publicSlug || publicSlug.trim() === '') {
            return null;
        }

        const q = query(
            collection(db, CHATBOT_CONFIGS_COLLECTION),
            where('publicSlug', '==', publicSlug)
        );
        const querySnapshot = await getDocs(q);

        if (querySnapshot.empty) {
            return null;
        }

        const configDoc = querySnapshot.docs[0];
        const data = configDoc.data();
        return {
            ...data,
            id: configDoc.id,
            restaurantId: data.restaurantId || configDoc.id,
            createdAt: data.createdAt?.toDate() || new Date(),
            updatedAt: data.updatedAt?.toDate() || new Date(),
        } as ChatbotConfig;
    } catch (error) {
        console.error('Error getting chatbot config by public slug:', error);
        return null;
    }
}

/**
 * Resolve public menu route ids.
 * Supports stable public slugs and legacy /menu/{restaurantId}-{timestamp} links.
 */
export async function resolvePublicMenuConfig(routeId: string | undefined): Promise<ChatbotConfig | null> {
    if (!routeId) return null;

    const bySlug = await getChatbotConfigByPublicSlug(routeId);
    if (bySlug) return bySlug;

    const direct = await getChatbotConfig(routeId);
    if (direct) return direct;

    const parts = routeId.split('-');
    if (parts.length > 1) {
        const legacyRestaurantId = parts.slice(0, -1).join('-');
        return getChatbotConfig(legacyRestaurantId);
    }

    return null;
}

/**
 * Train chatbot with menu data
 */
export async function trainChatbot(restaurantId: string, trainingData: string[]): Promise<void> {
    try {
        const docRef = doc(db, CHATBOT_CONFIGS_COLLECTION, restaurantId);
        await updateDoc(docRef, {
            trainingData,
            updatedAt: serverTimestamp(),
        });
    } catch (error) {
        console.error('Error training chatbot:', error);
        throw error;
    }
}

/**
 * Deploy chatbot - create/reuse a stable public URL and mark as active.
 */
export async function deployChatbot(restaurantId: string, baseUrl: string = ''): Promise<string> {
    try {
        const docRef = doc(db, CHATBOT_CONFIGS_COLLECTION, restaurantId);
        const docSnap = await getDoc(docRef);
        const existingConfig = docSnap.exists() ? docSnap.data() as ChatbotConfig : null;
        const publicSlug = existingConfig?.publicSlug || makePublicSlug(existingConfig || {}, restaurantId);
        const deployedUrl = `/menu/${publicSlug}`;
        const publicUrl = buildPublicUrl(publicSlug, baseUrl || FALLBACK_PUBLIC_ORIGIN);

        await updateDoc(docRef, {
            deployedUrl,
            publicSlug,
            publicUrl,
            isActive: true,
            updatedAt: serverTimestamp(),
        });

        return publicUrl;
    } catch (error) {
        console.error('Error deploying chatbot:', error);
        throw error;
    }
}

/**
 * Subscribe to real-time chatbot config updates
 */
export function subscribeToChatbotConfig(
    restaurantId: string,
    callback: (config: ChatbotConfig | null) => void,
    onError?: (error: Error) => void
): Unsubscribe {
    const docRef = doc(db, CHATBOT_CONFIGS_COLLECTION, restaurantId);
    
    return onSnapshot(
        docRef,
        (docSnap) => {
            if (docSnap.exists()) {
                const data = docSnap.data();
                const config: ChatbotConfig = {
                    ...data,
                    createdAt: data.createdAt?.toDate() || new Date(),
                    updatedAt: data.updatedAt?.toDate() || new Date(),
                } as ChatbotConfig;
                callback(config);
            } else {
                callback(null);
            }
        },
        (error) => {
            console.error('Error subscribing to chatbot config:', error);
            if (onError) {
                onError(error);
            }
            callback(null);
        }
    );
}

/**
 * Validate chatbot configuration
 */
export function validateChatbotConfig(config: Partial<ChatbotConfig>): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    // At least one order type must be enabled
    if (config.orderTypes) {
        const { dineIn, delivery, pickup } = config.orderTypes;
        if (!dineIn && !delivery && !pickup) {
            errors.push('At least one order type must be enabled');
        }
    }

    // If WhatsApp is enabled, number must be provided
    if (config.whatsappEnabled && !config.whatsappNumber?.trim()) {
        errors.push('WhatsApp number is required when WhatsApp is enabled');
    }

    // If PayPal is enabled, link must be provided
    if (config.paymentMethods?.paypal?.enabled && !config.paymentMethods.paypal.link?.trim()) {
        errors.push('PayPal link is required when PayPal is enabled');
    }

    // If Mercado Pago is enabled, link must be provided
    if (config.paymentMethods?.mercadoPago?.enabled && !config.paymentMethods.mercadoPago.link?.trim()) {
        errors.push('Mercado Pago link is required when Mercado Pago is enabled');
    }

    // At least one payment method must be enabled
    if (config.paymentMethods) {
        const { cash, paypal, mercadoPago } = config.paymentMethods;
        if (!cash && !paypal?.enabled && !mercadoPago?.enabled) {
            errors.push('At least one payment method must be enabled');
        }
    }

    if (config.supportedLanguages && config.supportedLanguages.length === 0) {
        errors.push('At least one supported language must be enabled');
    }

    if (config.currencyCode && !/^[A-Z]{3}$/.test(config.currencyCode)) {
        errors.push('Currency code must be a 3-letter ISO code');
    }

    return {
        valid: errors.length === 0,
        errors,
    };
}
