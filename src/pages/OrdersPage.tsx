import React, { useState, useEffect, useMemo } from 'react';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import { db } from '../services/firebase';
import { collection, query, where, onSnapshot, orderBy } from 'firebase/firestore';
import { ShoppingBag, Clock, CheckCircle, XCircle, Truck, UtensilsCrossed, Package, CheckSquare, Square, Trash, Edit, X, ChevronDown, ChevronUp, Phone, MapPin, User, CreditCard, FileText, Printer, Plus, Bot, MessageCircle, Send } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate } from 'react-router';
import { useToast } from '../hooks/useToast';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import OwnerOrderAmendment from '../components/commerce/OwnerOrderAmendment';
import { FulfillmentWindowSummary } from '../components/commerce/FulfillmentSchedule';
import type { Order } from '../types';
import { updateOrderStatus } from '../services/enterpriseApi';
import type { EnterpriseOrderStatus } from '../types/enterprise';
import {
    formatMinorCurrency,
    resolveMinorAmount,
} from '../utils/currency';
import { formatDateTimeInTimeZone } from '../utils/dateTime';
import { formatFulfillmentWindow, formatRequestedInstant } from '../utils/fulfillmentSchedule';

const EXCLUDED_REVENUE_STATUSES = new Set<Order['status']>([
    'cancelled',
    'rejected',
]);

function orderTotalMinor(order: Order, currency: string) {
    return resolveMinorAmount(order.totalMinor, order.total, currency);
}

function orderItemUnitMinor(
    item: Order['items'][number],
    currency: string
) {
    return resolveMinorAmount(item.unitPriceMinor, item.price, currency);
}

function orderItemLineMinor(
    item: Order['items'][number],
    currency: string
) {
    return resolveMinorAmount(
        item.lineTotalMinor,
        Number(item.price || 0) * item.quantity,
        currency
    );
}

