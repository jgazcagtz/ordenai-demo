import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import { listCustomers, subscribeToCustomers } from '../services/customers';
import { Users, Search, Phone, Mail, Star, DollarSign, TrendingUp, Sparkles, Loader2, FileText } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import type { Customer } from '../types';
import { getCustomerInsights } from '../services/aiService';
import {
    formatMinorCurrency,
    minorToMajor,
    resolveMinorAmount,
} from '../utils/currency';

const tagColors: Record<string, { bg: string; color: string }> = {
    VIP: { bg: '#f59e0b20', color: '#f59e0b' },
    frequent: { bg: '#22c55e20', color: '#22c55e' },
    regular: { bg: '#3b82f620', color: '#3b82f6' },
    new: { bg: '#8b5cf620', color: '#8b5cf6' },
};

const CustomersPage: React.FC = () => {
    const { t, i18n } = useTranslation();
    const {
        orgId,
        locationId,
        activeLocation,
        legacyOwnerId,
    } = useRestaurantScope();
    const locationCurrency = activeLocation?.currency || 'USD';
    const displayLocale =
        activeLocation?.locale ||
        i18n.resolvedLanguage ||
        i18n.language ||
        'en';
    const customerSpentMinor = (customer: Customer) =>
        resolveMinorAmount(
            customer.totalSpentMinor,
            customer.totalSpent,
            locationCurrency
        );
    const formatMoney = (minor: number) =>
        formatMinorCurrency(
            minor,
            locationCurrency,
            displayLocale
        );
    const [customers, setCustomers] = useState<Customer[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
    const [filterTag, setFilterTag] = useState<string>('all');

    // AI Insights
    const [aiInsights, setAiInsights] = useState('');
    const [aiLoading, setAiLoading] = useState(false);
    const [showAiInsights, setShowAiInsights] = useState(false);

    const handleAiInsights = async () => {
        setAiLoading(true);
        setShowAiInsights(true);
        try {
            const data = customers.slice(0, 50).map(c => ({
                name: c.name,
                totalOrders: c.totalOrders,
                totalSpent: minorToMajor(
                    customerSpentMinor(c),
                    locationCurrency
                ),
                tags: c.tags,
                favoriteItems: c.favoriteItems,
            }));
            const result = await getCustomerInsights(data);
            setAiInsights(result);
        } catch {
            setAiInsights(t('pages.customers.ai_error'));
        } finally {
            setAiLoading(false);
        }
    };

    useEffect(() => {
        if (!orgId || !locationId) return;
        let disposed = false;
        let receivedLiveData = false;
        const scope = {
            orgId,
            locationId,
            legacyRestaurantId: activeLocation?.legacyRestaurantId || legacyOwnerId,
        };
        setLoading(true);
        void listCustomers(scope).then((data) => {
            if (!disposed && !receivedLiveData) {
                setCustomers(data);
                setLoading(false);
            }
        }).catch((error) => {
            console.error('Error listing customers:', error);
            if (!disposed && !receivedLiveData) setLoading(false);
        });
        const unsubscribe = subscribeToCustomers(scope, (data) => {
            receivedLiveData = true;
            if (disposed) return;
            setCustomers(data);
            setLoading(false);
        }, () => {
            if (!disposed && !receivedLiveData) setLoading(false);
        });
        return () => {
            disposed = true;
            unsubscribe();
        };
    }, [
        activeLocation?.legacyRestaurantId,
        legacyOwnerId,
        locationId,
        orgId,
    ]);

    const filtered = customers.filter(c => {
        const matchSearch = !search || c.name.toLowerCase().includes(search.toLowerCase()) || (c.phone || '').includes(search);
        const matchTag = filterTag === 'all' || (c.tags && c.tags.includes(filterTag));
        return matchSearch && matchTag;
    });

    const totalSpentMinor = customers.reduce(
        (sum, customer) => sum + customerSpentMinor(customer),
        0
    );
    const stats = {
        total: customers.length,
        vip: customers.filter(c => c.tags?.includes('VIP')).length,
        newCustomers: customers.filter(c => c.tags?.includes('new')).length,
        avgSpentMinor: customers.length > 0
            ? Math.round(totalSpentMinor / customers.length)
            : 0,
    };

    const allTags = Array.from(new Set(customers.flatMap(c => c.tags || [])));

    return (
        <div style={{ padding: '0.5rem' }}>
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div>
                    <h1 style={{ fontSize: '1.5rem', fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}><Users size={24} /> {t('pages.customers.title')}</h1>
                    <p style={{ color: '#888', fontSize: '0.85rem', margin: '0.25rem 0 0 0' }}>{t('pages.customers.subtitle')}</p>
                </div>
                <button
                    onClick={handleAiInsights}
                    disabled={aiLoading || customers.length === 0}
                    style={{
                        padding: '0.5rem 1rem',
                        background: aiLoading ? 'var(--bg-tertiary, #f1f5f9)' : 'linear-gradient(135deg, #a855f7, #6366f1)',
                        color: aiLoading ? '#888' : 'white',
                        border: 'none',
                        borderRadius: '0.5rem',
                        fontWeight: 600,
                        fontSize: '0.85rem',
                        cursor: aiLoading ? 'wait' : 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                    }}
                >
                    {aiLoading ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
                    {aiLoading ? t('pages.customers.ai_loading') : t('pages.customers.ai_button')}
                </button>
            </div>

            {/* AI Insights Panel */}
            <AnimatePresence>
                {showAiInsights && (
                    <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        style={{ overflow: 'hidden', marginBottom: '1.25rem' }}
                    >
                        <div style={{
                            padding: '1rem',
                            borderRadius: '0.75rem',
                            background: 'linear-gradient(135deg, #a855f708, #6366f108)',
                            border: '1px solid #a855f730',
                            fontSize: '0.85rem',
                            lineHeight: 1.7,
                            whiteSpace: 'pre-wrap',
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
                                <Sparkles size={16} style={{ color: '#a855f7' }} />
                                <span style={{ fontWeight: 700 }}>{t('pages.customers.ai_title')}</span>
                                <button onClick={() => setShowAiInsights(false)} style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', fontSize: '1rem', color: '#888' }}>×</button>
                            </div>
                            {aiLoading ? (
                                <div style={{ textAlign: 'center', padding: '1rem', color: '#888' }}>
                                    <Loader2 size={20} className="animate-spin" style={{ margin: '0 auto 0.5rem' }} />
                                    <p style={{ margin: 0 }}>{t('pages.customers.ai_working')}</p>
                                </div>
                            ) : aiInsights}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Stats */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem', marginBottom: '1.5rem' }}>
                {[
                    { label: t('pages.customers.stat_total'), value: stats.total, color: '#6366f1', icon: <Users size={18} /> },
                    { label: t('pages.customers.stat_vip'), value: stats.vip, color: '#f59e0b', icon: <Star size={18} /> },
                    { label: t('pages.customers.stat_new'), value: stats.newCustomers, color: '#8b5cf6', icon: <TrendingUp size={18} /> },
                    { label: t('pages.customers.stat_avg_spent'), value: formatMoney(stats.avgSpentMinor), color: '#22c55e', icon: <DollarSign size={18} /> },
                ].map((stat, i) => (
                    <motion.div key={i} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} style={{ padding: '1rem', borderRadius: '0.75rem', background: 'var(--card-bg, #fff)', border: '1px solid var(--border-color, #e5e7eb)', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <div style={{ width: 36, height: 36, borderRadius: '0.5rem', display: 'flex', alignItems: 'center', justifyContent: 'center', background: `${stat.color}15`, color: stat.color }}>
                            {stat.icon}
                        </div>
                        <div>
                            <div style={{ fontSize: '1.1rem', fontWeight: 700 }}>{stat.value}</div>
                            <div style={{ fontSize: '0.7rem', color: '#888' }}>{stat.label}</div>
                        </div>
                    </motion.div>
                ))}
            </div>

            {/* Search & Filter */}
            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.25rem', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 200, position: 'relative' }}>
                    <Search size={16} style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: '#888' }} />
                    <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder={t('pages.customers.search_placeholder')} style={{ width: '100%', padding: '0.5rem 0.75rem 0.5rem 2.25rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.85rem', background: 'transparent', boxSizing: 'border-box' }} />
                </div>
                <div style={{ display: 'flex', gap: '0.35rem' }}>
                    <button onClick={() => setFilterTag('all')} style={{ padding: '0.35rem 0.7rem', borderRadius: '999px', border: filterTag === 'all' ? 'none' : '1px solid var(--border-color, #e5e7eb)', background: filterTag === 'all' ? 'linear-gradient(135deg, #6366f1, #8b5cf6)' : 'transparent', color: filterTag === 'all' ? '#fff' : 'inherit', cursor: 'pointer', fontSize: '0.75rem', fontWeight: 600 }}>
                        {t('pages.customers.filter_all')}
                    </button>
                    {allTags.map(tag => {
                        const tc = tagColors[tag] || { bg: '#6b728020', color: '#6b7280' };
                        return (
                            <button key={tag} onClick={() => setFilterTag(tag)} style={{ padding: '0.35rem 0.7rem', borderRadius: '999px', border: filterTag === tag ? 'none' : `1px solid ${tc.color}40`, background: filterTag === tag ? tc.color : tc.bg, color: filterTag === tag ? '#fff' : tc.color, cursor: 'pointer', fontSize: '0.75rem', fontWeight: 600, textTransform: 'capitalize' }}>
                                {tag}
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Customer List */}
            {loading ? (
                <div style={{ textAlign: 'center', padding: '3rem', color: '#888' }}>{t('pages.customers.loading')}</div>
            ) : filtered.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '3rem 1rem', color: '#888' }}>
                    <Users size={48} style={{ marginBottom: '1rem', opacity: 0.3 }} />
                    <p style={{ fontWeight: 600 }}>{t('pages.customers.empty_title')}</p>
                    <p style={{ fontSize: '0.85rem' }}>{t('pages.customers.empty_subtitle')}</p>
                </div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    {filtered.map((customer, i) => {
                        const isExpanded = selectedCustomer?.id === customer.id;
                        const customerDomId = customer.id.replace(/[^a-zA-Z0-9_-]/g, '-') || String(i);
                        const summaryId = `customer-${customerDomId}-summary`;
                        const detailsId = `customer-${customerDomId}-details`;

                        return (
                            <motion.article key={customer.id} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.02 }} style={{ borderRadius: '0.75rem', background: 'var(--card-bg, #fff)', border: `1px solid ${isExpanded ? '#6366f1' : 'var(--border-color, #e5e7eb)'}`, overflow: 'hidden', transition: 'border-color 0.2s' }}>
                                <button
                                    type="button"
                                    onClick={() => setSelectedCustomer(isExpanded ? null : customer)}
                                    aria-expanded={isExpanded}
                                    aria-controls={detailsId}
                                    aria-labelledby={summaryId}
                                    className="w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:var(--accent-color)]"
                                    style={{ padding: '1rem', border: 'none', borderRadius: 'inherit', background: 'transparent', color: 'inherit', cursor: 'pointer', display: 'block', font: 'inherit', textAlign: 'start' }}
                                >
                                    <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                                        <span style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                            <span style={{ width: 40, height: 40, borderRadius: '50%', background: 'linear-gradient(135deg, #6366f1, #8b5cf6)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.9rem', flexShrink: 0 }}>
                                                {customer.name[0]?.toUpperCase()}
                                            </span>
                                            <span style={{ display: 'block' }}>
                                                <span id={summaryId} style={{ fontWeight: 700, fontSize: '0.9rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                    {customer.name}
                                                    {customer.tags?.map(tag => {
                                                        const tc = tagColors[tag] || { bg: '#6b728020', color: '#6b7280' };
                                                        return (
                                                            <span key={tag} style={{ padding: '0.1rem 0.4rem', borderRadius: '999px', fontSize: '0.6rem', fontWeight: 600, background: tc.bg, color: tc.color, textTransform: 'uppercase' }}>
                                                                {tag}
                                                            </span>
                                                        );
                                                    })}
                                                </span>
                                                <span style={{ fontSize: '0.75rem', color: '#888', display: 'flex', gap: '0.75rem', marginTop: '0.15rem' }}>
                                                    <span style={{ display: 'flex', alignItems: 'center', gap: '0.2rem' }}><Phone size={11} /> {customer.phone}</span>
                                                    {customer.email && <span style={{ display: 'flex', alignItems: 'center', gap: '0.2rem' }}><Mail size={11} /> {customer.email}</span>}
                                                </span>
                                            </span>
                                        </span>
                                        <span style={{ display: 'flex', gap: '1rem', fontSize: '0.8rem' }}>
                                            <span style={{ textAlign: 'center' }}>
                                                <span style={{ display: 'block', fontWeight: 700, color: '#6366f1' }}>{customer.totalOrders}</span>
                                                <span style={{ display: 'block', fontSize: '0.65rem', color: '#888' }}>{t('pages.customers.col_orders')}</span>
                                            </span>
                                            <span style={{ textAlign: 'center' }}>
                                                <span style={{ display: 'block', fontWeight: 700, color: '#22c55e' }}>
                                                    {formatMoney(
                                                        customerSpentMinor(customer)
                                                    )}
                                                </span>
                                                <span style={{ display: 'block', fontSize: '0.65rem', color: '#888' }}>{t('pages.customers.col_spent')}</span>
                                            </span>
                                        </span>
                                    </span>
                                </button>

                            {/* Expanded Details */}
                            <AnimatePresence>
                                {isExpanded && (
                                    <motion.div id={detailsId} role="region" aria-labelledby={summaryId} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} style={{ margin: '0 1rem 1rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border-color, #e5e7eb)', overflow: 'hidden' }}>
                                        {customer.favoriteItems && customer.favoriteItems.length > 0 && (
                                            <div style={{ marginBottom: '0.5rem' }}>
                                                <div style={{ fontSize: '0.75rem', fontWeight: 600, marginBottom: '0.35rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}><Star size={13} /> {t('pages.customers.favorites')}</div>
                                                <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                                                    {customer.favoriteItems.slice(0, 5).map((item, idx) => (
                                                        <span key={idx} style={{ padding: '0.2rem 0.5rem', borderRadius: '999px', fontSize: '0.7rem', background: 'var(--border-color, #e5e7eb)' }}>
                                                            {item}
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                        {customer.notes && (
                                            <div style={{ fontSize: '0.8rem', color: '#888', padding: '0.5rem', borderRadius: '0.35rem', background: '#f59e0b10', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                                                <FileText size={13} /> {customer.notes}
                                            </div>
                                        )}
                                    </motion.div>
                                )}
                            </AnimatePresence>
                            </motion.article>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export default CustomersPage;
