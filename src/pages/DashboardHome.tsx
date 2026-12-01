import React, { useCallback, useState, useEffect, useRef } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import { subscribeToChatbotConfig } from '../services/chatbotConfig';
import { subscribeToTables } from '../services/tables';
import { db } from '../services/firebase';
import { collection, query, where, onSnapshot, orderBy } from 'firebase/firestore';
import {
    Package, FolderTree, ShoppingBag, DollarSign, ArrowRight, Sparkles, Bot,
    BarChart3, CheckCircle, Circle, X, ChefHat, Armchair, CalendarCheck,
    Users, Receipt, TrendingUp, Flame, Bell, Loader2, PlusCircle
} from 'lucide-react';
import { motion, AnimatePresence, useInView } from 'framer-motion';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { Order } from '../types';
import { getDailySummary } from '../services/aiService';
import { PageTransition } from '../components/ui/PageTransition';
import { subscribeToCustomers } from '../services/customers';
import { getCatalogWorkspace } from '../services/enterpriseApi';
import { canAccessManagementAgents } from '../services/agents';
import type { Customer } from '../types';
import {
    formatMinorCurrency,
    minorToMajor,
    resolveMinorAmount,
} from '../utils/currency';
import {
    calendarDaysBetween,
    dateKeyInTimeZone,
    formatDateKeyWeekday,
    shiftDateKey,
} from '../utils/dateTime';

const AgentWidget = React.lazy(
    () => import('../components/Dashboard/AgentWidget')
);
const DailySpecialsWidget = React.lazy(
    () => import('../components/Dashboard/DailySpecialsWidget')
);
const ReengagementWidget = React.lazy(
    () => import('../components/Dashboard/ReengagementWidget')
);
const DashboardRevenueChart = React.lazy(
    () => import('../components/Dashboard/DashboardRevenueChart')
);

function PanelFallback({ label }: { label: string }) {
    return (
        <div
            role="status"
            aria-label={label}
            className="skeleton min-h-40 rounded-2xl"
        />
    );
}

const EXCLUDED_REVENUE_STATUSES = new Set<Order['status']>([
    'cancelled',
    'rejected',
]);

function orderTotalMinor(order: Order, currency: string) {
    return resolveMinorAmount(order.totalMinor, order.total, currency);
}