const escapeReceiptText = (value: unknown) =>
    String(value ?? '').replace(/[&<>"']/g, (char) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    }[char] || char));

const printReceipt = (
    order: Order,
    context: { currency: string; locale: string; timeZone: string; requestedTimeLabel?: string }
) => {
    const receiptWindow = window.open('', '_blank', 'width=400,height=600');
    if (!receiptWindow) return;
    const itemsHtml = order.items.map(item =>
        `<tr><td style="padding:4px 0">${item.quantity}x ${escapeReceiptText(item.name)}</td><td style="text-align:right;padding:4px 0">${escapeReceiptText(formatMinorCurrency(orderItemLineMinor(item, context.currency), context.currency, context.locale))}</td></tr>`
    ).join('');
    const orderDate = order.createdAt instanceof Date ? order.createdAt : new Date(order.createdAt);
    receiptWindow.document.write(`<!DOCTYPE html><html><head><title>Receipt #${escapeReceiptText(order.id.slice(0, 8))}</title>
    <style>body{font-family:monospace;padding:20px;max-width:320px;margin:0 auto}h2{text-align:center;margin:0 0 4px}p{margin:4px 0;font-size:12px}table{width:100%;border-collapse:collapse}hr{border:none;border-top:1px dashed #999;margin:8px 0}.total{font-size:16px;font-weight:bold}.center{text-align:center}@media print{body{padding:0}}</style></head>
    <body>
    <h2>OrdenAI</h2>
    <p class="center">Order #${escapeReceiptText(order.id.slice(0, 8).toUpperCase())}</p>
    <p class="center">${escapeReceiptText(formatDateTimeInTimeZone(orderDate, context.timeZone, context.locale))}</p>
    <hr/>
    <p><strong>Customer:</strong> ${escapeReceiptText(order.customerName || 'Guest')}</p>
    ${order.customerPhone ? `<p><strong>Phone:</strong> ${escapeReceiptText(order.customerPhone)}</p>` : ''}
    <p><strong>Type:</strong> ${escapeReceiptText(order.orderType)}</p>
    <p><strong>Payment:</strong> ${escapeReceiptText((order.paymentMethod || '').replace('_', ' '))}</p>
    <p><strong>Source:</strong> ${escapeReceiptText(order.sourceLabel || 'Dashboard')}</p>
    ${order.deliveryAddress ? `<p><strong>Address:</strong> ${escapeReceiptText(order.deliveryAddress)}</p>` : ''}
    ${order.fulfillmentWindow ? `<p><strong>${escapeReceiptText(context.requestedTimeLabel || 'Requested time')}:</strong> ${escapeReceiptText(order.fulfillmentWindow.label)} · ${escapeReceiptText(formatFulfillmentWindow(order.fulfillmentWindow, context.locale))}</p>` : ''}
    ${!order.fulfillmentWindow && order.fulfillment?.requestedAt ? `<p><strong>${escapeReceiptText(context.requestedTimeLabel || 'Requested time')}:</strong> ${escapeReceiptText(formatRequestedInstant(order.fulfillment.requestedAt, order.timezone || context.timeZone, context.locale))}</p>` : ''}
    <hr/>
    <table>${itemsHtml}</table>
    <hr/>
    <table><tr class="total"><td>TOTAL</td><td style="text-align:right">${escapeReceiptText(formatMinorCurrency(orderTotalMinor(order, context.currency), context.currency, context.locale))}</td></tr></table>
    ${order.notes ? `<hr/><p><strong>Notes:</strong> ${escapeReceiptText(order.notes)}</p>` : ''}
    <hr/>
    <p class="center" style="margin-top:12px">Thank you!</p>
    <p class="center" style="font-size:10px;color:#999">Powered by OrdenAI</p>
    </body></html>`);
    receiptWindow.document.close();
    setTimeout(() => receiptWindow.print(), 300);
};

const OrdersPage: React.FC = () => {
    const navigate = useNavigate();
    const toast = useToast();
    const { t, i18n } = useTranslation();
    const {
        restaurantId,
        orgId,
        locationId,
        activeLocation,
    } = useRestaurantScope();
    const locationCurrency = activeLocation?.currency || 'USD';
    const locationTimeZone = activeLocation?.timezone || 'UTC';
    const displayLocale =
        activeLocation?.locale ||
        i18n.resolvedLanguage ||
        i18n.language ||
        'en';

    const [orders, setOrders] = useState<Order[]>([]);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState<string>('all');
    const [selectedOrders, setSelectedOrders] = useState<Set<string>>(new Set());
    const [showBulkEdit, setShowBulkEdit] = useState(false);
    const [expandedOrders, setExpandedOrders] = useState<Set<string>>(new Set());
    const [deleteRequest, setDeleteRequest] = useState<{ ids: string[]; count: number } | null>(null);
    const [deleteLoading, setDeleteLoading] = useState(false);

    useEffect(() => {
        const q = query(
            collection(db, 'orders'),
            where('restaurantId', '==', restaurantId),
            orderBy('createdAt', 'desc')
        );

        const unsubscribe = onSnapshot(q, (snapshot) => {
            const ordersData = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data(),
                createdAt: doc.data().createdAt?.toDate() || new Date(0),
                conversationTranscript: Array.isArray(doc.data().conversationTranscript)
                    ? doc.data().conversationTranscript.map((message: Record<string, unknown>) => ({
                        ...message,
                        createdAt: (message.createdAt as { toDate?: () => Date } | undefined)?.toDate?.() || message.createdAt || null,
                    }))
                    : [],
            } as Order));
            setOrders(ordersData);
            setLoading(false);
        }, (error) => {
            console.error('Error fetching orders:', error);
            setLoading(false);
        });

        return () => unsubscribe();
    }, [restaurantId]);

    const filteredOrders = useMemo(() => filter === 'all'
        ? orders
        : orders.filter(order => order.status === filter), [filter, orders]);

    const filteredOrderIds = useMemo(() => filteredOrders.map(order => order.id), [filteredOrders]);
    const orderIds = useMemo(() => new Set(orders.map(order => order.id)), [orders]);
    const validSelectedOrderIds = useMemo(
        () => new Set(Array.from(selectedOrders).filter(id => orderIds.has(id))),
        [orderIds, selectedOrders]
    );
    const selectedOrderCount = validSelectedOrderIds.size;
    const visibleSelectedCount = filteredOrderIds.filter(id => validSelectedOrderIds.has(id)).length;
    const allVisibleOrdersSelected = filteredOrderIds.length > 0 && visibleSelectedCount === filteredOrderIds.length;
    const revenueMinor = useMemo(
        () => orders
            .filter((order) => !EXCLUDED_REVENUE_STATUSES.has(order.status))
            .reduce(
                (sum, order) =>
                    sum + orderTotalMinor(order, locationCurrency),
                0
            ),
        [locationCurrency, orders]
    );
    const formatMoney = (minor: number) =>
        formatMinorCurrency(minor, locationCurrency, displayLocale);

    const handleStatusUpdate = async (orderId: string, newStatus: Order['status']) => {
        try {
            await updateOrderStatus({
                orderId,
                orgId,
                locationId,
                status: newStatus as EnterpriseOrderStatus,
            });
        } catch (error) {
            console.error('Error updating order status:', error);
                    toast.error(t('orders.toast_status_failed', 'Failed to update order status'));
        }
    };

    const handleBulkDelete = async () => {
        const selectedIds = Array.from(validSelectedOrderIds);
        if (selectedIds.length === 0) return;
        const count = selectedIds.length;

        setDeleteRequest({ ids: selectedIds, count });
    };

    const confirmBulkDelete = async () => {
        if (!deleteRequest) return;

        setDeleteLoading(true);
        try {
            const cancellable = deleteRequest.ids.filter((id) => {
                const status = orders.find((order) => order.id === id)?.status;
                return status && !['completed', 'delivered', 'cancelled', 'rejected'].includes(status);
            });
            const results = await Promise.allSettled(
                cancellable.map((orderId) => updateOrderStatus({
                    orderId,
                    orgId,
                    locationId,
                    status: 'cancelled',
                }))
            );
            const failed = results.filter((result) => result.status === 'rejected').length;
            if (failed > 0) {
                throw new Error(`${failed} orders could not be cancelled`);
            }
            setSelectedOrders(new Set());
            toast.success(t('orders.toast_cancelled', 'Successfully cancelled {{count}} orders', { count: cancellable.length }));
            setDeleteRequest(null);
        } catch (error) {
            console.error('Error bulk deleting orders:', error);
            toast.error(t('orders.toast_delete_failed', 'Failed to delete some orders'));
        } finally {
            setDeleteLoading(false);
        }
    };

    const handleBulkStatusUpdate = async (newStatus: Order['status']) => {
        const selectedIds = Array.from(validSelectedOrderIds);
        if (selectedIds.length === 0) return;
        const count = selectedIds.length;

        try {
            const results = await Promise.allSettled(
                selectedIds.map((orderId) => updateOrderStatus({
                    orderId,
                    orgId,
                    locationId,
                    status: newStatus as EnterpriseOrderStatus,
                }))
            );
            const failed = results.filter((result) => result.status === 'rejected').length;
            if (failed > 0) {
                throw new Error(`${failed} orders rejected this transition`);
            }
            setSelectedOrders(new Set());
            setShowBulkEdit(false);
            toast.success(t('orders.toast_updated', 'Successfully updated {{count}} orders to "{{status}}"', { count, status: newStatus }));
        } catch (error) {
            console.error('Error bulk updating orders:', error);
            toast.error(t('orders.toast_update_failed', 'Failed to update some orders'));
        }
    };

    const toggleOrderSelection = (id: string) => {
        const newSelection = new Set(selectedOrders);
        if (newSelection.has(id)) {
            newSelection.delete(id);
        } else {
            newSelection.add(id);
        }
        setSelectedOrders(newSelection);
    };

    const toggleSelectAll = () => {
        setSelectedOrders(prev => {
            const next = new Set(Array.from(prev).filter(id => orderIds.has(id)));
            if (allVisibleOrdersSelected) {
                filteredOrderIds.forEach(id => next.delete(id));
            } else {
                filteredOrderIds.forEach(id => next.add(id));
            }
            return next;
        });
    };

    const toggleOrderDetails = (orderId: string) => {
        const newExpanded = new Set(expandedOrders);
        if (newExpanded.has(orderId)) {
            newExpanded.delete(orderId);
        } else {
            newExpanded.add(orderId);
        }
        setExpandedOrders(newExpanded);
    };

    const getStatusIcon = (status: Order['status']) => {
        switch (status) {
            case 'pending':
            case 'pending_confirmation':
                return <Clock className="text-yellow-600" size={20} />;
            case 'confirmed':
                return <CheckCircle className="text-blue-600" size={20} />;
            case 'preparing':
                return <UtensilsCrossed className="text-orange-600" size={20} />;
            case 'ready':
                return <Package className="text-green-600" size={20} />;
            case 'delivered':
                return <Truck className="text-purple-600" size={20} />;
            case 'cancelled':
                return <XCircle className="text-red-600" size={20} />;
            default:
                return <Clock className="text-gray-600" size={20} />;
        }
    };

    const getStatusColor = (status: Order['status']) => {
        switch (status) {
            case 'pending':
            case 'pending_confirmation':
                return 'bg-yellow-100 text-yellow-800';
            case 'confirmed':
                return 'bg-blue-100 text-blue-800';
            case 'preparing':
                return 'bg-orange-100 text-orange-800';
            case 'ready':
                return 'bg-green-100 text-green-800';
            case 'delivered':
                return 'bg-purple-100 text-purple-800';
            case 'cancelled':
                return 'bg-red-100 text-red-800';
            default:
                return 'bg-gray-100 text-gray-800';
        }
    };

    const getSourceInfo = (order: Order) => {
        const sourceChannel = order.sourceChannel || 'dashboard';
        switch (sourceChannel) {
            case 'web':
                return {
                    label: order.sourceLabel || 'Web Agent',
                    icon: Bot,
                    className: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-200',
                };
            case 'whatsapp':
                return {
                    label: order.sourceLabel || 'WhatsApp',
                    icon: MessageCircle,
                    className: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-200',
                };
            case 'telegram':
                return {
                    label: order.sourceLabel || 'Telegram',
                    icon: Send,
                    className: 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-200',
                };
            default:
                return {
                    label: order.sourceLabel || 'Dashboard',
                    icon: ShoppingBag,
                    className: 'bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-200',
                };
        }
    };

    const statusOptions: Order['status'][] = [
        'pending',
        'pending_confirmation',
        'accepted',
        'preparing',
        'ready',
        'completed',
        'rejected',
        'cancelled',
    ];

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'clamp(1.5rem, 3vw, 2.5rem)' }}>
            {/* Header */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }} className="sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 style={{ fontSize: 'clamp(1.875rem, 4vw, 2.25rem)', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.5rem', margin: 0, lineHeight: 1.2 }}>{t('orders.title', 'Orders')}</h1>
                    <p style={{ color: 'var(--text-secondary)', fontSize: 'clamp(0.875rem, 2vw, 1rem)', margin: 0 }}>
                        {selectedOrderCount > 0 ? `${selectedOrderCount} ${t('orders.orders_selected', 'orders selected')}` : t('orders.subtitle', 'Manage and track customer orders in real-time')}
                    </p>
                </div>
                {filteredOrders.length > 0 && (
                    <button
                        onClick={toggleSelectAll}
                        className="flex items-center gap-2 px-6 py-3 border-2 border-slate-300 text-slate-700 rounded-xl font-semibold hover:bg-slate-50 hover:border-slate-400 transition-all duration-200 active:scale-95"
                    >
                {allVisibleOrdersSelected ? (
                            <>
                                <CheckSquare size={20} />
                                {t('orders.deselect_all', 'Deselect All')}
                            </>
                        ) : (
                            <>
                                <Square size={20} />
                                {t('orders.select_all', 'Select All')}
                            </>
                        )}
                    </button>
                )}
            </div>

            {/* Bulk Actions Toolbar */}
            <AnimatePresence>
                {selectedOrderCount > 0 && (
                    <motion.div
                        initial={{ opacity: 0, y: -20 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -20 }}
                        style={{
                            background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                            borderRadius: '1.25rem',
                            padding: 'clamp(1rem, 2vw, 1.5rem)',
                            boxShadow: '0 10px 40px rgba(102, 126, 234, 0.3)',
                            border: '1px solid rgba(255, 255, 255, 0.2)'
                        }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                                <CheckSquare size={24} style={{ color: 'white' }} />
                                <span style={{ color: 'white', fontWeight: 600, fontSize: 'clamp(1rem, 2vw, 1.125rem)' }}>
                                    {selectedOrderCount} {t('orders.order', 'order')}{selectedOrderCount !== 1 ? 's' : ''} {t('orders.selected', 'selected')}
                                </span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                <button
                                    onClick={() => setShowBulkEdit(true)}
                                    className="flex items-center gap-2 px-6 py-3 bg-white/20 backdrop-blur-sm text-white rounded-lg font-semibold hover:bg-white/30 transition-all duration-200 active:scale-95 border border-white/30"
                                >
                                    <Edit size={18} />
                                    {t('orders.update_status', 'Update Status')}
                                </button>
                                <button
                                    onClick={handleBulkDelete}
                                    className="flex items-center gap-2 px-6 py-3 bg-red-600 text-white rounded-lg font-semibold hover:bg-red-700 hover:shadow-xl transition-all duration-200 active:scale-95"
                                >
                                    <Trash size={18} />
                                    {t('orders.cancel_selected', 'Cancel selected')}
                                </button>
                                <button
                                    onClick={() => setSelectedOrders(new Set())}
                                    className="flex items-center gap-2 px-6 py-3 bg-white/20 backdrop-blur-sm text-white rounded-lg font-semibold hover:bg-white/30 transition-all duration-200 active:scale-95 border border-white/30"
                                >
                                    <X size={18} />
                                    {t('orders.clear', 'Clear')}
                                </button>
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Stats */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 'clamp(0.875rem, 2vw, 1.25rem)' }}>
                <div style={{ background: 'var(--card-bg)', borderRadius: '1rem', padding: 'clamp(1.25rem, 2vw, 1.5rem)', border: '1px solid var(--card-border)', boxShadow: 'var(--card-shadow)' }}>
                    <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginBottom: '0.5rem', margin: 0, fontWeight: 500 }}>{t('orders.total_orders', 'Total Orders')}</p>
                    <p style={{ fontSize: 'clamp(1.75rem, 3vw, 2rem)', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>{orders.length}</p>
                </div>
                <div style={{ background: 'var(--card-bg)', borderRadius: '1rem', padding: 'clamp(1.25rem, 2vw, 1.5rem)', border: '1px solid var(--card-border)', boxShadow: 'var(--card-shadow)' }}>
                    <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginBottom: '0.5rem', margin: 0, fontWeight: 500 }}>{t('orders.pending', 'Pending')}</p>
                    <p style={{ fontSize: 'clamp(1.75rem, 3vw, 2rem)', fontWeight: 700, color: 'var(--yellow-600)', margin: 0 }}>
                        {orders.filter(o => o.status === 'pending').length}
                    </p>
                </div>
                <div style={{ background: 'var(--card-bg)', borderRadius: '1rem', padding: 'clamp(1.25rem, 2vw, 1.5rem)', border: '1px solid var(--card-border)', boxShadow: 'var(--card-shadow)' }}>
                    <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginBottom: '0.5rem', margin: 0, fontWeight: 500 }}>{t('orders.preparing', 'Preparing')}</p>
                    <p style={{ fontSize: 'clamp(1.75rem, 3vw, 2rem)', fontWeight: 700, color: 'var(--orange-600)', margin: 0 }}>
                        {orders.filter(o => o.status === 'preparing').length}
                    </p>
                </div>
                <div style={{ background: 'var(--card-bg)', borderRadius: '1rem', padding: 'clamp(1.25rem, 2vw, 1.5rem)', border: '1px solid var(--card-border)', boxShadow: 'var(--card-shadow)' }}>
                    <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginBottom: '0.5rem', margin: 0, fontWeight: 500 }}>{t('orders.revenue', 'Revenue')}</p>
                    <p style={{ fontSize: 'clamp(1.75rem, 3vw, 2rem)', fontWeight: 700, color: 'var(--green-600)', margin: 0 }}>
                        {formatMoney(revenueMinor)}
                    </p>
                </div>
            </div>

            {/* Filters */}
            <div style={{ background: 'var(--card-bg)', borderRadius: '1rem', padding: 'clamp(1rem, 2vw, 1.25rem)', border: '1px solid var(--card-border)', boxShadow: 'var(--card-shadow)' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.625rem' }}>
                    <button
                        onClick={() => setFilter('all')}
                        style={{
                            padding: '0.625rem 1.25rem',
                            borderRadius: '0.625rem',
                            fontWeight: 500,
                            fontSize: '0.9375rem',
                            border: 'none',
                            cursor: 'pointer',
                            transition: 'all 0.2s',
                            background: filter === 'all' ? 'var(--orange-500)' : 'var(--slate-100)',
                            color: filter === 'all' ? 'white' : 'var(--slate-700)',
                        }}
                        className={filter === 'all' ? '' : 'hover:bg-slate-200'}
                    >
                        All ({orders.length})
                    </button>
                    {statusOptions.map(status => {
                        const count = orders.filter(o => o.status === status).length;
                        return (
                            <button
                                key={status}
                                onClick={() => setFilter(status)}
                                style={{
                                    padding: '0.625rem 1.25rem',
                                    borderRadius: '0.625rem',
                                    fontWeight: 500,
                                    fontSize: '0.9375rem',
                                    border: 'none',
                                    cursor: 'pointer',
                                    transition: 'all 0.2s',
                                    textTransform: 'capitalize',
                                    background: filter === status ? 'var(--orange-500)' : 'var(--slate-100)',
                                    color: filter === status ? 'white' : 'var(--slate-700)',
                                }}
                                className={filter === status ? '' : 'hover:bg-slate-200'}
                            >
                                {status.replace('-', ' ')} ({count})
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Orders List */}
            {loading ? (
                <div className="flex items-center justify-center py-20">
                    <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-orange-500"></div>
                </div>
            ) : filteredOrders.length === 0 ? (
                <div style={{ background: 'var(--bg-secondary, white)', borderRadius: '1.5rem', padding: 'clamp(2.5rem, 5vw, 4rem)', textAlign: 'center', border: '1px solid var(--border-color, var(--slate-200))', boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)' }}>
                    <div style={{ width: '80px', height: '80px', margin: '0 auto 1.5rem', borderRadius: '50%', background: 'var(--orange-50, #fff7ed)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <ShoppingBag style={{ color: 'var(--orange-400)' }} size={36} />
                    </div>
                    <h3 style={{ fontSize: 'clamp(1.25rem, 3vw, 1.5rem)', fontWeight: 700, color: 'var(--text-primary, var(--slate-900))', margin: '0 0 0.5rem 0' }}>{t('orders.empty_title', 'No orders found')}</h3>
                    <p style={{ color: 'var(--text-secondary, var(--slate-600))', margin: '0 0 1.5rem 0', maxWidth: '400px', marginLeft: 'auto', marginRight: 'auto', lineHeight: 1.6 }}>
                        {filter === 'all'
                            ? t('orders.empty_all', 'Orders will appear here when customers place them through your chatbot or when you create them manually.')
                            : t('orders.empty_filter', 'No orders with status "{{filter}}". Try a different filter.', { filter })}
                    </p>
                    <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', flexWrap: 'wrap' }}>
                        <button
                            onClick={() => navigate('/owner/create-order')}
                            style={{ padding: '0.75rem 1.5rem', background: 'linear-gradient(135deg, #f97316 0%, #ea580c 100%)', color: 'white', border: 'none', borderRadius: '0.75rem', fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.9375rem', boxShadow: '0 4px 12px rgba(249,115,22,0.3)' }}
                        >
                            <Plus size={18} />
                            {t('orders.create_order', 'Create Order')}
                        </button>
                        <button
                            onClick={() => navigate('/owner/chatbot')}
                            style={{ padding: '0.75rem 1.5rem', background: 'var(--bg-primary, var(--slate-100))', color: 'var(--text-primary, var(--slate-700))', border: '1px solid var(--border-color, var(--slate-300))', borderRadius: '0.75rem', fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.9375rem' }}
                        >
                            <Bot size={18} />
                            {t('orders.share_chatbot', 'Share Chatbot')}
                        </button>
                    </div>
                </div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'clamp(1rem, 2vw, 1.25rem)' }}>
                    {filteredOrders.map((order) => {
                        const isSelected = selectedOrders.has(order.id);
                        const sourceInfo = getSourceInfo(order);
                        const SourceIcon = sourceInfo.icon;
                        const transcript = order.conversationTranscript || [];
                        return (
                            <motion.div
                                key={order.id}
                                initial={{ opacity: 0, y: 20 }}
                                animate={{ opacity: 1, y: 0 }}
                                style={{
                                    background: 'var(--card-bg)',
                                    borderRadius: '1.25rem',
                                    padding: 'clamp(1.25rem, 3vw, 1.75rem)',
                                    border: isSelected ? '2px solid var(--orange-500)' : '1px solid var(--card-border)',
                                    transition: 'all 0.2s',
                                    boxShadow: isSelected ? '0 8px 24px rgba(249, 115, 22, 0.15)' : 'var(--card-shadow)',
                                    position: 'relative'
                                }}
                                className="hover:shadow-lg"
                            >
                                {/* Selection Checkbox */}
                                <div style={{ position: 'absolute', top: '1.25rem', left: '1.25rem', zIndex: 10 }}>
                                    <button
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            toggleOrderSelection(order.id);
                                        }}
                                        className="p-1 rounded-md hover:bg-slate-100 transition-colors"
                                        style={{
                                            background: isSelected ? 'var(--orange-500)' : 'white',
                                            border: isSelected ? '2px solid var(--orange-500)' : '2px solid var(--slate-300)',
                                            width: '28px',
                                            height: '28px',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center'
                                        }}
                                        aria-label={isSelected ? 'Deselect order' : 'Select order'}
                                    >
                                        {isSelected && <CheckSquare size={18} style={{ color: 'white' }} />}
                                    </button>
                                </div>

                                <div
                                    style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}
                                    className="pt-12 sm:pt-0 sm:ps-12"
                                >
                                    {/* Order Header */}
                                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
                                        <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: '0.875rem', flexWrap: 'wrap' }}>
                                            {getStatusIcon(order.status)}
                                            <div style={{ flex: 1 }}>
                                                <h3 style={{ fontWeight: 600, fontSize: 'clamp(1rem, 2vw, 1.125rem)', color: 'var(--text-primary)', marginBottom: '0.25rem', margin: 0 }}>
                                                    {t('orders.order')} #{order.id.slice(0, 8)}
                                                </h3>
                                                <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: 0 }}>
                                                    {formatDateTimeInTimeZone(
                                                        order.createdAt,
                                                        locationTimeZone,
                                                        displayLocale
                                                    )}
                                                </p>
                                            </div>
                                            <span style={{ padding: '0.5rem 1rem', borderRadius: '0.75rem', fontSize: '0.75rem', fontWeight: 600 }} className={getStatusColor(order.status)}>
                                                {order.status.replace('-', ' ')}
                                            </span>
                                            <span className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-extrabold ${sourceInfo.className}`}>
                                                <SourceIcon size={15} />
                                                {sourceInfo.label}
                                            </span>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                            <button
                                                onClick={() => toggleOrderDetails(order.id)}
                                                style={{
                                                    padding: '0.5rem 0.75rem',
                                                    borderRadius: '0.5rem',
                                                    border: '1px solid var(--slate-300)',
                                                    background: 'var(--bg-secondary)',
                                                    cursor: 'pointer',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '0.5rem',
                                                    fontSize: '0.875rem',
                                                    fontWeight: 500,
                                                    color: 'var(--text-primary)',
                                                    transition: 'all 0.2s'
                                                }}
                                                className="hover:bg-slate-50 hover:border-slate-400"
                                            >
                                                {expandedOrders.has(order.id) ? (
                                                    <>
                                                        <ChevronUp size={16} />
                                                        {t('orders.hide_details', 'Hide Details')}
                                                    </>
                                                ) : (
                                                    <>
                                                        <ChevronDown size={16} />
                                                        {t('orders.view_details', 'View Details')}
                                                    </>
                                                )}
                                            </button>
                                        </div>
                                    </div>

                                    {/* Order Items Summary */}
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.625rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                                            <h4 style={{ fontSize: '0.9375rem', fontWeight: 600, color: 'var(--text-primary)', margin: 0 }}>{t('orders.items', 'Items')} ({order.items.length})</h4>
                                            <p style={{ fontWeight: 700, fontSize: 'clamp(1.125rem, 2vw, 1.375rem)', color: 'var(--orange-600)', margin: 0 }}>
                                                {formatMoney(
                                                    orderTotalMinor(
                                                        order,
                                                        locationCurrency
                                                    )
                                                )}
                                            </p>
                                        </div>
                                        {order.items.slice(0, expandedOrders.has(order.id) ? order.items.length : 3).map((item, index) => (
                                            <div key={index} className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between" style={{
                                                fontSize: '0.9375rem',
                                                padding: '0.75rem',
                                                background: 'var(--bg-secondary)',
                                                borderRadius: '0.625rem',
                                                border: '1px solid var(--border-color)'
                                            }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flex: 1, minWidth: 0 }}>
                                                    <span style={{
                                                        color: 'var(--slate-700)',
                                                        fontWeight: 600,
                                                        minWidth: '2rem',
                                                        textAlign: 'center',
                                                        background: 'var(--card-bg)',
                                                        padding: '0.25rem 0.5rem',
                                                        borderRadius: '0.375rem',
                                                        fontSize: '0.8125rem'
                                                    }}>
                                                        {item.quantity}x
                                                    </span>
                                                    <span style={{ color: 'var(--text-primary)', fontWeight: 500, minWidth: 0, overflowWrap: 'anywhere' }}>
                                                        {item.name}
                                                    </span>
                                                </div>
                                                <span className="self-end sm:self-auto" style={{ color: 'var(--text-primary)', fontWeight: 600, flexShrink: 0 }}>
                                                    {formatMoney(
                                                        orderItemLineMinor(
                                                            item,
                                                            locationCurrency
                                                        )
                                                    )}
                                                </span>
                                            </div>
                                        ))}
                                        {!expandedOrders.has(order.id) && order.items.length > 3 && (
                                            <p style={{ fontSize: '0.875rem', color: 'var(--slate-600)', textAlign: 'center', margin: '0.5rem 0 0 0', fontStyle: 'italic' }}>
                                                {t('orders.more_items', '+{{count}} more items', { count: order.items.length - 3 })}
                                            </p>
                                        )}
                                    </div>

                                    {/* Quick Info Grid */}
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 'clamp(0.875rem, 2vw, 1.25rem)', fontSize: '0.9375rem', paddingTop: '1rem', borderTop: '1px solid var(--slate-200)' }}>
                                        <div>
                                            <p style={{ color: 'var(--slate-600)', marginBottom: '0.375rem', margin: 0, fontSize: '0.8125rem', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                                                <User size={14} />
                                                {t('orders.customer', 'Customer')}
                                            </p>
                                            <p style={{ fontWeight: 600, color: 'var(--slate-900)', margin: 0 }}>{order.customerName || t('orders.guest', 'Guest')}</p>
                                        </div>
                                        <div>
                                            <p style={{ color: 'var(--slate-600)', marginBottom: '0.375rem', margin: 0, fontSize: '0.8125rem', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                                                <Package size={14} />
                                                {t('orders.type', 'Type')}
                                            </p>
                                            <p style={{ fontWeight: 600, color: 'var(--slate-900)', margin: 0, textTransform: 'capitalize' }}>{order.orderType}</p>
                                        </div>
                                        <div>
                                            <p style={{ color: 'var(--slate-600)', marginBottom: '0.375rem', margin: 0, fontSize: '0.8125rem', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                                                <CreditCard size={14} />
                                                {t('orders.payment', 'Payment')}
                                            </p>
                                            <p style={{ fontWeight: 600, color: 'var(--slate-900)', margin: 0, textTransform: 'capitalize' }}>{(order.paymentMethod || '').replace('_', ' ')}</p>
                                        </div>
                                        <div>
                                            <p style={{ color: 'var(--slate-600)', marginBottom: '0.375rem', margin: 0, fontSize: '0.8125rem', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                                                <SourceIcon size={14} />
                                                Source
                                            </p>
                                            <p style={{ fontWeight: 600, color: 'var(--slate-900)', margin: 0 }}>{sourceInfo.label}</p>
                                        </div>
                                    </div>

                                    {(order.fulfillmentWindow || order.fulfillment?.requestedAt) && <FulfillmentWindowSummary window={order.fulfillmentWindow} requestedAt={order.fulfillment?.requestedAt} timezone={order.timezone || locationTimeZone} type={order.fulfillment?.type || (order.orderType === 'dine-in' ? 'dine_in' : order.orderType)}/>}
                                    {/* Expanded Order Details */}
                                    <AnimatePresence>
                                        {expandedOrders.has(order.id) && (
                                            <motion.div
                                                initial={{ opacity: 0, height: 0 }}
                                                animate={{ opacity: 1, height: 'auto' }}
                                                exit={{ opacity: 0, height: 0 }}
                                                transition={{ duration: 0.3 }}
                                                style={{
                                                    overflow: 'hidden',
                                                    paddingTop: '1rem',
                                                    borderTop: '2px solid var(--slate-200)'
                                                }}
                                            >
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', paddingTop: '1rem' }}>
                                                    {/* Customer Information */}
                                                    <div>
                                                            <h4 style={{ fontSize: '0.9375rem', fontWeight: 600, color: 'var(--slate-900)', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                <User size={18} />
                                                                {t('orders.customer', 'Customer Information')}
                                                            </h4>
                                                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
                                                                <div style={{ padding: '0.875rem', background: 'var(--slate-50)', borderRadius: '0.625rem', border: '1px solid var(--slate-200)' }}>
                                                                    <p style={{ fontSize: '0.75rem', color: 'var(--slate-600)', marginBottom: '0.375rem', margin: 0, fontWeight: 500 }}>{t('orders.name', 'Name')}</p>
                                                                    <p style={{ fontWeight: 600, color: 'var(--slate-900)', margin: 0, fontSize: '0.9375rem' }}>{order.customerName || t('orders.guest', 'Guest')}</p>
                                                                </div>
                                                                {order.customerPhone && (
                                                                    <div style={{ padding: '0.875rem', background: 'var(--slate-50)', borderRadius: '0.625rem', border: '1px solid var(--slate-200)' }}>
                                                                        <p style={{ fontSize: '0.75rem', color: 'var(--slate-600)', marginBottom: '0.375rem', margin: 0, fontWeight: 500, display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                                                                            <Phone size={12} />
                                                                            {t('orders.phone', 'Phone')}
                                                                    </p>
                                                                    <a
                                                                        href={`tel:${order.customerPhone}`}
                                                                        style={{ fontWeight: 600, color: 'var(--orange-600)', margin: 0, fontSize: '0.9375rem', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '0.5rem' }}
                                                                        className="hover:underline"
                                                                    >
                                                                        {order.customerPhone}
                                                                        <Phone size={14} />
                                                                    </a>
                                                                </div>
                                                            )}
                                                            {order.deliveryAddress && (
                                                                <div style={{ padding: '0.875rem', background: 'var(--slate-50)', borderRadius: '0.625rem', border: '1px solid var(--slate-200)', gridColumn: '1 / -1' }}>
                                                                    <p style={{ fontSize: '0.75rem', color: 'var(--slate-600)', marginBottom: '0.375rem', margin: 0, fontWeight: 500, display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                                                                        <MapPin size={12} />
                                                                        {t('orders.delivery_address', 'Delivery Address')}
                                                                    </p>
                                                                    <p style={{ fontWeight: 500, color: 'var(--slate-900)', margin: 0, fontSize: '0.9375rem', lineHeight: 1.5 }}>{order.deliveryAddress}</p>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>

                                                    {/* Order Notes */}
                                                    {order.notes && (
                                                        <div>
                                                            <h4 style={{ fontSize: '0.9375rem', fontWeight: 600, color: 'var(--slate-900)', marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                <FileText size={18} />
                                                                {t('orders.order_notes', 'Order Notes')}
                                                            </h4>
                                                            <div style={{ padding: '1rem', background: 'var(--yellow-50)', borderRadius: '0.625rem', border: '1px solid var(--yellow-200)' }}>
                                                                <p style={{ margin: 0, color: 'var(--slate-700)', fontSize: '0.9375rem', lineHeight: 1.6 }}>{order.notes}</p>
                                                            </div>
                                                        </div>
                                                    )}

                                                    {/* Channel Details */}
                                                    <div>
                                                        <h4 style={{ fontSize: '0.9375rem', fontWeight: 600, color: 'var(--slate-900)', marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                            <SourceIcon size={18} />
                                                            Channel Details
                                                        </h4>
                                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem' }}>
                                                            <div style={{ padding: '0.875rem', background: 'var(--slate-50)', borderRadius: '0.625rem', border: '1px solid var(--slate-200)' }}>
                                                                <p style={{ fontSize: '0.75rem', color: 'var(--slate-600)', margin: 0, fontWeight: 500 }}>Source</p>
                                                                <p style={{ fontWeight: 700, color: 'var(--slate-900)', margin: '0.375rem 0 0 0' }}>{sourceInfo.label}</p>
                                                            </div>
                                                            {order.channelCustomerId && (
                                                                <div style={{ padding: '0.875rem', background: 'var(--slate-50)', borderRadius: '0.625rem', border: '1px solid var(--slate-200)' }}>
                                                                    <p style={{ fontSize: '0.75rem', color: 'var(--slate-600)', margin: 0, fontWeight: 500 }}>Channel Customer</p>
                                                                    <p style={{ fontWeight: 700, color: 'var(--slate-900)', margin: '0.375rem 0 0 0', wordBreak: 'break-word' }}>{order.channelCustomerId}</p>
                                                                </div>
                                                            )}
                                                            {order.channelIntegrationId && (
                                                                <div style={{ padding: '0.875rem', background: 'var(--slate-50)', borderRadius: '0.625rem', border: '1px solid var(--slate-200)' }}>
                                                                    <p style={{ fontSize: '0.75rem', color: 'var(--slate-600)', margin: 0, fontWeight: 500 }}>Integration</p>
                                                                    <p style={{ fontWeight: 700, color: 'var(--slate-900)', margin: '0.375rem 0 0 0', wordBreak: 'break-word' }}>{order.channelIntegrationId}</p>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>

                                                    {transcript.length > 0 && (
                                                        <div>
                                                            <h4 style={{ fontSize: '0.9375rem', fontWeight: 600, color: 'var(--slate-900)', marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                <FileText size={18} />
                                                                Conversation
                                                            </h4>
                                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.625rem', maxHeight: '18rem', overflowY: 'auto', paddingRight: '0.25rem' }}>
                                                                {transcript.map((message, index) => {
                                                                    const fromCustomer = message.role === 'customer' || message.role === 'user';
                                                                    return (
                                                                        <div
                                                                            key={`${order.id}-message-${index}`}
                                                                            style={{
                                                                                alignSelf: fromCustomer ? 'flex-end' : 'flex-start',
                                                                                maxWidth: 'min(100%, 42rem)',
                                                                                padding: '0.75rem 0.875rem',
                                                                                borderRadius: '0.875rem',
                                                                                background: fromCustomer ? 'var(--orange-50)' : 'var(--slate-50)',
                                                                                border: fromCustomer ? '1px solid var(--orange-200)' : '1px solid var(--slate-200)',
                                                                            }}
                                                                        >
                                                                            <p style={{ margin: '0 0 0.375rem 0', fontSize: '0.75rem', fontWeight: 700, color: fromCustomer ? 'var(--orange-700)' : 'var(--slate-600)', textTransform: 'capitalize' }}>
                                                                                {fromCustomer ? 'Customer' : 'OrdenAI'}
                                                                            </p>
                                                                            <p style={{ margin: 0, whiteSpace: 'pre-wrap', color: 'var(--slate-900)', lineHeight: 1.5 }}>{message.content}</p>
                                                                        </div>
                                                                    );
                                                                })}
                                                            </div>
                                                        </div>
                                                    )}

                                                    {/* All Order Items */}
                                                    <div>
                                                        <h4 style={{ fontSize: '0.9375rem', fontWeight: 600, color: 'var(--slate-900)', marginBottom: '0.75rem' }}>{t('orders.all_items', 'All Items')}</h4>
                                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.625rem' }}>
                                                            {order.items.map((item, index) => (
                                                                <div key={index} className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between" style={{
                                                                    fontSize: '0.9375rem',
                                                                    padding: '0.875rem',
                                                                    background: 'var(--bg-secondary)',
                                                                    borderRadius: '0.625rem',
                                                                    border: '1px solid var(--slate-200)'
                                                                }}>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flex: 1, minWidth: 0 }}>
                                                                        <span style={{
                                                                            fontWeight: 600,
                                                                            minWidth: '2.5rem',
                                                                            textAlign: 'center',
                                                                            background: 'var(--orange-50)',
                                                                            color: 'var(--orange-600)',
                                                                            padding: '0.375rem 0.625rem',
                                                                            borderRadius: '0.375rem',
                                                                            fontSize: '0.8125rem'
                                                                        }}>
                                                                            {item.quantity}x
                                                                        </span>
                                                                        <span style={{ color: 'var(--slate-900)', fontWeight: 500, minWidth: 0, overflowWrap: 'anywhere' }}>
                                                                            {item.name}
                                                                        </span>
                                                                    </div>
                                                                    <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1">
                                                                        <span style={{ color: 'var(--slate-600)', fontSize: '0.875rem' }}>
                                                                            {formatMoney(
                                                                                orderItemUnitMinor(
                                                                                    item,
                                                                                    locationCurrency
                                                                                )
                                                                            )} {t('orders.each', 'each')}
                                                                        </span>
                                                                        <span style={{ color: 'var(--slate-900)', fontWeight: 600, minWidth: '4rem', textAlign: 'right' }}>
                                                                            {formatMoney(
                                                                                orderItemLineMinor(
                                                                                    item,
                                                                                    locationCurrency
                                                                                )
                                                                            )}
                                                                        </span>
                                                                    </div>
                                                                </div>
                                                            ))}
                                                        </div>
                                                        <div style={{
                                                            display: 'flex',
                                                            justifyContent: 'space-between',
                                                            alignItems: 'center',
                                                            marginTop: '1rem',
                                                            paddingTop: '1rem',
                                                            borderTop: '2px solid var(--slate-200)'
                                                        }}>
                                                            <span style={{ fontSize: '1rem', fontWeight: 600, color: 'var(--slate-700)' }}>{t('orders.total', 'Total')}</span>
                                                            <span style={{ fontWeight: 700, fontSize: '1.375rem', color: 'var(--orange-600)' }}>
                                                                {formatMoney(
                                                                    orderTotalMinor(
                                                                        order,
                                                                        locationCurrency
                                                                    )
                                                                )}
                                                            </span>
                                                        </div>
                                                        <OwnerOrderAmendment key={`${orgId}:${locationId}:${order.id}`} order={order} orgId={orgId} locationId={locationId}/>
                                                        {/* Print Receipt */}
                                                        <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--slate-200)', display: 'flex', justifyContent: 'flex-end' }}>
                                                            <button
                                                                onClick={() => printReceipt(order, {
                                                                    currency: locationCurrency,
                                                                    locale: displayLocale,
                                                                    timeZone: locationTimeZone,
                                                                    requestedTimeLabel: t('schedule.requested_time', 'Requested time'),
                                                                })}
                                                                style={{
                                                                    padding: '0.625rem 1.25rem',
                                                                    background: 'var(--slate-100)',
                                                                    color: 'var(--slate-700)',
                                                                    border: '1px solid var(--slate-300)',
                                                                    borderRadius: '0.625rem',
                                                                    fontWeight: 600,
                                                                    cursor: 'pointer',
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    gap: '0.5rem',
                                                                    fontSize: '0.875rem',
                                                                    transition: 'all 0.2s',
                                                                }}
                                                                className="hover:bg-slate-200"
                                                            >
                                                                <Printer size={16} />
                                                                {t('orders.print_receipt', 'Print Receipt')}
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>
                                            </motion.div>
                                        )}
                                    </AnimatePresence>
                                </div>

                                {/* Status Update Section */}
                                <div style={{
                                    paddingTop: '1rem',
                                    borderTop: '1px solid var(--slate-200)',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '0.75rem'
                                }}>
                                    <label style={{ display: 'block', fontSize: '0.875rem', fontWeight: 600, color: 'var(--slate-700)' }}>
                                        {t('orders.update_status_label', 'Update Status')}
                                    </label>
                                    <select
                                        value={order.status}
                                        onChange={(e) => handleStatusUpdate(order.id, e.target.value as Order['status'])}
                                        style={{
                                            width: '100%',
                                            padding: '0.75rem 1rem',
                                            border: '1px solid var(--slate-300)',
                                            borderRadius: '0.75rem',
                                            fontSize: '0.9375rem',
                                            background: 'var(--bg-secondary)'
                                        }}
                                        className="focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent"
                                    >
                                        {statusOptions.map(status => (
                                            <option key={status} value={status}>
                                                {status.replace('-', ' ')}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            </motion.div>
                        );
                    })}
                </div>
            )}

            {/* Bulk Edit Modal */}
            <AnimatePresence>
                {showBulkEdit && (
                    <BulkEditOrderModal
                        onClose={() => setShowBulkEdit(false)}
                        onSave={handleBulkStatusUpdate}
                        count={selectedOrderCount}
                        statusOptions={statusOptions}
                    />
                )}
            </AnimatePresence>

            <ConfirmDialog
                open={deleteRequest !== null}
                title={t('orders.cancel_title', 'Cancel orders')}
                description={
                    deleteRequest
                        ? t('orders.cancel_confirm', 'Cancel {{count}} orders? Inventory movements will be compensated and the audit history will be retained.', { count: deleteRequest.count })
                        : undefined
                }
                confirmLabel={t('orders.cancel_confirm_label', 'Cancel orders')}
                cancelLabel={t('orders.cancel_label', 'Cancel')}
                loading={deleteLoading}
                onClose={() => setDeleteRequest(null)}
                onConfirm={confirmBulkDelete}
            />
        </div>
    );
};

interface BulkEditOrderModalProps {
    onClose: () => void;
    onSave: (status: Order['status']) => void;
    count: number;
    statusOptions: Order['status'][];
}

const BulkEditOrderModal: React.FC<BulkEditOrderModalProps> = ({ onClose, onSave, count, statusOptions }) => {
    const [status, setStatus] = useState<Order['status']>('pending');
    const { t } = useTranslation();

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        onSave(status);
    };

    return (
        <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 bg-black/70 backdrop-blur-md z-50 flex items-center justify-center p-4 md:p-6"
            onClick={onClose}
        >
            <motion.div
                initial={{ scale: 0.96, opacity: 0, y: 20 }}
                animate={{ scale: 1, opacity: 1, y: 0 }}
                exit={{ scale: 0.96, opacity: 0, y: 20 }}
                transition={{ type: "spring", damping: 25, stiffness: 300 }}
                onClick={(e) => e.stopPropagation()}
                className="max-w-2xl w-full relative max-h-[calc(100vh-2rem)] overflow-y-auto"
                style={{
                    background: 'var(--card-bg)',
                    borderRadius: 'clamp(1rem, 4vw, 1.75rem)',
                    padding: 'clamp(1.25rem, 4vw, 3rem)',
                    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                }}
            >
                <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-purple-500 via-purple-400 to-purple-600" />

                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem', marginBottom: '2rem', paddingBottom: '1rem', borderBottom: '1px solid var(--border-color)' }}>
                    <div>
                        <h2 style={{ fontSize: 'clamp(1.375rem, 4vw, 2rem)', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.5rem', margin: 0 }}>
                            {t('orders.bulk_update_title', 'Bulk Update Orders')}
                        </h2>
                        <p style={{ color: 'var(--text-secondary)', fontSize: 'clamp(0.875rem, 2vw, 0.9375rem)', margin: 0 }}>
                            {count !== 1 
                                ? t('orders.bulk_update_subtitle_plural', 'Update status for {{count}} orders at once', { count })
                                : t('orders.bulk_update_subtitle', 'Update status for {{count}} order at once', { count })
                            }
                        </p>
                    </div>
                    <button
                        onClick={onClose}
                        style={{ padding: '0.625rem', borderRadius: '0.75rem', background: 'transparent', border: 'none', cursor: 'pointer', transition: 'all 0.2s' }}
                        className="hover:bg-slate-100 hover:scale-110 active:scale-95"
                        aria-label="Close bulk update modal"
                    >
                        <X size={22} style={{ color: 'var(--slate-500)' }} />
                    </button>
                </div>

                <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                    <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-3">
                            {t('orders.update_status_to', 'Update Status To')}
                        </label>
                        <select
                            value={status}
                            onChange={(e) => setStatus(e.target.value as Order['status'])}
                            className="w-full px-5 py-4 text-base border-2 border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-purple-500/20 focus:border-purple-500 transition-all bg-white"
                        >
                            {statusOptions.map(opt => (
                                <option key={opt} value={opt} style={{ textTransform: 'capitalize' }}>
                                    {opt.replace('-', ' ')}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 pt-6 border-t border-slate-200">
                        <button
                            type="button"
                            onClick={onClose}
                            className="flex-1 px-8 py-4 border-2 border-slate-300 text-slate-700 rounded-xl font-semibold hover:bg-slate-50 hover:border-slate-400 transition-all duration-200 active:scale-95"
                        >
                            {t('orders.cancel', 'Cancel')}
                        </button>
                        <button
                            type="submit"
                            className="flex-1 px-8 py-4 bg-gradient-to-r from-purple-500 to-purple-600 text-white rounded-xl font-semibold hover:shadow-xl hover:shadow-purple-500/30 hover:scale-[1.02] transition-all duration-200 active:scale-95"
                        >
                            {count !== 1 
                                ? t('orders.update_count_plural', 'Update {{count}} Orders', { count })
                                : t('orders.update_count', 'Update {{count}} Order', { count })
                            }
                        </button>
                    </div>
                </form>
            </motion.div>
        </motion.div>
    );
};

export default OrdersPage;

