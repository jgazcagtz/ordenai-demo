import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import { subscribeToReservations } from '../services/reservations';
import { subscribeToTables } from '../services/tables';
import { Calendar, Clock, Users, Plus, Phone, XCircle, AlertCircle, ClipboardList, Armchair } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Modal } from '../components/ui/Modal';
import { Button } from '../components/ui/Button';
import type { Reservation, ReservationStatus, Table } from '../types';
import {
    createDashboardReservation,
    updateReservationStatus,
} from '../services/enterpriseApi';

function dateInTimezone(timezone: string) {
    try {
        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: timezone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }).formatToParts(new Date());
        const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
        return `${value.year}-${value.month}-${value.day}`;
    } catch {
        return new Date().toISOString().split('T')[0];
    }
}

const ReservationsPage: React.FC = () => {
    const { t } = useTranslation();
    const {
        restaurantId,
        orgId,
        locationId,
        activeLocation,
    } = useRestaurantScope();
    const todayStr = useMemo(
        () => dateInTimezone(activeLocation?.timezone || 'UTC'),
        [activeLocation?.timezone]
    );
    const [reservations, setReservations] = useState<Reservation[]>([]);
    const [tables, setTables] = useState<Table[]>([]);
    const [loading, setLoading] = useState(true);
    const [showModal, setShowModal] = useState(false);
    const [viewMode, setViewMode] = useState<'today' | 'all'>('today');
    const [conflict, setConflict] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [reservationPendingDelete, setReservationPendingDelete] = useState<Reservation | null>(null);
    const [deleteLoading, setDeleteLoading] = useState(false);
    const [form, setForm] = useState({
        customerName: '', customerPhone: '', date: todayStr,
        time: '19:00', guests: 2, tableId: '', notes: ''
    });

    useEffect(() => {
        setForm((current) => ({
            ...current,
            date: todayStr,
        }));
    }, [locationId, todayStr]);

    const statusConfig: Record<ReservationStatus, { label: string; color: string; bg: string }> = useMemo(() => ({
        confirmed: { label: t('pages.reservations.status_confirmed'), color: '#3b82f6', bg: 'rgba(59,130,246,0.12)' },
        seated: { label: t('pages.reservations.status_seated'), color: '#22c55e', bg: 'rgba(34,197,94,0.12)' },
        completed: { label: t('pages.reservations.status_completed'), color: '#6b7280', bg: 'rgba(107,114,128,0.12)' },
        cancelled: { label: t('pages.reservations.status_cancelled'), color: '#ef4444', bg: 'rgba(239,68,68,0.12)' },
        'no-show': { label: t('pages.reservations.status_no_show'), color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' },
    }), [t]);

    useEffect(() => {
        if (!restaurantId) return;
        const unsub1 = subscribeToReservations(restaurantId, (data) => {
            setReservations(data);
            setLoading(false);
        });
        const unsub2 = subscribeToTables(restaurantId, setTables);
        return () => { unsub1(); unsub2(); };
    }, [restaurantId]);

    const filtered = viewMode === 'today'
        ? reservations.filter(r => r.date === todayStr)
        : reservations;

    const todayCount = reservations.filter(r => r.date === todayStr && r.status !== 'cancelled').length;
    const upcomingCount = reservations.filter(r => r.date >= todayStr && r.status === 'confirmed').length;
    const totalGuests = reservations.filter(r => r.date === todayStr && r.status !== 'cancelled').reduce((s, r) => s + r.guests, 0);

    const handleSubmit = async () => {
        if (!form.customerName || !form.customerPhone) return;
        setConflict('');
        setSubmitting(true);
        try {
            await createDashboardReservation({
                orgId,
                locationId,
                date: form.date,
                time: form.time,
                guests: form.guests,
                tableId: form.tableId || undefined,
                customer: {
                    name: form.customerName.trim(),
                    phone: form.customerPhone.replace(/[^\d+]/g, ''),
                },
                notes: form.notes || undefined,
                locale: activeLocation?.locale || 'en',
            }, crypto.randomUUID());
            setShowModal(false);
            setForm({ customerName: '', customerPhone: '', date: todayStr, time: '19:00', guests: 2, tableId: '', notes: '' });
        } catch (e) {
            setConflict(
                e instanceof Error
                    ? e.message
                    : t('pages.common.error', 'The reservation could not be created')
            );
        } finally {
            setSubmitting(false);
        }
    };

    const handleStatusChange = async (id: string, status: ReservationStatus) => {
        try {
            await updateReservationStatus({
                reservationId: id,
                orgId,
                locationId,
                status,
            });
        } catch (e) {
            setConflict(e instanceof Error ? e.message : 'The reservation could not be updated');
        }
    };

    const handleDelete = async () => {
        if (!reservationPendingDelete) return;
        setDeleteLoading(true);
        try {
            await updateReservationStatus({
                reservationId: reservationPendingDelete.id,
                orgId,
                locationId,
                status: 'cancelled',
            });
            setReservationPendingDelete(null);
        } catch (e) {
            setConflict(e instanceof Error ? e.message : 'The reservation could not be cancelled');
        } finally {
            setDeleteLoading(false);
        }
    };

    const availableTables = tables.filter(t => t.status === 'available' || t.status === 'reserved');

    return (
        <div style={{ padding: '0.5rem' }}>
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div>
                    <h1 style={{ fontSize: '1.5rem', fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}><Calendar size={24} /> {t('pages.reservations.title')}</h1>
                    <p style={{ color: '#888', fontSize: '0.85rem', margin: '0.25rem 0 0 0' }}>{t('pages.reservations.subtitle')}</p>
                </div>
                <button onClick={() => setShowModal(true)} style={{ padding: '0.5rem 1rem', borderRadius: '0.5rem', border: 'none', background: 'linear-gradient(135deg, #6366f1, #8b5cf6)', color: '#fff', cursor: 'pointer', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600 }}>
                    <Plus size={16} /> {t('pages.reservations.new_button')}
                </button>
            </div>

            {/* Stats */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem', marginBottom: '1.5rem' }}>
                {[
                    { label: t('pages.reservations.stat_today'), value: todayCount, color: '#6366f1', icon: <Calendar size={18} /> },
                    { label: t('pages.reservations.stat_upcoming'), value: upcomingCount, color: '#3b82f6', icon: <Clock size={18} /> },
                    { label: t('pages.reservations.stat_guests'), value: totalGuests, color: '#22c55e', icon: <Users size={18} /> },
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

            {/* Filter */}
            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.25rem', flexWrap: 'wrap' }}>
                {(['today', 'all'] as const).map(mode => (
                    <button key={mode} onClick={() => setViewMode(mode)} style={{ padding: '0.35rem 0.85rem', borderRadius: '999px', border: viewMode === mode ? 'none' : '1px solid var(--border-color, #e5e7eb)', background: viewMode === mode ? 'linear-gradient(135deg, #6366f1, #8b5cf6)' : 'transparent', color: viewMode === mode ? '#fff' : 'inherit', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 600 }}>
                        {mode === 'today' ? <><Calendar size={14} /> {t('pages.reservations.filter_today')}</> : <><ClipboardList size={14} /> {t('pages.reservations.filter_all')}</>}
                    </button>
                ))}
            </div>

            {/* Reservations List */}
            {loading ? (
                <div style={{ textAlign: 'center', padding: '3rem', color: '#888' }}>{t('pages.common.loading')}</div>
            ) : filtered.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '3rem 1rem', color: '#888' }}>
                    <Calendar size={48} style={{ marginBottom: '1rem', opacity: 0.3 }} />
                    <p>{viewMode === 'today' ? t('pages.reservations.empty_today') : t('pages.reservations.empty_all')}</p>
                </div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    <AnimatePresence>
                        {filtered.map((res, i) => {
                            const cfg = statusConfig[res.status];
                            return (
                                <motion.div key={res.id} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.03 }} style={{ padding: '1rem', borderRadius: '0.75rem', background: 'var(--card-bg, #fff)', border: '1px solid var(--border-color, #e5e7eb)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flex: 1, minWidth: 200 }}>
                                        <div style={{ width: 42, height: 42, borderRadius: '50%', background: cfg.bg, color: cfg.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.9rem', flexShrink: 0 }}>
                                            {res.customerName[0]?.toUpperCase()}
                                        </div>
                                        <div>
                                            <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{res.customerName}</div>
                                            <div style={{ fontSize: '0.75rem', color: '#888', display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginTop: '0.15rem' }}>
                                                <span style={{ display: 'flex', alignItems: 'center', gap: '0.2rem' }}><Phone size={11} /> {res.customerPhone}</span>
                                                <span style={{ display: 'flex', alignItems: 'center', gap: '0.2rem' }}><Users size={11} /> {res.guests} {t('pages.reservations.people')}</span>
                                                <span style={{ display: 'flex', alignItems: 'center', gap: '0.2rem' }}><Calendar size={11} /> {res.date}</span>
                                                <span style={{ display: 'flex', alignItems: 'center', gap: '0.2rem' }}><Clock size={11} /> {res.time}</span>
                                                {res.tableName && <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}><Armchair size={11} /> {res.tableName}</span>}
                                            </div>
                                        </div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                                        <span style={{ padding: '0.2rem 0.5rem', borderRadius: '999px', fontSize: '0.7rem', fontWeight: 600, background: cfg.bg, color: cfg.color }}>{cfg.label}</span>
                                        {res.status === 'confirmed' && (
                                            <button onClick={() => handleStatusChange(res.id, 'seated')} style={{ padding: '0.3rem 0.6rem', borderRadius: '0.35rem', border: 'none', background: '#22c55e20', color: '#22c55e', cursor: 'pointer', fontSize: '0.7rem', fontWeight: 600 }}>
                                                {t('pages.reservations.action_seat')}
                                            </button>
                                        )}
                                        {res.status === 'seated' && (
                                            <button onClick={() => handleStatusChange(res.id, 'completed')} style={{ padding: '0.3rem 0.6rem', borderRadius: '0.35rem', border: 'none', background: '#6b728020', color: '#6b7280', cursor: 'pointer', fontSize: '0.7rem', fontWeight: 600 }}>
                                                {t('pages.reservations.action_complete')}
                                            </button>
                                        )}
                                        {res.status === 'confirmed' && (
                                            <>
                                                <button onClick={() => handleStatusChange(res.id, 'no-show')} style={{ padding: '0.3rem 0.6rem', borderRadius: '0.35rem', border: 'none', background: '#f59e0b20', color: '#f59e0b', cursor: 'pointer', fontSize: '0.7rem', fontWeight: 600 }}>
                                                    {t('pages.reservations.action_no_show')}
                                                </button>
                                                <button onClick={() => handleStatusChange(res.id, 'cancelled')} style={{ padding: '0.3rem 0.6rem', borderRadius: '0.35rem', border: 'none', background: '#ef444420', color: '#ef4444', cursor: 'pointer', fontSize: '0.7rem', fontWeight: 600 }}>
                                                    {t('pages.reservations.action_cancel')}
                                                </button>
                                            </>
                                        )}
                                        {!['completed', 'cancelled', 'no-show'].includes(res.status) && (
                                            <button
                                                aria-label={t('pages.reservations.action_cancel')}
                                                onClick={() => setReservationPendingDelete(res)}
                                                style={{ minWidth: 44, minHeight: 44, padding: '0.3rem', borderRadius: '0.35rem', border: '1px solid #ef444430', background: 'transparent', color: '#ef4444', cursor: 'pointer' }}
                                            >
                                                <XCircle size={16} aria-hidden="true" />
                                            </button>
                                        )}
                                    </div>
                                </motion.div>
                            );
                        })}
                    </AnimatePresence>
                </div>
            )}

            <Modal
                open={showModal}
                onClose={() => {
                    if (!submitting) setShowModal(false);
                }}
                size="sm"
                closeOnBackdrop={!submitting}
                closeOnEscape={!submitting}
                title={(
                    <span className="inline-flex items-center gap-2">
                        <Calendar size={18} aria-hidden="true" />
                        {t('pages.reservations.modal_title')}
                    </span>
                )}
                footer={(
                    <>
                        <Button
                            type="button"
                            variant="secondary"
                            className="min-h-11"
                            disabled={submitting}
                            onClick={() => setShowModal(false)}
                        >
                            {t('pages.common.cancel')}
                        </Button>
                        <Button
                            type="button"
                            className="min-h-11"
                            loading={submitting}
                            disabled={!form.customerName || !form.customerPhone}
                            onClick={() => void handleSubmit()}
                        >
                            {t('pages.reservations.create_button')}
                        </Button>
                    </>
                )}
            >
                            {conflict && (
                                <div role="alert" style={{ padding: '0.65rem', borderRadius: '0.5rem', background: '#f59e0b15', color: '#f59e0b', fontSize: '0.8rem', marginBottom: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                    <AlertCircle size={16} aria-hidden="true" /> {conflict}
                                </div>
                            )}

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))', gap: '0.75rem' }}>
                                    <div>
                                        <label style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>{t('pages.reservations.field_name')} *</label>
                                        <input type="text" value={form.customerName} onChange={e => setForm(p => ({ ...p, customerName: e.target.value }))} placeholder={t('pages.reservations.field_name_placeholder')} style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.9rem', background: 'transparent', boxSizing: 'border-box' }} />
                                    </div>
                                    <div>
                                        <label style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>{t('pages.reservations.field_phone')} *</label>
                                        <input type="tel" value={form.customerPhone} onChange={e => setForm(p => ({ ...p, customerPhone: e.target.value }))} placeholder={t('pages.reservations.field_phone_placeholder')} style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.9rem', background: 'transparent', boxSizing: 'border-box' }} />
                                    </div>
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 120px), 1fr))', gap: '0.75rem' }}>
                                    <div>
                                        <label style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>{t('pages.reservations.field_date')}</label>
                                        <input type="date" value={form.date} onChange={e => setForm(p => ({ ...p, date: e.target.value }))} style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.9rem', background: 'transparent', boxSizing: 'border-box' }} />
                                    </div>
                                    <div>
                                        <label style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>{t('pages.reservations.field_time')}</label>
                                        <input type="time" value={form.time} onChange={e => setForm(p => ({ ...p, time: e.target.value }))} style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.9rem', background: 'transparent', boxSizing: 'border-box' }} />
                                    </div>
                                    <div>
                                        <label style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>{t('pages.reservations.field_guests')}</label>
                                        <input type="number" value={form.guests} onChange={e => setForm(p => ({ ...p, guests: parseInt(e.target.value) || 1 }))} min={1} max={20} style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.9rem', background: 'transparent', boxSizing: 'border-box' }} />
                                    </div>
                                </div>
                                <div>
                                    <label style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>{t('pages.reservations.field_table')}</label>
                                    <select value={form.tableId} onChange={e => setForm(p => ({ ...p, tableId: e.target.value }))} style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.9rem', background: 'transparent', boxSizing: 'border-box' }}>
                                        <option value="">{t('pages.reservations.table_unassigned')}</option>
                                        {availableTables.map(tbl => (
                                            <option key={tbl.id} value={tbl.id}>{tbl.name} ({tbl.zone} - {tbl.seats} {t('pages.reservations.seats')})</option>
                                        ))}
                                    </select>
                                </div>
                                <div>
                                    <label style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>{t('pages.reservations.field_notes')}</label>
                                    <textarea value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))} placeholder={t('pages.reservations.field_notes_placeholder')} rows={2} style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.9rem', background: 'transparent', resize: 'vertical', boxSizing: 'border-box' }} />
                                </div>
                            </div>
            </Modal>

            <ConfirmDialog
                open={reservationPendingDelete !== null}
                title={t('pages.reservations.action_cancel')}
                description={
                    reservationPendingDelete
                        ? `${reservationPendingDelete.customerName} - ${reservationPendingDelete.date} ${reservationPendingDelete.time}`
                        : undefined
                }
                confirmLabel={t('pages.reservations.action_cancel')}
                cancelLabel={t('pages.common.cancel')}
                loading={deleteLoading}
                onClose={() => setReservationPendingDelete(null)}
                onConfirm={handleDelete}
            />
        </div>
    );
};

export default ReservationsPage;
