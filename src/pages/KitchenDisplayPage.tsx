import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ChefHat,
    Clock3,
    CloudOff,
    RefreshCw,
    RotateCcw,
    Settings2,
    Volume2,
    VolumeX,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import {
    getKdsWorkspace,
    mutateKdsTicket,
    saveKitchenStation,
    updateOrderStatus,
} from '../services/enterpriseApi';
import {
    createKdsIdempotencyKey,
    enqueueKdsMutation,
    flushKdsMutationQueue,
    isRetryableKdsError,
    loadKdsMutationQueue,
    type QueuedKdsMutation,
} from '../services/kdsOfflineQueue';
import type {
    EnterpriseOrderStatus,
    KdsItemStatus,
    KdsMutationCommand,
    KdsTicket,
    KdsTicketStatus,
    KdsWorkspace,
} from '../types/enterprise';

const MANAGER_ROLES = new Set([
    'org_owner',
    'org_admin',
    'location_manager',
]);

const NEXT_ITEM_STATUS: Partial<Record<KdsItemStatus, KdsItemStatus>> = {
    queued: 'preparing',
    recalled: 'preparing',
    preparing: 'ready',
    ready: 'served',
};

const NEXT_ORDER_STATUS: Partial<
    Record<EnterpriseOrderStatus, EnterpriseOrderStatus>
> = {
    pending: 'accepted',
    accepted: 'preparing',
    preparing: 'ready',
    ready: 'completed',
};

function elapsedMinutes(createdAt: string | null, now: number) {
    if (!createdAt) return 0;
    const timestamp = new Date(createdAt).getTime();
    return Number.isFinite(timestamp)
        ? Math.max(0, Math.floor((now - timestamp) / 60_000))
        : 0;
}

