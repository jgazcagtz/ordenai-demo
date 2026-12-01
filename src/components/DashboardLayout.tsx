import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import {
    LayoutDashboard,
    Package,
    FolderTree,
    Bot,
    Upload,
    Settings,
    LogOut,
    Menu as MenuIcon,
    X,
    ShoppingBag,
    Sparkles,
    PlusCircle,
    Warehouse,
    HelpCircle,
    Moon,
    Sun,
    BarChart3,
    Armchair,
    ChefHat,
    CalendarDays,
    Users,
    DollarSign,
    UtensilsCrossed,
    Search,
    Command as CommandIcon,
    ArrowRight,
    Building2,
    MapPinned,
    ArrowUpDown,
    CornerDownLeft,
    Rocket,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import LanguageSwitcher from './LanguageSwitcher';
import { useTheme } from '../hooks/useTheme';
import '../styles/dashboard.css';
import AgentLauncher from './AgentLauncher';
import { Modal } from './ui/Modal';
import type { User as FirebaseUser } from 'firebase/auth';
import OrganizationSwitcher from './OrganizationSwitcher';
import { useOrganization } from '../hooks/useOrganization';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import type { OrganizationRole } from '../types/enterprise';
import { normalizeBusinessProfile, type BusinessCapabilities } from '../../shared/businessProfiles.js';

interface DashboardLayoutProps {
    children: React.ReactNode;
}

interface NavItem {
    id: string;
    label: string;
    icon: React.ElementType;
    path?: string;
    badge?: number;
    description?: string;
    allowedRoles?: OrganizationRole[];
    capability?: keyof BusinessCapabilities;
}

interface NavSection {
    id: string;
    label: string;
    items: NavItem[];
}

const DashboardLayout: React.FC<DashboardLayoutProps> = ({ children }) => {
    const { t, i18n } = useTranslation();
    const { user, signOut } = useAuth();
    const { theme, toggleTheme } = useTheme();
    const navigate = useNavigate();
    const location = useLocation();
    const { role, activeLocation, activeOrganization } = useOrganization();
    const { restaurantId, orgId, locationId } = useRestaurantScope();
    const [sidebarOpen, setSidebarOpen] = useState(true);
    const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
    const [paletteOpen, setPaletteOpen] = useState(false);
    const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);
    const isRtl = i18n.dir() === 'rtl';

    const navSections: NavSection[] = useMemo(() => {
        const { businessType, capabilities } = normalizeBusinessProfile(activeLocation, activeOrganization);
        const management: OrganizationRole[] = ['org_owner', 'org_admin'];
        const operations: OrganizationRole[] = [
            'org_owner',
            'org_admin',
            'location_manager',
            'cashier',
            'server',
        ];
        const menuManagers: OrganizationRole[] = [
            'org_owner',
            'org_admin',
            'location_manager',
        ];
        const kitchen: OrganizationRole[] = [
            'org_owner',
            'org_admin',
            'location_manager',
            'kitchen',
        ];
        const analytics: OrganizationRole[] = [
            'org_owner',
            'org_admin',
            'location_manager',
            'analyst',
        ];
        const sections: NavSection[] = [
            {
                id: 'overview',
                label: t('dashboard.section_overview', 'Overview'),
                items: [
                    { id: 'dashboard', label: t('dashboard.nav_dashboard'), icon: LayoutDashboard, path: '/owner' },
                    { id: 'activation', label: t('dashboard.nav_activation', 'Activation'), icon: Rocket, path: '/owner/activation', allowedRoles: management },
                ],
            },
            {
                id: 'operations',
                label: t('dashboard.section_operations', 'Operations'),
                items: [
                    { id: 'orders', label: t('dashboard.nav_orders'), icon: ShoppingBag, path: '/owner/orders', allowedRoles: operations },
                    { id: 'retail', label: t('dashboard.nav_retail', 'Cash and payments'), icon: DollarSign, path: '/owner/retail', allowedRoles: [...menuManagers, 'cashier'], capability: 'retailPayments' },
                    { id: 'services', label: t('dashboard.nav_services', 'Service requests'), icon: CalendarDays, path: '/owner/services', allowedRoles: [...menuManagers, 'cashier'], capability: 'serviceRequests' },
                    { id: 'kitchen', label: t('dashboard.nav_kitchen', 'Kitchen'), icon: ChefHat, path: '/owner/kitchen', allowedRoles: kitchen, capability: 'kitchen' },
                    { id: 'tables', label: t('dashboard.nav_tables', 'Tables'), icon: Armchair, path: '/owner/tables', allowedRoles: operations, capability: 'tables' },
                    { id: 'reservations', label: t('dashboard.nav_reservations', 'Reservations'), icon: CalendarDays, path: '/owner/reservations', allowedRoles: operations, capability: 'reservations' },
                    { id: 'create-order', label: t('dashboard.nav_create_order'), icon: PlusCircle, path: '/owner/create-order', allowedRoles: operations },
                ],
            },
            {
                id: 'menu',
                label: businessType === 'restaurant' ? t('dashboard.section_menu', 'Menu') : t('dashboard.section_catalog', 'Catalog'),
                items: [
                    { id: 'products', label: t('dashboard.nav_products'), icon: Package, path: '/owner/products', allowedRoles: menuManagers },
                    { id: 'categories', label: t('dashboard.nav_categories'), icon: FolderTree, path: '/owner/categories', allowedRoles: menuManagers },
                    { id: 'inventory', label: t('dashboard.nav_inventory'), icon: Warehouse, path: '/owner/inventory', allowedRoles: [...menuManagers, 'kitchen'] },
                    { id: 'ai-generate', label: t('dashboard.nav_ai_generate'), icon: Sparkles, path: '/owner/ai-generate', allowedRoles: menuManagers },
                ],
            },
            {
                id: 'growth',
                label: t('dashboard.section_growth', 'Growth'),
                items: [
                    { id: 'customers', label: t('dashboard.nav_customers', 'Customers'), icon: Users, path: '/owner/customers', allowedRoles: menuManagers },
                    { id: 'reports', label: t('dashboard.nav_reports'), icon: BarChart3, path: '/owner/reports', allowedRoles: analytics },
                    { id: 'expenses', label: t('dashboard.nav_expenses', 'Expenses'), icon: DollarSign, path: '/owner/expenses', allowedRoles: analytics },
                    { id: 'agent', label: t('dashboard.nav_agent', 'AI Agent'), icon: Bot, path: '/owner/agent', allowedRoles: menuManagers },
                ],
            },
            {
                id: 'system',
                label: t('dashboard.section_system', 'System'),
                items: [
                    { id: 'chain', label: t('dashboard.nav_chain', 'Chain Benchmark'), icon: Building2, path: '/owner/chain', allowedRoles: analytics },
                    { id: 'upload', label: t('dashboard.nav_upload'), icon: Upload, path: '/owner/upload', allowedRoles: menuManagers },
                    { id: 'locations', label: t('dashboard.nav_locations', 'Locations'), icon: MapPinned, path: '/owner/locations', allowedRoles: management },
                    { id: 'team', label: t('dashboard.nav_team', 'Team & access'), icon: Users, path: '/owner/team', allowedRoles: management },
                    { id: 'settings', label: t('dashboard.nav_settings'), icon: Settings, path: '/owner/settings', allowedRoles: management },
                    { id: 'help', label: t('dashboard.nav_help'), icon: HelpCircle, path: '/owner/help' },
                ],
            },
        ];
        return sections
            .map((section) => ({
                ...section,
                items: section.items.filter((item) =>
                    (!item.allowedRoles || (role ? item.allowedRoles.includes(role) : false)) &&
                    (!item.capability || capabilities[item.capability]) &&
                    (!['orders', 'create-order'].includes(item.id) || capabilities.orders) &&
                    (item.id !== 'inventory' || capabilities.inventory)
                ),
            }))
            .filter((section) => section.items.length > 0);
    }, [activeLocation, activeOrganization, role, t]);

    const allNavItems = useMemo(() => navSections.flatMap((s) => s.items), [navSections]);

    const mobileNavItems = useMemo(() => {
        const priority = ['dashboard', 'services', 'orders', 'retail', 'kitchen', 'products', 'agent'];
        return priority
            .map((id) => allNavItems.find((item) => item.id === id && item.path))
            .filter((item): item is NavItem & { path: string } => Boolean(item))
            .slice(0, 4);
    }, [allNavItems]);

    const createOrderItem = allNavItems.find((item) => item.id === 'create-order' && item.path);

    const handleLogout = async () => {
        await signOut();
        navigate('/login');
    };

    const handleNavClick = (path?: string) => {
        if (path) {
            navigate(path);
            setMobileSidebarOpen(false);
        }
    };

    const isActive = (path?: string) => {
        if (!path) return false;
        if (path === '/owner') return location.pathname === '/owner';
        return location.pathname === path || location.pathname.startsWith(path + '/');
    };

    // ⌘K shortcut
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                setPaletteOpen((v) => !v);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);



    useEffect(() => {
        if (!mobileSidebarOpen) return;
        const menuTrigger = mobileMenuButtonRef.current;

        document.body.classList.add('dashboard-nav-open');
        const drawer = document.getElementById('dashboard-mobile-sidebar');
        const focusable = drawer
            ? Array.from(
                drawer.querySelectorAll<HTMLElement>(
                    'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
                )
            )
            : [];
        focusable[0]?.focus();

        const onDrawerKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                setMobileSidebarOpen(false);
                return;
            }
            if (event.key !== 'Tab' || focusable.length === 0) return;

            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };

        window.addEventListener('keydown', onDrawerKeyDown);
        return () => {
            document.body.classList.remove('dashboard-nav-open');
            window.removeEventListener('keydown', onDrawerKeyDown);
            menuTrigger?.focus();
        };
    }, [mobileSidebarOpen]);
    const activeTitle =
        allNavItems.find((item) => isActive(item.path))?.label || t('dashboard.nav_dashboard');

    return (
        <div className="dashboard-layout">
            {/* Skip-to-content link for keyboard users */}
            <a href="#main-content" className="skip-link" onClick={(e) => { e.preventDefault(); document.getElementById('main-content')?.focus(); }}>
                {t('dashboard.skip_to_content', 'Skip to content')}
            </a>

            {/* Mobile Header */}
            <header className="dashboard-mobile-header">
                <div className="dashboard-header-content">
                    <div className="dashboard-header-left">
                        <button
                            ref={mobileMenuButtonRef}
                            type="button"
                            onClick={() => setMobileSidebarOpen(true)}
                            className="dashboard-menu-button"
                            aria-label={t('dashboard.breadcrumb_home', 'Dashboard')}
                            aria-expanded={mobileSidebarOpen}
                            aria-haspopup="dialog"
                            aria-controls="dashboard-mobile-sidebar"
                        >
                            <MenuIcon size={20} />
                        </button>
                        <div className="dashboard-logo-mark" aria-hidden="true">
                            <UtensilsCrossed size={17} />
                        </div>
                        <div className="dashboard-mobile-context">
                            <span className="dashboard-mobile-page-title">{activeTitle}</span>
                            {activeLocation && (
                                <span className="dashboard-mobile-location">{activeLocation.name}</span>
                            )}
                        </div>
                    </div>
                    <div className="dashboard-header-right">
                        <button
                            type="button"
                            onClick={() => setPaletteOpen(true)}
                            className="dashboard-menu-button"
                            aria-label={t('dashboard.search_placeholder', 'Jump to')}
                            aria-haspopup="dialog"
                        >
                            <Search size={18} />
                        </button>
                        <div className="dashboard-avatar">{user?.email?.[0]?.toUpperCase() || 'U'}</div>
                    </div>
                </div>
            </header>

            {/* Mobile Sidebar Overlay */}
            <AnimatePresence>
                {mobileSidebarOpen && (
                    <>
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            onClick={() => setMobileSidebarOpen(false)}
                            aria-hidden="true"
                            className="dashboard-overlay"
                        />
                        <motion.aside
                            role="dialog"
                            id="dashboard-mobile-sidebar"
                            aria-modal="true"
                            aria-label={t('dashboard.breadcrumb_home', 'Dashboard')}
                            initial={{ x: isRtl ? 320 : -320 }}
                            animate={{ x: 0 }}
                            exit={{ x: isRtl ? 320 : -320 }}
                            transition={{ type: 'spring', damping: 26, stiffness: 260 }}
                            className="dashboard-mobile-sidebar"
                        >
                            <SidebarContent
                                navSections={navSections}
                                isActive={isActive}
                                handleNavClick={handleNavClick}
                                handleLogout={handleLogout}
                                user={user}
                                setSidebarOpen={() => setMobileSidebarOpen(false)}
                                theme={theme}
                                toggleTheme={toggleTheme}
                                openPalette={() => {
                                    setMobileSidebarOpen(false);
                                    setPaletteOpen(true);
                                }}
                            />
                        </motion.aside>
                    </>
                )}
            </AnimatePresence>

            <div className="dashboard-container">
                {/* Desktop Sidebar */}
                <aside className={`dashboard-sidebar ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
                    <SidebarContent
                        navSections={navSections}
                        isActive={isActive}
                        handleNavClick={handleNavClick}
                        handleLogout={handleLogout}
                        user={user}
                        setSidebarOpen={setSidebarOpen}
                        theme={theme}
                        toggleTheme={toggleTheme}
                        openPalette={() => setPaletteOpen(true)}
                    />
                </aside>

                {/* Main Content */}
                <main
                    id="main-content"
                    tabIndex={-1}
                    className={`dashboard-main ${sidebarOpen ? 'main-expanded' : 'main-collapsed'} focus:outline-none`}
                >
                    {/* Desktop Header */}
                    <header className="dashboard-desktop-header">
                        <div className="dashboard-header-content">
                            <div className="dashboard-header-left">
                                <button
                                    onClick={() => setSidebarOpen(!sidebarOpen)}
                                    className="dashboard-menu-button"
                                    aria-label="Toggle sidebar"
                                >
                                    <MenuIcon size={20} />
                                </button>
                                <div>
                                    <div className="flex items-center gap-2 text-xs text-[color:var(--text-muted)] font-medium">
                                        <span>{t('dashboard.breadcrumb_home', 'Dashboard')}</span>
                                        <span className="opacity-50">/</span>
                                        <span className="text-[color:var(--text-secondary)]">{activeTitle}</span>
                                    </div>
                                    <h2 className="dashboard-current-page-title">{activeTitle}</h2>
                                </div>
                            </div>
                            <div className="dashboard-header-right">
                                {createOrderItem?.path && (
                                    <button
                                        type="button"
                                        onClick={() => navigate(createOrderItem.path!)}
                                        className="dashboard-header-primary"
                                    >
                                        <PlusCircle size={16} />
                                        <span>{createOrderItem.label}</span>
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => setPaletteOpen(true)}
                                    className="hidden md:inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-[color:var(--bg-tertiary)] border border-[color:var(--border-color)] text-sm text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:border-[color:var(--accent-color)] transition-all"
                                    aria-label={t('dashboard.search_placeholder', 'Jump to')}
                                    aria-haspopup="dialog"
                                >
                                    <Search size={16} />
                                    <span className="hidden lg:inline">
                                        {t('dashboard.search_placeholder', 'Jump to…')}
                                    </span>
                                    <kbd className="hidden lg:inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-[color:var(--bg-primary)] border border-[color:var(--border-color)] rounded">
                                        <CommandIcon size={10} />K
                                    </kbd>
                                </button>
                                <button
                                    onClick={toggleTheme}
                                    className="dashboard-theme-toggle"
                                    aria-label={theme === 'light' ? t('dashboard.dark_mode') : t('dashboard.light_mode')}
                                >
                                    {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
                                </button>
                                <LanguageSwitcher />
                                <div className="dashboard-user-info">
                                    <div className="dashboard-avatar-large">
                                        {user?.email?.[0]?.toUpperCase() || 'U'}
                                    </div>
                                    <div className="dashboard-user-details">
                                        <p className="dashboard-user-email">{user?.email}</p>
                                        <p className="dashboard-user-role">{t('dashboard.restaurant_owner')}</p>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </header>

                    {/* Page Content */}
                    <div className="dashboard-content">{children}</div>
                </main>
            </div>

            <nav
                className="dashboard-mobile-nav"
                aria-label={t('dashboard.breadcrumb_home', 'Dashboard')}
            >
                {mobileNavItems.map((item) => {
                    const Icon = item.icon;
                    const active = isActive(item.path);
                    return (
                        <button
                            key={item.id}
                            type="button"
                            onClick={() => handleNavClick(item.path)}
                            className={`dashboard-mobile-nav-item ${active ? 'nav-item-active' : ''}`}
                            aria-current={active ? 'page' : undefined}
                        >
                            <Icon size={19} />
                            <span>{item.label}</span>
                        </button>
                    );
                })}
            </nav>
            {/* Command Palette */}
            <CommandPalette
                open={paletteOpen}
                onClose={() => setPaletteOpen(false)}
                navSections={navSections}
                onNavigate={(path) => {
                    setPaletteOpen(false);
                    navigate(path);
                }}
            />

            {/* Floating role-aware management agent launcher */}
            <AgentLauncher
                role={role}
                orgId={orgId}
                locationId={locationId}
                restaurantId={restaurantId}
                ownerName={user?.email?.split('@')[0]}
                currency={activeLocation?.currency}
                language={i18n.language}
            />
        </div>
    );
};

interface SidebarContentProps {
    navSections: NavSection[];
    isActive: (path?: string) => boolean;
    handleNavClick: (path?: string) => void;
    handleLogout: () => void;
    user: FirebaseUser | null;
    setSidebarOpen?: (open: boolean) => void;
    theme?: string;
    toggleTheme?: () => void;
    openPalette: () => void;
}

const SidebarContent: React.FC<SidebarContentProps> = ({
    navSections,
    isActive,
    handleNavClick,
    handleLogout,
    user,
    setSidebarOpen,
    theme,
    toggleTheme,
    openPalette,
}) => {
    const { t } = useTranslation();
    const { role } = useOrganization();
    return (
        <div className="sidebar-content">
            {/* Logo */}
            <div className="sidebar-logo">
                <div className="sidebar-logo-content">
                    <div className="sidebar-brand">
                        <div className="sidebar-logo-icon">
                            <UtensilsCrossed className="sidebar-logo-icon-svg" size={20} />
                        </div>
                        <div>
                            <div className="sidebar-logo-title">OrdenAI</div>
                            <p className="sidebar-workspace-label">{t('dashboard.breadcrumb_home', 'Dashboard')}</p>
                        </div>
                    </div>
                    {setSidebarOpen && (
                        <button
                            type="button"
                            onClick={() => setSidebarOpen(false)}
                            className="sidebar-close-button"
                            aria-label={t('pages.common.cancel', 'Close')}
                        >
                            <X size={18} />
                        </button>
                    )}
                </div>
            </div>

            <div className="px-3 pb-3 sidebar-organization">
                <OrganizationSwitcher />
            </div>

            {/* Search button */}
            <div className="sidebar-search">
                <button
                    type="button"
                    onClick={openPalette}
                    className="sidebar-search-button"
                    aria-label={t('dashboard.search_placeholder', 'Jump to')}
                    aria-haspopup="dialog"
                >
                    <span className="flex items-center gap-2">
                        <Search size={14} />
                        {t('dashboard.search_placeholder', 'Jump to…')}
                    </span>
                    <kbd>
                        <CommandIcon size={10} />K
                    </kbd>
                </button>
            </div>

            {/* Navigation */}
            <nav className="sidebar-nav">
                {navSections.map((section) => (
                    <div key={section.id} className="sidebar-nav-section">
                        <p className="sidebar-nav-section-label">
                            {section.label}
                        </p>
                        <div className="sidebar-nav-items">
                            {section.items.map((item) => {
                                const Icon = item.icon;
                                const active = isActive(item.path);
                                return (
                                    <button
                                        key={item.id}
                                        type="button"
                                        onClick={() => handleNavClick(item.path)}
                                        className={`sidebar-nav-item ${active ? 'nav-item-active' : ''}`}
                                        aria-current={active ? 'page' : undefined}
                                    >
                                        <Icon size={18} />
                                        <span>{item.label}</span>
                                        {item.badge && <span className="sidebar-nav-badge">{item.badge}</span>}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                ))}
            </nav>

            {/* User Section */}
            <div className="sidebar-footer">
                <div className="flex items-center justify-between px-2 py-2 mb-2 border-b border-[color:var(--border-color)] lg:hidden">
                    <LanguageSwitcher />
                    <button
                        onClick={toggleTheme}
                        className="dashboard-theme-toggle"
                        aria-label={theme === 'light' ? t('dashboard.dark_mode') : t('dashboard.light_mode')}
                    >
                        {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
                    </button>
                </div>
                <div className="sidebar-user-card">
                    <div className="dashboard-avatar-large">
                        {user?.email?.[0]?.toUpperCase() || 'U'}
                    </div>
                    <div className="sidebar-user-info">
                        <p className="sidebar-user-email">{user?.email}</p>
                        <p className="sidebar-user-role capitalize">
                            {role?.replaceAll('_', ' ') || t('dashboard.restaurant_owner')}
                        </p>
                    </div>
                </div>
                <button onClick={handleLogout} className="sidebar-logout-button">
                    <LogOut size={18} />
                    <span>{t('dashboard.sign_out')}</span>
                </button>
            </div>
        </div>
    );
};

// ============ Command Palette ============
interface CommandPaletteProps {
    open: boolean;
    onClose: () => void;
    navSections: NavSection[];
    onNavigate: (path: string) => void;
}

const CommandPalette: React.FC<CommandPaletteProps> = ({ open, onClose, navSections, onNavigate }) => {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [highlight, setHighlight] = useState(0);
    const inputRef = useRef<HTMLInputElement>(null);

    const allItems = useMemo(
        () =>
            navSections.flatMap((s) =>
                s.items
                    .filter((i): i is NavItem & { path: string } => !!i.path)
                    .map((i) => ({ ...i, section: s.label }))
            ),
        [navSections]
    );

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return allItems;
        return allItems.filter(
            (i) =>
                i.label.toLowerCase().includes(q) ||
                i.section.toLowerCase().includes(q) ||
                i.id.includes(q)
        );
    }, [allItems, query]);

    useEffect(() => {
        if (open) {
            const timer = window.setTimeout(() => {
                setQuery('');
                setHighlight(0);
                inputRef.current?.focus();
            }, 60);
            return () => window.clearTimeout(timer);
        }
    }, [open]);

    useEffect(() => {
        const timer = window.setTimeout(() => {
            setHighlight((current) => {
                if (filtered.length === 0) return 0;
                return Math.min(current, filtered.length - 1);
            });
        }, 0);
        return () => window.clearTimeout(timer);
    }, [filtered.length]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (filtered.length > 0) {
                    setHighlight((h) => Math.min(h + 1, filtered.length - 1));
                }
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (filtered.length > 0) {
                    setHighlight((h) => Math.max(h - 1, 0));
                }
            } else if (e.key === 'Enter') {
                const item = filtered[highlight];
                if (item) {
                    e.preventDefault();
                    onNavigate(item.path);
                }
            } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, filtered, highlight, onNavigate, onClose]);

    return (
        <Modal
            open={open}
            onClose={onClose}
            size="lg"
            showCloseButton={false}
            title={null}
        >
            <div className="flex items-center gap-3 -mx-2 -mt-2 mb-3 pb-3 border-b border-[color:var(--border-color)]">
                <Search size={18} className="text-[color:var(--text-muted)] shrink-0" />
                <input
                    ref={inputRef}
                    type="text"
                    value={query}
                    onChange={(e) => {
                        setQuery(e.target.value);
                        setHighlight(0);
                    }}
                    placeholder={t('dashboard.palette_placeholder', 'Search pages, features, actions…')}
                    className="flex-1 bg-transparent border-none outline-none text-base text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)]"
                />
                <kbd className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] text-[color:var(--text-muted)]">
                    ESC
                </kbd>
            </div>

            <div className="max-h-[50vh] overflow-y-auto -mx-2">
                {filtered.length === 0 ? (
                    <div className="px-6 py-10 text-center text-sm text-[color:var(--text-muted)]">
                        {t('dashboard.palette_empty', 'Nothing matches your search.')}
                    </div>
                ) : (
                    <div className="flex flex-col gap-0.5 px-2">
                        {filtered.map((item, i) => {
                            const Icon = item.icon;
                            const active = i === highlight;
                            return (
                                <button
                                    key={item.id}
                                    onClick={() => onNavigate(item.path)}
                                    onMouseEnter={() => setHighlight(i)}
                                    className={`w-full text-left flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors ${
                                        active
                                            ? 'bg-[color:var(--accent-light)] text-[color:var(--accent-color)]'
                                            : 'hover:bg-[color:var(--bg-hover)] text-[color:var(--text-primary)]'
                                    }`}
                                >
                                    <Icon
                                        size={18}
                                        className={active ? 'text-[color:var(--accent-color)]' : 'text-[color:var(--text-secondary)]'}
                                    />
                                    <div className="flex-1 min-w-0">
                                        <div className="font-semibold text-sm truncate">{item.label}</div>
                                        <div className="text-[11px] text-[color:var(--text-muted)] truncate">{item.section}</div>
                                    </div>
                                    {active && <ArrowRight size={14} className="text-[color:var(--accent-color)]" />}
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>

            <div className="flex items-center justify-between pt-3 mt-3 -mx-2 border-t border-[color:var(--border-color)] text-[11px] text-[color:var(--text-muted)]">
                <div className="flex items-center gap-3">
                    <span className="flex items-center gap-1">
                        <kbd className="font-mono font-semibold px-1.5 py-0.5 rounded border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)]">
                            <ArrowUpDown size={12} />
                        </kbd>
                        {t('dashboard.palette_navigate', 'navigate')}
                    </span>
                    <span className="flex items-center gap-1">
                        <kbd className="font-mono font-semibold px-1.5 py-0.5 rounded border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)]">
                            <CornerDownLeft size={12} />
                        </kbd>
                        {t('dashboard.palette_select', 'select')}
                    </span>
                </div>
                <span>{filtered.length} {t('dashboard.palette_results', 'results')}</span>
            </div>
        </Modal>
    );
};

export default DashboardLayout;
