import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getProducts } from '../services/products';
import { subscribeToChatbotConfig } from '../services/chatbotConfig';
import { parseOrderIntent, generateChatbotResponse, getCrossSellSuggestions } from '../services/aiService';
import { subscribeToCategories } from '../services/categories';
import { subscribeToTables } from '../services/tables';
import type { Product, OrderItem, ChatbotConfig, Table } from '../types';
import { ShoppingCart, Loader2, MapPin, Phone, Globe } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { db } from '../services/firebase';
import { collection, query, where, onSnapshot, orderBy } from 'firebase/firestore';
import { ChatHeader, ChatInput, CartPanel, MobileCartDrawer } from './chatbot-ui';
import { formatCurrency, getAgentLanguage, normalizeAgentLanguages, pickBrowserAgentLanguage } from '../utils/languages';
import {
    formatMinorCurrency,
    minorToMajor,
} from '../utils/currency';
import {
    createPublicOrder,
    createPublicReservation,
    fetchPublicOrderStatus,
    makeTrackingReference,
    parseTrackingReference,
    type PublicOrderContext,
} from '../services/publicOrdering';
import {
    createDashboardOrder,
    createDashboardReservation,
    type AuthenticatedOrderContext,
} from '../services/enterpriseApi';
import type { CreateOrderCommand } from '../types/enterprise';
import type { DemoAiSession } from '../services/demoSession';

interface Message {
    id: string;
    text: string;
    sender: 'bot' | 'user';
    timestamp: Date;
    isTyping?: boolean;
    buttons?: Array<{ label: string; value: string }>;
}

interface ChatbotProps {
    restaurantId?: string;
    demoMode?: boolean;
    configOverride?: ChatbotConfig | null;
    productsOverride?: Product[];
    publicOrderContext?: PublicOrderContext;
    onCheckoutRequested?: (items: OrderItem[]) => void;
    authenticatedOrderContext?: AuthenticatedOrderContext;
    demoAiSession?: DemoAiSession | null;
}

type SpeechRecognitionConstructor = new () => SpeechRecognition;

interface SpeechWindow {
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

type ConversationStep =
    | 'welcome'
    | 'category'
    | 'item'
    | 'multiSelect'
    | 'quantity'
    | 'confirm'
    | 'orderType'
    | 'customerName'
    | 'customerPhone'
    | 'deliveryAddress'
    | 'payment'
    | 'complete'
    | 'reservation_date'
    | 'reservation_time'
    | 'reservation_guests'
    | 'reservation_name'
    | 'reservation_phone'
    | 'order_tracking_phone'
    | 'order_tracking_token';

const Chatbot: React.FC<ChatbotProps> = ({
    restaurantId = 'demo-restaurant',
    demoMode = false,
    configOverride,
    productsOverride,
    publicOrderContext,
    onCheckoutRequested,
    authenticatedOrderContext,
    demoAiSession,
}) => {
    const { i18n } = useTranslation();
    const [messages, setMessages] = useState<Message[]>([]);
    const [input, setInput] = useState('');
    const [products, setProducts] = useState<Product[]>([]);
    const [cart, setCart] = useState<OrderItem[]>([]);
    const [config, setConfig] = useState<ChatbotConfig | null>(null);
    const [isTyping, setIsTyping] = useState(false);
    const [step, setStep] = useState<ConversationStep>('welcome');
    const [selectedCategory, setSelectedCategory] = useState('');
    const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
    const [selectedProducts, setSelectedProducts] = useState<Array<{ product: Product; quantity: number }>>([]);
    const [currentProductIndex, setCurrentProductIndex] = useState(0);
    const [orderType, setOrderType] = useState<'dine-in' | 'delivery' | 'pickup' | null>(null);
    const [customerName, setCustomerName] = useState('');
    const [customerPhone, setCustomerPhone] = useState('');
    const [deliveryAddress, setDeliveryAddress] = useState('');
    const [isMobile, setIsMobile] = useState(false);
    const [isListening, setIsListening] = useState(false);
    const [hasVoiceSupport] = useState(
        () => Boolean(window.SpeechRecognition || (window as Window & SpeechWindow).webkitSpeechRecognition)
    );
    const [categories, setCategories] = useState<string[]>([]);
    const [conversationContext, setConversationContext] = useState<string>('');
    const [showCart, setShowCart] = useState(true);
    const [cartAnimation, setCartAnimation] = useState(false);
    const [showMobileCart, setShowMobileCart] = useState(false);
    const [tables, setTables] = useState<Table[]>([]);
    const [reservationData, setReservationData] = useState<{ date: string; time: string; guests: number; name: string; phone: string }>({ date: '', time: '', guests: 2, name: '', phone: '' });
    const [selectedLanguage, setSelectedLanguage] = useState<string | null>(null);
    const [loadedAgentLanguage, setLoadedAgentLanguage] = useState(
        () => i18n.resolvedLanguage || i18n.language || 'es'
    );
    const useAI = true;

    const messagesRef = useRef<Message[]>([]);
    const chatbotContainerRef = useRef<HTMLDivElement>(null);
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const recognitionRef = useRef<SpeechRecognition | null>(null);
    const addMessageRef = useRef<(sender: 'bot' | 'user', text: string, buttons?: Array<{ label: string; value: string }>) => void>(() => undefined);
    const processInputRef = useRef<(text: string) => Promise<void> | void>(() => undefined);
    const welcomeSentRef = useRef(false);
    const timeoutRefs = useRef<number[]>([]);
    const messageIdRef = useRef(0);
    const orderAttemptRef = useRef<{ signature: string; key: string } | null>(null);
    const reservationAttemptRef = useRef<{ signature: string; key: string } | null>(null);
    const supportedLanguages = normalizeAgentLanguages(config?.supportedLanguages);
    const defaultLanguage = config?.defaultLanguage &&
        supportedLanguages.some(language => language === config.defaultLanguage)
        ? config.defaultLanguage
        : supportedLanguages[0] || 'es';
    const configuredLanguage = config
        ? (config.autoDetectLanguage ?? true
            ? pickBrowserAgentLanguage(supportedLanguages, defaultLanguage)
            : defaultLanguage)
        : i18n.resolvedLanguage || i18n.language || 'es';
    const currentLanguage = selectedLanguage &&
        supportedLanguages.some(language => language === selectedLanguage)
        ? selectedLanguage
        : configuredLanguage;
    const translationLanguage = loadedAgentLanguage === currentLanguage
        ? currentLanguage
        : i18n.resolvedLanguage || i18n.language || 'es';
    const t = useMemo(
        () => i18n.getFixedT(translationLanguage),
        [i18n, translationLanguage]
    );
    const currencyCode = config?.currencyCode || 'MXN';
    const catalogSlug =
        publicOrderContext?.catalogSlug ||
        authenticatedOrderContext?.catalogSlug ||
        config?.publicSlug ||
        '';
    const languageMeta = getAgentLanguage(currentLanguage);

    useEffect(() => {
        let active = true;
        void i18n.loadLanguages(currentLanguage).then(() => {
            if (active) setLoadedAgentLanguage(currentLanguage);
        }).catch((error: unknown) => {
            console.error('Could not load the selected ordering language:', error);
        });
        return () => {
            active = false;
        };
    }, [currentLanguage, i18n]);

    const handleLanguageChange = useCallback((languageCode: string) => {
        welcomeSentRef.current = false;
        setMessages([]);
        setConversationContext('');
        setSelectedLanguage(languageCode);
    }, []);

    const localizedText = useCallback((values: Record<string, string> | undefined, fallback = '') => {
        if (!values) return fallback;
        const baseLanguage = currentLanguage.split('-')[0];
        return values[currentLanguage] || values[baseLanguage] || fallback;
    }, [currentLanguage]);

    const productName = useCallback((product: Product) =>
        localizedText(product.localizedNames, product.name), [localizedText]);

    const productDescription = useCallback((product: Product) =>
        localizedText(product.localizedDescriptions, product.description || ''), [localizedText]);

    const productCategory = useCallback((product: Product) =>
        localizedText(product.localizedCategories, product.category), [localizedText]);

    const price = useCallback((amount: number) =>
        formatCurrency(amount, currencyCode, currentLanguage), [currencyCode, currentLanguage]);

    const scheduleTimeout = useCallback((callback: () => void | Promise<void>, delay: number) => {
        const timer = window.setTimeout(() => {
            timeoutRefs.current = timeoutRefs.current.filter(existingTimer => existingTimer !== timer);
            void callback();
        }, delay);
        timeoutRefs.current.push(timer);
        return timer;
    }, []);

    const createMessageId = useCallback(() => {
        messageIdRef.current += 1;
        return `message-${messageIdRef.current}`;
    }, []);

    // Respond to the rendered chatbot width, not only the browser viewport.
    // The builder embeds a phone-width preview inside desktop/tablet pages;
    // window.innerWidth incorrectly rendered the desktop cart there and left
    // the composer only a few pixels wide.
    useEffect(() => {
        const checkMobile = () => {
            const containerWidth = chatbotContainerRef.current?.getBoundingClientRect().width || 0;
            setIsMobile(window.innerWidth < 768 || (containerWidth > 0 && containerWidth < 768));
        };
        checkMobile();
        const observer = typeof ResizeObserver === 'undefined'
            ? null
            : new ResizeObserver(checkMobile);
        if (chatbotContainerRef.current) observer?.observe(chatbotContainerRef.current);
        window.addEventListener('resize', checkMobile);
        return () => {
            observer?.disconnect();
            window.removeEventListener('resize', checkMobile);
        };
    }, []);

    useEffect(() => {
        return () => {
            timeoutRefs.current.forEach(timer => window.clearTimeout(timer));
            timeoutRefs.current = [];
        };
    }, []);

    useEffect(() => {
        messagesRef.current = messages;
    }, [messages]);

    // Initialize voice recognition with enhanced settings
    useEffect(() => {
        const SpeechRecognitionCtor = window.SpeechRecognition || (window as Window & SpeechWindow).webkitSpeechRecognition;
        if (SpeechRecognitionCtor) {
            const recognition = new SpeechRecognitionCtor();
            recognition.continuous = false;
            recognition.interimResults = true; // Show interim results for better UX
            (recognition as SpeechRecognition & { maxAlternatives?: number }).maxAlternatives = 3; // Get multiple alternatives for better accuracy

            recognition.lang = languageMeta.speech;

            let finalTranscript = '';

            recognition.onresult = (event: SpeechRecognitionEvent) => {
                let interimTranscript = '';

                for (let i = event.resultIndex; i < event.results.length; i++) {
                    const result = event.results[i];
                    const transcript = result[0].transcript;

                    if (result.isFinal) {
                        finalTranscript += transcript;
                    } else {
                        interimTranscript += transcript;
                    }
                }

                // Show interim results in input for visual feedback
                if (interimTranscript) {
                    setInput(finalTranscript + interimTranscript);
                } else if (finalTranscript) {
                    setInput(finalTranscript);
                    setIsListening(false);

                    // Add visual confirmation message
                    addMessageRef.current('bot', t('chatbot.runtime.voice_heard', { text: finalTranscript }));
                    inputRef.current?.focus();
                }
            };

            recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
                console.error('Speech recognition error:', event.error);
                setIsListening(false);
                if (event.error === 'not-allowed') {
                    addMessageRef.current('bot', t('chatbot.runtime.voice_mic_denied'));
                } else if (event.error === 'no-speech') {
                    addMessageRef.current('bot', t('chatbot.runtime.voice_not_detected'));
                } else if (event.error === 'network') {
                    addMessageRef.current('bot', t('chatbot.runtime.voice_connection_error'));
                }
            };

            recognition.onend = () => {
                setIsListening(false);
            };

            recognitionRef.current = recognition;
        }

        return () => {
            if (recognitionRef.current) {
                recognitionRef.current.stop();
            }
        };
    }, [languageMeta.speech, scheduleTimeout, t]);

    useEffect(() => {
        welcomeSentRef.current = false;
    }, [restaurantId]);

