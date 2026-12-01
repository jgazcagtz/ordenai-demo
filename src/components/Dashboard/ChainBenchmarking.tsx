import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { getChainBenchmarking } from '../../services/aiService';
import { Sparkles, Trophy, Medal, TrendingUp, AlertCircle, Loader2 } from 'lucide-react';

interface ChainBenchmarkingProps {
    locations: Array<{
        id: string;
        locationId: string;
        name: string;
        currency: string;
        totalOrders: number;
        totalRevenue: number;
        avgOrderValue: number;
        topProduct: string;
        totalProducts: number;
        customerCount: number;
        expenses: number;
    }>;
    period?: string;
}

const ChainBenchmarking: React.FC<ChainBenchmarkingProps> = ({ locations, period = 'All time' }) => {
    const [result, setResult] = useState<{
        rankings: Array<{ name: string; score: number; rank: number }>;
        locationInsights: Array<{ locationName: string; strengths: string[]; weaknesses: string[]; score: number; recommendation: string }>;
        bestPractices: Array<{ practice: string; from: string; applicableTo: string[] }>;
        summary: string;
    } | null>(null);
    const [loading, setLoading] = useState(false);
    const [showResults, setShowResults] = useState(false);

    if (locations.length < 2) return null;

    const handleAnalyze = async () => {
        setLoading(true);
        setShowResults(true);
        try {
            const res = await getChainBenchmarking({ locations, period });
            setResult(res);
        } catch { /* silent */ }
        finally { setLoading(false); }
    };

    const getRankIcon = (rank: number): React.ReactNode => {
        if (rank === 1) return <Trophy size={24} style={{ color: '#f59e0b' }} />;
        if (rank === 2 || rank === 3) return <Medal size={24} style={{ color: '#94a3b8' }} />;
        return <span style={{ fontSize: '1.25rem', fontWeight: 700 }}>#{rank}</span>;
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                style={{
                    background: 'var(--bg-secondary, white)',
                    borderRadius: '1.25rem',
                    padding: 'clamp(1.25rem, 3vw, 1.75rem)',
                    border: '1px solid var(--border-color, #e2e8f0)',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: showResults ? '1.5rem' : 0, flexWrap: 'wrap', gap: '1rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem' }}>
                        <div style={{
                            padding: '0.5rem',
                            background: 'linear-gradient(135deg, #06b6d4, #0891b2)',
                            borderRadius: '0.625rem',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                        }}>
                            <Trophy size={20} style={{ color: 'white' }} />
                        </div>
                        <div>
                            <h2 style={{ fontWeight: 700, color: 'var(--text-primary)', margin: 0, fontSize: '1.25rem' }}>
                                Chain Benchmarking
                            </h2>
                            <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', margin: 0 }}>
                                AI-powered cross-location performance analysis · {locations.length} locations · {period}
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={handleAnalyze}
                        disabled={loading}
                        style={{
                            padding: '0.625rem 1.5rem',
                            background: loading ? 'var(--bg-tertiary)' : 'linear-gradient(135deg, #06b6d4, #0891b2)',
                            color: loading ? 'var(--text-secondary)' : 'white',
                            border: 'none',
                            borderRadius: '0.75rem',
                            fontWeight: 600,
                            fontSize: '0.9375rem',
                            cursor: loading ? 'wait' : 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                        }}
                    >
                        {loading ? <><Loader2 size={18} className="animate-spin" /> Analyzing...</> : <><Sparkles size={18} /> Run Analysis</>}
                    </button>
                </div>

                <AnimatePresence>
                    {showResults && (
                        <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} style={{ overflow: 'hidden' }}>
                            {loading ? (
                                <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>
                                    <Loader2 size={32} className="animate-spin" style={{ margin: '0 auto 0.75rem' }} />
                                    <p style={{ margin: 0 }}>Comparing performance across all locations...</p>
                                </div>
                            ) : result ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                                    {/* Rankings */}
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem' }}>
                                        {result.rankings.map((r) => (
                                            <div key={r.name} style={{
                                                padding: '1rem',
                                                borderRadius: '0.75rem',
                                                background: r.rank === 1 ? 'linear-gradient(135deg, rgba(245,158,11,0.08), rgba(245,158,11,0.02))' : 'var(--bg-tertiary, #f8fafc)',
                                                border: r.rank === 1 ? '2px solid rgba(245,158,11,0.3)' : '1px solid var(--border-color)',
                                            }}>
                                                <div style={{ marginBottom: '0.25rem' }}>{getRankIcon(r.rank)}</div>
                                                <div style={{ fontWeight: 700, fontSize: '0.9375rem', marginBottom: '0.25rem' }}>{r.name}</div>
                                                <div style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
                                                    Score: <span style={{ fontWeight: 700, color: r.score >= 80 ? '#22c55e' : r.score >= 60 ? '#f59e0b' : '#ef4444' }}>{r.score}/100</span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>

                                    {/* Summary */}
                                    {result.summary && (
                                        <div style={{
                                            padding: '1rem 1.25rem',
                                            background: 'rgba(6,182,212,0.04)',
                                            borderRadius: '0.75rem',
                                            border: '1px solid rgba(6,182,212,0.1)',
                                            fontSize: '0.875rem',
                                            color: 'var(--text-primary)',
                                            lineHeight: 1.7,
                                            whiteSpace: 'pre-wrap',
                                        }}>
                                            {result.summary}
                                        </div>
                                    )}

                                    {/* Location Insights */}
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '0.75rem' }}>
                                        {result.locationInsights.map((insight) => (
                                            <div key={insight.locationName} style={{
                                                padding: '1rem',
                                                borderRadius: '0.75rem',
                                                background: 'var(--bg-tertiary, #f8fafc)',
                                                border: '1px solid var(--border-color)',
                                            }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                                                    <span style={{ fontWeight: 700, fontSize: '0.9375rem' }}>{insight.locationName}</span>
                                                    <span style={{
                                                        padding: '0.125rem 0.5rem',
                                                        borderRadius: '999px',
                                                        fontSize: '0.6875rem',
                                                        fontWeight: 600,
                                                        background: insight.score >= 80 ? '#22c55e15' : '#f59e0b15',
                                                        color: insight.score >= 80 ? '#16a34a' : '#d97706',
                                                    }}>
                                                        Score: {insight.score}
                                                    </span>
                                                </div>
                                                {insight.strengths.length > 0 && (
                                                    <div style={{ marginBottom: '0.5rem' }}>
                                                        <span style={{ fontSize: '0.6875rem', fontWeight: 600, color: '#22c55e' }}>Strengths:</span>
                                                        <ul style={{ margin: '0.25rem 0 0 0', paddingLeft: '1.25rem', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                                                            {insight.strengths.map((s, i) => <li key={i}>{s}</li>)}
                                                        </ul>
                                                    </div>
                                                )}
                                                {insight.weaknesses.length > 0 && (
                                                    <div style={{ marginBottom: '0.5rem' }}>
                                                        <span style={{ fontSize: '0.6875rem', fontWeight: 600, color: '#ef4444' }}>Areas to Improve:</span>
                                                        <ul style={{ margin: '0.25rem 0 0 0', paddingLeft: '1.25rem', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                                                            {insight.weaknesses.map((w, i) => <li key={i}>{w}</li>)}
                                                        </ul>
                                                    </div>
                                                )}
                                                <div style={{ fontSize: '0.75rem', color: '#06b6d4', fontStyle: 'italic' }}>
                                                    <AlertCircle size={12} style={{ display: 'inline', marginRight: '0.25rem' }} />
                                                    {insight.recommendation}
                                                </div>
                                            </div>
                                        ))}
                                    </div>

                                    {/* Best Practices */}
                                    {result.bestPractices.length > 0 && (
                                        <div>
                                            <h3 style={{ fontSize: '0.9375rem', fontWeight: 700, marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                                                <TrendingUp size={16} style={{ color: '#22c55e' }} /> Best Practices to Share
                                            </h3>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                                {result.bestPractices.map((bp, i) => (
                                                    <div key={i} style={{
                                                        padding: '0.75rem 1rem',
                                                        borderRadius: '0.625rem',
                                                        background: 'rgba(34,197,94,0.04)',
                                                        border: '1px solid rgba(34,197,94,0.1)',
                                                        fontSize: '0.8125rem',
                                                    }}>
                                                        <span style={{ fontWeight: 600 }}>{bp.practice}</span>
                                                        <span style={{ color: 'var(--text-secondary)' }}> — from </span>
                                                        <span style={{ fontWeight: 600, color: '#f59e0b' }}>{bp.from}</span>
                                                        <span style={{ color: 'var(--text-secondary)' }}> → apply to: </span>
                                                        <span style={{ fontWeight: 500 }}>{bp.applicableTo.join(', ')}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            ) : null}
                        </motion.div>
                    )}
                </AnimatePresence>
            </motion.div>
        </div>
    );
};

export default ChainBenchmarking;
