import React, { useState, useEffect } from 'react';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import { BarChart3, TrendingUp, TrendingDown, DollarSign, ShoppingBag, Package, Sparkles, Loader2 } from 'lucide-react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { getAnalyticsInsights } from '../services/aiService';
import {
    getDailyReports,
    type DailyReportCurrency,
} from '../services/reporting';
import {
    formatMinorCurrency,
    minorToMajor,
} from '../utils/currency';

interface SalesByDay {
    date: string;
    totalMinor: number;
    count: number;
}

interface TopProduct {
    name: string;
    quantity: number;
    revenueMinor: number;
    saleUnit?: string;
}

function localDateInTimezone(value: Date, timezone: string) {
    const parts = new Intl.DateTimeFormat('en', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(value);
    const mapped = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${mapped.year}-${mapped.month}-${mapped.day}`;
}

function shiftLocalDate(localDate: string, days: number) {
    const [year, month, day] = localDate.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day + days))
        .toISOString()
        .slice(0, 10);
}

const ReportsPage: React.FC = () => {
    const { t, i18n } = useTranslation();
    const { orgId, locationId, activeLocation, role } = useRestaurantScope();

    const [currencyReports, setCurrencyReports] = useState<DailyReportCurrency[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [aiInsights, setAiInsights] = useState<string | null>(null);
    const [aiLoading, setAiLoading] = useState(false);
    const [dateRange, setDateRange] = useState<'7' | '30' | '90'>('30');
    const [chosenCurrency, setChosenCurrency] = useState('');
    const [outstandingAsOf, setOutstandingAsOf] = useState('');
    const [rebuilding, setRebuilding] = useState(false);
    const es = i18n.language.startsWith('es');

    useEffect(() => {
        let cancelled = false;
        const fetchReports = async () => {
            if (!orgId || !locationId) {
                setCurrencyReports([]);
                setLoading(false);
                return;
            }
            setLoading(true);
            setLoadError('');
            try {
                const timezone = activeLocation?.timezone || 'UTC';
                const endDate = localDateInTimezone(new Date(), timezone);
                const startDate = shiftLocalDate(
                    endDate,
                    -(Number(dateRange) - 1)
                );
                const report = await getDailyReports({
                    orgId,
                    locationId,
                    startDate,
                    endDate,
                });
                if (!cancelled) {
                    setCurrencyReports(report.currencies);
                    setOutstandingAsOf(report.outstandingAsOf);
                }
            } catch {
                if (!cancelled) {
                    setCurrencyReports([]);
                    setLoadError(t(
                        'reports.load_error',
                        'Reports could not be loaded. Try again.'
                    ));
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        void fetchReports();
        return () => {
            cancelled = true;
        };
    }, [
        activeLocation?.timezone,
        dateRange,
        locationId,
        orgId,
        t,
    ]);

    const currencies = currencyReports.map((report) => report.currency);
    const preferredCurrency = chosenCurrency || activeLocation?.currency || currencies[0] || 'USD';
    const selectedReport = currencyReports.find(
        (report) => report.currency === preferredCurrency
    ) || currencyReports[0];
    const reportCurrency = selectedReport?.currency || preferredCurrency;
    const formatMoney = (valueMinor: number) =>
        formatMinorCurrency(valueMinor, reportCurrency, i18n.language);
    const totalRevenueMinor = selectedReport?.revenueMinor || 0;
    const totalExpensesMinor = selectedReport?.operatingExpensesMinor || 0;
    const netProfitMinor = selectedReport?.operatingResultMinor || 0;
    const avgOrderValueMinor = selectedReport?.averageOrderMinor || 0;
    const totalRevenue = minorToMajor(totalRevenueMinor, reportCurrency);
    const avgOrderValue = minorToMajor(avgOrderValueMinor, reportCurrency);
    const orderCount = selectedReport?.orderCount || 0;
    const salesByDay: SalesByDay[] = (selectedReport?.days || []).map((day) => ({
        date: day.date,
        totalMinor: day.revenueMinor,
        count: day.orderCount,
    }));
    const topProducts: TopProduct[] = (selectedReport?.products || [])
        .slice(0, 10)
        .map((product) => ({
            name: product.name,
            quantity: product.quantity,
            revenueMinor: product.revenueMinor,
            saleUnit: product.saleUnit,
        }));
    const statusCounts = Object.fromEntries(
        (selectedReport?.channels || []).map((channel) => [
            channel.channel,
            channel.orderCount,
        ])
    );

    const handleRebuild = async () => {
        if (!orgId || !locationId) return;
        setRebuilding(true);
        setLoadError('');
        try {
            const endDate = localDateInTimezone(new Date(), activeLocation?.timezone || 'UTC');
            const report = await getDailyReports({ orgId, locationId, startDate: shiftLocalDate(endDate, -(Number(dateRange) - 1)), endDate, rebuild: true });
            setCurrencyReports(report.currencies);
            setOutstandingAsOf(report.outstandingAsOf);
        } catch (error) {
            setLoadError(error instanceof Error ? error.message : t('reports.load_error', 'Reports could not be loaded. Try again.'));
        } finally { setRebuilding(false); }
    };

    const handleGetAIInsights = async () => {
        setAiLoading(true);
        setAiInsights(null);
        try {
            const insights = await getAnalyticsInsights({
                totalRevenue,
                orderCount,
                avgOrderValue,
                topProducts: topProducts.slice(0, 5).map((product) => ({
                    name: product.name,
                    quantity: product.quantity,
                    revenue: minorToMajor(
                        product.revenueMinor,
                        reportCurrency
                    ),
                })),
                salesByDay: salesByDay.slice(-14).map((day) => ({
                    date: day.date,
                    count: day.count,
                    total: minorToMajor(day.totalMinor, reportCurrency),
                })),
                statusCounts,
            });
            setAiInsights(insights);
        } catch (error) {
            console.error('AI insights error:', error);
            setAiInsights(t('reports.ai_error', 'Could not generate insights. Please try again.'));
        } finally {
            setAiLoading(false);
        }
    };

    if (loading) {
        return (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '300px' }}>
                <Loader2 size={32} className="animate-spin" style={{ color: 'var(--orange-500)' }} />
            </div>
        );
    }

    return (
        <div className="dashboard-page">
            <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                style={{
                    background: 'linear-gradient(135deg, var(--orange-500) 0%, var(--orange-600) 100%)',
                    borderRadius: '1.25rem',
                    padding: 'clamp(1.5rem, 3vw, 2rem)',
                    color: 'white',
                    marginBottom: '1.5rem',
                    boxShadow: '0 8px 24px -8px rgba(249, 115, 22, 0.4)',
                }}
            >
                <h1 style={{ fontSize: 'clamp(1.5rem, 3vw, 2rem)', fontWeight: 800, margin: '0 0 0.5rem 0' }}>
                    {t('reports.title', 'Reports & Analytics')}
                </h1>
                <p style={{ margin: 0, opacity: 0.95, fontSize: '0.9375rem' }}>
                    {t('reports.subtitle', 'Track sales, top products, and get AI-powered insights')}
                </p>
            </motion.div>

            {/* Date Range */}
            <div style={{ marginBottom: '1.5rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                {(['7', '30', '90'] as const).map((range) => (
                    <button
                        key={range}
                        onClick={() => setDateRange(range)}
                        style={{
                            padding: '0.5rem 1rem',
                            borderRadius: '0.5rem',
                            border: dateRange === range ? '2px solid var(--orange-500)' : '1px solid var(--border-color)',
                            background: dateRange === range ? 'var(--orange-50)' : 'var(--bg-secondary)',
                            color: dateRange === range ? 'var(--orange-700)' : 'var(--text-primary)',
                            fontWeight: 600,
                            cursor: 'pointer',
                            fontSize: '0.875rem',
                        }}
                    >
                        {range} {t('reports.days', 'days')}
                    </button>
                ))}
                {['org_owner', 'org_admin', 'location_manager'].includes(role || '') && <button type="button" onClick={() => void handleRebuild()} disabled={rebuilding} className="btn btn-secondary">
                    {rebuilding ? <Loader2 size={16} className="animate-spin" /> : null}
                    {es ? 'Actualizar cifras' : 'Refresh figures'}
                </button>}
                {currencies.length > 1 && <select aria-label={es ? 'Moneda del informe' : 'Report currency'} value={reportCurrency} onChange={event => setChosenCurrency(event.target.value)}>
                    {currencies.map(currency => <option key={currency} value={currency}>{currency}</option>)}
                </select>}
            </div>

            <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                {es ? 'Ventas por fecha de finalización; pedidos antiguos sin esa fecha usan la fecha de creación. Cobros y devoluciones por fecha del movimiento.' : 'Sales use completion dates; older orders without one use their creation date. Collections and refunds use their event dates.'}
            </p>
            {selectedReport?.needsRebuild && <p role="status" style={{ color: 'var(--warning-700)' }}>
                {es ? 'Este informe usa cifras anteriores. Un administrador debe actualizar las cifras para ver impuestos, costos y cobros.' : 'This report uses older figures. An administrator must refresh it to show taxes, costs, and collections.'}
            </p>}

            {loadError && (
                <div role="alert" style={{
                    marginBottom: '1rem',
                    padding: '0.875rem 1rem',
                    borderRadius: '0.75rem',
                    border: '1px solid var(--error-300, #fca5a5)',
                    background: 'var(--error-50, #fef2f2)',
                    color: 'var(--error-900, #7f1d1d)',
                }}>
                    {loadError}
                </div>
            )}

            {currencies.length > 1 && (
                <div
                    role="status"
                    style={{
                        marginBottom: '1rem',
                        padding: '0.875rem 1rem',
                        borderRadius: '0.75rem',
                        border: '1px solid var(--warning-300, #fcd34d)',
                        background: 'var(--warning-50, #fffbeb)',
                        color: 'var(--warning-900, #78350f)',
                    }}
                >
                    {t(
                        'reports.mixed_currency_notice',
                        'This view never combines currencies. Totals currently show {{currency}} only.',
                        { currency: reportCurrency }
                    )}
                </div>
            )}

            {/* Summary Cards */}
            <div className="dashboard-grid" style={{ marginBottom: '2rem' }}>
                <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.1 }}
                    className="dashboard-stat-card"
                >
                    <DollarSign size={24} style={{ color: 'var(--orange-500)' }} />
                    <h3 style={{ color: 'var(--text-secondary)', fontSize: '0.8125rem', marginBottom: '0.5rem' }}>
                        {es ? 'Ventas brutas (con impuestos)' : 'Gross sales (including tax)'}
                    </h3>
                    <p style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--orange-600)', margin: 0 }}>
                        {formatMoney(totalRevenueMinor)}
                    </p>
                </motion.div>
                <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.2 }}
                    className="dashboard-stat-card"
                >
                    <ShoppingBag size={24} style={{ color: 'var(--green-500)' }} />
                    <h3 style={{ color: 'var(--text-secondary)', fontSize: '0.8125rem', marginBottom: '0.5rem' }}>
                        {t('reports.orders', 'Orders')}
                    </h3>
                    <p style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--green-600)', margin: 0 }}>
                        {orderCount}
                    </p>
                </motion.div>
                <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.3 }}
                    className="dashboard-stat-card"
                >
                    <TrendingUp size={24} style={{ color: 'var(--blue-500)' }} />
                    <h3 style={{ color: 'var(--text-secondary)', fontSize: '0.8125rem', marginBottom: '0.5rem' }}>
                        {t('reports.avg_order', 'Avg. Order Value')}
                    </h3>
                    <p style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--blue-600)', margin: 0 }}>
                        {formatMoney(avgOrderValueMinor)}
                    </p>
                </motion.div>
                <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.4 }}
                    className="dashboard-stat-card"
                >
                    <TrendingDown size={24} style={{ color: 'var(--red-500)' }} />
                    <h3 style={{ color: 'var(--text-secondary)', fontSize: '0.8125rem', marginBottom: '0.5rem' }}>
                        {es ? 'Gastos operativos' : 'Operating expenses'}
                    </h3>
                    <p style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--red-600)', margin: 0 }}>
                        {selectedReport?.needsRebuild ? '—' : formatMoney(totalExpensesMinor)}
                    </p>
                </motion.div>
                <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.5 }}
                    className="dashboard-stat-card"
                >
                    <DollarSign size={24} style={{ color: 'var(--green-500)' }} />
                    <h3 style={{ color: 'var(--text-secondary)', fontSize: '0.8125rem', marginBottom: '0.5rem' }}>
                        {es ? 'Resultado operativo estimado' : 'Estimated operating result'}
                    </h3>
                    <p style={{ fontSize: '1.75rem', fontWeight: 800, color: netProfitMinor < 0 ? 'var(--red-600)' : 'var(--green-600)', margin: 0 }}>
                        {selectedReport?.needsRebuild ? '—' : formatMoney(netProfitMinor)}
                    </p>
                </motion.div>
            </div>

            {!selectedReport?.needsRebuild && <section aria-label={es ? 'Desglose financiero' : 'Financial breakdown'} style={{ marginBottom: '2rem' }}>
                <div className="dashboard-grid">
                    {([
                        [es ? 'Impuesto en ventas' : 'Sales tax', selectedReport?.salesTaxMinor],
                        [es ? 'Ventas netas sin impuestos ni créditos' : 'Net sales after tax and credits', selectedReport?.netSalesMinor],
                        [es ? 'Costo vendido menos costo devuelto' : 'Cost of goods after restocked returns', selectedReport?.netCostOfGoodsMinor],
                        [es ? 'Margen bruto estimado' : 'Estimated gross margin', selectedReport?.grossMarginMinor],
                        [es ? 'Compras de ingredientes (separadas del costo vendido)' : 'Ingredient purchases (separate from cost of goods)', selectedReport?.inventoryPurchasesMinor],
                        [es ? 'Cobros registrados' : 'Recorded collections', selectedReport?.collectionMinor],
                        [es ? 'Dinero devuelto' : 'Money refunded', selectedReport?.refundMinor],
                        [es ? 'Créditos sobre ventas (con impuestos)' : 'Sales credits (including tax)', selectedReport?.creditNoteMinor],
                        [es ? 'Cobros menos devoluciones' : 'Collections less refunds', selectedReport?.netCollectionsMinor],
                        [es ? 'Saldo pendiente actual' : 'Current outstanding balance', selectedReport?.outstandingMinor],
                        [es ? 'Fiado pendiente actual' : 'Current customer credit balance', selectedReport?.creditOutstandingMinor],
                    ] as const).map(([label, value]) => <div key={label} className="dashboard-stat-card">
                        <h3 style={{ color: 'var(--text-secondary)', fontSize: '0.8125rem' }}>{label}</h3>
                        <p style={{ fontSize: '1.4rem', fontWeight: 700 }}>{formatMoney(value || 0)}</p>
                    </div>)}
                </div>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                    {es ? `${selectedReport?.costUnknownOrderCount || 0} pedidos sin costo completo. El margen y el resultado son estimaciones; no incluyen costos desconocidos.` : `${selectedReport?.costUnknownOrderCount || 0} orders have incomplete costs. Margin and operating result are estimates that exclude unknown costs.`}
                    {' '}{es ? 'Los saldos actuales no se limitan al periodo seleccionado.' : 'Current balances include all dates.'}
                    {outstandingAsOf && ` (${new Date(outstandingAsOf).toLocaleString(i18n.language)})`}
                </p>
            </section>}

            {/* AI Insights */}
            <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.4 }}
                style={{
                    background: 'linear-gradient(135deg, rgba(249, 115, 22, 0.08) 0%, rgba(234, 88, 12, 0.04) 100%)',
                    borderRadius: '1rem',
                    padding: '1.5rem',
                    border: '1px solid rgba(249, 115, 22, 0.2)',
                    marginBottom: '2rem',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
                    <Sparkles size={24} style={{ color: 'var(--orange-500)' }} />
                    <h2 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0 }}>
                        {t('reports.ai_insights', 'AI-Powered Insights')}
                    </h2>
                </div>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.9375rem', marginBottom: '1rem' }}>
                    {t('reports.ai_insights_desc', 'Get personalized recommendations based on your sales data')}
                </p>
                <button
                    onClick={handleGetAIInsights}
                    disabled={aiLoading || orderCount === 0}
                    style={{
                        padding: '0.625rem 1.25rem',
                        background: 'var(--orange-500)',
                        color: 'white',
                        border: 'none',
                        borderRadius: '0.5rem',
                        fontWeight: 600,
                        cursor: aiLoading || orderCount === 0 ? 'not-allowed' : 'pointer',
                        opacity: aiLoading || orderCount === 0 ? 0.7 : 1,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                    }}
                >
                    {aiLoading ? (
                        <>
                            <Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} />
                            {t('reports.generating', 'Generating...')}
                        </>
                    ) : (
                        <>
                            <Sparkles size={18} />
                            {t('reports.get_insights', 'Get AI Insights')}
                        </>
                    )}
                </button>
                {aiInsights && (
                    <div style={{
                        marginTop: '1.5rem',
                        padding: '1rem',
                        background: 'var(--bg-primary)',
                        borderRadius: '0.75rem',
                        border: '1px solid var(--border-color)',
                        whiteSpace: 'pre-wrap',
                        fontSize: '0.9375rem',
                        lineHeight: 1.7,
                    }}>
                        {aiInsights}
                    </div>
                )}
            </motion.div>

            {/* Top Products */}
            <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.5 }}
                style={{
                    background: 'var(--bg-secondary)',
                    borderRadius: '1rem',
                    padding: '1.5rem',
                    border: '1px solid var(--border-color)',
                    marginBottom: '2rem',
                }}
            >
                <h2 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <Package size={22} />
                    {t('reports.top_products', 'Top Products')}
                </h2>
                {topProducts.length === 0 ? (
                    <p style={{ color: 'var(--text-secondary)', margin: 0 }}>{t('reports.no_data', 'No sales data in this period')}</p>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {topProducts.map((p, i) => (
                            <div
                                key={p.name}
                                style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    padding: '0.75rem',
                                    background: 'var(--bg-primary)',
                                    borderRadius: '0.5rem',
                                    border: '1px solid var(--border-color)',
                                }}
                            >
                                <span style={{ fontWeight: 600 }}>#{i + 1} {p.name}</span>
                                <span style={{ color: 'var(--text-secondary)' }}>
                                    {new Intl.NumberFormat(i18n.language).format(p.quantity)} {p.saleUnit || (es ? 'vendidos' : 'sold')} · {formatMoney(p.revenueMinor)}
                                </span>
                            </div>
                        ))}
                    </div>
                )}
            </motion.div>

            {/* Sales Chart (Simple bar representation) */}
            {salesByDay.length > 0 && (
                <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.6 }}
                    style={{
                        background: 'var(--bg-secondary)',
                        borderRadius: '1rem',
                        padding: '1.5rem',
                        border: '1px solid var(--border-color)',
                    }}
                >
                    <h2 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <BarChart3 size={22} />
                        {t('reports.sales_trend', 'Sales Trend')}
                    </h2>
                    <div style={{ display: 'flex', gap: '4px', alignItems: 'flex-end', minHeight: '120px', flexWrap: 'wrap' }}>
                        {salesByDay.map((day) => {
                            const maxTotal = Math.max(
                                ...salesByDay.map(d => d.totalMinor),
                                1
                            );
                            const height = (day.totalMinor / maxTotal) * 100;
                            return (
                                <div
                                    key={day.date}
                                    title={`${day.date}: ${formatMoney(day.totalMinor)} (${day.count} orders)`}
                                    style={{
                                        flex: '1 1 20px',
                                        minWidth: '24px',
                                        height: `${Math.max(height, 4)}px`,
                                        background: 'linear-gradient(180deg, var(--orange-500), var(--orange-600))',
                                        borderRadius: '4px 4px 0 0',
                                        transition: 'height 0.3s',
                                    }}
                                />
                            );
                        })}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '0.5rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        <span>{salesByDay[0]?.date}</span>
                        <span>{salesByDay[salesByDay.length - 1]?.date}</span>
                    </div>
                </motion.div>
            )}
        </div>
    );
};

export default ReportsPage;