    useEffect(() => {
        if (!demoMode && configOverride === undefined && productsOverride === undefined) return;
        if (loadedAgentLanguage !== currentLanguage) return;

        let cancelled = false;
        const nextProducts = productsOverride ?? [];

        queueMicrotask(() => {
        if (cancelled) return;
        setConfig(configOverride ?? null);
        setProducts(nextProducts);
        setCategories(Array.from(new Set(nextProducts.map(product => productCategory(product)).filter(Boolean))));

        if (!welcomeSentRef.current && configOverride) {
            welcomeSentRef.current = true;
            const defaultButtons = [
                { label: t('chatbot.conversation_starters.view_menu', { lng: currentLanguage }), value: 'ver menú' },
                { label: t('chatbot.conversation_starters.popular', { lng: currentLanguage }), value: '¿Cuáles son los platos populares?' },
                { label: t('chatbot.conversation_starters.daily_special', { lng: currentLanguage }), value: '¿Tienen especiales del día?' },
                { label: t('chatbot.conversation_starters.recommendations', { lng: currentLanguage }), value: '¿Qué me recomiendas?' }
            ];
            const configuredLanguage = (configOverride.defaultLanguage || '').split('-')[0];
            const welcomeText = configuredLanguage === currentLanguage.split('-')[0] &&
                configOverride.welcomeMessage
                ? configOverride.welcomeMessage
                : t('builder_settings.welcome_placeholder', { lng: currentLanguage });
            setMessages(prev => prev.length > 0 ? prev : [{
                id: createMessageId(),
                text: welcomeText,
                sender: 'bot',
                timestamp: new Date(),
                buttons: defaultButtons,
            }]);
        }
        });

        return () => {
            cancelled = true;
        };
    }, [
        createMessageId,
        currentLanguage,
        demoMode,
        configOverride,
        loadedAgentLanguage,
        productCategory,
        productsOverride,
        t,
    ]);

    // Load categories
    useEffect(() => {
        if (demoMode || configOverride || productsOverride) return;
        const unsubscribe = subscribeToCategories(restaurantId, (cats) => {
            setCategories(cats.map(c => c.name));
        });
        return () => unsubscribe();
    }, [restaurantId, demoMode, configOverride, productsOverride]);

    // Subscribe to tables for availability queries
    useEffect(() => {
        if (!restaurantId || demoMode || configOverride || productsOverride || publicOrderContext) return;
        const unsubscribe = subscribeToTables(restaurantId, setTables);
        return () => unsubscribe();
    }, [restaurantId, demoMode, configOverride, productsOverride, publicOrderContext]);

    // Load products and chatbot config on mount / restaurant change with real-time updates
    useEffect(() => {
        if (demoMode || configOverride || productsOverride) return;

        let unsubscribeProducts: (() => void) | null = null;
        let unsubscribeConfig: (() => void) | null = null;

        const sendWelcome = (configData?: ChatbotConfig | null) => {
            if (welcomeSentRef.current || messagesRef.current.length > 0) return;
            welcomeSentRef.current = true;

            const appendWelcomeMessage = (text: string, buttons?: Array<{ label: string; value: string }>) => {
                const message: Message = {
                    id: createMessageId(),
                    text,
                    sender: 'bot',
                    timestamp: new Date(),
                    buttons,
                };
                setMessages(prev => [...prev, message]);
                setConversationContext(prev => `${prev}\nBot: ${text}`.slice(-500));
            };

            const defaultButtons = [
                { label: t('chatbot.conversation_starters.view_menu', { lng: currentLanguage }), value: 'ver menú' },
                { label: t('chatbot.conversation_starters.popular', { lng: currentLanguage }), value: '¿Cuáles son los platos populares?' },
                { label: t('chatbot.conversation_starters.daily_special', { lng: currentLanguage }), value: '¿Tienen especiales del día?' },
                { label: t('chatbot.conversation_starters.recommendations', { lng: currentLanguage }), value: '¿Qué me recomiendas?' }
            ];

            if (configData?.welcomeMessage) {
                let welcomeMsg = configData.welcomeMessage;
                if (configData.restaurantName) {
                    welcomeMsg = welcomeMsg.replace('nuestro restaurante', configData.restaurantName);
                }
                appendWelcomeMessage(welcomeMsg, defaultButtons);
            } else {
                const name = configData?.restaurantName;
                const defaultMsg = name
                    ? `${name}: ${t('builder_settings.welcome_placeholder', { lng: currentLanguage })}`
                    : t('builder_settings.welcome_placeholder', { lng: currentLanguage });
                appendWelcomeMessage(defaultMsg, defaultButtons);
            }
        };

        // Subscribe to real-time config updates
        unsubscribeConfig = subscribeToChatbotConfig(
            restaurantId,
            (configData) => {
                setConfig(configData);
                sendWelcome(configData);
            },
            (error) => {
                console.error('Error subscribing to config:', error);
                sendWelcome(null);
            }
        );

        // Fallback: if no welcome after 2 seconds, force it
        const fallbackTimer = scheduleTimeout(() => {
            sendWelcome(null);
        }, 2000);

        // Subscribe to real-time product updates
        const subscribeToProductsRealtime = () => {
            const q = query(
                collection(db, 'products'),
                where('restaurantId', '==', restaurantId),
                orderBy('createdAt', 'desc')
            );

            unsubscribeProducts = onSnapshot(q, (snapshot) => {
                const productsData = snapshot.docs.map(doc => ({
                    id: doc.id,
                    ...doc.data(),
                    createdAt: doc.data().createdAt?.toDate() || new Date()
                } as Product));
                setProducts(productsData);
            }, (error) => {
                console.error('Error subscribing to products:', error);
                // Fallback to scoped fetch only; never expose products from other restaurants.
                getProducts(restaurantId).then(setProducts).catch(console.error);
            });
        };

        subscribeToProductsRealtime();

        return () => {
            clearTimeout(fallbackTimer);
            if (unsubscribeProducts) {
                unsubscribeProducts();
            }
            if (unsubscribeConfig) {
                unsubscribeConfig();
            }
        };
    }, [createMessageId, currentLanguage, restaurantId, demoMode, configOverride, productsOverride, scheduleTimeout, t]);

    // Auto-scroll to newest message — but only when the user is already near the
    // bottom, so we don't yank them away from messages they're reading.
    useEffect(() => {
        const endEl = messagesEndRef.current;
        if (!endEl) return;
        const container = endEl.parentElement;
        if (!container) {
            endEl.scrollIntoView({ behavior: 'smooth', block: 'end' });
            return;
        }
        const distanceFromBottom =
            container.scrollHeight - container.scrollTop - container.clientHeight;
        if (distanceFromBottom < 150) {
            endEl.scrollIntoView({ behavior: 'smooth', block: 'end' });
        }
    }, [messages]);

    const addMessage = (sender: 'bot' | 'user', text: string, buttons?: Array<{ label: string; value: string }>) => {
        const newMessage = {
            id: createMessageId(),
            text,
            sender,
            timestamp: new Date(),
            buttons,
        };

        setMessages(prev => [...prev, newMessage]);

        // Update conversation context for better memory
        if (sender === 'user') {
            setConversationContext(prev => `${prev}\nCustomer: ${text}`.slice(-500)); // Keep last 500 chars
        } else {
            setConversationContext(prev => `${prev}\nBot: ${text}`.slice(-500));
        }
    };

    const addTypingIndicator = () => {
        setIsTyping(true);
        scheduleTimeout(() => setIsTyping(false), 800);
    };

    const handleSend = (message?: string) => {
        const textToSend = message || input;
        if (!textToSend.trim()) return;
        addMessage('user', textToSend);
        void processInputRef.current(textToSend);
        setInput('');
    };

    const handleButtonClick = (value: string, label: string) => {
        addMessage('user', label);
        void processInputRef.current(value);
        setInput('');
    };

    useEffect(() => {
        addMessageRef.current = addMessage;
    });

    const toggleVoiceRecognition = () => {
        if (!recognitionRef.current) {
            addMessage('bot', t('chatbot.runtime.voice_unsupported'));
            return;
        }

        if (isListening) {
            recognitionRef.current.stop();
            setIsListening(false);
        } else {
            try {
                recognitionRef.current.start();
                setIsListening(true);
                addMessage('bot', t('chatbot.runtime.voice_listening'));
            } catch (error) {
                console.error('Error starting recognition:', error);
                setIsListening(false);
            }
        }
    };