// Animated count-up for KPI numbers
const CountUp: React.FC<{ value: number; prefix?: string; decimals?: number }> = ({
    value,
    prefix = '',
    decimals = 0,
}) => {
    const ref = useRef<HTMLSpanElement>(null);
    const inView = useInView(ref, { once: true, margin: '-40px' });
    const [display, setDisplay] = useState(0);
    useEffect(() => {
        if (!inView) return;
        const duration = 1.2;
        const start = performance.now();
        let raf = 0;
        const step = (now: number) => {
            const p = Math.min((now - start) / 1000 / duration, 1);
            const eased = 1 - Math.pow(1 - p, 3);
            setDisplay(value * eased);
            if (p < 1) raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
        return () => cancelAnimationFrame(raf);
    }, [inView, value]);
    return (
        <span ref={ref}>
            {prefix}
            {display.toLocaleString(undefined, {
                minimumFractionDigits: decimals,
                maximumFractionDigits: decimals,
            })}
        </span>
    );
};

// Circular progress ring for onboarding
const ProgressRing: React.FC<{ progress: number; size?: number }> = ({ progress, size = 52 }) => {
    const stroke = 5;
    const r = (size - stroke) / 2;
    const circumference = 2 * Math.PI * r;
    const offset = circumference - progress * circumference;
    return (
        <svg width={size} height={size} className="shrink-0">
            <circle
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke="var(--bg-tertiary)"
                strokeWidth={stroke}
            />
            <motion.circle
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke="url(#progressGradient)"
                strokeWidth={stroke}
                strokeLinecap="round"
                strokeDasharray={circumference}
                initial={{ strokeDashoffset: circumference }}
                animate={{ strokeDashoffset: offset }}
                transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
            />
            <defs>
                <linearGradient id="progressGradient" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#f97316" />
                    <stop offset="100%" stopColor="#ea580c" />
                </linearGradient>
            </defs>
            <text
                x="50%"
                y="50%"
                dominantBaseline="central"
                textAnchor="middle"
                fontSize={14}
                fontWeight={800}
                fill="var(--text-primary)"
            >
                {Math.round(progress * 100)}%
            </text>
        </svg>
    );
};

const DashboardHome: React.FC = () => {
    const { t, i18n } = useTranslation();
    const { user } = useAuth();
    const navigate = useNavigate();
    const {
        restaurantId,
        orgId,
        locationId,
        activeLocation,
        legacyOwnerId,
        role,
    } = useRestaurantScope();
    const canViewCustomerData =
        role === 'org_owner' ||
        role === 'org_admin' ||
        role === 'location_manager';
    const canCreateOrders =
        role === 'org_owner' ||
        role === 'org_admin' ||
        role === 'location_manager' ||
        role === 'cashier' ||
        role === 'server';
    const locationCurrency = activeLocation?.currency || 'USD';
    const locationTimeZone = activeLocation?.timezone || 'UTC';
    const displayLocale =
        activeLocation?.locale ||
        i18n.resolvedLanguage ||
        i18n.language ||
        'en';

    const [stats, setStats] = useState({
        totalProducts: 0,
        totalCategories: 0,
        totalOrders: 0,
        revenueMinor: 0,
        pendingOrders: 0,
    });
    const [todayStats, setTodayStats] = useState({
        orders: 0,
        revenueMinor: 0,
        pending: 0,
        topProduct: '',
    });
    const [loading, setLoading] = useState(true);
    const [weeklyChartData, setWeeklyChartData] = useState<Array<{
        name: string;
        valueMinor: number;
    }>>([]);
    const formatMoney = useCallback(
        (minor: number) =>
            formatMinorCurrency(
                minor,
                locationCurrency,
                displayLocale
            ),
        [displayLocale, locationCurrency]
    );

    // Onboarding state
    const [onboarding, setOnboarding] = useState({
        hasCategories: false,
        hasProducts: false,
        hasChatbot: false,
        hasTables: false,
    });
    const [allProducts, setAllProducts] = useState<Array<{ name: string; price: number; category: string; stockQuantity?: number; lowStockThreshold?: number; salesCount?: number }>>([]);
    const [allCustomers, setAllCustomers] = useState<Customer[]>([]);
    const [allCategories, setAllCategories] = useState<string[]>([]);
    const [dismissedOnboarding, setDismissedOnboarding] = useState(
        () => localStorage.getItem('ordenai_onboarding_dismissed') === 'true'
    );

    // Notification permission
    const [notifPermission, setNotifPermission] = useState<NotificationPermission>(
        typeof Notification !== 'undefined' ? Notification.permission : 'default'
    );
    const prevOrderCountRef = useRef<number | null>(null);
    const audioCtxRef = useRef<AudioContext | null>(null);

    // AI Daily Briefing
    const [aiBriefing, setAiBriefing] = useState('');
    const [aiBriefingLoading, setAiBriefingLoading] = useState(false);
    const [showAiBriefing, setShowAiBriefing] = useState(false);

    const handleGetBriefing = async () => {
        setAiBriefingLoading(true);
        setShowAiBriefing(true);
        try {
            const revenue = minorToMajor(
                todayStats.revenueMinor,
                locationCurrency
            );
            const result = await getDailySummary({
                totalRevenue: revenue,
                orderCount: todayStats.orders,
                avgOrderValue: todayStats.orders > 0
                    ? revenue / todayStats.orders
                    : 0,
                topProducts: [{ name: todayStats.topProduct, quantity: 0, revenue: 0 }],
            });
            setAiBriefing(result);
        } catch {
            setAiBriefing(t('dashboard.briefing_error', 'Could not generate briefing. Please try again later.'));
        } finally {
            setAiBriefingLoading(false);
        }
    };

    useEffect(() => {
        if (!restaurantId || !orgId || !locationId) return;
        let active = true;
        const unsubscribers: Array<() => void> = [];

        // Dashboard product KPIs must reflect the active location's effective
        // canonical catalog, including location-level overrides.
        void getCatalogWorkspace({ orgId, locationId })
            .then((workspace) => {
                if (!active) return;
                const effectiveProducts = workspace.items.map(
                    (item) => item.effective
                );
                const categories = Array.from(new Set(
                    effectiveProducts
                        .map((item) => item.categoryId)
                        .filter(Boolean)
                ));
                setStats(prev => ({
                    ...prev,
                    totalProducts: effectiveProducts.length,
                    totalCategories: categories.length,
                }));
                setOnboarding(prev => ({
                    ...prev,
                    hasProducts: effectiveProducts.length >= 3,
                    hasCategories: categories.length >= 1,
                }));
                setAllProducts(effectiveProducts.map((item) => ({
                    name: item.name,
                    price: minorToMajor(
                        item.priceMinor,
                        item.currency
                    ),
                    category: item.categoryId,
                })));
                setAllCategories(categories);
            })
            .catch((error) => {
                if (!active) return;
                console.error(
                    'Failed to load canonical dashboard catalog',
                    error
                );
                setStats(prev => ({
                    ...prev,
                    totalProducts: 0,
                    totalCategories: 0,
                }));
                setAllProducts([]);
                setAllCategories([]);
            });

        // Raw customer data is restricted to customer-management roles.
        if (canViewCustomerData) {
            const unsubscribeCustomers = subscribeToCustomers({
                orgId,
                locationId,
                legacyRestaurantId:
                    activeLocation?.legacyRestaurantId ||
                    legacyOwnerId,
            }, (customers) => {
                setAllCustomers(customers);
            });
            unsubscribers.push(unsubscribeCustomers);
        } else {
            setAllCustomers([]);
        }

        // Subscribe to chatbot config
        const unsubscribeConfig = subscribeToChatbotConfig(restaurantId, (config) => {
            setOnboarding(prev => ({
                ...prev,
                hasChatbot: !!(config && config.restaurantName && config.restaurantName.trim() !== ''),
            }));
        });
        unsubscribers.push(unsubscribeConfig);

        // Subscribe to tables
        const unsubscribeTables = subscribeToTables(restaurantId, (tables) => {
            setOnboarding(prev => ({ ...prev, hasTables: tables.length >= 1 }));
        });
        unsubscribers.push(unsubscribeTables);

        // Subscribe to orders
        const q = query(
            collection(db, 'orders'),
            where('restaurantId', '==', restaurantId),
            orderBy('createdAt', 'desc')
        );
        const unsubscribeOrders = onSnapshot(q, (snapshot) => {
            const orders = snapshot.docs.map(doc => ({
                ...doc.data(),
                createdAt: doc.data().createdAt?.toDate() || new Date(0),
            } as Order));

            const revenueMinor = orders
                .filter(
                    (order) =>
                        !EXCLUDED_REVENUE_STATUSES.has(order.status)
                )
                .reduce(
                    (sum, order) =>
                        sum + orderTotalMinor(order, locationCurrency),
                    0
                );
            const pendingOrders = orders.filter(o => o.status === 'pending' || o.status === 'preparing').length;

            setStats(prev => ({
                ...prev,
                totalOrders: orders.length,
                revenueMinor,
                pendingOrders,
            }));

            // Today's stats use the active location's calendar day.
            const now = new Date();
            const todayKey = dateKeyInTimeZone(
                now,
                locationTimeZone
            );
            const todayOrders = orders.filter(o => {
                const orderDate = o.createdAt instanceof Date ? o.createdAt : new Date(o.createdAt);
                return dateKeyInTimeZone(
                    orderDate,
                    locationTimeZone
                ) === todayKey;
            });
            const todayRevenueMinor = todayOrders
                .filter(
                    (order) =>
                        !EXCLUDED_REVENUE_STATUSES.has(order.status)
                )
                .reduce(
                    (sum, order) =>
                        sum + orderTotalMinor(order, locationCurrency),
                    0
                );
            const todayPending = todayOrders.filter(o => o.status === 'pending' || o.status === 'preparing').length;

            // Find top product today
            const productCount: Record<string, number> = {};
            todayOrders.forEach(o => {
                o.items?.forEach(item => {
                    productCount[item.name] = (productCount[item.name] || 0) + item.quantity;
                });
            });
            const topProduct = Object.entries(productCount).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';

            setTodayStats({
                orders: todayOrders.length,
                revenueMinor: todayRevenueMinor,
                pending: todayPending,
                topProduct,
            });

            // Build real 7-day rolling chart data
            const chartData = Array.from({ length: 7 }, (_, i) => {
                const dateKey = shiftDateKey(todayKey, i - 6);
                const valueMinor = orders
                    .filter((order) => (
                        !EXCLUDED_REVENUE_STATUSES.has(order.status) &&
                        dateKeyInTimeZone(
                            order.createdAt,
                            locationTimeZone
                        ) === dateKey
                    ))
                    .reduce(
                        (sum, order) =>
                            sum + orderTotalMinor(
                                order,
                                locationCurrency
                            ),
                        0
                    );
                return {
                    name: formatDateKeyWeekday(
                        dateKey,
                        displayLocale
                    ),
                    valueMinor,
                };
            });
            setWeeklyChartData(chartData);

            // Browser notification for new orders
            if (prevOrderCountRef.current !== null && orders.length > prevOrderCountRef.current) {
                if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                    const latestOrder = orders[0];
                    const notificationTotal = latestOrder
                        ? formatMoney(
                            orderTotalMinor(
                                latestOrder,
                                locationCurrency
                            )
                        )
                        : formatMoney(0);
                    new Notification('Nuevo Pedido - OrdenAI', {
                        body: `${latestOrder?.customerName || 'Cliente'} — ${notificationTotal}`,
                        icon: '/favicon.ico',
                        tag: 'new-order',
                    });
                }
                // Play sound — reuse a single AudioContext
                try {
                    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
                        audioCtxRef.current = new AudioContext();
                    }
                    const ctx = audioCtxRef.current;
                    const osc = ctx.createOscillator();
                    const gain = ctx.createGain();
                    osc.connect(gain);
                    gain.connect(ctx.destination);
                    osc.frequency.value = 880;
                    osc.type = 'sine';
                    gain.gain.value = 0.3;
                    osc.start();
                    osc.stop(ctx.currentTime + 0.2);
                    setTimeout(() => {
                        if (!audioCtxRef.current) return;
                        const osc2 = audioCtxRef.current.createOscillator();
                        const gain2 = audioCtxRef.current.createGain();
                        osc2.connect(gain2);
                        gain2.connect(audioCtxRef.current.destination);
                        osc2.frequency.value = 1100;
                        osc2.type = 'sine';
                        gain2.gain.value = 0.3;
                        osc2.start();
                        osc2.stop(audioCtxRef.current.currentTime + 0.3);
                    }, 250);
                } catch { /* audio not supported */ }
            }
            prevOrderCountRef.current = orders.length;

            setLoading(false);
        }, (error) => {
            console.error('Error fetching orders:', error);
            setLoading(false);
        });
        unsubscribers.push(unsubscribeOrders);

        return () => {
            active = false;
            unsubscribers.forEach(unsub => unsub());
            // Cleanup AudioContext on unmount
            if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
                audioCtxRef.current.close();
            }
        };
    }, [
        activeLocation?.legacyRestaurantId,
        canViewCustomerData,
        displayLocale,
        formatMoney,
        legacyOwnerId,
        locationId,
        locationCurrency,
        locationTimeZone,
        orgId,
        restaurantId,
    ]);

    const requestNotifPermission = async () => {
        if (typeof Notification !== 'undefined') {
            const perm = await Notification.requestPermission();
            setNotifPermission(perm);
        }
    };

    const dismissOnboarding = () => {
        setDismissedOnboarding(true);
        localStorage.setItem('ordenai_onboarding_dismissed', 'true');
    };

    const onboardingSteps = [
        { key: 'hasCategories', label: t('dashboard.onboarding_categories', 'Crear al menos 1 categoría'), done: onboarding.hasCategories, path: '/owner/categories' },
        { key: 'hasProducts', label: t('dashboard.onboarding_products', 'Añadir al menos 3 productos'), done: onboarding.hasProducts, path: '/owner/products' },
        { key: 'hasChatbot', label: t('dashboard.onboarding_agent', 'Configurar tu agente AI'), done: onboarding.hasChatbot, path: '/owner/agent' },
        { key: 'hasTables', label: t('dashboard.onboarding_tables', 'Configurar tus mesas'), done: onboarding.hasTables, path: '/owner/tables' },
    ];
    const onboardingComplete = onboardingSteps.every(s => s.done);
    const onboardingProgress = onboardingSteps.filter(s => s.done).length / onboardingSteps.length;

    const statCards = [
        {
            title: t('dashboard.total_products'),
            value: stats.totalProducts,
            icon: Package,
            iconColor: 'var(--blue-500, #3b82f6)',
            textColor: 'var(--blue-600, #2563eb)',
            bgGradient: 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)',
            path: '/owner/products',
        },
        {
            title: t('dashboard.categories'),
            value: stats.totalCategories,
            icon: FolderTree,
            iconColor: 'var(--purple-500, #a855f7)',
            textColor: 'var(--purple-600, #9333ea)',
            bgGradient: 'linear-gradient(135deg, #a855f7 0%, #9333ea 100%)',
            path: '/owner/categories',
        },
        {
            title: t('dashboard.total_orders'),
            value: stats.totalOrders,
            icon: ShoppingBag,
            iconColor: 'var(--success-500)',
            textColor: 'var(--success-600)',
            bgGradient: 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)',
            path: '/owner/orders',
        },
        {
            title: t('dashboard.revenue'),
            value: formatMoney(stats.revenueMinor),
            icon: DollarSign,
            iconColor: 'var(--orange-500)',
            textColor: 'var(--orange-600)',
            bgGradient: 'linear-gradient(135deg, #f97316 0%, #ea580c 100%)',
            path: '/owner/orders',
        },
    ];

    const quickActions = [
        {
            title: t('dashboard.create_product'),
            description: t('dashboard.create_product_desc'),
            icon: Package,
            iconColor: 'var(--blue-500, #3b82f6)',
            bgGradient: 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)',
            path: '/owner/products',
        },
        {
            title: t('dashboard.ai_generate_menu'),
            description: t('dashboard.ai_generate_menu_desc'),
            icon: Sparkles,
            iconColor: 'var(--purple-500, #a855f7)',
            bgGradient: 'linear-gradient(135deg, #a855f7 0%, #9333ea 100%)',
            path: '/owner/ai-generate',
        },
        {
            title: t('dashboard.view_orders'),
            description: t('dashboard.view_orders_desc'),
            icon: ShoppingBag,
            iconColor: 'var(--success-500)',
            bgGradient: 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)',
            path: '/owner/orders',
        },
        {
            title: t('dashboard.agent_settings', 'AI Agent'),
            description: t('dashboard.agent_settings_desc', 'Configura y despliega tu agente AI'),
            icon: Bot,
            iconColor: 'var(--orange-500)',
            bgGradient: 'linear-gradient(135deg, #f97316 0%, #ea580c 100%)',
            path: '/owner/agent',
        },
        {
            title: t('dashboard.manage_tables', 'Gestionar Mesas'),
            description: t('dashboard.manage_tables_desc', 'Configura mesas y zonas de tu restaurante'),
            icon: Armchair,
            iconColor: '#0ea5e9',
            bgGradient: 'linear-gradient(135deg, #0ea5e9 0%, #0284c7 100%)',
            path: '/owner/tables',
        },
        {
            title: t('dashboard.kitchen_display', 'Pantalla Cocina'),
            description: t('dashboard.kitchen_display_desc', 'Vista en tiempo real para tu cocina'),
            icon: ChefHat,
            iconColor: '#ef4444',
            bgGradient: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
            path: '/owner/kitchen',
        },
        {
            title: t('dashboard.reservations', 'Reservaciones'),
            description: t('dashboard.reservations_desc', 'Gestiona las reservaciones de clientes'),
            icon: CalendarCheck,
            iconColor: '#14b8a6',
            bgGradient: 'linear-gradient(135deg, #14b8a6 0%, #0d9488 100%)',
            path: '/owner/reservations',
        },
        {
            title: t('dashboard.customers', 'Clientes'),
            description: t('dashboard.customers_desc', 'CRM de clientes y frecuencia'),
            icon: Users,
            iconColor: '#8b5cf6',
            bgGradient: 'linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%)',
            path: '/owner/customers',
        },
        {
            title: t('dashboard.expenses', 'Gastos'),
            description: t('dashboard.expenses_desc', 'Registra gastos y analiza rentabilidad'),
            icon: Receipt,
            iconColor: '#f59e0b',
            bgGradient: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
            path: '/owner/expenses',
        },
        {
            title: t('dashboard.view_reports'),
            description: t('dashboard.view_reports_desc'),
            icon: BarChart3,
            iconColor: 'var(--blue-500)',
            bgGradient: 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)',
            path: '/owner/reports',
        },
    ];

    return (
        <PageTransition mode="slide" className="dashboard-page">
            {/* Notification Permission Banner */}
            {typeof Notification !== 'undefined' && notifPermission === 'default' && (
                <motion.div
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="dashboard-notification-banner"
                >
                    <div className="dashboard-notification-copy">
                        <Bell size={20} />
                        <span>
                            {t('dashboard.notif_prompt', '¿Deseas recibir notificaciones cuando llegue un nuevo pedido?')}
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={requestNotifPermission}
                        className="dashboard-notification-action"
                    >
                        {t('dashboard.notif_enable', 'Activar Notificaciones')}
                    </button>
                </motion.div>
            )}

            {/* Welcome Section */}
            <motion.section
                initial={{ opacity: 0, y: -20 }}
                animate={{ opacity: 1, y: 0 }}
                className="dashboard-welcome-panel"
            >
                <div className="dashboard-welcome-copy">
                    <p className="dashboard-welcome-eyebrow">
                        <TrendingUp size={14} aria-hidden="true" />
                        {activeLocation?.name || t('dashboard.breadcrumb_home', 'Dashboard')}
                    </p>
                    <h1 className="dashboard-welcome-title">
                        {t('dashboard.welcome_back')}, {user?.email?.split('@')[0] || 'User'}!
                    </h1>
                    <p className="dashboard-welcome-description">
                        {t('dashboard.welcome_subtitle')}
                    </p>
                </div>
                {canCreateOrders && (
                    <button
                        type="button"
                        className="dashboard-welcome-action"
                        onClick={() => navigate('/owner/create-order')}
                    >
                        <PlusCircle size={17} aria-hidden="true" />
                        <span>{t('dashboard.nav_create_order')}</span>
                    </button>
                )}
            </motion.section>

            {/* Onboarding Checklist */}
            <AnimatePresence>
                {!onboardingComplete && !dismissedOnboarding && (
                    <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        className="dashboard-onboarding"
                    >
                        <button
                            type="button"
                            onClick={dismissOnboarding}
                            className="dashboard-onboarding-close"
                            aria-label={t('pages.common.cancel', 'Close')}
                        >
                            <X size={18} aria-hidden="true" />
                        </button>

                        <div className="dashboard-onboarding-heading">
                            <ProgressRing progress={onboardingProgress} />
                            <div>
                                <h2>
                                    <Flame size={18} aria-hidden="true" />
                                    {t('dashboard.onboarding_title', '¡Configura tu Restaurante!')}
                                </h2>
                                <p>
                                    {t('dashboard.onboarding_subtitle', 'Completa estos pasos para empezar a recibir pedidos')}
                                </p>
                            </div>
                        </div>

                        {/* Progress bar */}
                        <div className="dashboard-onboarding-progress">
                            <motion.div
                                initial={{ width: 0 }}
                                animate={{ width: `${onboardingProgress * 100}%` }}
                                transition={{ duration: 0.8, ease: 'easeOut' }}
                            />
                        </div>

                        <div className="dashboard-onboarding-steps">
                            {onboardingSteps.map((step) => (
                                <motion.button
                                    key={step.key}
                                    type="button"
                                    whileHover={step.done ? undefined : { scale: 1.01 }}
                                    whileTap={step.done ? undefined : { scale: 0.99 }}
                                    onClick={() => !step.done && navigate(step.path)}
                                    className="dashboard-onboarding-step"
                                    data-complete={step.done}
                                    aria-disabled={step.done}
                                >
                                    {step.done ? (
                                        <CheckCircle size={20} aria-hidden="true" />
                                    ) : (
                                        <Circle size={20} aria-hidden="true" />
                                    )}
                                    <span>{step.label}</span>
                                    {!step.done && <ArrowRight size={14} aria-hidden="true" />}
                                </motion.button>
                            ))}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* OrdenAI Agent — Inline Dashboard Widget */}
            {canAccessManagementAgents(role) && (
                <React.Suspense fallback={<PanelFallback label="Loading AI assistant" />}>
                    <AgentWidget
                        variant="inline"
                        todayStats={{
                            orders: todayStats.orders,
                            revenue: minorToMajor(
                                todayStats.revenueMinor,
                                locationCurrency
                            ),
                            pending: todayStats.pending,
                            topProduct: todayStats.topProduct,
                        }}
                        totalProducts={stats.totalProducts}
                        totalCategories={stats.totalCategories}
                        totalOrders={stats.totalOrders}
                        totalRevenue={minorToMajor(
                            stats.revenueMinor,
                            locationCurrency
                        )}
                        currency={locationCurrency}
                        locale={displayLocale}
                    />
                </React.Suspense>
            )}

            {/* Today's Summary */}
            <motion.section
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1 }}
                className="dashboard-summary-card"
            >
                <div className="dashboard-section-heading">
                    <TrendingUp size={20} aria-hidden="true" />
                    <h2>
                        {t('dashboard.today_summary', 'Resumen de Hoy')}
                    </h2>
                </div>
                <div className="dashboard-summary-grid">
                    <div className="dashboard-summary-metric">
                        <span className="dashboard-summary-label">
                            {t('dashboard.today_orders', 'Pedidos')}
                        </span>
                        <span className="dashboard-summary-value">
                            {loading ? '—' : <CountUp value={todayStats.orders} />}
                        </span>
                    </div>
                    <div className="dashboard-summary-metric">
                        <span className="dashboard-summary-label">
                            {t('dashboard.today_revenue', 'Ingresos')}
                        </span>
                        <span className="dashboard-summary-value" data-tone="success">
                            {loading
                                ? '—'
                                : formatMoney(todayStats.revenueMinor)}
                        </span>
                    </div>
                    <div className="dashboard-summary-metric">
                        <span className="dashboard-summary-label">
                            {t('dashboard.today_pending', 'Pendientes')}
                        </span>
                        <span
                            className="dashboard-summary-value"
                            data-tone={todayStats.pending > 0 ? 'warning' : undefined}
                        >
                            {loading ? '—' : <CountUp value={todayStats.pending} />}
                        </span>
                    </div>
                    <div className="dashboard-summary-metric">
                        <span className="dashboard-summary-label">
                            {t('dashboard.today_top', 'Más Vendido')}
                        </span>
                        <span className="dashboard-summary-value" data-tone="accent">
                            {loading ? '—' : todayStats.topProduct}
                        </span>
                    </div>
                </div>
            </motion.section>

            {/* AI Daily Briefing */}
            <motion.section
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.15 }}
                className="dashboard-ai-briefing"
            >
                <div className="dashboard-ai-header">
                    <div className="dashboard-ai-heading">
                        <div className="dashboard-ai-icon">
                            <Sparkles size={18} aria-hidden="true" />
                        </div>
                        <div>
                            <h2 className="dashboard-ai-title">
                                {t('dashboard.ai_briefing_title', 'AI Daily Briefing')}
                            </h2>
                            <p className="dashboard-ai-subtitle">
                                {t('dashboard.ai_briefing_subtitle', 'Get an AI-generated summary of your day')}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={handleGetBriefing}
                        disabled={aiBriefingLoading}
                        className="dashboard-ai-action"
                        aria-expanded={showAiBriefing}
                        aria-controls="dashboard-ai-briefing-result"
                    >
                        {aiBriefingLoading ? <><Loader2 size={16} className="animate-spin" /> {t('dashboard.analyzing', 'Analyzing...')}</> : <><Sparkles size={16} /> {t('dashboard.generate_briefing', 'Generate Briefing')}</>}
                    </button>
                </div>
                <AnimatePresence>
                    {showAiBriefing && (
                        <motion.div
                            id="dashboard-ai-briefing-result"
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            style={{ overflow: 'hidden' }}
                        >
                            <div className="dashboard-ai-result" aria-live="polite">
                                {aiBriefingLoading ? (
                                    <div style={{ textAlign: 'center', padding: '1rem', color: 'var(--text-muted)' }}>
                                        <Loader2 size={24} className="animate-spin" style={{ margin: '0 auto 0.5rem' }} />
                                        <p style={{ margin: 0 }}>{t('dashboard.analyzing', 'Analyzing...')}</p>
                                    </div>
                                ) : aiBriefing}
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>
            </motion.section>

            {/* AI Daily Specials */}
            <React.Suspense fallback={<PanelFallback label="Loading daily specials" />}>
                <DailySpecialsWidget
                    products={allProducts}
                    categories={allCategories}
                    restaurantName={activeLocation?.name}
                    currency={locationCurrency}
                    locale={displayLocale}
                    timeZone={locationTimeZone}
                />
            </React.Suspense>

            {/* AI Lapsed Customer Re-engagement */}
            {canViewCustomerData && (
                <React.Suspense fallback={<PanelFallback label="Loading customer insights" />}>
                    <ReengagementWidget
                        customers={allCustomers.map(c => {
                            const daysInactive = c.lastOrderDate
                                ? Math.max(
                                    0,
                                    calendarDaysBetween(
                                        c.lastOrderDate,
                                        new Date(),
                                        locationTimeZone
                                    )
                                )
                                : 999;
                            return {
                                name: c.name,
                                phone: c.phone,
                                totalOrders: c.totalOrders,
                                totalSpent: c.totalSpent,
                                lastOrderDate: c.lastOrderDate?.toISOString(),
                                favoriteItems: c.favoriteItems,
                                daysInactive,
                            };
                        })}
                        restaurantName={user?.email?.split('@')[0]}
                    />
                </React.Suspense>
            )}

            {/* Stats Bento Grid */}
            <div className="dashboard-analytics-grid">
                {/* Main Chart Card */}
                <motion.section
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.1 }}
                    className="dashboard-chart-card"
                >
                    <div className="dashboard-chart-heading">
                        <div className="dashboard-chart-icon">
                            <TrendingUp size={20} aria-hidden="true" />
                        </div>
                        <div>
                            <p className="dashboard-chart-label">{t('dashboard.revenue', 'Revenue Overview')}</p>
                            <p className="dashboard-chart-value">
                                {loading
                                    ? <span className="skeleton inline-block w-24 h-8 rounded-md" />
                                    : formatMoney(stats.revenueMinor)}
                            </p>
                        </div>
                    </div>
                    {/* Stylized Chart */}
                    <div className="dashboard-chart-canvas">
                        {!loading && (
                            <React.Suspense fallback={<PanelFallback label="Loading revenue chart" />}>
                                <DashboardRevenueChart
                                    data={weeklyChartData}
                                    currency={locationCurrency}
                                    locale={displayLocale}
                                />
                            </React.Suspense>
                        )}
                    </div>
                </motion.section>

                {/* Sub Stats */}
                <div className="dashboard-kpi-grid">
                    {statCards.map((stat, index) => {
                        if (stat.title === t('dashboard.revenue')) return null; // Already mapped in big chart
                        const Icon = stat.icon;
                        return (
                            <motion.button
                                key={stat.title}
                                type="button"
                                initial={{ opacity: 0, y: 20 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ delay: 0.2 + (index * 0.1) }}
                                whileHover={{ y: -2 }}
                                whileTap={{ scale: 0.99 }}
                                onClick={() => navigate(stat.path)}
                                className="dashboard-kpi-card"
                                style={{ '--action-color': stat.iconColor } as React.CSSProperties}
                            >
                                <div className="flex w-full items-center justify-between">
                                    <span className="dashboard-kpi-icon">
                                        <Icon size={18} aria-hidden="true" />
                                    </span>
                                    <ArrowRight size={16} aria-hidden="true" />
                                </div>
                                <div className="grid gap-1">
                                    <span className="dashboard-kpi-label">{stat.title}</span>
                                    <span className="dashboard-kpi-value">
                                        {loading ? <span className="skeleton inline-block w-8 h-6 rounded-md align-middle" /> : stat.value}
                                    </span>
                                </div>
                            </motion.button>
                        );
                    })}
                </div>
            </div>

            {/* Quick Actions — now with ALL features */}
            <section className="dashboard-actions-section">
                <div className="dashboard-actions-heading">
                    <h2 className="dashboard-actions-title">{t('dashboard.quick_actions')}</h2>
                </div>
                <div className="dashboard-grid">
                    {quickActions.map((action, index) => {
                        const Icon = action.icon;
                        return (
                            <motion.button
                                key={action.title}
                                type="button"
                                initial={{ opacity: 0, scale: 0.95 }}
                                animate={{ opacity: 1, scale: 1 }}
                                transition={{ delay: index * 0.05 }}
                                whileHover={{ y: -2 }}
                                whileTap={{ scale: 0.99 }}
                                onClick={() => navigate(action.path)}
                                className="dashboard-action-card"
                                style={{ '--action-color': action.iconColor } as React.CSSProperties}
                            >
                                <span className="dashboard-action-icon">
                                    <Icon size={20} aria-hidden="true" />
                                </span>
                                <span className="dashboard-action-title">{action.title}</span>
                                <span className="dashboard-action-description">{action.description}</span>
                                <ArrowRight className="dashboard-action-arrow" size={16} aria-hidden="true" />
                            </motion.button>
                        );
                    })}
                </div>
            </section>

            {/* Pending Orders Alert */}
            {stats.pendingOrders > 0 && (
                <motion.aside
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="dashboard-pending-alert"
                >
                    <div>
                        <h2>
                            {stats.pendingOrders} {t('dashboard.pending_orders')}
                        </h2>
                        <p>{t('dashboard.pending_orders_desc')}</p>
                    </div>
                    <button
                        type="button"
                        onClick={() => navigate('/owner/orders')}
                    >
                        {t('dashboard.view_orders_button')}
                    </button>
                </motion.aside>
            )}
        </PageTransition>
    );
};

export default DashboardHome;
