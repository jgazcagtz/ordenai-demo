import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import CanonicalStorefront from '../components/commerce/CanonicalStorefront';
import type { PublicCatalog } from '../types/enterprise';
import ChatbotSettings from '../components/ChatbotSettings';
import ProductManager from '../components/ProductManager';
import WebsiteTrainer from '../components/WebsiteTrainer';
import AgentShareKit from '../components/AgentShareKit';
import ChannelSetupWizard from '../components/ChannelSetupWizard';
import { getChatbotConfig } from '../services/chatbotConfig';
import { ExternalLink, Copy, CheckCircle, Settings, Package, Globe, Rocket, Loader2, Languages, QrCode, Smartphone, MessageCircle } from 'lucide-react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useToast } from '../hooks/useToast';
import type { ChatbotConfig } from '../types';
import { normalizeAgentLanguages } from '../utils/languages';
import {
    fetchPublicCatalog,
} from '../services/publicOrdering';
import { publishCatalog } from '../services/enterpriseApi';
import { useSearchParams } from 'react-router';


type AgentTab = 'settings' | 'products' | 'training' | 'channels';
const AGENT_TABS = new Set<AgentTab>([
    'settings',
    'products',
    'training',
    'channels',
]);

const ChatbotPage: React.FC = () => {
    const { user } = useAuth();
    const { t } = useTranslation();
    const toast = useToast();
    const {
        orgId,
        restaurantId,
        locationId,
        activeLocation,
    } = useRestaurantScope();
    const [searchParams] = useSearchParams();
    const requestedTab = searchParams.get('tab');
    
    const [storedDeployedUrl, setDeployedUrl] = useState('');
    const [copied, setCopied] = useState(false);
    const [activeTab, setActiveTab] = useState<AgentTab>(
        requestedTab && AGENT_TABS.has(requestedTab as AgentTab)
            ? requestedTab as AgentTab
            : 'settings'
    );
    const [config, setConfig] = useState<ChatbotConfig | null>(null);
    const [isDeploying, setIsDeploying] = useState(false);
    const [storedProductCount, setProductCount] = useState(0);
    const [publishedCatalog, setPublishedCatalog] = useState<PublicCatalog | null>(null);
    const activeLocationSlug = activeLocation?.slug || '';
    const usablePublishedCatalog = publishedCatalog?.published && publishedCatalog.orgId === orgId && publishedCatalog.locationId === locationId && publishedCatalog.slug === activeLocationSlug ? publishedCatalog : null;
    const deployedUrl = usablePublishedCatalog ? storedDeployedUrl : '';
    const productCount = usablePublishedCatalog ? storedProductCount : 0;

    useEffect(() => {
        if (requestedTab && AGENT_TABS.has(requestedTab as AgentTab)) {
            setActiveTab(requestedTab as AgentTab);
        }
    }, [requestedTab]);

    const handleDeploy = async () => {
        if (!user || !orgId || !locationId || !activeLocationSlug) return;
        setIsDeploying(true);
        try {
            const published = await publishCatalog({ orgId, locationId });
            const catalog = await fetchPublicCatalog(activeLocationSlug);
            if (catalog.orgId !== orgId || catalog.locationId !== locationId || !catalog.published || catalog.revision !== published.revision) throw new Error('publication_not_verified');
            setPublishedCatalog(catalog);
            setProductCount(catalog.items.length);
            setDeployedUrl(new URL('/menu/' + encodeURIComponent(catalog.slug), window.location.origin).href);
            toast.success(t('commerce.published', 'Catalog published and public link verified.'));
        } catch {
            toast.error(t('commerce.publish_error', 'Publication could not be verified. Review activation requirements.'));
        } finally { setIsDeploying(false); }
    };
    const loadConfig = useCallback(async () => {
        try {
            const chatbotConfig = await getChatbotConfig(restaurantId, user?.uid);
            setConfig(chatbotConfig);

        } catch (error) {
            console.error('Error loading chatbot config:', error);
        }
    }, [restaurantId, user?.uid]);

    useEffect(() => {
        void loadConfig();
        // Reload config every 5 seconds to check for deployment updates
        const interval = window.setInterval(() => void loadConfig(), 5000);
        return () => window.clearInterval(interval);
    }, [loadConfig]);

    useEffect(() => {
        let cancelled = false;
        if (!orgId || !locationId || !activeLocationSlug) return;
        void fetchPublicCatalog(activeLocationSlug).then(catalog => {
            if (cancelled) return;
            if (catalog.orgId !== orgId || catalog.locationId !== locationId) throw new Error('scope_mismatch');
            setPublishedCatalog(catalog);
            setProductCount(catalog.items.filter(item => item.available).length);
            setDeployedUrl(new URL('/menu/' + encodeURIComponent(catalog.slug), window.location.origin).href);
        }).catch(() => {
            if (!cancelled) { setPublishedCatalog(null); setDeployedUrl(''); setProductCount(0); }
        });
        return () => { cancelled = true; };
    }, [activeLocationSlug, orgId, locationId]);
    const handleCopyUrl = () => {
        if (deployedUrl) {
            navigator.clipboard.writeText(deployedUrl);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        }
    };

    const launchSteps = [
        {
            label: 'Business profile',
            description: 'Name, phone, address, and customer-facing welcome copy.',
            done: Boolean(config?.restaurantName && config?.welcomeMessage),
            icon: Settings,
        },
        {
            label: 'Menu ready',
            description: 'Add categories and products customers can order from the agent.',
            done: productCount >= 3,
            icon: Package,
        },
        {
            label: 'Languages',
            description: `${normalizeAgentLanguages(config?.supportedLanguages).length} languages enabled for locals and visitors.`,
            done: normalizeAgentLanguages(config?.supportedLanguages).length > 0,
            icon: Languages,
        },
        {
            label: 'Public link and QR',
            description: 'Share online or print for tables, counters, kiosks, and screens.',
            done: Boolean(deployedUrl),
            icon: QrCode,
        },
        {
            label: 'Device-ready',
            description: 'Responsive for phones, iPads, kiosks, and large displays.',
            done: config?.kioskModeEnabled ?? true,
            icon: Smartphone,
        },
    ];

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                    <h1 className="text-3xl font-extrabold text-slate-900 dark:text-white mb-2">{t('chatbot.title')}</h1>
                    <p className="text-slate-600 dark:text-slate-400">{t('chatbot.subtitle')}</p>
                </div>
                <div className="flex items-center gap-2 overflow-x-auto pb-2 sm:pb-0 sm:flex-wrap">
                    {deployedUrl ? (
                        <>
                            <div className="flex items-center gap-2 px-4 py-2 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800/30 rounded-lg whitespace-nowrap">
                                <CheckCircle className="text-green-600 dark:text-green-400" size={20} />
                                <span className="text-sm font-medium text-green-900 dark:text-green-300">{t('chatbot.deployed')}</span>
                            </div>
                            <button
                                onClick={handleCopyUrl}
                                className="flex items-center gap-2 px-4 py-2 bg-slate-100 dark:bg-white/5 hover:bg-slate-200 dark:hover:bg-white/10 text-slate-700 dark:text-slate-300 rounded-lg transition-colors whitespace-nowrap"
                            >
                                {copied ? <CheckCircle size={18} /> : <Copy size={18} />}
                                <span className="text-sm font-medium">{t('chatbot.copy_url')}</span>
                            </button>
                            <a
                                href={deployedUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-orange-500 to-orange-600 text-white rounded-lg hover:shadow-lg transition-all whitespace-nowrap"
                            >
                                <ExternalLink size={18} />
                                <span className="text-sm font-medium">{t('chatbot.open')}</span>
                            </a>
                            <button
                                onClick={handleDeploy}
                                disabled={isDeploying}
                                className="flex items-center gap-2 px-4 py-2 bg-emerald-100 dark:bg-emerald-900/20 hover:bg-emerald-200 dark:hover:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 rounded-lg transition-colors whitespace-nowrap"
                            >
                                {isDeploying ? <Loader2 size={18} className="animate-spin" /> : <Rocket size={18} />}
                                <span className="text-sm font-medium">Redeploy</span>
                            </button>
                        </>
                    ) : (
                        <button
                            onClick={handleDeploy}
                            disabled={isDeploying}
                            className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-orange-500 to-orange-600 text-white rounded-lg hover:shadow-lg transition-all"
                        >
                            {isDeploying ? <Loader2 size={18} className="animate-spin" /> : <Rocket size={18} />}
                            <span className="text-sm font-medium">Deploy Agent</span>
                        </button>
                    )}
                </div>
            </div>

            {/* Agent Launch Checklist */}
            <div className="grid grid-cols-1 xl:grid-cols-[1.15fr_0.85fr] gap-4">
                <section className="bento-card p-5 border border-neutral-200/50 dark:border-white/5 bg-white dark:bg-neutral-900 shadow-sm">
                    <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4 mb-5">
                        <div>
                            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-orange-50 dark:bg-orange-900/20 text-orange-700 dark:text-orange-300 text-xs font-extrabold uppercase tracking-[0.12em] mb-3">
                                <Globe size={14} />
                                Agent launch kit
                            </div>
                            <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white mb-2">
                                Serve every customer in their language
                            </h2>
                            <p className="text-slate-600 dark:text-slate-400 max-w-2xl">
                                OrdenAI turns your menu into a public AI ordering agent customers can open from a link, QR code, table tent, iPad, kiosk, or large in-store screen.
                            </p>
                        </div>
                        <button
                            onClick={handleDeploy}
                            disabled={isDeploying}
                            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 font-extrabold shadow-sm hover:shadow-md transition-all disabled:opacity-60"
                        >
                            {isDeploying ? <Loader2 size={18} className="animate-spin" /> : <Rocket size={18} />}
                            {deployedUrl ? 'Refresh share kit' : 'Publish agent'}
                        </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                        {launchSteps.map((step) => {
                            const Icon = step.icon;
                            return (
                                <div key={step.label} className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 p-3">
                                    <div className="flex items-center gap-2 mb-2">
                                        <span className={`w-8 h-8 rounded-lg flex items-center justify-center ${step.done ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300'}`}>
                                            {step.done ? <CheckCircle size={17} /> : <Icon size={17} />}
                                        </span>
                                        <span className="font-extrabold text-sm text-slate-900 dark:text-white">{step.label}</span>
                                    </div>
                                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400 m-0">{step.description}</p>
                                </div>
                            );
                        })}
                    </div>
                </section>

                <AgentShareKit
                    publicUrl={deployedUrl}
                    restaurantName={config?.restaurantName || 'OrdenAI'}
                    supportedLanguages={config?.supportedLanguages}
                    isActive={config?.isActive}
                    compact
                />
            </div>

            {/* Tab Navigation & Settings Area */}
            <div className="bento-card p-0 border border-neutral-200/50 dark:border-white/5 bg-white dark:bg-neutral-900 shadow-sm overflow-hidden flex flex-col">
                <div className="flex gap-2 overflow-x-auto overscroll-x-contain p-2 border-b border-neutral-200/50 dark:border-white/5 bg-slate-50/50 dark:bg-black/20">
                    {([
                        { id: 'settings', label: t('chatbot.settings'), icon: Settings },
                        { id: 'products', label: t('chatbot.products'), icon: Package },
                        { id: 'training', label: t('chatbot.training'), icon: Globe },
                        { id: 'channels', label: 'Channels', icon: MessageCircle },
                    ] as const).map((tab) => {
                        const Icon = tab.icon;
                        const isActive = activeTab === tab.id;
                        return (
                            <button
                                key={tab.id}
                                onClick={() => setActiveTab(tab.id)}
                                className={`relative flex shrink-0 items-center gap-2 px-4 py-3 rounded-xl font-semibold transition-colors duration-300 sm:flex-1 ${
                                    isActive ? 'text-orange-600' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-white/5'
                                }`}
                                style={{ justifyContent: 'center', whiteSpace: 'nowrap' }}
                            >
                                {isActive && (
                                    <motion.div
                                        layoutId="activeTabPill"
                                        className="absolute inset-0 bg-orange-500/10 dark:bg-orange-500/20 rounded-xl"
                                        transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                                    />
                                )}
                                <span className="relative z-10 flex items-center gap-2">
                                    <Icon size={18} />
                                    {tab.label}
                                </span>
                            </button>
                        );
                    })}
                </div>

                {/* Tab Content */}
                <div className="p-6 bg-transparent">
                    <motion.div
                        key={activeTab}
                        initial={{ opacity: 0, scale: 0.98 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{ duration: 0.3 }}
                    >
                        {activeTab === 'settings' && (
                            <ChatbotSettings
                                restaurantId={restaurantId}
                                orgId={orgId}
                                locationId={locationId}
                            />
                        )}
                        {activeTab === 'products' && <ProductManager restaurantId={restaurantId} isDemoMode={false} />}
                        {activeTab === 'training' && (
                            <WebsiteTrainer 
                                restaurantId={restaurantId}
                                isDemoMode={false}
                                config={config}
                                onTrainingComplete={() => loadConfig()}
                            />
                        )}
                        {activeTab === 'channels' && (
                            <ChannelSetupWizard restaurantId={restaurantId} webAgentUrl={deployedUrl} />
                        )}
                    </motion.div>
                </div>
            </div>

            {/* Chatbot Preview */}
            <div className="flex justify-center w-full">
                <div className="bento-card p-6 border border-neutral-200/50 dark:border-white/5 w-full max-w-md flex flex-col items-center">
                    <h2 className="text-xl font-extrabold text-slate-900 dark:text-white mb-6 bg-gradient-to-r from-orange-500 to-purple-500 bg-clip-text text-transparent">
                        {t('chatbot.preview')}
                    </h2>
                    
                    {/* iOS Mockup Bezel */}
                    <div className="relative w-full max-w-[320px] aspect-[9/19] rounded-[3rem] border-[8px] border-slate-900 dark:border-black shadow-2xl bg-white dark:bg-neutral-900 overflow-hidden ring-4 ring-neutral-200 dark:ring-neutral-800">
                        {/* Dynamic Island Mockup */}
                        <div className="absolute top-0 inset-x-0 mx-auto w-1/3 h-5 bg-slate-900 dark:bg-black rounded-b-3xl z-50"></div>
                        
                        <div className="w-full h-full overflow-y-auto pt-4">
                            {usablePublishedCatalog ? <CanonicalStorefront key={usablePublishedCatalog.orgId + ':' + usablePublishedCatalog.locationId} catalog={usablePublishedCatalog} counter/> : <p className="p-4">{t('commerce.published_required', 'Publish this location catalog before recording orders.')}</p>}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default ChatbotPage;