    const processInput = async (text: string) => {
        addTypingIndicator();
        const lower = text.toLowerCase();

        // The anonymous builder is an honest, provider-grounded sandbox. It
        // never enters the operational order/reservation state machine and
        // never collects customer PII. Item requests receive a deterministic
        // simulated receipt; all other questions use the signed demo catalog.
        if (demoMode) {
            // A sandbox session is the only authority accepted by the public AI
            // boundary. If it has not arrived (or could not be created), stop
            // here instead of falling through to the legacy operational flow.
            // This keeps anonymous traffic simulation-only and avoids mixed-
            // language fallback messages while the session is being prepared.
            if (!demoAiSession) {
                addMessage('bot', t('chatbot.runtime.generic_error'));
                setStep('welcome');
                return;
            }
            const conversationHistory: Array<{ role: 'user' | 'bot'; content: string }> =
                messages.slice(-8).map((message) => ({
                    role: message.sender === 'user' ? 'user' : 'bot',
                    content: message.text,
                }));
            const mentionsMenuItem = products.some((product) => {
                const names = [product.name, productName(product)]
                    .map((name) => name.trim().toLocaleLowerCase())
                    .filter(Boolean);
                return names.some((name) => lower.includes(name));
            });
            const orderIntent = mentionsMenuItem
                ? await parseOrderIntent(text, products, {
                    demoSession: demoAiSession,
                    language: currentLanguage,
                })
                : null;
            if (orderIntent?.products?.length) {
                const receiptItems = orderIntent.products.flatMap((requested) => {
                    const product = products.find((candidate) =>
                        candidate.name.toLocaleLowerCase() ===
                        requested.name.toLocaleLowerCase()
                    );
                    if (!product?.available) return [];
                    return [{
                        quantity: Math.max(1, Math.min(99, Math.trunc(requested.quantity || 1))),
                        product,
                    }];
                });
                if (receiptItems.length) {
                    const total = receiptItems.reduce(
                        (sum, item) => sum + item.product.price * item.quantity,
                        0
                    );
                    const lines = receiptItems.map((item) =>
                        `${item.quantity}x ${productName(item.product)} — ${price(item.product.price * item.quantity)}`
                    ).join('\n');
                    addMessage(
                        'bot',
                        `**${t('chatbot.runtime.demo_receipt_title')}**\n\n${lines}\n\n**${price(total)}**\n\n${t('chatbot.runtime.demo_order_notice')}`,
                        [{
                            label: t('chatbot.conversation_starters.view_menu'),
                            value: 'ver menú',
                        }]
                    );
                    setStep('welcome');
                    return;
                }
            }

            const aiResponse = await generateChatbotResponse(text, conversationHistory, {
                demoSession: demoAiSession,
                language: currentLanguage,
            });
            const reservationIntent = /reserv|réserv|prenot|reservierung|tisch|予約|حجز|예약|预订|预约/i.test(lower);
            addMessage(
                'bot',
                reservationIntent
                    ? `${aiResponse}\n\n${t('chatbot.runtime.demo_reservation_notice')}`
                    : aiResponse
            );
            setStep('welcome');
            return;
        }

        // The public commerce shell owns quoting, personal details, payment and
        // tracking. The assistant can suggest catalog items but cannot bypass review.
        if (onCheckoutRequested && publicOrderContext) {
            const productId = text.startsWith('__product:') ? text.slice(10) : '';
            const selected = products.find(product => product.id === productId && product.available);
            if (selected) {
                onCheckoutRequested([{ productId: selected.id, name: selected.name, quantity: 1, price: selected.price }]);
                return;
            }
            if (/^(ver men[uú]|men[uú]|catalog|catalogue|catálogo)$/i.test(text.trim())) {
                const available = products.filter(product => product.available).slice(0, 20);
                addMessage('bot', t('commerce.all', 'All products'), available.map(product => ({
                    label: `${productName(product)} · ${price(product.price)}`,
                    value: `__product:${product.id}`,
                })));
                return;
            }
            try {
                const response = await generateChatbotResponse(text, messages.slice(-8).map(message => ({
                    role: message.sender === 'user' ? 'user' as const : 'bot' as const, content: message.text,
                })), { catalogSlug: publicOrderContext.catalogSlug, language: currentLanguage });
                addMessage('bot', response, [{ label: t('commerce.all', 'All products'), value: 'ver menú' }]);
            } catch {
                addMessage('bot', t('chatbot.runtime.generic_error'), [{ label: t('commerce.all', 'All products'), value: 'ver menú' }]);
            }
            return;
        }

        // Skip AI parsing during structured flow steps — the user is providing
        // specific information (order type, name, phone, address, payment), not
        // ordering products. Also skip on confirm-step navigation keywords so
        // "continuar" / "finalizar" progresses the flow instead of being
        // misinterpreted as an order.
        const structuredSteps: ConversationStep[] = [
            'orderType', 'customerName', 'customerPhone', 'deliveryAddress', 'payment',
            'reservation_date', 'reservation_time', 'reservation_guests', 'reservation_name', 'reservation_phone',
            'order_tracking_phone', 'order_tracking_token'
        ];

        const confirmNavigationKeywords = step === 'confirm' && (
            lower === 'continuar' || lower === 'no' || lower === 'listo' ||
            lower === 'finalizar' || lower === 'terminar' || lower === 'pago' ||
            lower === 'si' || lower === 'sí' ||
            lower.includes('ver menu') || lower.includes('ver menú') ||
            lower.includes('carrito') || lower.includes('vaciar')
        );

        const isNavigating = step === 'category' || step === 'welcome' || structuredSteps.includes(step) || confirmNavigationKeywords;
        const isCategoryName = categories.some(cat => lower.trim() === cat.toLowerCase());

        // Try AI-powered order parsing first if enabled (but skip for navigation)
        if (useAI && products.length > 0 && !isNavigating && !isCategoryName) {
            try {
                const orderIntent = await parseOrderIntent(text, products, {
                    catalogSlug,
                    demoSession: demoAiSession || undefined,
                    language: currentLanguage,
                });

                if (orderIntent && orderIntent.products && orderIntent.products.length > 0) {
                    // Process AI-extracted order
                    const addedItems: OrderItem[] = [];

                    for (const item of orderIntent.products) {
                        const product = products.find(p =>
                            p.name.toLowerCase() === item.name.toLowerCase() ||
                            p.name.toLowerCase().includes(item.name.toLowerCase()) ||
                            item.name.toLowerCase().includes(p.name.toLowerCase())
                        );

                        if (product && product.available) {
                            const existingItem = cart.find(c => c.productId === product.id);
                            if (existingItem) {
                                setCart(prev => prev.map(c =>
                                    c.productId === product.id
                                        ? { ...c, quantity: c.quantity + item.quantity }
                                        : c
                                ));
                            } else {
                                const newItem: OrderItem = {
                                    productId: product.id,
                                    name: product.name,
                                    price: product.price,
                                    quantity: item.quantity,
                                    imageUrl: product.imageUrl,
                                };
                                setCart(prev => [...prev, newItem]);
                                addedItems.push(newItem);
                            }
                        }
                    }

                    if (addedItems.length > 0 || orderIntent.products.length > 0) {
                        // Calculate total for added items
                        let totalAdded = 0;
                        const itemsListWithPrices = orderIntent.products.map(p => {
                            const prod = products.find(pr => pr.name.toLowerCase() === p.name.toLowerCase());
                            const subtotal = prod ? prod.price * p.quantity : 0;
                            totalAdded += subtotal;
                            return `${p.quantity}x ${p.name} - ${price(subtotal)}`;
                        }).join('\n');

                        addMessage('bot', `¡Excelente elección! Agregado al carrito:\n\n${itemsListWithPrices}\n\nSubtotal: ${price(totalAdded)}`);

                        // Set order type if detected
                        if (orderIntent.orderType) {
                            setOrderType(orderIntent.orderType);
                        }

                        // Generate AI cross-sell recommendation
                        scheduleTimeout(async () => {
                            try {
                                const updatedCart = [...cart, ...orderIntent.products.map(p => {
                                    const prod = products.find(pr => pr.name.toLowerCase() === p.name.toLowerCase());
                                    return { name: p.name, quantity: p.quantity, price: prod?.price || 0 };
                                })];

                                // Use cross-sell engine
                                const crossSell = await getCrossSellSuggestions({
                                    catalogSlug,
                                    demoSession: demoAiSession || undefined,
                                    language: currentLanguage,
                                    cartItems: updatedCart.map(i => ({
                                        productId: products.find(p => p.name === i.name)?.id,
                                        name: i.name,
                                        quantity: i.quantity,
                                    })),
                                    fullMenu: products.filter(p => p.available).map(p => ({
                                        id: p.id,
                                        name: p.name,
                                        price: p.price,
                                        category: p.category,
                                    })),
                                });

                                let crossSellText = '';
                                const crossSellButtons: Array<{ label: string; value: string }> = [];

                                if (crossSell.suggestions && crossSell.suggestions.length > 0) {
                                    crossSellText = 'También te puede gustar:\n';
                                    crossSell.suggestions.slice(0, 2).forEach(s => {
                                        crossSellText += `• ${s.productName} - ${price(s.price)} — ${s.reason}\n`;
                                        crossSellButtons.push({ label: `+ ${s.productName} ${price(s.price)}`, value: `Quiero ${s.productName}` });
                                    });
                                }

                                crossSellButtons.push(
                                    { label: 'Agregar más productos', value: 'ver menú' },
                                    { label: 'Finalizar y pagar', value: 'continuar' },
                                );

                                addMessage('bot', `¡Excelente elección!${crossSellText ? '\n\n' + crossSellText : ''}\n¿Qué deseas hacer?`, crossSellButtons);
                                setStep('confirm');
                            } catch (error) {
                                console.error('Error generating recommendation:', error);
                                addMessage('bot', '¿Deseas agregar algo más?', [
                                    { label: 'Agregar más', value: 'ver menú' },
                                    { label: 'Continuar al pago', value: 'continuar' },
                                ]);
                                setStep('confirm');
                            }
                        }, 1500);

                        // Show order summary or complete directly if all info provided
                        if (orderIntent.orderType && orderIntent.paymentMethod && orderIntent.customerName && orderIntent.customerPhone) {
                            await completeOrder(
                                orderIntent.paymentMethod,
                                orderIntent.customerName,
                                orderIntent.customerPhone,
                                orderIntent.deliveryAddress || ''
                            );
                        }
                        return;
                    }
                }
            } catch (error) {
                console.error('AI parsing error:', error);
                // Fallback to rule-based processing
            }
        }

        await new Promise(res => setTimeout(res, 300));

        // 0️f Handle restaurant info questions using training data
        if (config) {
            // Address questions
            if ((lower.includes('dirección') || lower.includes('direccion') || lower.includes('address') || lower.includes('ubicación') || lower.includes('ubicacion') || lower.includes('location') || lower.includes('donde') || lower.includes('dónde')) && config.restaurantAddress) {
                addMessage('bot', t('chatbot.runtime.address_reply', { address: config.restaurantAddress }) + (config.restaurantPhone ? `\n\n${t('chatbot.runtime.phone_reply', { phone: config.restaurantPhone })}` : ''));
                return;
            }

            // Phone questions
            if ((lower.includes('teléfono') || lower.includes('telefono') || lower.includes('phone') || lower.includes('número') || lower.includes('numero') || lower.includes('llamar') || lower.includes('contacto')) && config.restaurantPhone) {
                addMessage('bot', t('chatbot.runtime.phone_reply', { phone: config.restaurantPhone }));
                return;
            }

            // Website questions
            if ((lower.includes('sitio web') || lower.includes('website') || lower.includes('web') || lower.includes('página') || lower.includes('pagina') || lower.includes('online')) && config.restaurantWebsite) {
                addMessage('bot', t('chatbot.runtime.website_reply', { website: config.restaurantWebsite }), [
                    { label: config.restaurantWebsite, value: config.restaurantWebsite }
                ]);
                return;
            }

            // Email questions
            if ((lower.includes('email') || lower.includes('correo') || lower.includes('e-mail')) && config.restaurantEmail) {
                addMessage('bot', t('chatbot.runtime.email_reply', { email: config.restaurantEmail }));
                return;
            }

            // Social media questions
            if ((lower.includes('facebook') || lower.includes('fb')) && config.socialLinks?.facebook) {
                addMessage('bot', `Facebook:\n${config.socialLinks.facebook}`, [
                    { label: 'Abrir Facebook', value: config.socialLinks.facebook }
                ]);
                return;
            }
            if ((lower.includes('instagram') || lower.includes('ig')) && config.socialLinks?.instagram) {
                addMessage('bot', `Instagram:\n${config.socialLinks.instagram}`, [
                    { label: 'Abrir Instagram', value: config.socialLinks.instagram }
                ]);
                return;
            }
            if (lower.includes('twitter') && config.socialLinks?.twitter) {
                addMessage('bot', `Twitter:\n${config.socialLinks.twitter}`, [
                    { label: 'Abrir Twitter', value: config.socialLinks.twitter }
                ]);
                return;
            }
            if (lower.includes('tiktok') && config.socialLinks?.tiktok) {
                addMessage('bot', `TikTok:\n${config.socialLinks.tiktok}`, [
                    { label: 'Abrir TikTok', value: config.socialLinks.tiktok }
                ]);
                return;
            }

            // Restaurant name questions
            if ((lower.includes('nombre') || lower.includes('quienes') || lower.includes('quiénes') || lower.includes('quien') || lower.includes('quién')) && config.restaurantName) {
                addMessage('bot', `¡Hola! Somos ${config.restaurantName}${config.restaurantAddress ? ` ubicados en ${config.restaurantAddress}` : ''}. ${config.restaurantWebsite ? `Visítanos en ${config.restaurantWebsite}` : ''} ¡Estamos aquí para ayudarte con tu pedido!`);
                return;
            }

            // Hours/Info questions
            if ((lower.includes('horario') || lower.includes('horarios') || lower.includes('hours') || lower.includes('abierto') || lower.includes('cerrado')) && config.restaurantName) {
                addMessage('bot', `Para más información sobre horarios y disponibilidad, puedes contactarnos al ${config.restaurantPhone || 'número de teléfono'} o visitar nuestro sitio web.`);
                return;
            }
        }

        // ─── AGENT: Order Status Tracking ───
        if (lower.includes('estado') || (lower.includes('pedido') && (lower.includes('donde') || lower.includes('dónde') || lower.includes('rastrear') || lower.includes('seguir') || lower.includes('tracking') || lower.includes('status')))) {
            addMessage('bot', 'Pega la referencia privada que recibiste al crear el pedido. Tiene el formato pedido.token y no usa tu teléfono como contraseña.');
            setStep('order_tracking_token');
            return;
        }

        // ─── AGENT: Reservation Creation ───
        if (lower.includes('reserv') || lower.includes('reservar') || lower.includes('reservación') || lower.includes('reservacion') || lower.includes('book') || lower.includes('booking')) {
            const today = new Date();
            const tomorrow = new Date(today.getTime() + 86400000);
            addMessage('bot', '¡Claro! Te ayudo a reservar una mesa.\n\n¿Para qué fecha necesitas la reservación?\n\nEjemplo: "mañana", "2026-03-01"', [
                { label: 'Hoy', value: today.toISOString().split('T')[0] },
                { label: 'Mañana', value: tomorrow.toISOString().split('T')[0] },
            ]);
            reservationAttemptRef.current = null;
            setReservationData({ date: '', time: '', guests: 2, name: '', phone: '' });
            setStep('reservation_date');
            return;
        }

        // ─── AGENT: Table Availability ───
        if (lower.includes('mesa disponible') || lower.includes('mesas disponibles') || lower.includes('hay mesa') || lower.includes('mesa libre') || (lower.includes('mesa') && lower.includes('disponib'))) {
            const available = tables.filter(t => t.status === 'available');
            if (available.length === 0) {
                addMessage('bot', 'Lo sentimos, en este momento no tenemos mesas disponibles.\n\n¿Te gustaría hacer una reservación para más tarde?', [
                    { label: 'Sí, reservar', value: 'quiero reservar' },
                    { label: 'Solo para llevar', value: 'ver menú' },
                ]);
            } else {
                const byZone: Record<string, number> = {};
                available.forEach(t => { byZone[t.zone] = (byZone[t.zone] || 0) + 1; });
                const zoneList = Object.entries(byZone).map(([zone, count]) => `• ${zone}: ${count} mesa${count > 1 ? 's' : ''}`).join('\n');
                addMessage('bot', `Tenemos ${available.length} mesa${available.length > 1 ? 's' : ''} disponible${available.length > 1 ? 's' : ''}!\n\n${zoneList}\n\n¿Deseas reservar una mesa o hacer un pedido?`, [
{ label: 'Reservar mesa', value: 'quiero reservar' },
                    { label: 'Ver menú', value: 'ver menú' },
                ]);
            }
            return;
        }

        // ─── AGENT: Reservation Flow Steps ───
        if (step === 'reservation_date') {
            let date = text.trim();
            const today = new Date();
            if (lower.includes('hoy') || lower.includes('today')) {
                date = today.toISOString().split('T')[0];
            } else if (lower.includes('mañana') || lower.includes('tomorrow')) {
                date = new Date(today.getTime() + 86400000).toISOString().split('T')[0];
            }
            if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
                setReservationData(prev => ({ ...prev, date }));
                addMessage('bot', `Fecha: **${date}**\n\n¿A qué hora? (ejemplo: 19:00, 8pm)`, [
                    { label: '18:00', value: '18:00' },
                    { label: '19:00', value: '19:00' },
                    { label: '20:00', value: '20:00' },
                    { label: '21:00', value: '21:00' },
                ]);
                setStep('reservation_time');
            } else {
                const tomorrow = new Date(today.getTime() + 86400000);
                addMessage('bot', 'No entendí la fecha. Por favor usa el formato YYYY-MM-DD (ej: 2026-03-01) o "mañana".', [
                    { label: 'Hoy', value: today.toISOString().split('T')[0] },
                    { label: 'Mañana', value: tomorrow.toISOString().split('T')[0] },
                ]);
            }
            return;
        }

