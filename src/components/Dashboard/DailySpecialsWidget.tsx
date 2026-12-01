import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { getDailySpecials } from '../../services/aiService';
import { Sparkles, Tag, Loader2 } from 'lucide-react';
import { formatMajorCurrency } from '../../utils/currency';

interface DailySpecialsWidgetProps {
    products: Array<{ name: string; price: number; category: string; stockQuantity?: number; lowStockThreshold?: number; salesCount?: number }>;
    categories: string[];
    restaurantName?: string;
    currency: string;
    locale: string;
    timeZone: string;
}

const DailySpecialsWidget: React.FC<DailySpecialsWidgetProps> = ({
    products,
    categories,
    restaurantName,
    currency,
    locale,
    timeZone,
}) => {
    const [specials, setSpecials] = useState<Array<{ productName: string; category: string; originalPrice: number; suggestedPrice: number; discountPercent: number; reason: string; promoText: string }> | null>(null);
    const [summary, setSummary] = useState('');
    const [loading, setLoading] = useState(false);
    const [showResults, setShowResults] = useState(false);

    const dayOfWeek = new Intl.DateTimeFormat(locale || 'en', {
        weekday: 'long',
        timeZone,
    }).format(new Date());

    const handleGenerate = async () => {
        if (products.length === 0) return;
        setLoading(true);
        setShowResults(true);
        try {
            const result = await getDailySpecials({
                products,
                categories,
                dayOfWeek,
                restaurantName,
                currency,
                locale,
                timeZone,
            });
            setSpecials(result.specials);
            setSummary(result.summary);
        } catch {
            setSummary('Could not generate specials. Try again.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.12 }}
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
                        background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                        borderRadius: '0.625rem',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                        <Tag size={18} style={{ color: 'white' }} />
                    </div>
                    <div>
                        <h2 style={{ fontWeight: 700, color: 'var(--text-primary)', margin: 0, fontSize: '1.125rem' }}>
                            AI Daily Specials
                        </h2>
                        <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', margin: 0 }}>
                            Smart promotions based on inventory & sales {dayOfWeek}
                        </p>
                    </div>
                </div>
                <button
                    onClick={handleGenerate}
                    disabled={loading || products.length === 0}
                    style={{
                        padding: '0.5rem 1.25rem',
                        background: loading ? 'var(--bg-tertiary)' : 'linear-gradient(135deg, #f59e0b, #d97706)',
                        color: loading ? 'var(--text-secondary)' : 'white',
                        border: 'none',
                        borderRadius: '0.625rem',
                        fontWeight: 600,
                        fontSize: '0.875rem',
                        cursor: loading || products.length === 0 ? 'wait' : 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                    }}
                >
                    {loading ? <><Loader2 size={16} className="animate-spin" /> Thinking...</> : <><Sparkles size={16} /> Generate Specials</>}
                </button>
            </div>

            <AnimatePresence>
                {showResults && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} style={{ overflow: 'hidden' }}>
                        {loading ? (
                            <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-muted)' }}>
                                <Loader2 size={24} className="animate-spin" style={{ margin: '0 auto 0.5rem' }} />
                                <p style={{ margin: 0, fontSize: '0.875rem' }}>Crafting today's specials...</p>
                            </div>
                        ) : (
                            <div>
                                {specials && specials.length > 0 && (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1rem' }}>
                                        {specials.map((s, i) => (
                                            <div key={i} style={{
                                                padding: '1rem',
                                                borderRadius: '0.75rem',
                                                background: 'linear-gradient(135deg, rgba(245,158,11,0.06), rgba(217,119,6,0.03))',
                                                border: '1px solid rgba(245,158,11,0.2)',
                                                display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap',
                                            }}>
                                                <div style={{
                                                    padding: '0.375rem 0.75rem',
                                                    background: '#ef4444',
                                                    color: 'white',
                                                    borderRadius: '999px',
                                                    fontSize: '0.75rem',
                                                    fontWeight: 700,
                                                    flexShrink: 0,
                                                }}>
                                                    -{s.discountPercent}%
                                                </div>
                                                <div style={{ flex: 1, minWidth: '150px' }}>
                                                    <div style={{ fontWeight: 700, fontSize: '0.9375rem' }}>{s.productName}</div>
                                                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                                                        <span style={{ textDecoration: 'line-through', color: '#ef4444' }}>
                                                            {formatMajorCurrency(s.originalPrice, currency, locale)}
                                                        </span>
                                                        {' → '}
                                                        <span style={{ fontWeight: 700, color: '#22c55e' }}>
                                                            {formatMajorCurrency(s.suggestedPrice, currency, locale)}
                                                        </span>
                                                        {' · '}{s.reason}
                                                    </div>
                                                </div>
                                                <div style={{ fontSize: '0.75rem', color: '#d97706', fontStyle: 'italic', flexBasis: '100%', marginTop: '0.25rem' }}>
                                                    "{s.promoText}"
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                                {summary && (
                                    <div style={{
                                        padding: '0.75rem 1rem',
                                        background: 'var(--bg-tertiary, #f8fafc)',
                                        borderRadius: '0.75rem',
                                        fontSize: '0.8125rem',
                                        color: 'var(--text-secondary)',
                                        lineHeight: 1.6,
                                        whiteSpace: 'pre-wrap',
                                    }}>
                                        {summary}
                                    </div>
                                )}
                                {(!specials || specials.length === 0) && (
                                    <p style={{ fontSize: '0.875rem', color: 'var(--text-muted)', textAlign: 'center', padding: '1rem' }}>
                                        No specials generated. Try adding more products with inventory data.
                                    </p>
                                )}
                            </div>
                        )}
                    </motion.div>
                )}
            </AnimatePresence>

            <style>{`
                @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
            `}</style>
        </motion.div>
    );
};

export default DailySpecialsWidget;
