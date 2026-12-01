import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { getReengagementCampaign } from '../../services/aiService';
import { Sparkles, Users, MessageCircle, Loader2 } from 'lucide-react';

interface ReengagementWidgetProps {
    customers: Array<{ name: string; phone: string; totalOrders: number; totalSpent: number; lastOrderDate?: string; favoriteItems?: string[]; daysInactive: number }>;
    restaurantName?: string;
}

const ReengagementWidget: React.FC<ReengagementWidgetProps> = ({ customers, restaurantName }) => {
    const [result, setResult] = useState<{ customers: Array<{ customerName: string; phone: string; daysInactive: number; segment: string; messageTemplate: string; offerSuggestion: string }>; summary: string; totalAtRisk: number } | null>(null);
    const [loading, setLoading] = useState(false);
    const [showResults, setShowResults] = useState(false);
    const [expandedCustomer, setExpandedCustomer] = useState<number | null>(null);

    const lapsedCustomers = customers.filter(c => c.daysInactive > 7 && c.totalOrders > 0);

    const handleGenerate = async () => {
        if (lapsedCustomers.length === 0) return;
        setLoading(true);
        setShowResults(true);
        try {
            const res = await getReengagementCampaign({ customers: lapsedCustomers.slice(0, 20), restaurantName });
            setResult(res);
        } catch {
            /* silent */
        } finally {
            setLoading(false);
        }
    };

    if (lapsedCustomers.length === 0) return null;

    return (
        <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.14 }}
            style={{
                background: 'var(--bg-secondary, white)',
                borderRadius: '1.25rem',
                padding: 'clamp(1.25rem, 3vw, 1.75rem)',
                border: '1px solid var(--border-color, #e2e8f0)',
                boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                marginBottom: '0.5rem',
            }}
        >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: showResults ? '1rem' : 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem' }}>
                    <div style={{
                        padding: '0.5rem',
                        background: 'linear-gradient(135deg, #8b5cf6, #7c3aed)',
                        borderRadius: '0.625rem',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                        <Users size={18} style={{ color: 'white' }} />
                    </div>
                    <div>
                        <h2 style={{ fontWeight: 700, color: 'var(--text-primary)', margin: 0, fontSize: '1.125rem' }}>
                            Customer Re-engagement
                        </h2>
                        <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', margin: 0 }}>
                            {lapsedCustomers.length} lapsed customer{lapsedCustomers.length > 1 ? 's' : ''} — AI can craft win-back messages
                        </p>
                    </div>
                </div>
                <button
                    onClick={handleGenerate}
                    disabled={loading}
                    style={{
                        padding: '0.5rem 1.25rem',
                        background: loading ? 'var(--bg-tertiary)' : 'linear-gradient(135deg, #8b5cf6, #7c3aed)',
                        color: loading ? 'var(--text-secondary)' : 'white',
                        border: 'none',
                        borderRadius: '0.625rem',
                        fontWeight: 600,
                        fontSize: '0.875rem',
                        cursor: loading ? 'wait' : 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                    }}
                >
                    {loading ? <><Loader2 size={16} className="animate-spin" /> Analyzing...</> : <><Sparkles size={16} /> Generate Campaign</>}
                </button>
            </div>

            <AnimatePresence>
                {showResults && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} style={{ overflow: 'hidden' }}>
                        {loading ? (
                            <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-muted)' }}>
                                <Loader2 size={24} className="animate-spin" style={{ margin: '0 auto 0.5rem' }} />
                                <p style={{ margin: 0, fontSize: '0.875rem' }}>Crafting personalized re-engagement messages...</p>
                            </div>
                        ) : result ? (
                            <div>
                                {result.summary && (
                                    <div style={{
                                        padding: '0.75rem 1rem',
                                        background: 'rgba(139,92,246,0.06)',
                                        borderRadius: '0.75rem',
                                        fontSize: '0.8125rem',
                                        color: 'var(--text-secondary)',
                                        lineHeight: 1.6,
                                        marginBottom: '1rem',
                                        whiteSpace: 'pre-wrap',
                                    }}>
                                        {result.summary}
                                    </div>
                                )}
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', maxHeight: '400px', overflowY: 'auto' }}>
                                    {result.customers.map((c, i) => (
                                        <div key={i} style={{
                                            padding: '0.75rem 1rem',
                                            borderRadius: '0.75rem',
                                            background: 'var(--bg-tertiary, #f8fafc)',
                                            border: '1px solid var(--border-color)',
                                            cursor: 'pointer',
                                        }} onClick={() => setExpandedCustomer(expandedCustomer === i ? null : i)}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                <div>
                                                    <span style={{ fontWeight: 700, fontSize: '0.875rem' }}>{c.customerName}</span>
                                                    <span style={{
                                                        marginLeft: '0.5rem',
                                                        padding: '0.125rem 0.5rem',
                                                        borderRadius: '999px',
                                                        fontSize: '0.625rem',
                                                        fontWeight: 600,
                                                        background: c.segment.includes('VIP') ? '#f59e0b15' : '#3b82f615',
                                                        color: c.segment.includes('VIP') ? '#d97706' : '#2563eb',
                                                    }}>
                                                        {c.segment}
                                                    </span>
                                                </div>
                                                <span style={{ fontSize: '0.75rem', color: '#ef4444' }}>{c.daysInactive}d inactive</span>
                                            </div>
                                            <AnimatePresence>
                                                {expandedCustomer === i && (
                                                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} style={{ overflow: 'hidden' }}>
                                                        <div style={{ marginTop: '0.75rem', padding: '0.75rem', background: 'white', borderRadius: '0.5rem', border: '1px solid var(--border-color)' }}>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', marginBottom: '0.5rem' }}>
                                                                <MessageCircle size={14} style={{ color: '#22c55e' }} />
                                                                <span style={{ fontSize: '0.75rem', fontWeight: 600 }}>WhatsApp Message Template:</span>
                                                            </div>
                                                            <p style={{ fontSize: '0.8125rem', whiteSpace: 'pre-wrap', margin: '0 0 0.5rem 0', color: 'var(--text-primary)', lineHeight: 1.5 }}>{c.messageTemplate}</p>
                                                            <div style={{ fontSize: '0.75rem', color: '#8b5cf6', fontWeight: 600 }}>
                                                                Offer: {c.offerSuggestion}
                                                            </div>
                                                        </div>
                                                    </motion.div>
                                                )}
                                            </AnimatePresence>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ) : null}
                    </motion.div>
                )}
            </AnimatePresence>
        </motion.div>
    );
};

export default ReengagementWidget;