        if (step === 'reservation_time') {
            let time = text.trim().replace(/\s/g, '');
            const pmMatch = time.match(/(\d{1,2})(?::(\d{2}))?\s*(?:pm|PM)/);
            const amMatch = time.match(/(\d{1,2})(?::(\d{2}))?\s*(?:am|AM)/);
            if (pmMatch) {
                const h = (parseInt(pmMatch[1]) % 12) + 12;
                time = `${h}:${pmMatch[2] || '00'}`;
            } else if (amMatch) {
                const h = parseInt(amMatch[1]) % 12;
                time = `${String(h).padStart(2, '0')}:${amMatch[2] || '00'}`;
            }
            if (/^\d{1,2}:\d{2}$/.test(time)) {
                setReservationData(prev => ({ ...prev, time }));
                addMessage('bot', `Hora: **${time}**\n\n¿Para cuántas personas?`, [
                    { label: '2', value: '2' },
                    { label: '4', value: '4' },
                    { label: '6', value: '6' },
                    { label: '8+', value: '8' },
                ]);
                setStep('reservation_guests');
            } else {
                addMessage('bot', 'No entendí la hora. Usa formato HH:MM (ej: 19:00) o "8pm".');
            }
            return;
        }

        if (step === 'reservation_guests') {
            const guests = parseInt(text);
            if (!isNaN(guests) && guests > 0) {
                setReservationData(prev => ({ ...prev, guests }));
                addMessage('bot', `Personas: **${guests}**\n\n¿A nombre de quién será la reservación?`);
                setStep('reservation_name');
            } else {
                addMessage('bot', 'Ingresa un número válido de personas.');
            }
            return;
        }

        if (step === 'reservation_name') {
            const name = text.trim();
            if (name.length >= 2) {
                setReservationData(prev => ({ ...prev, name }));
                addMessage('bot', `Nombre: **${name}**\n\n¿Cuál es tu número de teléfono para confirmación?`);
                setStep('reservation_phone');
            } else {
                addMessage('bot', 'Ingresa un nombre válido (mínimo 2 caracteres).');
            }
            return;
        }

        if (step === 'reservation_phone') {
            const phone = text.trim().replace(/\s+/g, '');
            if (phone.length >= 7 && /\d{7,}/.test(phone)) {
                try {
                    const finalData = { ...reservationData, phone };
                    const normalizedPhone = phone.replace(/\D/g, '');
                    let assignedTable: Pick<Table, 'id' | 'name' | 'zone'> | undefined;

                    const canonicalReservationContext =
                        publicOrderContext || authenticatedOrderContext;
                    if (canonicalReservationContext) {
                        const reservationSignature = JSON.stringify({
                            mode: publicOrderContext ? 'public' : 'authenticated',
                            context: canonicalReservationContext,
                            date: finalData.date,
                            time: finalData.time,
                            guests: finalData.guests,
                            name: finalData.name,
                            phone: normalizedPhone,
                        });
                        if (
                            reservationAttemptRef.current?.signature !==
                            reservationSignature
                        ) {
                            reservationAttemptRef.current = {
                                signature: reservationSignature,
                                key: `${
                                    publicOrderContext ? 'web' : 'dashboard'
                                }-reservation-${crypto.randomUUID()}`,
                            };
                        }
                        const reservationCommand = {
                            date: finalData.date,
                            time: finalData.time,
                            guests: finalData.guests,
                            customer: {
                                name: finalData.name,
                                phone: normalizedPhone,
                                marketingConsent: false,
                            },
                            locale: currentLanguage,
                        };
                        const receipt = publicOrderContext
                            ? await createPublicReservation(
                                  publicOrderContext,
                                  reservationCommand,
                                  reservationAttemptRef.current.key
                              )
                            : await createDashboardReservation(
                                  {
                                      orgId: authenticatedOrderContext!.orgId,
                                      locationId:
                                          authenticatedOrderContext!.locationId,
                                      date: finalData.date,
                                      time: finalData.time,
                                      guests: finalData.guests,
                                      customer: {
                                          name: finalData.name,
                                          phone: normalizedPhone,
                                          marketingConsent: false,
                                      },
                                      locale: currentLanguage,
                                  },
                                  reservationAttemptRef.current.key
                              );
                        assignedTable = {
                            id: receipt.reservation.tableId,
                            name: receipt.reservation.tableName,
                            zone: '',
                        };
                    } else if (demoMode) {
                        const suitableTables = tables.filter(
                            table =>
                                table.status === 'available' &&
                                table.seats >= finalData.guests
                        );
                        assignedTable = suitableTables[0];
                    } else {
                        throw new Error(
                            'Select a configured organization and location before creating a reservation.'
                        );
                    }

                    let confirmMsg = demoMode
                        ? `${t('chatbot.runtime.demo_receipt_title', 'Demo only — nothing was sent to a restaurant.')}\n\n`
                        : `Reservación Confirmada!\n\n`;
                    confirmMsg += `Fecha: ${finalData.date}\n`;
                    confirmMsg += `Hora: ${finalData.time}\n`;
                    confirmMsg += `Personas: ${finalData.guests}\n`;
                    confirmMsg += `Nombre: ${finalData.name}\n`;
                    confirmMsg += `Teléfono: ${phone}\n`;
                    if (assignedTable) {
                        confirmMsg += `Mesa: ${assignedTable.name}${assignedTable.zone ? ` (${assignedTable.zone})` : ''}\n`;
                    }
                    confirmMsg += demoMode
                        ? `\n${t('chatbot.runtime.demo_reservation_notice', 'This is a simulated reservation receipt. No reservation, customer record, or message was created.')}\n`
                        : `\n¡Te esperamos! ¿Deseas ver el menú?`;

                    addMessage('bot', confirmMsg, [
                        { label: 'Ver menú', value: 'ver menú' },
                        { label: 'Listo, gracias', value: 'gracias' },
                    ]);
                    setStep('welcome');
                } catch (e) {
                    console.error('Error creating reservation:', e);
                    addMessage('bot', 'Hubo un error al crear la reservación. Por favor contacta al restaurante directamente.');
                    setStep(
                        publicOrderContext || authenticatedOrderContext
                            ? 'reservation_phone'
                            : 'welcome'
                    );
                }
            } else {
                addMessage('bot', 'Ingresa un número de teléfono válido (mínimo 7 dígitos).');
            }
            return;
        }

        // Order status is authorized by an opaque per-order token. Phone
        // numbers are customer data, not credentials.
        if (step === 'order_tracking_phone' || step === 'order_tracking_token') {
            const trackingReference = parseTrackingReference(text);
            if (!trackingReference) {
                addMessage('bot', 'La referencia no es válida. Copia el valor completo pedido.token de tu confirmación.');
                return;
            }
            try {
                const trackedOrder = await fetchPublicOrderStatus(
                    trackingReference.orderId,
                    trackingReference.trackingToken
                );
                const statusMap: Record<string, string> = {
                    pending: 'Pendiente',
                    accepted: 'Aceptado',
                    preparing: 'Preparando',
                    ready: 'Listo',
                    completed: 'Completado',
                    rejected: 'Rechazado',
                    cancelled: 'Cancelado',
                };
                const items = trackedOrder.items
                    .map((item) => `• ${item.quantity}x ${item.name}`)
                    .join('\n');
                addMessage(
                    'bot',
                    `Pedido #${trackedOrder.id.slice(0, 8).toUpperCase()}\n\n` +
                    `**Estado:** ${statusMap[trackedOrder.status] || trackedOrder.status}\n` +
                    `**Productos:**\n${items}\n` +
                    `**Total:** ${formatMinorCurrency(
                        trackedOrder.totalMinor,
                        trackedOrder.currency,
                        currentLanguage
                    )}`
                );
            } catch (trackingError) {
                console.error('Order tracking failed:', trackingError);
                addMessage('bot', 'No encontramos un pedido con esa referencia. Revisa que la hayas copiado completa.');
            }
            setStep('welcome');
            return;
        }

        // ─── AGENT: Gratitude handling ───
        if (lower.includes('gracias') || lower.includes('thanks') || lower.includes('thank you') || lower.includes('merci') || lower.includes('obrigad') || lower.includes('감사') || lower.includes('谢谢') || lower.includes('谢')) {
            addMessage('bot', t('chatbot.runtime.with_pleasure') + ' ' + t('chatbot.runtime.what_next'), [
                { label: 'Ver menú', value: 'ver menú' },
                { label: 'Reservar mesa', value: 'quiero reservar' },
                { label: 'Estado de pedido', value: 'estado de mi pedido' },
            ]);
            setStep('welcome');
            return;
        }

        // 1. Show menu / welcome
        if (lower.includes('ver menu') || lower.includes('menú') || lower.includes('menu') || lower.includes('categorias') || lower.includes('categorías')) {
            const categories = Array.from(new Set(products.map(p => productCategory(p))));
            if (categories.length === 0) {
                addMessage('bot', 'Lo siento, aún no hay productos disponibles.');
                return;
            }
            // Reset selection state when starting new order
            setSelectedProducts([]);
            setCurrentProductIndex(0);
            setSelectedProduct(null);
            setSelectedCategory('');

            // Show popular/quick items if available
            const availableProducts = products.filter(p => p.available);

            // Get top 6 most popular or random products for quick add
            // Use product name directly so clicking them triggers direct order
            const quickItems = availableProducts.slice(0, 6).map(p => ({
                label: `${productName(p)} - ${price(p.price)}`,
                value: `${p.name}` // Just product name, will be handled in category step
            }));

            const categoryButtons = categories.map(c => ({ label: c, value: c }));

            // Enhanced menu presentation with enthusiasm
            let menuMessage = `¡Bienvenido! Hoy tenemos un menú delicioso para ti:\n\n**CATEGORÍAS:**\n${categories.map((c, i) => `${i + 1}. ${c}`).join('\n')}`;

            if (quickItems.length > 0) {
                const popularProducts = availableProducts.slice(0, 3);
                const popularList = popularProducts.map(p => `${productName(p)} - ${price(p.price)}`).join('\n');
                menuMessage += `\n\n**MÁS POPULARES:**\n${popularList}\n\nTip: Haz clic en cualquier opción para ordenar rápidamente.`;
            }

            addMessage('bot', menuMessage, quickItems.length > 0 ? [...quickItems, ...categoryButtons] : categoryButtons);
            setStep('category');
            return;
        }