export default function KitchenDisplayPage() {
    const { t } = useTranslation();
    const { orgId, locationId, role } = useRestaurantScope();
    const [workspace, setWorkspace] = useState<KdsWorkspace | null>(null);
    const [selectedStation, setSelectedStation] = useState('all');
    const [selectedStatus, setSelectedStatus] =
        useState<KdsTicketStatus | 'all'>('all');
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState('');
    const [busyId, setBusyId] = useState('');
    const [pendingCount, setPendingCount] = useState(0);
    const [online, setOnline] = useState(() => navigator.onLine);
    const [soundEnabled, setSoundEnabled] = useState(true);
    const [now, setNow] = useState(() => Date.now());
    const isManager = role ? MANAGER_ROLES.has(role) : false;

    const refreshQueueCount = useCallback(() => {
        if (!orgId || !locationId) return;
        setPendingCount(loadKdsMutationQueue(orgId, locationId).length);
    }, [locationId, orgId]);

    const loadWorkspace = useCallback(async (quiet = false) => {
        if (!orgId || !locationId) return;
        if (!quiet) setRefreshing(true);
        try {
            const next = await getKdsWorkspace({ orgId, locationId });
            setWorkspace(next);
            setError('');
        } catch (nextError) {
            setError(
                nextError instanceof Error
                    ? nextError.message
                    : t('pages.kitchen.workspace_error', {
                        defaultValue: 'Kitchen workspace could not be loaded.',
                    })
            );
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [locationId, orgId, t]);

    const flushQueue = useCallback(async () => {
        if (!orgId || !locationId || !navigator.onLine) return;
        const result = await flushKdsMutationQueue(
            orgId,
            locationId,
            (queued: QueuedKdsMutation) =>
                mutateKdsTicket(queued.command, queued.idempotencyKey)
        );
        setPendingCount(result.remaining);
        if (result.sent > 0) await loadWorkspace(true);
    }, [loadWorkspace, locationId, orgId]);

    useEffect(() => {
        void loadWorkspace();
        refreshQueueCount();
        const interval = window.setInterval(() => {
            void loadWorkspace(true);
            void flushQueue();
        }, 10_000);
        const onOnline = () => {
            setOnline(true);
            void flushQueue();
        };
        const onOffline = () => setOnline(false);
        window.addEventListener('online', onOnline);
        window.addEventListener('offline', onOffline);
        return () => {
            window.clearInterval(interval);
            window.removeEventListener('online', onOnline);
            window.removeEventListener('offline', onOffline);
        };
    }, [flushQueue, loadWorkspace, refreshQueueCount]);

    useEffect(() => {
        const interval = window.setInterval(() => setNow(Date.now()), 30_000);
        return () => window.clearInterval(interval);
    }, []);

    const submitMutation = useCallback(async (
        command: KdsMutationCommand,
        operationId: string
    ) => {
        const idempotencyKey = createKdsIdempotencyKey();
        setBusyId(operationId);
        try {
            if (!navigator.onLine) throw new TypeError('offline');
            await mutateKdsTicket(command, idempotencyKey);
            await loadWorkspace(true);
        } catch (nextError) {
            if (isRetryableKdsError(nextError)) {
                const count = enqueueKdsMutation({
                    idempotencyKey,
                    command,
                    queuedAt: new Date().toISOString(),
                });
                setPendingCount(count);
                setError('');
            } else {
                setError(
                    nextError instanceof Error
                        ? nextError.message
                        : t('pages.kitchen.mutation_error', {
                            defaultValue: 'Kitchen update could not be saved.',
                        })
                );
            }
        } finally {
            setBusyId('');
        }
    }, [loadWorkspace, t]);

    const tickets = useMemo(() => {
        const source = workspace?.tickets || [];
        return source.filter((ticket) => {
            const statusMatch =
                selectedStatus === 'all' || ticket.ticketStatus === selectedStatus;
            const stationMatch =
                selectedStation === 'all' ||
                ticket.items.some((item) => item.stationId === selectedStation);
            return statusMatch && stationMatch;
        });
    }, [selectedStation, selectedStatus, workspace]);

    const itemStatusLabel = (status: KdsItemStatus) => t(
        `pages.kitchen.item_status_${status}`,
        { defaultValue: status.replace('_', ' ') }
    );

    const ticketStatusLabel = (status: KdsTicketStatus) => t(
        `pages.kitchen.ticket_status_${status}`,
        { defaultValue: status.replace('_', ' ') }
    );

    const advanceOrder = async (ticket: KdsTicket) => {
        const nextStatus = NEXT_ORDER_STATUS[ticket.canonicalStatus];
        if (!nextStatus) return;
        const itemsReady = ticket.items.every(
            (item) => ['ready', 'served'].includes(item.status)
        );
        const itemsServed = ticket.items.every((item) => item.status === 'served');
        if (
            (nextStatus === 'ready' && !itemsReady) ||
            (nextStatus === 'completed' && !itemsServed)
        ) {
            setError(t('pages.kitchen.complete_items_first', {
                defaultValue: 'Complete every kitchen item before advancing the order.',
            }));
            return;
        }
        setBusyId(`order:${ticket.id}`);
        try {
            await updateOrderStatus({
                orderId: ticket.id,
                orgId,
                locationId,
                status: nextStatus,
            });
            await loadWorkspace(true);
        } catch (nextError) {
            setError(nextError instanceof Error ? nextError.message : '');
        } finally {
            setBusyId('');
        }
    };

    if (loading) {
        return (
            <div className="grid min-h-[40vh] place-items-center" role="status">
                <RefreshCw className="animate-spin" aria-hidden="true" />
                <span className="sr-only">
                    {t('pages.kitchen.loading', { defaultValue: 'Loading kitchen display' })}
                </span>
            </div>
        );
    }

    return (
        <div className="min-w-0 space-y-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <header className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h1 className="flex items-center gap-2 text-2xl font-bold text-[color:var(--text-primary)]">
                        <ChefHat aria-hidden="true" />
                        {t('pages.kitchen.title')}
                    </h1>
                    <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
                        {t('pages.kitchen.live_subtitle', {
                            defaultValue: 'Live station routing, item progress and SLA control.',
                        })}
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button
                        variant="secondary"
                        className="min-h-11"
                        onClick={() => setSoundEnabled((value) => !value)}
                        leftIcon={soundEnabled
                            ? <Volume2 size={18} aria-hidden="true" />
                            : <VolumeX size={18} aria-hidden="true" />}
                    >
                        {soundEnabled
                            ? t('pages.kitchen.sound_on')
                            : t('pages.kitchen.sound_off')}
                    </Button>
                    <Button
                        variant="secondary"
                        className="min-h-11"
                        loading={refreshing}
                        onClick={() => void loadWorkspace()}
                        leftIcon={<RefreshCw size={18} aria-hidden="true" />}
                    >
                        {t('pages.kitchen.refresh', { defaultValue: 'Refresh' })}
                    </Button>
                </div>
            </header>

            <div
                className="flex min-h-11 flex-wrap items-center gap-2 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] px-3 py-2 text-sm"
                role="status"
                aria-live="polite"
            >
                {!online && <CloudOff size={18} aria-hidden="true" />}
                <span>
                    {online
                        ? t('pages.kitchen.online', { defaultValue: 'Connected' })
                        : t('pages.kitchen.offline', {
                            defaultValue: 'Offline — updates will replay after reconnecting.',
                        })}
                </span>
                {pendingCount > 0 && (
                    <strong>
                        {t('pages.kitchen.pending_sync', {
                            count: pendingCount,
                            defaultValue: '{{count}} update(s) waiting to sync',
                        })}
                    </strong>
                )}
            </div>

            {error && (
                <div
                    className="rounded-xl border border-[color:var(--error-color)] bg-[color:var(--error-bg)] p-3 text-sm text-[color:var(--error-color)]"
                    role="alert"
                >
                    {error}
                </div>
            )}

            <section aria-label={t('pages.kitchen.station_filters', {
                defaultValue: 'Kitchen station filters',
            })}>
                <div className="flex snap-x gap-2 overflow-x-auto pb-2">
                    <button
                        type="button"
                        className="min-h-11 shrink-0 snap-start rounded-full border px-4 font-semibold"
                        aria-pressed={selectedStation === 'all'}
                        onClick={() => setSelectedStation('all')}
                    >
                        {t('pages.kitchen.station_all', { defaultValue: 'All stations' })}
                    </button>
                    {workspace?.stations.map((station) => (
                        <button
                            key={station.id}
                            type="button"
                            className="min-h-11 shrink-0 snap-start rounded-full border px-4 font-semibold"
                            aria-pressed={selectedStation === station.id}
                            onClick={() => setSelectedStation(station.id)}
                        >
                            {station.name}
                        </button>
                    ))}
                </div>
            </section>

            <section className="flex flex-wrap gap-2" aria-label={t(
                'pages.kitchen.status_filters',
                { defaultValue: 'Ticket status filters' }
            )}>
                {(['all', 'queued', 'preparing', 'ready', 'recalled'] as const)
                    .map((status) => (
                        <button
                            key={status}
                            type="button"
                            className="min-h-11 rounded-xl border px-3 text-sm font-semibold"
                            aria-pressed={selectedStatus === status}
                            onClick={() => setSelectedStatus(status)}
                        >
                            {status === 'all'
                                ? t('pages.kitchen.filter_all')
                                : ticketStatusLabel(status)}
                        </button>
                    ))}
            </section>

            {isManager && (
                <details className="rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-4">
                    <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-bold">
                        <Settings2 size={18} aria-hidden="true" />
                        {t('pages.kitchen.configure_station', {
                            defaultValue: 'Configure a kitchen station',
                        })}
                    </summary>
                    <form
                        className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4"
                        onSubmit={async (event) => {
                            event.preventDefault();
                            const form = event.currentTarget;
                            const data = new FormData(form);
                            setBusyId('station:create');
                            try {
                                await saveKitchenStation({
                                    orgId,
                                    locationId,
                                    name: String(data.get('name') || ''),
                                    code: String(data.get('code') || ''),
                                    isDefault: data.get('isDefault') === 'on',
                                    routing: {
                                        productIds: String(data.get('productIds') || '')
                                            .split(',')
                                            .map((value) => value.trim())
                                            .filter(Boolean),
                                        categoryIds: String(data.get('categoryIds') || '')
                                            .split(',')
                                            .map((value) => value.trim())
                                            .filter(Boolean),
                                    },
                                    sla: {
                                        warningMinutes: Number(data.get('warningMinutes')),
                                        criticalMinutes: Number(data.get('criticalMinutes')),
                                    },
                                }, createKdsIdempotencyKey());
                                form.reset();
                                await loadWorkspace(true);
                            } catch (nextError) {
                                setError(nextError instanceof Error ? nextError.message : '');
                            } finally {
                                setBusyId('');
                            }
                        }}
                    >
                        <input
                            name="name"
                            required
                            className="min-h-11 rounded-xl border bg-transparent px-3"
                            placeholder={t('pages.kitchen.station_name', {
                                defaultValue: 'Station name',
                            })}
                            aria-label={t('pages.kitchen.station_name', {
                                defaultValue: 'Station name',
                            })}
                        />
                        <input
                            name="code"
                            required
                            className="min-h-11 rounded-xl border bg-transparent px-3"
                            placeholder={t('pages.kitchen.station_code', {
                                defaultValue: 'Station code',
                            })}
                            aria-label={t('pages.kitchen.station_code', {
                                defaultValue: 'Station code',
                            })}
                        />
                        <input
                            name="productIds"
                            className="min-h-11 rounded-xl border bg-transparent px-3"
                            placeholder={t('pages.kitchen.route_product_ids', {
                                defaultValue: 'Product IDs, comma separated',
                            })}
                            aria-label={t('pages.kitchen.route_product_ids', {
                                defaultValue: 'Product IDs, comma separated',
                            })}
                        />
                        <input
                            name="categoryIds"
                            className="min-h-11 rounded-xl border bg-transparent px-3"
                            placeholder={t('pages.kitchen.route_category_ids', {
                                defaultValue: 'Category IDs, comma separated',
                            })}
                            aria-label={t('pages.kitchen.route_category_ids', {
                                defaultValue: 'Category IDs, comma separated',
                            })}
                        />
                        <label className="grid gap-1 text-sm font-semibold">
                            {t('pages.kitchen.sla_warning', {
                                defaultValue: 'SLA warning minutes',
                            })}
                            <input
                                name="warningMinutes"
                                type="number"
                                min="1"
                                max="240"
                                defaultValue="12"
                                className="min-h-11 rounded-xl border bg-transparent px-3"
                            />
                        </label>
                        <label className="grid gap-1 text-sm font-semibold">
                            {t('pages.kitchen.sla_critical', {
                                defaultValue: 'SLA critical minutes',
                            })}
                            <input
                                name="criticalMinutes"
                                type="number"
                                min="2"
                                max="480"
                                defaultValue="20"
                                className="min-h-11 rounded-xl border bg-transparent px-3"
                            />
                        </label>
                        <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
                            <input name="isDefault" type="checkbox" />
                            {t('pages.kitchen.default_station', {
                                defaultValue: 'Default fallback station',
                            })}
                        </label>
                        <Button
                            type="submit"
                            className="min-h-11"
                            loading={busyId === 'station:create'}
                        >
                            {t('pages.kitchen.save_station', {
                                defaultValue: 'Save station',
                            })}
                        </Button>
                    </form>
                </details>
            )}

            {tickets.length === 0 ? (
                <Card className="grid min-h-48 place-items-center text-center">
                    <div>
                        <ChefHat className="mx-auto opacity-30" size={48} aria-hidden="true" />
                        <p className="mt-3 font-bold">{t('pages.kitchen.empty_title')}</p>
                        <p className="text-sm text-[color:var(--text-secondary)]">
                            {t('pages.kitchen.empty_subtitle')}
                        </p>
                    </div>
                </Card>
            ) : (
                <section
                    className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
                    aria-label={t('pages.kitchen.active_tickets', {
                        defaultValue: 'Active kitchen tickets',
                    })}
                >
                    {tickets.map((ticket) => {
                        const minutes = elapsedMinutes(ticket.createdAt, now);
                        return (
                            <Card
                                key={ticket.id}
                                padding="none"
                                className="min-w-0 overflow-hidden"
                                data-sla={ticket.sla.state}
                            >
                                <header className="flex items-start justify-between gap-2 border-b border-[color:var(--border-color)] p-4">
                                    <div>
                                        <h2 className="text-lg font-black">#{ticket.shortId}</h2>
                                        <p className="text-sm text-[color:var(--text-secondary)]">
                                            {ticket.customerName ||
                                                t('pages.kitchen.walk_in', {
                                                    defaultValue: 'Walk-in guest',
                                                })}
                                        </p>
                                    </div>
                                    <div className="text-right">
                                        <span className={`kds-sla kds-sla--${ticket.sla.state}`}>
                                            <Clock3 size={14} aria-hidden="true" />
                                            {t('pages.kitchen.elapsed_minutes', {
                                                count: minutes,
                                                defaultValue: '{{count}} min',
                                            })}
                                        </span>
                                        <p className="mt-1 text-xs font-bold uppercase">
                                            {ticketStatusLabel(ticket.ticketStatus)}
                                        </p>
                                    </div>
                                </header>

                                <div className="divide-y divide-[color:var(--border-color)]">
                                    {ticket.items.map((item) => {
                                        const nextStatus = NEXT_ITEM_STATUS[item.status];
                                        const stations = workspace?.stations || [];
                                        return (
                                            <article key={item.id} className="space-y-2 p-4">
                                                <div className="flex items-start justify-between gap-2">
                                                    <div className="min-w-0">
                                                        <h3 className="font-bold">
                                                            <span className="text-[color:var(--accent-color)]">
                                                                {item.quantity}×
                                                            </span>{' '}
                                                            {item.name}
                                                        </h3>
                                                        {item.notes && (
                                                            <p className="mt-1 text-sm text-[color:var(--warning-color)]">
                                                                {item.notes}
                                                            </p>
                                                        )}
                                                    </div>
                                                    <span className="rounded-full border px-2 py-1 text-xs font-bold uppercase">
                                                        {itemStatusLabel(item.status)}
                                                    </span>
                                                </div>
                                                <div className="flex flex-wrap items-center gap-2">
                                                    {nextStatus && (
                                                        <Button
                                                            size="sm"
                                                            className="min-h-11"
                                                            loading={busyId === item.id}
                                                            onClick={() => void submitMutation({
                                                                orgId,
                                                                locationId,
                                                                orderId: ticket.id,
                                                                action: 'item_transition',
                                                                itemId: item.id,
                                                                status: nextStatus,
                                                            }, item.id)}
                                                        >
                                                            {t(
                                                                `pages.kitchen.action_item_${nextStatus}`,
                                                                { defaultValue: itemStatusLabel(nextStatus) }
                                                            )}
                                                        </Button>
                                                    )}
                                                    {isManager && stations.length > 0 && (
                                                        <select
                                                            className="min-h-11 min-w-0 flex-1 rounded-xl border bg-transparent px-2"
                                                            value={item.stationId}
                                                            aria-label={t('pages.kitchen.reroute_item', {
                                                                defaultValue: 'Reroute item',
                                                            })}
                                                            onChange={(event) => void submitMutation({
                                                                orgId,
                                                                locationId,
                                                                orderId: ticket.id,
                                                                action: 'item_reroute',
                                                                itemId: item.id,
                                                                stationId: event.target.value,
                                                            }, `route:${item.id}`)}
                                                        >
                                                            {stations.map((station) => (
                                                                <option key={station.id} value={station.id}>
                                                                    {station.name}
                                                                </option>
                                                            ))}
                                                        </select>
                                                    )}
                                                </div>
                                            </article>
                                        );
                                    })}
                                </div>

                                <footer className="space-y-3 border-t border-[color:var(--border-color)] p-4">
                                    {NEXT_ORDER_STATUS[ticket.canonicalStatus] && (
                                        <Button
                                            fullWidth
                                            className="min-h-11"
                                            loading={busyId === `order:${ticket.id}`}
                                            onClick={() => void advanceOrder(ticket)}
                                        >
                                            {t(
                                                `pages.kitchen.action_order_${NEXT_ORDER_STATUS[ticket.canonicalStatus]}`,
                                                {
                                                    defaultValue: String(
                                                        NEXT_ORDER_STATUS[ticket.canonicalStatus]
                                                    ).replace('_', ' '),
                                                }
                                            )}
                                        </Button>
                                    )}

                                    {isManager && ticket.items.some(
                                        (item) => ['ready', 'served'].includes(item.status)
                                    ) && (
                                        <form
                                            className="flex flex-wrap gap-2"
                                            onSubmit={(event) => {
                                                event.preventDefault();
                                                const form = event.currentTarget;
                                                const reason = String(
                                                    new FormData(form).get('reason') || ''
                                                );
                                                void submitMutation({
                                                    orgId,
                                                    locationId,
                                                    orderId: ticket.id,
                                                    action: 'ticket_recall',
                                                    reason,
                                                }, `recall:${ticket.id}`).then(() => form.reset());
                                            }}
                                        >
                                            <input
                                                name="reason"
                                                required
                                                className="min-h-11 min-w-0 flex-1 rounded-xl border bg-transparent px-3"
                                                placeholder={t('pages.kitchen.recall_reason', {
                                                    defaultValue: 'Recall reason',
                                                })}
                                                aria-label={t('pages.kitchen.recall_reason', {
                                                    defaultValue: 'Recall reason',
                                                })}
                                            />
                                            <Button
                                                type="submit"
                                                variant="danger"
                                                className="min-h-11"
                                                leftIcon={<RotateCcw size={16} aria-hidden="true" />}
                                            >
                                                {t('pages.kitchen.recall_ticket', {
                                                    defaultValue: 'Recall ticket',
                                                })}
                                            </Button>
                                        </form>
                                    )}

                                    {isManager && (
                                        <details>
                                            <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold">
                                                <Settings2 size={16} aria-hidden="true" />
                                                {t('pages.kitchen.manager_override', {
                                                    defaultValue: 'Manager override',
                                                })}
                                            </summary>
                                            <form
                                                className="mt-2 grid gap-2"
                                                onSubmit={(event) => {
                                                    event.preventDefault();
                                                    const form = event.currentTarget;
                                                    const data = new FormData(form);
                                                    void submitMutation({
                                                        orgId,
                                                        locationId,
                                                        orderId: ticket.id,
                                                        action: 'manager_override',
                                                        itemId: String(data.get('itemId') || ''),
                                                        status: String(data.get('status')) as KdsItemStatus,
                                                        reason: String(data.get('reason') || ''),
                                                    }, `override:${ticket.id}`).then(() => form.reset());
                                                }}
                                            >
                                                <select
                                                    name="itemId"
                                                    required
                                                    className="min-h-11 rounded-xl border bg-transparent px-3"
                                                    aria-label={t('pages.kitchen.override_item', {
                                                        defaultValue: 'Override item',
                                                    })}
                                                >
                                                    {ticket.items.map((item) => (
                                                        <option key={item.id} value={item.id}>
                                                            {item.quantity}× {item.name}
                                                        </option>
                                                    ))}
                                                </select>
                                                <select
                                                    name="status"
                                                    required
                                                    className="min-h-11 rounded-xl border bg-transparent px-3"
                                                    aria-label={t('pages.kitchen.override_status', {
                                                        defaultValue: 'Override status',
                                                    })}
                                                >
                                                    {(['queued', 'preparing', 'ready', 'served', 'recalled'] as const)
                                                        .map((status) => (
                                                            <option key={status} value={status}>
                                                                {itemStatusLabel(status)}
                                                            </option>
                                                        ))}
                                                </select>
                                                <input
                                                    name="reason"
                                                    required
                                                    className="min-h-11 rounded-xl border bg-transparent px-3"
                                                    placeholder={t('pages.kitchen.override_reason', {
                                                        defaultValue: 'Required override reason',
                                                    })}
                                                    aria-label={t('pages.kitchen.override_reason', {
                                                        defaultValue: 'Required override reason',
                                                    })}
                                                />
                                                <Button type="submit" variant="secondary" className="min-h-11">
                                                    {t('pages.kitchen.apply_override', {
                                                        defaultValue: 'Apply override',
                                                    })}
                                                </Button>
                                            </form>
                                        </details>
                                    )}
                                </footer>
                            </Card>
                        );
                    })}
                </section>
            )}
        </div>
    );
}
