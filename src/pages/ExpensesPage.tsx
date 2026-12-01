import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import { subscribeToExpenses, addExpense, updateExpense, deleteExpense, majorToMinor } from '../services/expenses';
import { DollarSign, Plus, Trash2, Edit2, TrendingDown, TrendingUp, PieChart, Calendar, Sparkles, Loader2, UtensilsCrossed, Users, Lightbulb, Megaphone, Wrench, Hammer, BarChart3, FileText, Home, RefreshCw, Pencil } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import type { Expense, ExpenseCategory } from '../types';
import { getExpenseAnalysis } from '../services/aiService';
import { currencyInputStep } from '../utils/currency';
import { dateKeyInTimeZone } from '../utils/dateTime';

const ExpensesWorkspace: React.FC = () => {
    const { t } = useTranslation();
    const { orgId, locationId, activeLocation } = useRestaurantScope();
    const locationTimeZone = activeLocation?.timezone || 'UTC';
    const todayDateKey = dateKeyInTimeZone(new Date(), locationTimeZone);
    const [expenses, setExpenses] = useState<Expense[]>([]);
    const [loading, setLoading] = useState(true);
    const [showModal, setShowModal] = useState(false);
    const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
    const [expensePendingDelete, setExpensePendingDelete] = useState<Expense | null>(null);
    const [deleteLoading, setDeleteLoading] = useState(false);
    const [selectedMonth, setSelectedMonth] = useState(
        () => todayDateKey.slice(0, 7)
    );
    const [form, setForm] = useState<{
        category: ExpenseCategory; amount: string; description: string; date: string; recurring: boolean;
    }>({
        category: 'ingredients', amount: '', description: '', date: todayDateKey, recurring: false,
    });

    const categoryConfig: Record<ExpenseCategory, { label: string; icon: React.ElementType; color: string }> = useMemo(() => ({
        ingredients: { label: t('pages.expenses.category_ingredients'), icon: UtensilsCrossed, color: '#ef4444' },
        rent: { label: t('pages.expenses.category_rent'), icon: Home, color: '#6366f1' },
        utilities: { label: t('pages.expenses.category_utilities'), icon: Lightbulb, color: '#f59e0b' },
        payroll: { label: t('pages.expenses.category_payroll'), icon: Users, color: '#3b82f6' },
        marketing: { label: t('pages.expenses.category_marketing'), icon: Megaphone, color: '#ec4899' },
        equipment: { label: t('pages.expenses.category_equipment'), icon: Wrench, color: '#8b5cf6' },
        maintenance: { label: t('pages.expenses.category_maintenance'), icon: Hammer, color: '#14b8a6' },
        other: { label: t('pages.expenses.category_other'), icon: FileText, color: '#6b7280' },
    }), [t]);

    // AI Expense Analysis
    const [aiAnalysis, setAiAnalysis] = useState('');
    const [aiLoading, setAiLoading] = useState(false);
    const [showAiAnalysis, setShowAiAnalysis] = useState(false);

    useEffect(() => {
        if (!orgId || !locationId) return;
        setLoading(true);
        const [year, month] = selectedMonth.split('-').map(Number);
        const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
        const unsubscribe = subscribeToExpenses({ orgId, locationId }, (data) => {
            setExpenses(data);
            setLoading(false);
        }, () => {
            setLoading(false);
        }, {
            startDate: `${selectedMonth}-01`,
            endDate: `${selectedMonth}-${String(lastDay).padStart(2, '0')}`,
        });
        return () => unsubscribe();
    }, [orgId, locationId, selectedMonth]);

    const currency = activeLocation?.currency || 'USD';
    const locale = activeLocation?.locale || undefined;
    const formatMoney = useMemo(() => new Intl.NumberFormat(locale, {
        style: 'currency',
        currency,
    }), [locale, currency]);

    const monthStart = `${selectedMonth}-01`;
    const [selectedYear, selectedMonthNumber] = selectedMonth
        .split('-')
        .map(Number);
    const selectedMonthLastDay = new Date(Date.UTC(
        selectedYear,
        selectedMonthNumber,
        0
    )).getUTCDate();
    const monthEnd = `${selectedMonth}-${String(
        selectedMonthLastDay
    ).padStart(2, '0')}`;
    const monthExpenses = expenses.filter(expense =>
        expense.currency === currency &&
        expense.date >= monthStart &&
        expense.date <= monthEnd
    );
    const excludedCurrencyCount = expenses.filter(expense =>
        expense.currency !== currency &&
        expense.date >= monthStart &&
        expense.date <= monthEnd
    ).length;

    const totalMonth = monthExpenses.reduce((s, e) => s + e.amount, 0);
    const byCategory = monthExpenses.reduce((acc, e) => {
        acc[e.category] = (acc[e.category] || 0) + e.amount;
        return acc;
    }, {} as Record<string, number>);

    const topCategory = Object.entries(byCategory).sort(([, a], [, b]) => b - a)[0];

    const handleAiAnalysis = async () => {
        setAiLoading(true);
        setShowAiAnalysis(true);
        try {
            const data = monthExpenses.map(e => ({
                category: e.category,
                amount: e.amount,
                description: e.description,
                date: e.date,
            }));
            const result = await getExpenseAnalysis({
                expenses: data,
                period: selectedMonth,
                currency,
                timeZone: locationTimeZone,
            });
            setAiAnalysis(result);
        } catch {
            setAiAnalysis(t('pages.expenses.ai_error'));
        } finally {
            setAiLoading(false);
        }
    };

    const handleSubmit = async () => {
        const amount = parseFloat(form.amount);
        if (!form.description || isNaN(amount) || amount <= 0) return;
        const amountMinor = majorToMinor(amount, currency);

        try {
            if (editingExpense) {
                const updated = await updateExpense(editingExpense.id, {
                    orgId,
                    locationId,
                    category: form.category,
                    amountMinor,
                    currency,
                    description: form.description,
                    date: form.date,
                    recurring: form.recurring,
                });
                setExpenses(current => current.map(expense =>
                    expense.id === updated.id ? updated : expense
                ));
            } else {
                const created = await addExpense({
                    orgId,
                    locationId,
                    category: form.category,
                    amountMinor,
                    currency,
                    description: form.description,
                    date: form.date,
                    recurring: form.recurring,
                });
                setExpenses(current => [created, ...current]);
            }
            setShowModal(false);
            setEditingExpense(null);
            setForm({ category: 'ingredients', amount: '', description: '', date: todayDateKey, recurring: false });
        } catch (e) {
            console.error('Error saving expense:', e);
        }
    };

    const handleDelete = async () => {
        if (!expensePendingDelete) return;
        setDeleteLoading(true);
        try {
            await deleteExpense(expensePendingDelete.id, { orgId, locationId });
            setExpenses(current => current.filter(
                expense => expense.id !== expensePendingDelete.id
            ));
            setExpensePendingDelete(null);
        } catch (e) {
            console.error('Error deleting:', e);
        } finally {
            setDeleteLoading(false);
        }
    };

    const openEdit = (expense: Expense) => {
        setEditingExpense(expense);
        setForm({
            category: expense.category,
            amount: expense.amount.toString(),
            description: expense.description,
            date: expense.date,
            recurring: expense.recurring || false,
        });
        setShowModal(true);
    };

    return (
        <div style={{ padding: '0.5rem' }}>
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div>
                    <h1 style={{ fontSize: '1.5rem', fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}><DollarSign size={24} /> {t('pages.expenses.title')}</h1>
                    <p style={{ color: '#888', fontSize: '0.85rem', margin: '0.25rem 0 0 0' }}>{t('pages.expenses.subtitle')}</p>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <button
                        onClick={handleAiAnalysis}
                        disabled={aiLoading || monthExpenses.length === 0}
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
                        {aiLoading ? t('pages.expenses.ai_loading') : t('pages.expenses.ai_button')}
                    </button>
                    <button onClick={() => { setEditingExpense(null); setForm({ category: 'ingredients', amount: '', description: '', date: todayDateKey, recurring: false }); setShowModal(true); }} style={{ padding: '0.5rem 1rem', borderRadius: '0.5rem', border: 'none', background: 'linear-gradient(135deg, #6366f1, #8b5cf6)', color: '#fff', cursor: 'pointer', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600 }}>
                        <Plus size={16} /> {t('pages.expenses.new_button')}
                    </button>
                </div>
            </div>

            {/* AI Analysis Panel */}
            <AnimatePresence>
                {showAiAnalysis && (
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
                                <span style={{ fontWeight: 700 }}>{t('pages.expenses.ai_title')}</span>
                                <button onClick={() => setShowAiAnalysis(false)} style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', fontSize: '1rem', color: '#888' }}>×</button>
                            </div>
                            {aiLoading ? (
                                <div style={{ textAlign: 'center', padding: '1rem', color: '#888' }}>
                                    <Loader2 size={20} className="animate-spin" style={{ margin: '0 auto 0.5rem' }} />
                                    <p style={{ margin: 0 }}>{t('pages.expenses.ai_working')}</p>
                                </div>
                            ) : aiAnalysis}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Month Selector */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1.25rem' }}>
                <Calendar size={16} style={{ color: '#888' }} />
                <input type="month" value={selectedMonth} onChange={e => setSelectedMonth(e.target.value)} style={{ padding: '0.4rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.85rem', background: 'transparent' }} />
            </div>
            {excludedCurrencyCount > 0 && (
                <p role="status" style={{ margin: '-0.75rem 0 1.25rem', color: 'var(--warning-700, #a16207)', fontSize: '0.8rem' }}>
                    {t(
                        'pages.expenses.currency_mismatch',
                        '{{count}} expense records in another currency are excluded from this location total.',
                        { count: excludedCurrencyCount }
                    )}
                </p>
            )}

            {/* Stats */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.75rem', marginBottom: '1.5rem' }}>
                <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} style={{ padding: '1rem', borderRadius: '0.75rem', background: 'var(--card-bg, #fff)', border: '1px solid var(--border-color, #e5e7eb)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                        <TrendingDown size={18} style={{ color: '#ef4444' }} />
                        <span style={{ fontSize: '0.75rem', color: '#888' }}>{t('pages.expenses.stat_total')}</span>
                    </div>
                    <div style={{ fontSize: '1.35rem', fontWeight: 700, color: '#ef4444' }}>{formatMoney.format(totalMonth)}</div>
                </motion.div>
                <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }} style={{ padding: '1rem', borderRadius: '0.75rem', background: 'var(--card-bg, #fff)', border: '1px solid var(--border-color, #e5e7eb)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                        <PieChart size={18} style={{ color: '#6366f1' }} />
                        <span style={{ fontSize: '0.75rem', color: '#888' }}>{t('pages.expenses.stat_count')}</span>
                    </div>
                    <div style={{ fontSize: '1.35rem', fontWeight: 700 }}>{monthExpenses.length}</div>
                </motion.div>
                {topCategory && (
                    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} style={{ padding: '1rem', borderRadius: '0.75rem', background: 'var(--card-bg, #fff)', border: '1px solid var(--border-color, #e5e7eb)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                            <TrendingUp size={18} style={{ color: '#f59e0b' }} />
                            <span style={{ fontSize: '0.75rem', color: '#888' }}>{t('pages.expenses.stat_top')}</span>
                        </div>
                        <div style={{ fontSize: '0.9rem', fontWeight: 700 }}>
                            {(() => { const Icon = categoryConfig[topCategory[0] as ExpenseCategory]?.icon; return Icon ? <Icon size={14} style={{ verticalAlign: 'middle' }} /> : null; })()} {categoryConfig[topCategory[0] as ExpenseCategory]?.label}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: '#888' }}>{formatMoney.format(topCategory[1])}</div>
                    </motion.div>
                )}
            </div>

            {/* Category Breakdown */}
            {Object.keys(byCategory).length > 0 && (
                <div style={{ marginBottom: '1.5rem', padding: '1rem', borderRadius: '0.75rem', background: 'var(--card-bg, #fff)', border: '1px solid var(--border-color, #e5e7eb)' }}>
                    <h3 style={{ margin: '0 0 0.75rem 0', fontSize: '0.9rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.35rem' }}><BarChart3 size={16} /> {t('pages.expenses.breakdown_title')}</h3>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {Object.entries(byCategory).sort(([, a], [, b]) => b - a).map(([cat, amount]) => {
                            const cfg = categoryConfig[cat as ExpenseCategory] || categoryConfig.other;
                            const pct = totalMonth > 0 ? (amount / totalMonth) * 100 : 0;
                            return (
                                <div key={cat} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                    <span style={{ width: 28, textAlign: 'center' }}><cfg.icon size={14} /></span>
                                    <span style={{ fontSize: '0.8rem', fontWeight: 600, width: 100 }}>{cfg.label}</span>
                                    <div style={{ flex: 1, height: 8, borderRadius: 4, background: 'var(--border-color, #e5e7eb)', overflow: 'hidden' }}>
                                        <motion.div initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.5 }} style={{ height: '100%', borderRadius: 4, background: cfg.color }} />
                                    </div>
                                    <span style={{ fontSize: '0.8rem', fontWeight: 700, minWidth: 80, textAlign: 'right' }}>{formatMoney.format(amount)}</span>
                                    <span style={{ fontSize: '0.7rem', color: '#888', minWidth: 40, textAlign: 'right' }}>{pct.toFixed(0)}%</span>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Expenses List */}
            {loading ? (
                <div style={{ textAlign: 'center', padding: '3rem', color: '#888' }}>{t('pages.common.loading')}</div>
            ) : monthExpenses.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '3rem 1rem', color: '#888' }}>
                    <DollarSign size={48} style={{ marginBottom: '1rem', opacity: 0.3 }} />
                    <p>{t('pages.expenses.empty')}</p>
                </div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                    {monthExpenses.map((expense, i) => {
                        const cfg = categoryConfig[expense.category] || categoryConfig.other;
                        return (
                            <motion.div key={expense.id} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.02 }} style={{ padding: '0.75rem 1rem', borderRadius: '0.5rem', background: 'var(--card-bg, #fff)', border: '1px solid var(--border-color, #e5e7eb)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                    <span style={{ fontSize: '1.25rem' }}><cfg.icon size={16} /></span>
                                    <div>
                                        <div style={{ fontWeight: 600, fontSize: '0.85rem' }}>{expense.description}</div>
                                        <div style={{ fontSize: '0.7rem', color: '#888', display: 'flex', gap: '0.5rem' }}>
                                            <span>{cfg.label}</span>
                                            <span>•</span>
                                            <span>{expense.date}</span>
                                            {expense.recurring && <span style={{ color: '#6366f1', display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}><RefreshCw size={12} /> {t('pages.expenses.field_recurring')}</span>}
                                        </div>
                                    </div>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                    <span style={{ fontWeight: 700, fontSize: '0.95rem', color: '#ef4444' }}>{formatMoney.format(-expense.amount)}</span>
                                    <button onClick={() => openEdit(expense)} style={{ padding: '0.3rem', borderRadius: '0.25rem', border: '1px solid var(--border-color, #e5e7eb)', background: 'transparent', cursor: 'pointer' }}>
                                        <Edit2 size={12} />
                                    </button>
                                    <button onClick={() => setExpensePendingDelete(expense)} style={{ padding: '0.3rem', borderRadius: '0.25rem', border: '1px solid #ef444430', background: 'transparent', color: '#ef4444', cursor: 'pointer' }}>
                                        <Trash2 size={12} />
                                    </button>
                                </div>
                            </motion.div>
                        );
                    })}
                </div>
            )}

            {/* Add/Edit Modal */}
            <AnimatePresence>
                {showModal && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowModal(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 9999, padding: '1rem' }}>
                        <motion.div initial={{ scale: 0.9, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.9, y: 20 }} onClick={e => e.stopPropagation()} style={{ background: 'var(--card-bg, #fff)', borderRadius: '1rem', padding: '1.5rem', width: '100%', maxWidth: 420 }}>
                             <h2 style={{ margin: '0 0 1.25rem 0', fontSize: '1.15rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                                {editingExpense ? <><Pencil size={18} /> {t('pages.expenses.edit_modal_title')}</> : <><DollarSign size={18} /> {t('pages.expenses.add_modal_title')}</>}
                            </h2>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                <div>
                                    <label style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>{t('pages.expenses.field_category')}</label>
                                    <select value={form.category} onChange={e => setForm(p => ({ ...p, category: e.target.value as ExpenseCategory }))} style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.9rem', background: 'transparent', boxSizing: 'border-box' }}>
                                        {Object.entries(categoryConfig).map(([key, cfg]) => (
                                            <option key={key} value={key}>{cfg.label}</option>
                                        ))}
                                    </select>
                                </div>
                                <div>
                                    <label style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>{t('pages.expenses.field_amount')}</label>
                                    <input type="number" value={form.amount} onChange={e => setForm(p => ({ ...p, amount: e.target.value }))} placeholder="0" step={currencyInputStep(currency)} min="0" style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.9rem', background: 'transparent', boxSizing: 'border-box' }} />
                                </div>
                                <div>
                                    <label style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>{t('pages.expenses.field_description')}</label>
                                    <input type="text" value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} placeholder={t('pages.expenses.field_description_placeholder')} style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.9rem', background: 'transparent', boxSizing: 'border-box' }} />
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))', gap: '0.75rem', alignItems: 'end' }}>
                                    <div>
                                        <label style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>{t('pages.expenses.field_date')}</label>
                                        <input type="date" value={form.date} onChange={e => setForm(p => ({ ...p, date: e.target.value }))} style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.9rem', background: 'transparent', boxSizing: 'border-box' }} />
                                    </div>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer', padding: '0.5rem 0' }}>
                                        <input type="checkbox" checked={form.recurring} onChange={e => setForm(p => ({ ...p, recurring: e.target.checked }))} />
                                        <RefreshCw size={14} style={{ verticalAlign: 'middle' }} /> {t('pages.expenses.field_recurring')}
                                    </label>
                                </div>
                            </div>
                            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1.25rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                                <button onClick={() => setShowModal(false)} style={{ padding: '0.5rem 1rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', background: 'transparent', cursor: 'pointer', fontSize: '0.85rem' }}>
                                    {t('pages.common.cancel')}
                                </button>
                                <button onClick={handleSubmit} disabled={!form.description || !form.amount} style={{ padding: '0.5rem 1rem', borderRadius: '0.5rem', border: 'none', background: 'linear-gradient(135deg, #6366f1, #8b5cf6)', color: '#fff', cursor: 'pointer', fontSize: '0.85rem', fontWeight: 600, opacity: form.description && form.amount ? 1 : 0.5 }}>
                                    {editingExpense ? t('pages.expenses.save_button') : t('pages.expenses.register_button')}
                                </button>
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>

            <ConfirmDialog
                open={expensePendingDelete !== null}
                title={t('pages.expenses.confirm_delete')}
                description={
                    expensePendingDelete
                        ? `${categoryConfig[expensePendingDelete.category].label} - ${formatMoney.format(expensePendingDelete.amount)}`
                        : undefined
                }
                confirmLabel={t('pages.common.delete')}
                cancelLabel={t('pages.common.cancel')}
                loading={deleteLoading}
                onClose={() => setExpensePendingDelete(null)}
                onConfirm={handleDelete}
            />
        </div>
    );
};

const ExpensesPage: React.FC = () => {
    const { orgId, locationId } = useRestaurantScope();
    return <ExpensesWorkspace key={`${orgId}:${locationId}`} />;
};

export default ExpensesPage;