        // 2️f Category selection
        if (step === 'category') {
            const categories = Array.from(new Set(products.map(p => productCategory(p))));

            // First, try to match a product directly (for button clicks or "quiero X" commands)
            const availableProducts = products.filter(p => p.available);
            const matchedProduct = availableProducts.find(p =>
                lower === p.name.toLowerCase() || // Exact match (from button clicks)
                lower.includes(p.name.toLowerCase()) // Partial match (from typing)
            );

            if (matchedProduct) {
                // Check if user is explicitly ordering (has order keywords) OR clicked a product button (exact match)
                const orderKeywords = ['quiero', 'dame', 'pido', 'ordeno', 'quería', 'quisiera', 'me das', 'me trae'];
                const hasOrderIntent = orderKeywords.some(keyword => lower.includes(keyword));
                const isExactMatch = lower === matchedProduct.name.toLowerCase();

                if (hasOrderIntent || isExactMatch) {
                    // Found a direct product match! Add it to cart
                    const existingItem = cart.find(c => c.productId === matchedProduct.id);
                    if (existingItem) {
                        setCart(prev => prev.map(c =>
                            c.productId === matchedProduct.id
                                ? { ...c, quantity: c.quantity + 1 }
                                : c
                        ));
                    } else {
                        setCart(prev => [...prev, {
                            productId: matchedProduct.id,
                            name: matchedProduct.name,
                            price: matchedProduct.price,
                            quantity: 1,
                            imageUrl: matchedProduct.imageUrl,
                        }]);
                    }

                    addMessage('bot', `Agregado al carrito:\n\n1x ${productName(matchedProduct)} - ${price(matchedProduct.price)}\n\nSubtotal: ${price(matchedProduct.price)}\n\n¿Qué deseas hacer?`, [
                        { label: 'Agregar más productos', value: 'ver menú' },
                        { label: 'Finalizar y pagar', value: 'continuar' },
                    ]);
                    setStep('confirm');
                    return;
                }
            }

            // Try to find category
            const category = categories.find(c => lower.includes(c.toLowerCase()));
            if (category) {
                setSelectedCategory(category);
                const items = products.filter(p => productCategory(p) === category && p.available);
                if (items.length === 0) {
                    addMessage('bot', `No hay productos disponibles en ${category}. Escribe "ver menú" para explorar otras categorías.`);
                    setStep('welcome');
                    return;
                }
                // Reset selected products for new category
                setSelectedProducts([]);
                setCurrentProductIndex(0);
                const itemButtons = items.map(p => ({
                    label: `${productName(p)} - ${price(p.price)}`,
                    value: p.name
                }));

                // Add "Ver menú" button to go back
                itemButtons.push({ label: '« Ver menú completo', value: 'ver menú' });

                // Enhanced category display with prices and recommendations
                let categoryMessage = `${category.toUpperCase()}\n\n`;
                categoryMessage += items.map((p, i) => {
                    const featured = i === 0 ? '' : '• ';
                    const description = productDescription(p);
                    return `${featured}**${productName(p)}** - ${price(p.price)}${description ? `\n  ${description.substring(0, 60)}${description.length > 60 ? '...' : ''}` : ''}`;
                }).join('\n\n');
                categoryMessage += `\n\n**Importante:** Haz clic en cada producto que desees ordenar. Puedes seleccionar uno o varios productos.`;

                addMessage('bot', categoryMessage, itemButtons);
                setStep('multiSelect');
            } else {
                // Not a category and not a direct product order
                addMessage('bot', 'No encontré esa categoría ni ese producto.\n\nPor favor:\n• Selecciona una categoría de las mostradas arriba, o\n• Escribe "ver menú" para empezar de nuevo');
            }
            return;
        }

        // 3️f Multi-select mode - allow selecting multiple products from same category
        if (step === 'multiSelect') {
            // Check if user wants to finish selecting from this category
            if (lower.includes('terminar') || lower.includes('finalizar') || lower.includes('listo') || lower.includes('continuar') || lower.includes('ya')) {
                if (selectedProducts.length === 0) {
                    addMessage('bot', 'No has seleccionado ningún producto todavía.\n\nPor favor haz clic en los productos que desees ordenar, o escribe "ver menú" para explorar otras categorías.');
                    return;
                }

                // Process all selected products and add to cart
                let totalAdded = 0;
                selectedProducts.forEach(({ product, quantity }) => {
                    if (quantity > 0) {
                        const existingItem = cart.find(item => item.productId === product.id);
                        if (existingItem) {
                            // Update quantity if product already in cart
                            setCart(prev => prev.map(item =>
                                item.productId === product.id
                                    ? { ...item, quantity: item.quantity + quantity }
                                    : item
                            ));
                        } else {
                            // Add new item to cart
                            setCart(prev => [...prev, {
                                productId: product.id,
                                name: product.name,
                                price: product.price,
                                quantity,
                                imageUrl: product.imageUrl,
                            }]);
                        }
                        totalAdded += product.price * quantity;
                    }
                });

                const addedItems = selectedProducts
                    .filter(({ quantity }) => quantity > 0)
                    .map(({ product, quantity }) => `${quantity}x ${productName(product)} - ${price(product.price * quantity)}`)
                    .join('\n');

                addMessage('bot', `Agregado al carrito:\n\n${addedItems}\n\nTotal agregado: ${price(totalAdded)}\n\n¿Qué deseas hacer ahora?`, [
                    { label: 'Ver más categorías', value: 'ver menú' },
                    { label: 'Finalizar pedido', value: 'continuar' },
                ]);
                setSelectedProducts([]);
                setStep('confirm');
                return;
            }

            const items = products.filter(p => productCategory(p) === selectedCategory && p.available);
            const product = items.find(p => lower.includes(p.name.toLowerCase()));

            if (product) {
                // Check if product is already selected
                const alreadySelected = selectedProducts.find(sp => sp.product.id === product.id);
                if (alreadySelected) {
                    addMessage('bot', `Ya tienes ${product.name} en tu selección.\n\n¿Deseas elegir otro producto?`);
                    return;
                }

                // Add product to selection list (quantity will be set next)
                const newSelection = [...selectedProducts, { product, quantity: 0 }];
                setSelectedProducts(newSelection);
                setCurrentProductIndex(newSelection.length - 1);

                // Enhanced product confirmation with clear call-to-action
                let confirmMessage = `${productName(product)} - ${price(product.price)}\n\n`;
                if (productDescription(product)) {
                    confirmMessage += `${productDescription(product)}\n\n`;
                }
                confirmMessage += `¿Cuántas unidades deseas?`;

                addMessage('bot', confirmMessage, [
                    { label: '1 unidad', value: '1' },
                    { label: '2 unidades', value: '2' },
                    { label: '3 unidades', value: '3' },
                    { label: '+ Más productos', value: 'agregar más' },
                    { label: 'Terminar', value: 'terminar' }
                ]);
                setStep('quantity');
            } else {
                addMessage('bot', `No encontré "${text}" en ${selectedCategory}.\n\nPor favor selecciona uno de los productos haciendo clic en los botones.`);
            }
            return;
        }

        // 3️f Item selection (legacy - kept for backward compatibility)
        if (step === 'item') {
            const items = products.filter(p => productCategory(p) === selectedCategory && p.available);
            const product = items.find(p => lower.includes(p.name.toLowerCase()));
            if (product) {
                setSelectedProduct(product);
                addMessage('bot', `Excelente elección: ${productName(product)}\n${productDescription(product) ? `${productDescription(product)}\n` : ''}Precio: ${price(product.price)}\n\n¿Cuántos deseas ordenar?`);
                setStep('quantity');
            } else {
                addMessage('bot', 'Producto no encontrado. Selecciona uno de los mostrados.');
            }
            return;
        }

        // 4️f Quantity selection
        if (step === 'quantity') {
            // Handle "agregar más" or similar to skip current product
            if (lower.includes('agregar más') || lower.includes('agregar mas') || lower.includes('más productos') || lower.includes('mas productos') || lower.includes('otro')) {
                // Set quantity to 1 for current product as default
                if (selectedProducts.length > 0 && currentProductIndex < selectedProducts.length) {
                    const updated = [...selectedProducts];
                    updated[currentProductIndex].quantity = 1;
                    setSelectedProducts(updated);
                }
                setStep('multiSelect');

                const items = products.filter(p => productCategory(p) === selectedCategory && p.available);
                const remainingItems = items.filter(p => !selectedProducts.some(sp => sp.product.id === p.id));

                if (remainingItems.length > 0) {
                    const itemButtons = remainingItems.map(p => ({
                        label: `${productName(p)} - ${price(p.price)}`,
                        value: p.name
                    }));
                    itemButtons.push({ label: 'Ya terminé', value: 'terminar' });

                    addMessage('bot', `Selecciona otro producto de ${selectedCategory}:`, itemButtons);
                } else {
                    addMessage('bot', `Ya seleccionaste todos los productos de ${selectedCategory}.\n\nEscribe "terminar" para agregar al carrito.`, [
{ label: 'Terminar', value: 'terminar' }
                    ]);
                }
                return;
            }

            const qty = parseInt(text);
            if (!isNaN(qty) && qty > 0) {
                // Check if we're in multi-select mode
                if (selectedProducts.length > 0 && currentProductIndex < selectedProducts.length) {
                    // Update quantity for the current product in multi-select mode
                    const updated = [...selectedProducts];
                    updated[currentProductIndex].quantity = qty;
                    setSelectedProducts(updated);

                    const currentProduct = updated[currentProductIndex].product;
                    const subtotal = currentProduct.price * qty;
                    const remainingProducts = products.filter(p =>
                        productCategory(p) === selectedCategory &&
                        p.available &&
                        !updated.some(sp => sp.product.id === p.id)
                    );

                    if (remainingProducts.length > 0) {
                        const remainingButtons = remainingProducts.slice(0, 5).map(p => ({
                            label: `${productName(p)} - ${price(p.price)}`,
                            value: p.name
                        }));

                        let quantityMessage = `**Confirmado:** ${qty}x ${productName(currentProduct)}\n**Subtotal:** ${price(subtotal)}\n\n`;

                        // Calculate current cart total if any
                        const currentTotal = updated.reduce((sum, sp) => sum + (sp.product.price * sp.quantity), 0);
                        if (updated.filter(sp => sp.quantity > 0).length > 1) {
                            quantityMessage += `**Total parcial:** ${price(currentTotal)}\n\n`;
                        }

                        quantityMessage += `¿Algo más de ${selectedCategory}? Tenemos:\n`;
                        quantityMessage += remainingProducts.slice(0, 3).map(p => `${productName(p)} - ${price(p.price)}`).join('\n');
                        quantityMessage += `\n\nO escribe "terminar" para continuar.`;

                        addMessage('bot', quantityMessage, remainingButtons);
                        setStep('multiSelect');
                    } else {
                        const currentTotal = updated.reduce((sum, sp) => sum + (sp.product.price * sp.quantity), 0);
                        addMessage('bot', `**Confirmado:** ${qty}x ${productName(currentProduct)} - ${price(subtotal)}\n\n**Total parcial:** ${price(currentTotal)}\n\nHas visto todos los productos. Escribe "terminar" para continuar.`);
                        setStep('multiSelect');
                    }
                } else if (selectedProduct) {
                    // Legacy single-select mode
                    setCart(prev => [...prev, { productId: selectedProduct.id, name: selectedProduct.name, price: selectedProduct.price, quantity: qty, imageUrl: selectedProduct.imageUrl }]);
                    const subtotal = selectedProduct.price * qty;
                    addMessage('bot', `Agregado: ${qty}x ${productName(selectedProduct)} (${price(subtotal)})\n\n¿Agregar más?`, [
                        { label: 'Sí, agregar más', value: 'sí' },
                        { label: 'No, continuar', value: 'no' },
                    ]);
                    setStep('confirm');
                } else {
                    addMessage('bot', 'Error: No hay producto seleccionado. Escribe "ver menú" para comenzar de nuevo.');
                }
            } else {
                addMessage('bot', 'Ingresa una cantidad válida (número > 0).');
            }
            return;
        }

        // 5️f Confirm more items
        if (step === 'confirm') {
            if (lower === 'si' || lower === 'sí' || /\bmas\b/.test(lower) || lower.includes('más') || /\bagregar\b/.test(lower) || lower.includes('ver menu') || lower.includes('ver menú') || lower === 'menu' || lower === 'menú') {
                setSelectedProducts([]);
                setCurrentProductIndex(0);
                setStep('category');
                processInput('ver menu');
            } else if (lower.includes('no') || lower.includes('continuar') || lower.includes('pago') || lower.includes('finalizar') || lower.includes('listo')) {
                if (cart.length === 0) {
                    addMessage('bot', t('chatbot.runtime.empty_cart'));
                    setStep('welcome');
                } else {
                    showOrderSummary();
                }
            } else {
                addMessage('bot', t('chatbot.runtime.fallback_misunderstood'));
            }
            return;
        }

