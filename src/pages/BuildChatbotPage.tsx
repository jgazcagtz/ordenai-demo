import React, { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import Chatbot from '../components/Chatbot';
import ChatbotSettings from '../components/ChatbotSettings';
import ProductManager from '../components/ProductManager';
import WebsiteTrainer from '../components/WebsiteTrainer';
import { getChatbotConfig, createDefaultChatbotConfig, updateChatbotConfig } from '../services/chatbotConfig';
import type { ChatbotConfig, Product } from '../types';
import { Bot, Lock, Sparkles, ArrowRight, CheckCircle, AlertCircle, Package, Globe, Languages, Monitor, QrCode, Smartphone } from 'lucide-react';
import { motion } from 'framer-motion';
import { useTheme } from '../hooks/useTheme';
import { useTranslation } from 'react-i18next';
import { useToast } from '../hooks/useToast';
import { DEFAULT_AGENT_LANGUAGES } from '../utils/languages';
import { BUSINESS_TYPES, normalizeBusinessProfile, type BusinessType } from '../../shared/businessProfiles.js';
import {
    createDemoAiSession,
    type DemoAiSession,
} from '../services/demoSession';

const createDemoRestaurantId = () => {
    let demoId = localStorage.getItem('demo_session_id');
    if (!demoId) {
        demoId = `demo-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
        localStorage.setItem('demo_session_id', demoId);
    }
    return demoId;
};

const createDefaultDemoConfig = (
    restaurantId: string,
    userId = '',
    language = 'en'
): ChatbotConfig => ({
    id: restaurantId,
    restaurantId,
    name: 'My Restaurant Chatbot',
    userId,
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
    whatsappEnabled: false,
    whatsappNumber: '',
    whatsappMessage: 'Hello! I would like to confirm my order:',
    paymentMethods: {
        cash: true,
        paypal: { enabled: false, link: '' },
        mercadoPago: { enabled: false, link: '' },
    },
    orderTypes: {
        dineIn: true,
        delivery: true,
        pickup: true,
    },
    welcomeMessage: 'Hello! Welcome. What would you like to order today?',
    primaryColor: '#f97316',
    logoUrl: '',
    customInstructions: '',
    trainingData: [],
    defaultLanguage: language,
    supportedLanguages: [...DEFAULT_AGENT_LANGUAGES],
    autoDetectLanguage: true,
    currencyCode: 'MXN',
    kioskModeEnabled: true,
    isActive: true,
    deployedUrl: '',
    publicSlug: '',
    publicUrl: '',
    createdAt: new Date(),
    updatedAt: new Date(),
});

const createSampleDemoProducts = (restaurantId: string): Product[] => {
    const now = new Date();
    return [
        {
            id: 'sample-house-burger',
            restaurantId,
            name: 'House Burger',
            localizedNames: {
                es: 'Hamburguesa de la casa', fr: 'Burger maison', 'pt-BR': 'Hambúrguer da casa',
                de: 'Hausburger', it: 'Burger della casa', ja: 'ハウスバーガー',
                ar: 'برغر المطعم', nl: 'Huisburger', ko: '하우스 버거', zh: '招牌汉堡',
            },
            price: 149,
            category: 'Mains',
            localizedCategories: {
                es: 'Platos fuertes', fr: 'Plats', 'pt-BR': 'Pratos principais',
                de: 'Hauptgerichte', it: 'Piatti principali', ja: 'メイン',
                ar: 'الأطباق الرئيسية', nl: 'Hoofdgerechten', ko: '메인 요리', zh: '主菜',
            },
            description: 'Grilled patty, cheese, lettuce, tomato, and house sauce.',
            localizedDescriptions: {
                es: 'Carne a la parrilla, queso, lechuga, tomate y salsa de la casa.',
                fr: 'Steak grillé, fromage, laitue, tomate et sauce maison.',
                'pt-BR': 'Carne grelhada, queijo, alface, tomate e molho da casa.',
                de: 'Gegrilltes Patty, Käse, Salat, Tomate und Haussauce.',
                it: 'Hamburger grigliato, formaggio, lattuga, pomodoro e salsa della casa.',
                ja: 'グリルパティ、チーズ、レタス、トマト、特製ソース。',
                ar: 'قطعة لحم مشوية وجبن وخس وطماطم وصلصة المطعم.',
                nl: 'Gegrilde burger, kaas, sla, tomaat en huissaus.',
                ko: '구운 패티, 치즈, 양상추, 토마토, 하우스 소스.',
                zh: '烤肉饼、奶酪、生菜、番茄和招牌酱。',
            },
            available: true,
            createdAt: now,
        },
        {
            id: 'sample-garden-bowl',
            restaurantId,
            name: 'Garden Bowl',
            localizedNames: {
                es: 'Bowl del huerto', fr: 'Bol du jardin', 'pt-BR': 'Bowl da horta',
                de: 'Garten-Bowl', it: 'Bowl dell’orto', ja: 'ガーデンボウル',
                ar: 'وعاء الحديقة', nl: 'Tuinbowl', ko: '가든 볼', zh: '田园碗',
            },
            price: 125,
            category: 'Mains',
            localizedCategories: {
                es: 'Platos fuertes', fr: 'Plats', 'pt-BR': 'Pratos principais',
                de: 'Hauptgerichte', it: 'Piatti principali', ja: 'メイン',
                ar: 'الأطباق الرئيسية', nl: 'Hoofdgerechten', ko: '메인 요리', zh: '主菜',
            },
            description: 'Seasonal vegetables, grains, herbs, and citrus dressing.',
            localizedDescriptions: {
                es: 'Verduras de temporada, granos, hierbas y aderezo cítrico.',
                fr: 'Légumes de saison, céréales, herbes et vinaigrette aux agrumes.',
                'pt-BR': 'Legumes da estação, grãos, ervas e molho cítrico.',
                de: 'Saisongemüse, Getreide, Kräuter und Zitrusdressing.',
                it: 'Verdure di stagione, cereali, erbe e condimento agli agrumi.',
                ja: '季節の野菜、穀物、ハーブ、シトラスドレッシング。',
                ar: 'خضروات موسمية وحبوب وأعشاب وتتبيلة حمضيات.',
                nl: 'Seizoensgroenten, granen, kruiden en citrusdressing.',
                ko: '제철 채소, 곡물, 허브, 시트러스 드레싱.',
                zh: '时令蔬菜、谷物、香草和柑橘酱汁。',
            },
            available: true,
            createdAt: now,
        },
        {
            id: 'sample-citrus-sparkler',
            restaurantId,
            name: 'Citrus Sparkler',
            localizedNames: {
                es: 'Refresco cítrico', fr: 'Pétillant aux agrumes', 'pt-BR': 'Refresco cítrico',
                de: 'Zitrus-Sprudel', it: 'Frizzante agli agrumi', ja: 'シトラスソーダ',
                ar: 'مشروب حمضيات فوار', nl: 'Citrus bruiswater', ko: '시트러스 스파클러', zh: '柑橘气泡饮',
            },
            price: 55,
            category: 'Drinks',
            localizedCategories: {
                es: 'Bebidas', fr: 'Boissons', 'pt-BR': 'Bebidas', de: 'Getränke',
                it: 'Bevande', ja: 'ドリンク', ar: 'المشروبات', nl: 'Dranken',
                ko: '음료', zh: '饮品',
            },
            description: 'Fresh citrus, sparkling water, and a touch of mint.',
            localizedDescriptions: {
                es: 'Cítricos frescos, agua mineral y un toque de menta.',
                fr: 'Agrumes frais, eau pétillante et une touche de menthe.',
                'pt-BR': 'Cítricos frescos, água com gás e um toque de hortelã.',
                de: 'Frische Zitrusfrüchte, Sprudelwasser und ein Hauch Minze.',
                it: 'Agrumi freschi, acqua frizzante e un tocco di menta.',
                ja: 'フレッシュな柑橘、炭酸水、ミントのアクセント。',
                ar: 'حمضيات طازجة وماء فوار ولمسة من النعناع.',
                nl: 'Verse citrus, bruiswater en een vleugje munt.',
                ko: '신선한 감귤, 탄산수, 민트 한 방울.',
                zh: '新鲜柑橘、气泡水和少许薄荷。',
            },
            available: true,
            createdAt: now,
        },
    ];
};

const createBusinessDemoProducts = (restaurantId: string, businessType: BusinessType): Product[] => {
    if (businessType === 'restaurant') return createSampleDemoProducts(restaurantId);
    if (businessType === 'services') return [];
    const samples: Partial<Product>[] = businessType === 'florist' ? [
        { id: 'sample-roses', name: 'Ramo de 12 rosas', price: 350, description: 'Ramo preparado con doce rosas.', category: 'Ramos' },
        { id: 'sample-seasonal-flowers', name: 'Ramo de temporada', price: 250, description: 'Flores de temporada en ramo.', category: 'Ramos' },
        { id: 'sample-vase', name: 'Florero de vidrio', price: 120, description: 'Florero para acompañar tu ramo.', category: 'Complementos' },
    ] : businessType === 'retail_weighted' ? [
        { id: 'sample-sugar', name: 'Azúcar a granel', price: 30, description: 'Precio por kilogramo.', category: 'Granel', saleUnit: 'kg', quantityScale: 1000 },
        { id: 'sample-beans', name: 'Frijol a granel', price: 45, description: 'Precio por kilogramo.', category: 'Granel', saleUnit: 'kg', quantityScale: 1000 },
        { id: 'sample-milk-1l', name: 'Leche 1 litro', price: 28, description: 'Envase de 1 litro.', category: 'Abarrotes' },
    ] : [
        { id: 'sample-milk-1l', name: 'Leche 1 litro', price: 28, description: 'Envase de 1 litro.', category: 'Abarrotes' },
        { id: 'sample-cola-600', name: 'Refresco 600 ml', price: 18, description: 'Botella de 600 ml.', category: 'Bebidas' },
        { id: 'sample-rice-1kg', name: 'Arroz 1 kg', price: 32, description: 'Paquete cerrado de 1 kg.', category: 'Abarrotes' },
    ];
    return samples.map((product) => ({ ...product, restaurantId, available: true, createdAt: new Date() } as Product));
};

const starterFingerprint = (products: Product[]) => JSON.stringify(products.map((product) =>
    Object.fromEntries(Object.entries(product).filter(([key]) => !['createdAt', 'updatedAt', 'restaurantId'].includes(key)).sort(([a], [b]) => a.localeCompare(b)))
));

const readDemoProducts = (restaurantId: string): Product[] => {
    try {
        const savedProducts = localStorage.getItem('demo_products');
        if (!savedProducts) {
            const samples = createSampleDemoProducts(restaurantId);
            localStorage.setItem('demo_products', JSON.stringify(samples));
            return samples;
        }
        const products = JSON.parse(savedProducts);
        return Array.isArray(products) ? products : [];
    } catch (error) {
        console.error('Error loading demo products:', error);
        return [];
    }
};

const DemoBuilder: React.FC = () => {
    const { user } = useAuth();
    const { theme } = useTheme();
    const { t, i18n } = useTranslation();
    const toast = useToast();
    const navigate = useNavigate();

    const [demoRestaurantId] = useState(createDemoRestaurantId);
    const isDemoMode = !user;
    const restaurantId = user?.uid ?? demoRestaurantId;
    const [config, setConfig] = useState<ChatbotConfig | null>(null);
    const [demoProducts, setDemoProducts] = useState<Product[]>(() => readDemoProducts(demoRestaurantId));
    const [loading, setLoading] = useState(true);
    const [showSignupPrompt, setShowSignupPrompt] = useState(false);
    const [savedLocally, setSavedLocally] = useState(false);
    const [activeTab, setActiveTab] = useState<'chatbot' | 'products' | 'training'>('chatbot');
    const [previewMode, setPreviewMode] = useState<'phone' | 'tablet' | 'kiosk'>('phone');
    const [isMobile, setIsMobile] = useState(false);
    const [isDesktop, setIsDesktop] = useState(true);
    const [demoAiSession, setDemoAiSession] = useState<DemoAiSession | null>(null);
    const [demoAiError, setDemoAiError] = useState(false);
    const [demoAiRetry, setDemoAiRetry] = useState(0);

    // Responsive state instead of window.innerWidth reads at render time
    useEffect(() => {
        const updateBreakpoints = () => {
            setIsMobile(window.innerWidth < 768);
            setIsDesktop(window.innerWidth >= 1024);
        };
        updateBreakpoints();
        window.addEventListener('resize', updateBreakpoints);
        return () => window.removeEventListener('resize', updateBreakpoints);
    }, []);

    const loadOrCreateConfig = useCallback(async () => {
        try {
            setLoading(true);
            
            // For demo users (not logged in), ONLY use localStorage - never Firebase
            if (!user) {
                const localConfig = localStorage.getItem('demo_chatbot_config');
                if (localConfig) {
                    const parsedConfig = JSON.parse(localConfig) as ChatbotConfig;
                    setConfig({ ...parsedConfig, restaurantId, id: parsedConfig.id || restaurantId });
                } else {
                    // Create default config for new demo user
                    const defaultConfig = {
                        restaurantId,
                        name: 'My Restaurant Chatbot',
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
                        whatsappEnabled: false,
                        whatsappNumber: '',
                        whatsappMessage: 'Hola! Me gustaría confirmar mi pedido:',
                        paymentMethods: {
                            cash: true,
                            paypal: { enabled: false, link: '' },
                            mercadoPago: { enabled: false, link: '' },
                        },
                        orderTypes: {
                            dineIn: true,
                            delivery: true,
                            pickup: true,
                        },
                        welcomeMessage: '¡Hola! Bienvenido a nuestro restaurante. ¿Qué te gustaría ordenar hoy?',
                        primaryColor: '#f97316',
                        logoUrl: '',
                        customInstructions: '',
                        trainingData: [],
                        isActive: true,
                        deployedUrl: '',
                    };
                    const normalizedConfig = {
                        ...createDefaultDemoConfig(
                            restaurantId,
                            '',
                            i18n.resolvedLanguage || i18n.language || 'es'
                        ),
                        ...defaultConfig,
                        defaultLanguage: i18n.resolvedLanguage || i18n.language || 'es',
                        welcomeMessage: t('builder_settings.welcome_placeholder'),
                        whatsappMessage: t('builder_settings.whatsapp_message_placeholder'),
                    };
                    setConfig(normalizedConfig);
                    localStorage.setItem('demo_chatbot_config', JSON.stringify(normalizedConfig));
                }
                setDemoProducts(readDemoProducts(restaurantId));
            } else {
                // For logged-in users, use Firebase
                let existingConfig = await getChatbotConfig(user.uid);
                if (!existingConfig) {
                    existingConfig = await createDefaultChatbotConfig(user.uid, user.uid);
                }

                setConfig(existingConfig);
            }
        } catch (error) {
            console.error('Error loading config:', error);
            // Create a default config object as fallback
            const fallbackConfig = {
                restaurantId,
                name: 'My Restaurant Chatbot',
                whatsappEnabled: false,
                whatsappNumber: '',
                whatsappMessage: 'Hola! Me gustaría confirmar mi pedido:',
                paymentMethods: {
                    cash: true,
                    paypal: { enabled: false, link: '' },
                    mercadoPago: { enabled: false, link: '' },
                },
                orderTypes: {
                    dineIn: true,
                    delivery: true,
                    pickup: true,
                },
                welcomeMessage: '¡Hola! Bienvenido a nuestro restaurante. ¿Qué te gustaría ordenar hoy?',
                primaryColor: '#f97316',
                logoUrl: '',
                customInstructions: '',
                trainingData: [],
                isActive: true,
                deployedUrl: '',
            };
                    const normalizedFallback = {
                        ...createDefaultDemoConfig(
                            restaurantId,
                            user?.uid,
                            i18n.resolvedLanguage || i18n.language || 'es'
                        ),
                        ...fallbackConfig,
                        welcomeMessage: t('builder_settings.welcome_placeholder'),
                        whatsappMessage: t('builder_settings.whatsapp_message_placeholder'),
                    };
            setConfig(normalizedFallback);
            if (!user) {
                localStorage.setItem('demo_chatbot_config', JSON.stringify(normalizedFallback));
            }
        } finally {
            setLoading(false);
        }
    }, [i18n.language, i18n.resolvedLanguage, restaurantId, t, user]);

    useEffect(() => {
        void loadOrCreateConfig();
    }, [loadOrCreateConfig]);

    useEffect(() => {
        if (!isDemoMode || !config || !demoProducts.some((product) => product.available)) {
            setDemoAiSession(null);
            return;
        }
        const controller = new AbortController();
        setDemoAiError(false);
        const timeout = window.setTimeout(() => {
            void createDemoAiSession(config, demoProducts, controller.signal)
                .then(setDemoAiSession)
                .catch((error) => {
                    if (error instanceof DOMException && error.name === 'AbortError') return;
                    console.error('Demo AI session error:', error);
                    setDemoAiSession(null);
                    setDemoAiError(true);
                });
        }, 1_200);
        return () => {
            window.clearTimeout(timeout);
            controller.abort();
        };
    }, [config, demoProducts, demoAiRetry, isDemoMode]);

    const handleConfigChange = (newConfig: ChatbotConfig) => {
        const nextConfig = { ...newConfig, id: newConfig.id || restaurantId, restaurantId };
        setConfig(nextConfig);

        if (!user) {
            localStorage.setItem('demo_chatbot_config', JSON.stringify(nextConfig));
        }
    };

    const chooseBusinessType = (businessType: BusinessType) => {
        if (!config) return;
        const profile = normalizeBusinessProfile({ businessType });
        handleConfigChange({ ...config, ...profile, orderTypes: { dineIn: profile.capabilities.tables, pickup: profile.capabilities.pickup, delivery: profile.capabilities.delivery } });
        // Replace only untouched starter examples; merchant-edited catalogs stay intact.
        if (starterFingerprint(demoProducts) === starterFingerprint(createBusinessDemoProducts(demoRestaurantId, config.businessType || 'restaurant'))) {
            const next = createBusinessDemoProducts(demoRestaurantId, businessType);
            setDemoProducts(next);
            localStorage.setItem('demo_products', JSON.stringify(next));
        }
    };

    const showSavedLocally = () => {
        setSavedLocally(true);
        window.setTimeout(() => setSavedLocally(false), 3000);
    };

    const handleSaveLocally = () => {
        if (config) {
            if (!user) {
                // Demo users: save to localStorage only
                localStorage.setItem('demo_chatbot_config', JSON.stringify(config));
                showSavedLocally();
            } else {
                // Logged-in users: save to Firebase
                handleSaveToCloud();
            }
        }
    };

    const handleSettingsSave = async (nextConfig: ChatbotConfig) => {
        handleConfigChange(nextConfig);
        if (!user) {
            showSavedLocally();
            return;
        }

        await updateChatbotConfig(user.uid, { ...nextConfig, restaurantId: user.uid, userId: user.uid });
        toast.success('Chatbot saved successfully!');
    };

    const handleSaveToCloud = async () => {
        if (!user) {
            setShowSignupPrompt(true);
            return;
        }

        try {
            await updateChatbotConfig(user.uid, { ...config, restaurantId: user.uid, userId: user.uid });
            localStorage.removeItem('demo_chatbot_config'); // Clean up any demo data
            toast.success('Chatbot saved successfully!');
            showSavedLocally();
        } catch (error) {
            console.error('Error saving:', error);
            toast.error('Failed to save chatbot. Please try again.');
        }
    };

    const handleDeploy = () => {
        if (!user) {
            setShowSignupPrompt(true);
            return;
        }
        navigate('/owner/agent');
    };

    const previewPresets = {
        phone: { label: t('builder_page.phone'), icon: Smartphone, height: isMobile ? 520 : 640, maxWidth: 390 },
        tablet: { label: t('builder_page.tablet'), icon: Globe, height: isMobile ? 560 : 720, maxWidth: 760 },
        kiosk: { label: t('builder_page.kiosk'), icon: Monitor, height: isMobile ? 600 : 780, maxWidth: 980 },
    } as const;
    const previewPreset = previewPresets[previewMode];

    if (loading) {
        return (
            <div style={{
                minHeight: '100vh',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: theme === 'dark' ? '#0f172a' : '#f8fafc'
            }}>
                <div style={{ textAlign: 'center' }}>
                    <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-orange-500 mx-auto"></div>
                    <p style={{ marginTop: '1rem', color: 'var(--text-secondary)' }}>{t('builder_page.loading')}</p>
                </div>
            </div>
        );
    }

    return (
        <div style={{
            minHeight: '100vh',
            background: 'var(--dashboard-bg)',
            paddingTop: '2rem',
            paddingBottom: '2rem'
        }}>
            <div style={{ maxWidth: '1400px', margin: '0 auto', padding: '0 1rem' }}>
                <label className="mb-4 grid gap-2 text-sm font-semibold text-[var(--text-primary)]">
                    {t('business.type_label', 'Business type')}
                    <select className="min-h-11 w-full max-w-md rounded-xl border bg-[var(--card-bg)] px-4" value={config?.businessType || 'restaurant'} onChange={(event) => chooseBusinessType(event.target.value as BusinessType)}>
                        {BUSINESS_TYPES.map((type) => <option key={type} value={type}>{t(`business.${type}`, type.replaceAll('_', ' '))}</option>)}
                    </select>
                </label>
                {demoAiError && (
                    <div role="alert" className="mb-4 rounded-xl border border-amber-500 bg-[var(--card-bg)] p-4 text-[var(--text-primary)]">
                        <p>{t('builder_page.ai_unavailable', 'The AI preview could not connect. Your draft is saved in this browser. You can continue editing and retry the preview.')}</p>
                        <button type="button" className="mt-3 min-h-11 rounded-lg border px-4 font-semibold" onClick={() => setDemoAiRetry((value) => value + 1)}>{t('builder_page.retry_ai', 'Retry AI preview')}</button>
                    </div>
                )}
                {/* Header */}
                <motion.div
                    initial={{ opacity: 0, y: -20 }}
                    animate={{ opacity: 1, y: 0 }}
                    style={{
                        background: 'linear-gradient(135deg, var(--orange-500), var(--orange-600))',
                        borderRadius: '1.5rem',
                        padding: '2rem',
                        marginBottom: '2rem',
                        color: 'white',
                        boxShadow: '0 10px 25px -5px rgba(249, 115, 22, 0.3)'
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1rem' }}>
                        <Bot size={32} />
                        <h1 style={{ fontSize: '2rem', fontWeight: 800, margin: 0 }}>
                            {t('builder_page.title')}
                        </h1>
                    </div>
                    <p style={{ fontSize: '1.125rem', opacity: 0.95, margin: 0 }}>
                        {t('builder_page.subtitle')}
                    </p>
                </motion.div>

                {/* Signup Prompt */}
                {showSignupPrompt && (
                    <motion.div
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        style={{
                            background: 'linear-gradient(135deg, rgba(249, 115, 22, 0.1), rgba(249, 115, 22, 0.05))',
                            border: '2px solid var(--orange-500)',
                            borderRadius: '1rem',
                            padding: '1.5rem',
                            marginBottom: '2rem',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '1rem'
                        }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                            <Lock size={24} style={{ color: 'var(--orange-600)' }} />
                            <div>
                                <h3 style={{ fontWeight: 600, margin: 0, marginBottom: '0.25rem' }}>
                                    {t('builder_page.signup_title')}
                                </h3>
                                <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                                    {t('builder_page.signup_body')}
                                </p>
                            </div>
                        </div>
                        <Link to="/signup">
                            <motion.button
                                whileHover={{ scale: 1.05 }}
                                whileTap={{ scale: 0.95 }}
                                style={{
                                    padding: '0.75rem 1.5rem',
                                    background: 'linear-gradient(135deg, var(--orange-500), var(--orange-600))',
                                    color: 'white',
                                    border: 'none',
                                    borderRadius: '0.75rem',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '0.5rem',
                                    whiteSpace: 'nowrap'
                                }}
                            >
                                {t('builder_page.signup_cta')}
                                <ArrowRight size={18} />
                            </motion.button>
                        </Link>
                    </motion.div>
                )}

                {/* Save Status */}
                {savedLocally && (
                    <motion.div
                        initial={{ opacity: 0, y: -10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0 }}
                        style={{
                            background: 'var(--success-bg)',
                            border: '1px solid var(--success-500)',
                            borderRadius: '0.75rem',
                            padding: '1rem',
                            marginBottom: '2rem',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.75rem',
                            color: 'var(--success-color)'
                        }}
                    >
                        <CheckCircle size={20} />
                        <span style={{ fontWeight: 500 }}>{user ? t('builder_page.saved_cloud') : t('builder_page.saved_local')}</span>
                    </motion.div>
                )}

                {/* Action Buttons */}
                <div style={{
                    display: 'flex',
                    gap: '1rem',
                    marginBottom: '2rem',
                    flexWrap: 'wrap'
                }}>
                    <motion.button
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={handleSaveLocally}
                        style={{
                        padding: '0.75rem 1.5rem',
                            background: 'var(--card-bg)',
                            border: '2px solid var(--border-color)',
                            borderRadius: '0.75rem',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            color: 'var(--text-primary)'
                        }}
                    >
                        <Sparkles size={18} />
                        {t('builder_page.save_local')}
                    </motion.button>
                    <motion.button
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={handleSaveToCloud}
                        style={{
                            padding: '0.75rem 1.5rem',
                            background: user ? 'linear-gradient(135deg, var(--orange-500), var(--orange-600))' : 'var(--slate-300)',
                            border: 'none',
                            borderRadius: '0.75rem',
                            fontWeight: 600,
                            cursor: user ? 'pointer' : 'not-allowed',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            color: 'white',
                            opacity: user ? 1 : 0.6
                        }}
                    >
                        {user ? (
                            <>
                                <CheckCircle size={18} />
                                {t('builder_page.save_cloud')}
                            </>
                        ) : (
                            <>
                                <Lock size={18} />
                                {t('builder_page.signup_to_save')}
                            </>
                        )}
                    </motion.button>
                    <motion.button
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={handleDeploy}
                        style={{
                            padding: '0.75rem 1.5rem',
                            background: user ? 'linear-gradient(135deg, var(--purple-500), var(--purple-600))' : 'var(--slate-300)',
                            border: 'none',
                            borderRadius: '0.75rem',
                            fontWeight: 600,
                            cursor: user ? 'pointer' : 'not-allowed',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            color: 'white',
                            opacity: user ? 1 : 0.6
                        }}
                    >
                        <Bot size={18} />
                        {user ? t('builder_page.publish_agent') : t('builder_page.signup_to_publish')}
                    </motion.button>
                </div>

                {/* Launch Education */}
                <div style={{
                    display: 'grid',
                    gridTemplateColumns: isDesktop ? 'repeat(4, minmax(0, 1fr))' : 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: '1rem',
                    marginBottom: '2rem'
                }}>
                    {[
                        { title: t('builder_page.education_what_title'), desc: t('builder_page.education_what_body'), icon: Bot },
                        { title: t('builder_page.education_customize_title'), desc: t('builder_page.education_customize_body'), icon: Sparkles },
                        { title: t('builder_page.education_languages_title'), desc: t('builder_page.education_languages_body'), icon: Languages },
                        { title: t('builder_page.education_share_title'), desc: t('builder_page.education_share_body'), icon: QrCode },
                    ].map((item) => {
                        const Icon = item.icon;
                        return (
                            <motion.div
                                key={item.title}
                                initial={{ opacity: 0, y: 12 }}
                                animate={{ opacity: 1, y: 0 }}
                                style={{
                                    background: 'var(--card-bg)',
                                    border: '1px solid var(--card-border)',
                                    borderRadius: '1rem',
                                    padding: '1rem',
                                    boxShadow: 'var(--card-shadow)'
                                }}
                            >
                                <div style={{ width: 38, height: 38, borderRadius: '0.75rem', background: 'rgba(249, 115, 22, 0.12)', color: 'var(--orange-600)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '0.75rem' }}>
                                    <Icon size={20} />
                                </div>
                                <h3 style={{ margin: '0 0 0.35rem', fontWeight: 800, color: 'var(--text-primary)' }}>{item.title}</h3>
                                <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>{item.desc}</p>
                            </motion.div>
                        );
                    })}
                </div>

                {/* Tab Navigation */}
                <div style={{
                    display: 'flex',
                    gap: '1rem',
                    marginBottom: '2rem',
                    borderBottom: '2px solid var(--border-color)',
                    overflowX: 'auto'
                }}>
                    <motion.button
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => setActiveTab('chatbot')}
                        style={{
                            padding: '0.75rem 1rem',
                            background: 'none',
                            border: 'none',
                            borderBottom: activeTab === 'chatbot' ? '3px solid var(--orange-500)' : '3px solid transparent',
                            color: activeTab === 'chatbot' ? 'var(--orange-600)' : 'var(--text-secondary)',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            transition: 'all 0.2s',
                            whiteSpace: 'nowrap',
                            fontSize: isMobile ? '0.875rem' : '1rem'
                        }}
                    >
                        <Bot size={20} />
                        {t('chatbot.settings')}
                    </motion.button>
                    <motion.button
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => setActiveTab('products')}
                        style={{
                            padding: '0.75rem 1rem',
                            background: 'none',
                            border: 'none',
                            borderBottom: activeTab === 'products' ? '3px solid var(--orange-500)' : '3px solid transparent',
                            color: activeTab === 'products' ? 'var(--orange-600)' : 'var(--text-secondary)',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            transition: 'all 0.2s',
                            whiteSpace: 'nowrap',
                            fontSize: isMobile ? '0.875rem' : '1rem'
                        }}
                    >
                        <Package size={20} />
                        {t('chatbot.products')}
                    </motion.button>
                    <motion.button
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => setActiveTab('training')}
                        style={{
                            padding: '0.75rem 1rem',
                            background: 'none',
                            border: 'none',
                            borderBottom: activeTab === 'training' ? '3px solid var(--orange-500)' : '3px solid transparent',
                            color: activeTab === 'training' ? 'var(--orange-600)' : 'var(--text-secondary)',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            transition: 'all 0.2s',
                            whiteSpace: 'nowrap',
                            fontSize: isMobile ? '0.875rem' : '1rem'
                        }}
                    >
                        <Globe size={20} />
                        {t('chatbot.training')}
                    </motion.button>
                </div>

                {/* Two Column Layout */}
                <div style={{
                    display: 'grid',
                    gridTemplateColumns: isDesktop ? 'repeat(auto-fit, minmax(min(100%, 500px), 1fr))' : '1fr',
                    gap: isMobile ? '1rem' : '2rem'
                }}>
                    {/* Chatbot Preview */}
                    <motion.div
                        initial={{ opacity: 0, x: -20 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: 0.1 }}
                        style={{
                            background: 'var(--card-bg)',
                            borderRadius: isMobile ? '1rem' : '1.5rem',
                            padding: isMobile ? '1rem' : '1.5rem',
                            boxShadow: 'var(--card-shadow)',
                            border: '1px solid var(--card-border)'
                        }}
                    >
                        <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.75rem',
                            marginBottom: isMobile ? '1rem' : '1.5rem'
                        }}>
                            <Bot size={isMobile ? 20 : 24} style={{ color: 'var(--orange-500)' }} />
                            <h2 style={{ fontSize: isMobile ? '1.25rem' : '1.5rem', fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
                                {t('builder_page.live_preview')}
                            </h2>
                        </div>
                        <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem', overflowX: 'auto' }}>
                            {(Object.entries(previewPresets) as Array<[keyof typeof previewPresets, typeof previewPresets[keyof typeof previewPresets]]>).map(([mode, preset]) => {
                                const Icon = preset.icon;
                                const active = previewMode === mode;
                                return (
                                    <button
                                        key={mode}
                                        onClick={() => setPreviewMode(mode)}
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '0.45rem',
                                            padding: '0.55rem 0.75rem',
                                            borderRadius: '0.75rem',
                                            border: `1px solid ${active ? 'var(--orange-500)' : 'var(--border-color)'}`,
                                            background: active ? 'rgba(249, 115, 22, 0.1)' : 'var(--bg-secondary)',
                                            color: active ? 'var(--orange-600)' : 'var(--text-secondary)',
                                            fontWeight: 800,
                                            cursor: 'pointer',
                                            whiteSpace: 'nowrap',
                                        }}
                                    >
                                        <Icon size={16} />
                                        {preset.label}
                                    </button>
                                );
                            })}
                        </div>
                        <div style={{
                            border: '2px solid var(--border-color)',
                            borderRadius: '1rem',
                            overflow: 'hidden',
                            height: previewPreset.height,
                            maxWidth: previewPreset.maxWidth,
                            margin: '0 auto',
                            width: '100%',
                            background: 'var(--bg-primary)'
                        }}>
                            <Chatbot
                                restaurantId={restaurantId}
                                demoMode={isDemoMode}
                                configOverride={config}
                                productsOverride={isDemoMode ? demoProducts : undefined}
                                demoAiSession={demoAiSession}
                            />
                        </div>
                    </motion.div>

                    {/* Tab Content */}
                    <motion.div
                        key={activeTab}
                        initial={{ opacity: 0, x: 20 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: 0.2 }}
                        style={{
                            background: 'var(--card-bg)',
                            borderRadius: isMobile ? '1rem' : '1.5rem',
                            padding: isMobile ? '1rem' : '1.5rem',
                            boxShadow: 'var(--card-shadow)',
                            border: '1px solid var(--card-border)',
                            maxHeight: isMobile ? '600px' : '800px',
                            overflowY: 'auto'
                        }}
                    >
                        {activeTab === 'chatbot' && (
                            <>
                                <div style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '0.75rem',
                                    marginBottom: '1.5rem',
                                    position: 'sticky',
                                    top: 0,
                                    background: 'var(--card-bg)',
                                    paddingBottom: '1rem',
                                    zIndex: 10
                                }}>
                                    <Sparkles size={24} style={{ color: 'var(--orange-500)' }} />
                                    <h2 style={{ fontSize: '1.5rem', fontWeight: 700, margin: 0 }}>
                                        {t('builder_page.configuration')}
                                    </h2>
                                </div>
                                {config && (
                                    <ChatbotSettings 
                                        restaurantId={restaurantId}
                                        demoMode={isDemoMode}
                                        initialConfig={config}
                                        onConfigChange={handleConfigChange}
                                        onSave={handleSettingsSave}
                                    />
                                )}
                            </>
                        )}

                        {activeTab === 'products' && (
                            <ProductManager 
                                restaurantId={restaurantId}
                                isDemoMode={isDemoMode}
                                onProductsChange={setDemoProducts}
                            />
                        )}

                        {activeTab === 'training' && (
                            <WebsiteTrainer 
                                restaurantId={restaurantId}
                                isDemoMode={!user}
                                config={config}
                                onTrainingComplete={(trainingData) => {
                                    if (isDemoMode && config) {
                                        handleConfigChange({ ...config, trainingData });
                                    }
                                    // Reload config to show updated training data
                                    loadOrCreateConfig();
                                }}
                            />
                        )}
                    </motion.div>
                </div>

                {/* Info Banner */}
                <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.3 }}
                    style={{
                        background: theme === 'dark' 
                            ? 'rgba(249, 115, 22, 0.1)' 
                            : 'linear-gradient(135deg, rgba(249, 115, 22, 0.05), rgba(249, 115, 22, 0.02))',
                        border: '1px solid var(--orange-200)',
                        borderRadius: '1rem',
                        padding: '1.5rem',
                        marginTop: '2rem',
                        display: 'flex',
                        alignItems: 'start',
                        gap: '1rem'
                    }}
                >
                    <AlertCircle size={24} style={{ color: 'var(--orange-500)', flexShrink: 0, marginTop: '0.125rem' }} />
                    <div>
                        <h3 style={{ fontWeight: 600, marginBottom: '0.5rem' }}>
                            {t('builder_page.info_title')}
                        </h3>
                        <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                            {t('builder_page.info_body')}
                        </p>
                    </div>
                </motion.div>
            </div>
        </div>
    );
};

const BuildChatbotPage: React.FC = () => {
    const { user, loading } = useAuth();
    if (loading) return <div role="status" className="min-h-64 p-8">Loading…</div>;
    // Redirect before mounting draft effects or accessing UID-scoped settings.
    if (user) return <Navigate to="/owner/agent" replace />;
    return <DemoBuilder />;
};

export default BuildChatbotPage;