        // 6️f Order type selection (if enabled in config)
        if (step === 'orderType') {
            const map: Record<string, 'dine-in' | 'delivery' | 'pickup'> = {
                'comer aqui': 'dine-in',
                'comer aquí': 'dine-in',
                'aqui': 'dine-in',
                'aquí': 'dine-in',
                'local': 'dine-in',
                'domicilio': 'delivery',
                'delivery': 'delivery',
                'entrega': 'delivery',
                'llevar': 'pickup',
                'recoger': 'pickup',
                'pickup': 'pickup',
            };
            const selected = Object.entries(map).find(([k]) => lower.includes(k))?.[1];
            if (selected) {
                setOrderType(selected);
                // Ask for customer name next
                addMessage('bot', 'Para completar tu pedido, necesito algunos datos.\n\n¿Cuál es tu nombre?');
                setStep('customerName');
            } else {
                addMessage('bot', 'Selecciona una opción válida de las mostradas.');
            }
            return;
        }

        // 6.1️f Collect customer name
        if (step === 'customerName') {
            const name = text.trim();
            if (name.length >= 2) {
                setCustomerName(name);
                addMessage('bot', `Gracias, ${name}!\n\n¿Cuál es tu número de teléfono?`);
                setStep('customerPhone');
            } else {
                addMessage('bot', 'Por favor ingresa un nombre válido (mínimo 2 caracteres).');
            }
            return;
        }

        // 6.2️f Collect customer phone
        if (step === 'customerPhone') {
            const phone = text.trim().replace(/\s+/g, '');
            // Basic phone validation (at least 7 digits)
            if (phone.length >= 7 && /\d{7,}/.test(phone)) {
                setCustomerPhone(phone);

                // If delivery, ask for address
                if (orderType === 'delivery') {
                    addMessage('bot', `¡Perfecto!\n\n¿Cuál es tu dirección de entrega?\n\nPor favor incluye:\n• Calle y número\n• Colonia/Barrio\n• Referencias adicionales`);
                    setStep('deliveryAddress');
                } else {
                    // Skip address for non-delivery orders
                    showPaymentOptions();
                }
            } else {
                addMessage('bot', 'Por favor ingresa un número de teléfono válido (mínimo 7 dígitos).');
            }
            return;
        }

        // 6.3️f Collect delivery address (only for delivery orders)
        if (step === 'deliveryAddress') {
            const address = text.trim();
            if (address.length >= 10) {
                setDeliveryAddress(address);
                addMessage('bot', `Dirección registrada:\n${address}\n\n¡Excelente! Ahora selecciona tu método de pago.`);
                showPaymentOptions();
            } else {
                addMessage('bot', 'Por favor ingresa una dirección completa (mínimo 10 caracteres).\nIncluye calle, número, colonia y referencias.');
            }
            return;
        }

        // 7️f Payment method selection
        if (step === 'payment') {
            let paymentMethod: 'cash' | 'paypal' | 'mercado_pago' | null = null;

            if (lower.includes('efectivo') || lower.includes('cash')) {
                paymentMethod = 'cash';
            } else if (lower.includes('paypal')) {
                paymentMethod = 'paypal';
            } else if (lower.includes('mercado') || lower.includes('mercadopago')) {
                paymentMethod = 'mercado_pago';
            }

            if (paymentMethod) {
                await completeOrder(paymentMethod, customerName, customerPhone, deliveryAddress);
            } else {
                addMessage('bot', 'Por favor selecciona un método de pago válido de los mostrados.');
            }
            return;
        }

        // Check for common navigation commands that work at any step
        if (lower.includes('carrito') || lower.includes('ver pedido') || lower.includes('mi pedido')) {
            if (cart.length === 0) {
                addMessage('bot', t('chatbot.runtime.empty_cart'));
                setStep('welcome');
            } else {
                const total = cart.reduce((sum, i) => sum + i.price * i.quantity, 0);
                const summary = cart.map((i, idx) => `${idx + 1}. ${i.quantity}x ${i.name} - ${price(i.price * i.quantity)}`).join('\n');
                addMessage('bot', `**Tu carrito actual:**\n\n${summary}\n\n**Total:** ${price(total)}\n\n¿Qué deseas hacer?`, [
                    { label: 'Agregar más', value: 'ver menú' },
                    { label: 'Finalizar pedido', value: 'continuar' },
                    { label: 'Vaciar carrito', value: 'vaciar' },
                ]);
                setStep('confirm');
            }
            return;
        }

        if (lower.includes('vaciar') || lower.includes('limpiar carrito') || lower.includes('borrar pedido')) {
            setCart([]);
            addMessage('bot', t('chatbot.runtime.cart_cleared'), [
                { label: 'Sí, ver menú', value: 'ver menú' },
            ]);
            setStep('welcome');
            return;
        }

        if (lower.includes('ayuda') || lower.includes('help') || lower.includes('como funciona') || lower.includes('cómo funciona') || lower.includes('aide') || lower.includes('ajuda') || lower.includes('도움') || lower.includes('帮助')) {
            addMessage('bot', t('chatbot.runtime.how_to_order'), [
                { label: t('chatbot.conversation_starters.view_menu'), value: 'ver menú' },
            ]);
            return;
        }

        // Fallback - Try AI response generation if enabled
        if (useAI) {
            try {
                // Get more conversation history for better context
                const conversationHistory: Array<{ role: 'user' | 'bot'; content: string }> = messages.slice(-8).map(m => ({
                    role: (m.sender === 'user' ? 'user' : 'bot') as 'user' | 'bot',
                    content: m.text
                }));

                // Add current conversation context
                if (conversationContext) {
                    conversationHistory.unshift({
                        role: 'bot',
                        content: `Context: ${conversationContext.slice(-200)}`
                    });
                }

                const aiResponse = await generateChatbotResponse(text, conversationHistory, {
                    catalogSlug,
                    demoSession: demoAiSession || undefined,
                    cart: cart.map(c => ({
                        productId: c.productId,
                        name: c.name,
                        quantity: c.quantity,
                    })),
                    language: currentLanguage,
                });

                addMessage('bot', aiResponse);
                return;
            } catch (error) {
                console.error('AI response error:', error);
            }
        }

        // Fallback with helpful options
        addMessage('bot', t('chatbot.runtime.fallback_misunderstood'), [
            { label: t('chatbot.conversation_starters.view_menu'), value: 'ver menú' },
            { label: 'Ver carrito', value: 'carrito' },
            { label: 'Ayuda', value: 'ayuda' },
        ]);
        setStep('welcome');
    };

    useEffect(() => {
        processInputRef.current = processInput;
    });

    const showOrderSummary = async () => {
        if (onCheckoutRequested) {
            onCheckoutRequested(cart);
            setCart([]);
            setStep('welcome');
            return;
        }
        const total = cart.reduce((sum, i) => sum + i.price * i.quantity, 0);
        const summary = cart.map((i, idx) => {
            const subtotal = i.price * i.quantity;
            return `${idx + 1}. ${i.quantity}x ${i.name}\n   ${price(i.price)} c/u = ${price(subtotal)}`;
        }).join('\n\n');

        const restaurantName = config?.restaurantName ? ` en ${config.restaurantName}` : '';
        const itemCount = cart.reduce((sum, i) => sum + i.quantity, 0);

        let summaryMessage = `**RESUMEN DE TU PEDIDO**${restaurantName}\n\n`;
        summaryMessage += `${summary}\n\n`;
        summaryMessage += `...................\n`;
        summaryMessage += `**${itemCount} item${itemCount > 1 ? 's' : ''} en total**\n`;
        summaryMessage += `**TOTAL: ${price(total)}**\n`;
        summaryMessage += `...................\n\n`;
        summaryMessage += `¿Cómo deseas recibir tu pedido?`;

        addMessage('bot', summaryMessage);

        const buttons: Array<{ label: string; value: string }> = [];
        if (config?.orderTypes.dineIn) buttons.push({ label: 'Comer aquí', value: 'comer aquí' });
        if (config?.orderTypes.delivery) buttons.push({ label: 'Domicilio', value: 'domicilio' });
        if (config?.orderTypes.pickup) buttons.push({ label: 'Llevar', value: 'llevar' });
        if (buttons.length) addMessage('bot', 'Selecciona tu opción:', buttons);
        setStep('orderType');

        // Add a final upsell opportunity if cart is small
        if (total < 20 && categories.some(c => c.toLowerCase().includes('bebida') || c.toLowerCase().includes('drink') || c.toLowerCase().includes('postre') || c.toLowerCase().includes('dessert'))) {
            scheduleTimeout(() => {
                addMessage('bot', '**Tip:** ¿Olvidaste algo? Muchos clientes disfrutan agregar una bebida o postre. ¡Pregúntame si quieres ver las opciones!');
            }, 2000);
        }
    };

    const showPaymentOptions = () => {
        const buttons: Array<{ label: string; value: string }> = [];
        if (config?.paymentMethods.cash) buttons.push({ label: 'Efectivo', value: 'efectivo' });
        if (config?.paymentMethods.paypal.enabled) buttons.push({ label: 'PayPal', value: 'paypal' });
        if (config?.paymentMethods.mercadoPago.enabled) buttons.push({ label: 'Mercado Pago', value: 'mercado' });
        addMessage('bot', '¿Cómo deseas pagar?', buttons);
        setStep('payment');
    };

    const completeOrder = async (
        payment: 'cash' | 'paypal' | 'mercado_pago',
        customerName: string,
        customerPhone: string,
        deliveryAddress: string
    ) => {
        if (cart.length === 0) {
            addMessage('bot', 'Tu carrito está vacío. Agrega productos antes de finalizar.');
            setStep('welcome');
            return;
        }

        const total = cart.reduce((sum, i) => sum + i.price * i.quantity, 0);
        const fulfillmentType: CreateOrderCommand['fulfillment']['type'] =
            orderType === 'dine-in' ? 'dine_in' : orderType || 'pickup';
        const paymentDetails: NonNullable<CreateOrderCommand['payment']> = {
            method: payment === 'cash' ? 'cash' : 'payment_link',
            handoffProvider: payment === 'mercado_pago'
                ? 'mercado_pago'
                : payment === 'paypal'
                    ? 'paypal'
                    : undefined,
        };
        const canonicalOrderDetails = {
            locale: currentLanguage,
            items: cart.map((item) => ({
                productId: item.productId,
                quantity: item.quantity,
            })),
            customer: {
                name: customerName || 'Customer',
                phone: customerPhone || '',
                marketingConsent: false,
            },
            fulfillment: {
                type: fulfillmentType,
                address: orderType === 'delivery' ? deliveryAddress : '',
            },
            payment: paymentDetails,
        };

        try {
            let orderDocumentId = '';
            let trackingReference: string | null = null;
            let externalPaymentLink: string | null = null;
            let confirmedTotal = total;
            let confirmedTotalMinor: number | null = null;
            let confirmedCurrency = currencyCode;

            const canonicalContext =
                publicOrderContext || authenticatedOrderContext;
            if (canonicalContext) {
                const orderSignature = JSON.stringify({
                    mode: publicOrderContext ? 'public' : 'authenticated',
                    context: canonicalContext,
                    order: canonicalOrderDetails,
                });
                if (orderAttemptRef.current?.signature !== orderSignature) {
                    orderAttemptRef.current = {
                        signature: orderSignature,
                        key: `${publicOrderContext ? 'web' : 'dashboard'}-${crypto.randomUUID()}`,
                    };
                }
                const idempotencyKey = orderAttemptRef.current.key;

                if (publicOrderContext) {
                    const receipt = await createPublicOrder(
                        publicOrderContext,
                        canonicalOrderDetails,
                        idempotencyKey
                    );
                    orderDocumentId = receipt.orderId;
                    trackingReference = makeTrackingReference(
                        receipt.orderId,
                        receipt.trackingToken
                    );
                    externalPaymentLink = receipt.paymentLink;
                    confirmedTotalMinor = receipt.order.totalMinor;
                    confirmedCurrency = receipt.order.currency;
                    confirmedTotal = minorToMajor(
                        confirmedTotalMinor,
                        confirmedCurrency
                    );
                } else if (authenticatedOrderContext) {
                    const receipt = await createDashboardOrder({
                        ...authenticatedOrderContext,
                        ...canonicalOrderDetails,
                        idempotencyKey,
                    }, idempotencyKey);
                    orderDocumentId = receipt.orderId;
                    confirmedTotalMinor = receipt.order.totalMinor;
                    confirmedCurrency = receipt.order.currency;
                    confirmedTotal = minorToMajor(
                        confirmedTotalMinor,
                        confirmedCurrency
                    );
                }
            } else if (demoMode) {
                orderDocumentId = 'SANDBOX';
            } else {
                throw new Error(
                    'Select a configured organization and location before creating an order.'
                );
            }

            const restaurantName = config?.restaurantName || 'nuestro restaurante';
            const orderId = orderDocumentId.slice(0, 8).toUpperCase();

            // Build detailed confirmation message
            const itemsList = cart.map((i, idx) =>
                `${idx + 1}. ${i.quantity}x ${i.name} - ${price(i.price * i.quantity)}`
            ).join('\n');

            const orderTypeText = orderType === 'dine-in' ? 'Comer aqu\u00ed' : orderType === 'delivery' ? 'Domicilio' : 'Para llevar';
            const paymentText = payment === 'cash' ? 'Efectivo' : payment === 'paypal' ? 'PayPal' : 'Mercado Pago';

            let confirmationMessage = demoMode
                ? `**${t('chatbot.runtime.demo_receipt_title', 'Demo only — nothing was sent to a restaurant.')}**\n\n`
                : `**PEDIDO REGISTRADO**\n\n`;
            confirmationMessage += `---\n`;
            confirmationMessage += `**ID:** #${orderId}\n`;
            confirmationMessage += `**Cliente:** ${customerName}\n`;
            confirmationMessage += `**Teléfono:** ${customerPhone}\n`;
            if (orderType === 'delivery' && deliveryAddress) {
                confirmationMessage += `**Dirección:** ${deliveryAddress}\n`;
            }
            confirmationMessage += `**Tipo:** ${orderTypeText}\n`;
            confirmationMessage += `**Pago:** ${paymentText}\n`;
            confirmationMessage += `---\n\n`;
            confirmationMessage += `**TU PEDIDO:**\n${itemsList}\n\n`;
            confirmationMessage += `**TOTAL: ${
                confirmedTotalMinor === null
                    ? price(confirmedTotal)
                    : formatMinorCurrency(
                        confirmedTotalMinor,
                        confirmedCurrency,
                        currentLanguage
                    )
            }**\n`;
            if (trackingReference) {
                confirmationMessage += `**Referencia privada:** \`${trackingReference}\`\n`;
                confirmationMessage += `Guarda esta referencia para consultar el estado. No la compartas públicamente.\n`;
            }
            if (externalPaymentLink) {
                confirmationMessage += `\nOrden capturada. El pago se completa en el sitio externo y todavía no está confirmado.\n`;
            }
            confirmationMessage += `\n`;
            if (demoMode) {
                confirmationMessage += `${t('chatbot.runtime.demo_order_notice', 'This is a simulated receipt. No order, customer record, payment, or external message was created.')}\n\n`;
            }
            confirmationMessage += `---`;

            addMessage(
                'bot',
                confirmationMessage,
                externalPaymentLink
                    ? [{ label: 'Abrir enlace de pago externo', value: externalPaymentLink }]
                    : undefined
            );

            // WhatsApp confirmation message
            scheduleTimeout(() => {
                if (demoMode) return;
                if (publicOrderContext && !config?.whatsappEnabled) return;
                let whatsappMessage = `**IMPORTANTE - CONFIRMA TU PEDIDO POR WHATSAPP**\n\n`;
                whatsappMessage += `Para que tu pedido sea procesado, debes confirmarlo vía WhatsApp.\n\n`;

                if (config?.whatsappEnabled && config?.whatsappNumber) {
                    const whatsappPhone = config.whatsappNumber.replace(/\D/g, '');
                    const orderDetails = `
*PEDIDO #${orderId}*
${restaurantName}

*Cliente:* ${customerName}
*Tel\u00e9fono:* ${customerPhone}
${orderType === 'delivery' && deliveryAddress ? `*Direcci\u00f3n:* ${deliveryAddress}\n` : ''}
*Tipo:* ${orderType === 'dine-in' ? 'Comer aqu\u00ed' : orderType === 'delivery' ? 'Domicilio' : 'Para llevar'}
*Pago:* ${payment === 'cash' ? 'Efectivo' : payment === 'paypal' ? 'PayPal' : 'Mercado Pago'}

*PRODUCTOS:*
${cart.map(i => `- ${i.quantity}x ${i.name} - ${price(i.price * i.quantity)}`).join('\n')}

*TOTAL: ${price(total)}*

Confirmo mi pedido!
`.trim();

                    const whatsappUrl = `https://wa.me/${whatsappPhone}?text=${encodeURIComponent(orderDetails)}`;

                    whatsappMessage += `Haz clic en el botón de abajo para enviar tu pedido:`;

                    addMessage('bot', whatsappMessage, [
                        { label: 'Enviar Pedido por WhatsApp', value: whatsappUrl }
                    ]);
                } else {
                    whatsappMessage += `Por favor contacta al restaurante para confirmar tu pedido.`;
                    if (config?.restaurantPhone) {
                        whatsappMessage += `\n\nTel\u00e9fono: ${config.restaurantPhone}`;
                    }
                    addMessage('bot', whatsappMessage);
                }
            }, 1500);

            // Thank you message
            scheduleTimeout(() => {
                addMessage(
                    'bot',
                    demoMode
                        ? t('chatbot.runtime.demo_thanks', 'Sandbox complete. Your draft is still in this browser and nothing was submitted.')
                        : t('commerce.recorded_notice', 'Your order is recorded. The business will confirm availability and preparation.')
                );
            }, 3000);

            // Reset cart and state
            setCart([]);
            setCustomerName('');
            setCustomerPhone('');
            setDeliveryAddress('');
            setOrderType(null);
            setSelectedProduct(null);
            orderAttemptRef.current = null;

            setStep('complete');
            scheduleTimeout(() => {
                addMessage('bot', '¿Deseas hacer otro pedido?', [
                    { label: 'Sí, nuevo pedido', value: 'ver menú' },
                ]);
                setStep('welcome');
            }, 4000);
        } catch (e) {
            const errorMessage = e instanceof Error ? e.message : String(e);
            console.error('Error saving order:', e);
            if (errorMessage.includes('permission-denied') || errorMessage.includes('Missing or insufficient permissions')) {
                addMessage('bot', 'No se pudo guardar el pedido por restricciones de acceso. Contacta al restaurante.');
            } else if (errorMessage.includes('network') || errorMessage.includes('unavailable') || errorMessage.includes('timeout')) {
                addMessage('bot', 'Error de conexión. Verifica tu internet e intenta de nuevo.');
            } else {
                addMessage('bot', 'Error al procesar el pedido. Por favor intenta de nuevo o contacta al restaurante directamente.');
            }
            if (config?.restaurantPhone) {
                addMessage('bot', `Teléfono: ${config.restaurantPhone}`);
            }
        }
    };


    // Trigger cart animation when items change
    useEffect(() => {
        if (cart.length > 0) {
            const startTimer = window.setTimeout(() => setCartAnimation(true), 0);
            scheduleTimeout(() => setCartAnimation(false), 600);
            return () => window.clearTimeout(startTimer);
        }
    }, [cart.length, scheduleTimeout]);

    const updateCartQuantity = (productId: string, delta: number) => {
        setCart(prev => prev.map(item => {
            if (item.productId === productId) {
                const newQty = Math.max(0, item.quantity + delta);
                return newQty === 0 ? null : { ...item, quantity: newQty };
            }
            return item;
        }).filter(Boolean) as OrderItem[]);
    };

    const removeFromCart = (productId: string) => {
        setCart(prev => prev.filter(item => item.productId !== productId));
    };

    return (
        <div ref={chatbotContainerRef} style={{
            display: 'flex',
            flexDirection: isMobile ? 'column' : 'row',
            direction: languageMeta.dir,
            height: '100%',
            minHeight: isMobile ? '100%' : (config?.kioskModeEnabled ?? true) ? '720px' : '600px',
            maxHeight: isMobile ? '100%' : '100%',
            background: 'var(--bg-primary)',
            borderRadius: isMobile ? '0' : '1.5rem',
            border: isMobile ? 'none' : '1px solid var(--border-color)',
            overflow: 'hidden',
            boxShadow: isMobile ? 'none' : '0 24px 80px rgba(15, 23, 42, 0.18)',
            position: 'relative',
            width: isMobile ? '100%' : 'auto',
            // iOS safe area support
            paddingTop: isMobile ? 'env(safe-area-inset-top, 0)' : undefined,
            paddingBottom: isMobile ? 'env(safe-area-inset-bottom, 0)' : undefined,
        }}>
            {/* Chat Area */}
            <div style={{
                flex: isMobile ? '1' : '1 1 65%',
                display: 'flex',
                flexDirection: 'column',
                minWidth: 0,
                position: 'relative',
            }}>
                <ChatHeader
                    config={config}
                    isMobile={isMobile}
                    supportedLanguages={supportedLanguages}
                    currentLanguage={currentLanguage}
                    translationLanguage={translationLanguage}
                    onLanguageChange={handleLanguageChange}
                />

                {/* Messages */}
                <div
                    className="chatbot-messages"
                    style={{
                        flex: 1,
                        padding: isMobile ? 'clamp(0.875rem, 3vw, 1rem)' : 'clamp(1.25rem, 3vw, 1.75rem)',
                        overflowY: 'auto',
                        overflowX: 'hidden',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: isMobile ? 'clamp(0.625rem, 2vw, 0.875rem)' : 'clamp(0.875rem, 2vw, 1.125rem)',
                        background: 'var(--bg-primary)',
                        minHeight: 0,
                        scrollBehavior: 'smooth',
                        scrollbarWidth: 'thin',
                        scrollbarColor: `${config?.primaryColor || '#f97316'}50 var(--bg-tertiary)`,
                        WebkitOverflowScrolling: 'touch',
                        // Prevent horizontal scroll on mobile
                        overscrollBehavior: 'contain',
                        // Better scrolling on iOS
                        WebkitTransform: 'translateZ(0)',
                    } as React.CSSProperties & { scrollbarWidth?: string; scrollbarColor?: string; WebkitOverflowScrolling?: string; overscrollBehavior?: string; WebkitTransform?: string }}
                >
                    <style>{`
                    /* Ensure SVG icons are always visible */
                    button svg, a svg {
                        display: block;
                        flex-shrink: 0;
                        pointer-events: none;
                    }
                    
                    button svg path,
                    button svg rect,
                    button svg circle,
                    button svg line {
                        stroke: currentColor;
                        fill: none;
                    }
                    
                    .chatbot-messages::-webkit-scrollbar {
                        width: 8px;
                    }
                    .chatbot-messages::-webkit-scrollbar-track {
                        background: var(--bg-tertiary);
                        border-radius: 4px;
                    }
                    .chatbot-messages::-webkit-scrollbar-thumb {
                        background: ${config?.primaryColor || '#f97316'}60;
                        border-radius: 4px;
                        border: 2px solid var(--bg-tertiary);
                    }
                    .chatbot-messages::-webkit-scrollbar-thumb:hover {
                        background: ${config?.primaryColor || '#f97316'}80;
                    }
                    @keyframes slideInRight {
                        from {
                            opacity: 0;
                            transform: translateX(10px);
                        }
                        to {
                            opacity: 1;
                            transform: translateX(0);
                        }
                    }
                    @keyframes slideInLeft {
                        from {
                            opacity: 0;
                            transform: translateX(-10px);
                        }
                        to {
                            opacity: 1;
                            transform: translateX(0);
                        }
                    }
                    @keyframes pulse {
                        0%, 100% {
                            opacity: 1;
                            transform: scale(1);
                        }
                        50% {
                            opacity: 0.8;
                            transform: scale(1.05);
                        }
                    }
                `}</style>
                    <AnimatePresence mode="popLayout">
                        {messages.map((msg, index) => {
                            // Check if message contains product with image
                            const productWithImage = msg.sender === 'bot' ? products.find(p =>
                                msg.text.includes(p.name) && p.imageUrl
                            ) : null;

                            return (
                                <motion.div
                                    key={msg.id}
                                    initial={{
                                        opacity: 0,
                                        y: 20,
                                        x: msg.sender === 'user' ? 30 : -30,
                                        scale: 0.95
                                    }}
                                    animate={{
                                        opacity: 1,
                                        y: 0,
                                        x: 0,
                                        scale: 1
                                    }}
                                    exit={{ opacity: 0, scale: 0.9 }}
                                    transition={{
                                        type: 'spring',
                                        damping: 25,
                                        stiffness: 300,
                                        delay: index * 0.02
                                    }}
                                    layout
                                    style={{
                                        alignSelf: msg.sender === 'user' ? 'flex-end' : 'flex-start',
                                        maxWidth: isMobile ? 'min(90%, 100%)' : 'min(85%, 500px)',
                                        width: 'fit-content',
                                        minWidth: 0, // Allow shrinking
                                    }}>
                                    {/* Product Image if available */}
                                    {productWithImage && productWithImage.imageUrl && (
                                        <motion.div
                                            initial={{ opacity: 0, scale: 0.9 }}
                                            animate={{ opacity: 1, scale: 1 }}
                                            transition={{ delay: 0.2 }}
                                            style={{
                                                marginBottom: '0.5rem',
                                                borderRadius: '0.75rem',
                                                overflow: 'hidden',
                                                boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                                                width: '100%',
                                                maxWidth: '300px',
                                                aspectRatio: '3 / 2',
                                                background: 'var(--bg-tertiary)',
                                            }}>
                                            <motion.img
                                                whileHover={{ scale: 1.05 }}
                                                transition={{ duration: 0.3 }}
                                                src={productWithImage.imageUrl}
                                                alt={productWithImage.name}
                                                width={300}
                                                height={200}
                                                style={{
                                                    width: '100%',
                                                    height: '100%',
                                                    objectFit: 'cover',
                                                    display: 'block',
                                                }}
                                                onError={(e) => {
                                                    e.currentTarget.style.display = 'none';
                                                }}
                                                loading="lazy"
                                                decoding="async"
                                            />
                                        </motion.div>
                                    )}

                                    <motion.div
                                        whileHover={{ y: -2, scale: 1.01 }}
                                        transition={{ duration: 0.2 }}
                                        className={`relative max-w-[85%] sm:max-w-md w-fit break-words whitespace-pre-wrap ${msg.sender === 'user' ? 'text-white shadow-md' : 'text-slate-800 dark:text-slate-100 shadow-sm border border-slate-200/60 dark:border-white/10'} backdrop-blur-md`}
                                        style={{
                                            background: msg.sender === 'user' ? (config?.primaryColor ? `linear-gradient(135deg, ${config.primaryColor} 0%, ${config.primaryColor}dd 100%)` : 'linear-gradient(135deg, #f97316 0%, #ea580c 100%)') : (config?.primaryColor ? `linear-gradient(135deg, ${config.primaryColor}10 0%, ${config.primaryColor}05 100%)` : 'var(--bg-secondary)'),
                                            padding: isMobile ? '0.75rem 1rem' : '0.875rem 1.125rem',
                                            borderRadius: '1.25rem',
                                            borderBottomLeftRadius: msg.sender === 'bot' ? '0.25rem' : '1.25rem',
                                            borderBottomRightRadius: msg.sender === 'user' ? '0.25rem' : '1.25rem',
                                            fontSize: isMobile ? '0.9375rem' : '1rem',
                                            lineHeight: 1.5,
                                        }}>
                                        {msg.text}
                                    </motion.div>
                                    {msg.buttons && msg.buttons.length > 0 && (
                                        <motion.div
                                            initial={{ opacity: 0, y: 10 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            transition={{ delay: 0.3 }}
                                            style={{
                                                display: 'flex',
                                                flexWrap: 'wrap',
                                                gap: isMobile ? '0.5rem' : 'clamp(0.5rem, 1vw, 0.625rem)',
                                                marginTop: isMobile ? '0.75rem' : 'clamp(0.625rem, 1.5vw, 0.875rem)',
                                                width: '100%',
                                                justifyContent: isMobile ? 'flex-start' : 'flex-start',
                                            }}>
                                            {msg.buttons.map((btn, idx) => (
                                                <motion.button
                                                    type="button"
                                                    key={idx}
                                                    initial={{ opacity: 0, scale: 0.9 }}
                                                    animate={{ opacity: 1, scale: 1 }}
                                                    transition={{ delay: idx * 0.05 }}
                                                    whileHover={{
                                                        scale: 1.05,
                                                        y: -3,
                                                        boxShadow: '0 8px 16px rgba(0,0,0,0.15)'
                                                    }}
                                                    whileTap={{ scale: 0.95 }}
                                                    onClick={() => {
                                                        if (btn.value.startsWith('http')) window.open(btn.value, '_blank');
                                                        else handleButtonClick(btn.value, btn.label);
                                                    }}
                                                    className="transition-all duration-300 w-fit shrink-0 relative overflow-hidden backdrop-blur-sm shadow-sm hover:shadow-md"
                                                    style={{
                                                        minHeight: '44px',
                                                        padding: isMobile ? '0.625rem 1rem' : '0.625rem 1.125rem',
                                                        background: 'var(--bg-primary)',
                                                        border: `1.5px solid ${config?.primaryColor || '#f97316'}30`,
                                                        color: config?.primaryColor || '#f97316',
                                                        borderRadius: '2rem',
                                                        fontSize: isMobile ? '0.875rem' : '0.9375rem',
                                                        fontWeight: 500,
                                                        lineHeight: 1.3,
                                                    }}
                                                    onMouseEnter={e => {
                                                        e.currentTarget.style.background = config?.primaryColor || '#f97316';
                                                        e.currentTarget.style.color = 'white';
                                                    }}
                                                    onMouseLeave={e => {
                                                        e.currentTarget.style.background = 'var(--bg-primary)';
                                                        e.currentTarget.style.color = config?.primaryColor || '#f97316';
                                                    }}
                                                >
                                                    {btn.label}
                                                </motion.button>
                                            ))}
                                        </motion.div>
                                    )}
                                </motion.div>
                            );
                        })}
                    </AnimatePresence>
                    <AnimatePresence>
                        {isTyping && (
                            <motion.div
                                initial={{ opacity: 0, y: 20, scale: 0.9 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, scale: 0.9 }}
                                transition={{ type: 'spring', damping: 25, stiffness: 300 }}
                                style={{ alignSelf: 'flex-start', maxWidth: '85%' }}
                            >
                                <div className="bg-white/80 dark:bg-slate-800/80 backdrop-blur-md shadow-sm border border-slate-200/60 dark:border-white/10 flex items-center gap-2" style={{ padding: '0.875rem 1rem', borderRadius: '1.25rem', borderBottomLeftRadius: '0.25rem' }}>
                                    <motion.div
                                        animate={{ rotate: 360 }}
                                        transition={{ duration: 1.5, repeat: Infinity, ease: 'linear' }}
                                    >
                                        <Loader2
                                            size={20}
                                            strokeWidth={2.5}
                                            style={{
                                                color: config?.primaryColor || 'var(--orange-500)',
                                                flexShrink: 0
                                            }}
                                        />
                                    </motion.div>
                                    <span style={{ fontSize: '0.9375rem', color: 'var(--text-secondary)', fontWeight: 500 }}>Escribiendo...</span>
                                </div>
                            </motion.div>
                        )}
                    </AnimatePresence>
                    <div ref={messagesEndRef} />
                </div>

                {/* Restaurant Info Footer */}
                {(config?.restaurantAddress || config?.restaurantPhone || config?.restaurantWebsite) && (
                    <div style={{
                        padding: isMobile
                            ? 'clamp(0.625rem, 3vw, 0.75rem) clamp(0.875rem, 4vw, 1rem)'
                            : 'clamp(0.5rem, 1.5vw, 0.75rem) clamp(1rem, 2.5vw, 1.5rem)',
                        background: 'var(--bg-secondary)',
                        borderTop: '1px solid var(--border-color)',
                        fontSize: isMobile ? 'clamp(0.6875rem, 3vw, 0.75rem)' : 'clamp(0.625rem, 1.5vw, 0.75rem)',
                        color: 'var(--text-secondary)',
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: isMobile ? 'clamp(0.5rem, 2vw, 0.625rem)' : 'clamp(0.5rem, 1.5vw, 0.75rem)',
                        alignItems: 'center',
                        justifyContent: isMobile ? 'flex-start' : 'center',
                        flexShrink: 0,
                        lineHeight: 1.5,
                    }}>
                        {config.restaurantAddress && (
                            <span style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: isMobile ? '0.375rem' : '0.5rem',
                                minHeight: isMobile ? '44px' : 'auto',
                            }}>
                                <MapPin size={isMobile ? 14 : 16} strokeWidth={2} style={{ color: 'var(--accent-color)', flexShrink: 0 }} />
                                <span style={{ wordBreak: 'break-word' }}>{config.restaurantAddress}</span>
                            </span>
                        )}
                        {config.restaurantPhone && (
                            <a
                                href={`tel:${config.restaurantPhone}`}
                                style={{
                                    color: 'var(--accent-color)',
                                    textDecoration: 'none',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: isMobile ? '0.375rem' : '0.5rem',
                                    minHeight: isMobile ? '44px' : 'auto',
                                    padding: isMobile ? '0.25rem 0' : '0',
                                }}
                            >
                                <Phone size={isMobile ? 14 : 16} strokeWidth={2} style={{ flexShrink: 0 }} />
                                <span>{config.restaurantPhone}</span>
                            </a>
                        )}
                        {config.restaurantWebsite && (
                            <a
                                href={config.restaurantWebsite}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                    color: 'var(--accent-color)',
                                    textDecoration: 'none',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: isMobile ? '0.375rem' : '0.5rem',
                                    minHeight: isMobile ? '44px' : 'auto',
                                    padding: isMobile ? '0.25rem 0' : '0',
                                }}
                            >
                                <Globe size={isMobile ? 14 : 16} strokeWidth={2} style={{ flexShrink: 0 }} />
                                <span>Visitar sitio web</span>
                            </a>
                        )}
                    </div>
                )}

                <ChatInput
                    input={input}
                    setInput={setInput}
                    handleSend={handleSend}
                    toggleVoiceRecognition={toggleVoiceRecognition}
                    isListening={isListening}
                    hasVoiceSupport={hasVoiceSupport}
                    isMobile={isMobile}
                    config={config}
                    inputRef={inputRef}
                    languageCode={translationLanguage}
                />
            </div>

            {/* Desktop Cart Sidebar */}
            {!isMobile && (
                <CartPanel
                    cart={cart}
                    config={config}
                    showCart={showCart}
                    setShowCart={setShowCart}
                    cartAnimation={cartAnimation}
                    updateCartQuantity={updateCartQuantity}
                    removeFromCart={removeFromCart}
                    handleSend={handleSend}
                    setCart={setCart}
                    addMessage={addMessage}
                    currencyCode={currencyCode}
                    languageCode={translationLanguage}
                />
            )}

            {/* Mobile Cart Toggle Button */}
            {isMobile && cart.length > 0 && (
                <motion.button
                    type="button"
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.95 }}
                    onClick={() => setShowMobileCart(true)}
                    aria-label={t('chatbot.cart_title')}
                    style={{
                        position: 'fixed',
                        top: `max(1rem, calc(env(safe-area-inset-top, 0px) + 1rem))`,
                        right: `max(1rem, calc(env(safe-area-inset-right, 0px) + 1rem))`,
                        width: '56px',
                        height: '56px',
                        minWidth: '56px',
                        minHeight: '56px',
                        borderRadius: '50%',
                        background: config?.primaryColor
                            ? `linear-gradient(135deg, ${config.primaryColor} 0%, ${config.primaryColor}dd 100%)`
                            : 'linear-gradient(135deg, #f97316 0%, #ea580c 100%)',
                        color: 'white',
                        border: 'none',
                        boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 100,
                    }}
                >
                    <ShoppingCart size={20} />
                    <motion.div
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        style={{
                            position: 'absolute',
                            top: '-4px',
                            right: '-4px',
                            background: '#ef4444',
                            color: 'white',
                            borderRadius: '50%',
                            width: '20px',
                            height: '20px',
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}
                    >
                        {cart.reduce((sum, i) => sum + i.quantity, 0)}
                    </motion.div>
                </motion.button>
            )}

            {/* Mobile Cart Drawer */}
            {isMobile && (
                <MobileCartDrawer
                    cart={cart}
                    config={config}
                    showMobileCart={showMobileCart}
                    setShowMobileCart={setShowMobileCart}
                    updateCartQuantity={updateCartQuantity}
                    removeFromCart={removeFromCart}
                    showOrderSummary={showOrderSummary}
                    setCart={setCart}
                    addMessage={addMessage}
                    currencyCode={currencyCode}
                    languageCode={translationLanguage}
                />
            )}
        </div>
    );
};

export default Chatbot;

