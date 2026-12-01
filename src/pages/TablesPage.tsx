import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import { subscribeToTables, addTable, updateTable, deleteTable, updateTableStatus, releaseTable, createDefaultTables } from '../services/tables';
import { Plus, Edit2, Trash2, Users, MapPin, Check, RefreshCw, Coffee, Wrench, Calendar, Sparkles, Clock, Loader2, Armchair, Pencil } from 'lucide-react';
import { predictTableTurnover } from '../services/aiService';
import { motion, AnimatePresence } from 'framer-motion';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import type { Table, TableStatus } from '../types';

const TablesPage: React.FC = () => {
    const { t } = useTranslation();
    const { restaurantId } = useRestaurantScope();
    const [tables, setTables] = useState<Table[]>([]);
    const [loading, setLoading] = useState(true);
    const [selectedZone, setSelectedZone] = useState<string>('all');
    const [showAddModal, setShowAddModal] = useState(false);
    const [editingTable, setEditingTable] = useState<Table | null>(null);
    const [tablePendingDelete, setTablePendingDelete] = useState<Table | null>(null);
    const [deleteLoading, setDeleteLoading] = useState(false);
    const [formData, setFormData] = useState({ number: 1, name: '', zone: 'Interior', seats: 4 });
    const [turnoverPredictions, setTurnoverPredictions] = useState<Array<{ tableName: string; estimatedMinutesRemaining: number | null; estimatedReadyTime: string | null; confidence: string }> | null>(null);
    const [turnoverLoading, setTurnoverLoading] = useState(false);
    const [showTurnover, setShowTurnover] = useState(false);

    const ZONES = useMemo(() => [
        { value: 'Interior', label: t('pages.tables.zone_interior') },
        { value: 'Terraza', label: t('pages.tables.zone_terrace') },
        { value: 'Bar', label: t('pages.tables.zone_bar') },
        { value: 'VIP', label: t('pages.tables.zone_vip') },
        { value: 'Privado', label: t('pages.tables.zone_private') },
    ], [t]);

    const zoneLabel = (value: string) => ZONES.find(z => z.value === value)?.label || value;

    const statusConfig: Record<TableStatus, { label: string; color: string; bg: string; icon: React.ReactNode }> = useMemo(() => ({
        available: { label: t('pages.tables.status_available'), color: '#22c55e', bg: 'rgba(34,197,94,0.12)', icon: <Check size={14} /> },
        occupied: { label: t('pages.tables.status_occupied'), color: '#ef4444', bg: 'rgba(239,68,68,0.12)', icon: <Users size={14} /> },
        reserved: { label: t('pages.tables.status_reserved'), color: '#f59e0b', bg: 'rgba(245,158,11,0.12)', icon: <Calendar size={14} /> },
        maintenance: { label: t('pages.tables.status_maintenance'), color: '#6b7280', bg: 'rgba(107,114,128,0.12)', icon: <Wrench size={14} /> },
    }), [t]);

    useEffect(() => {
        if (!restaurantId) return;
        const unsubscribe = subscribeToTables(restaurantId, (data) => {
            setTables(data);
            setLoading(false);
        });
        return () => unsubscribe();
    }, [restaurantId]);

    const zones = ['all', ...Array.from(new Set(tables.map(tbl => tbl.zone)))];
    const filteredTables = selectedZone === 'all' ? tables : tables.filter(tbl => tbl.zone === selectedZone);

    const stats = {
        total: tables.length,
        available: tables.filter(tbl => tbl.status === 'available').length,
        occupied: tables.filter(tbl => tbl.status === 'occupied').length,
        reserved: tables.filter(tbl => tbl.status === 'reserved').length,
        totalSeats: tables.reduce((sum, tbl) => sum + tbl.seats, 0),
        occupiedSeats: tables.filter(tbl => tbl.status === 'occupied').reduce((sum, tbl) => sum + tbl.seats, 0),
    };

    const handleCreateDefaults = async () => {
        if (tables.length > 0) return;
        try {
            await createDefaultTables(restaurantId);
        } catch (e) {
            console.error('Error creating defaults:', e);
        }
    };

    const handleSubmit = async () => {
        try {
            if (editingTable) {
                await updateTable(editingTable.id, {
                    number: formData.number,
                    name: formData.name || `Mesa ${formData.number}`,
                    zone: formData.zone,
                    seats: formData.seats,
                });
            } else {
                await addTable({
                    number: formData.number,
                    name: formData.name || `Mesa ${formData.number}`,
                    zone: formData.zone,
                    seats: formData.seats,
                    status: 'available',
                    restaurantId,
                    createdAt: new Date(),
                });
            }
            setShowAddModal(false);
            setEditingTable(null);
            setFormData({ number: tables.length + 1, name: '', zone: 'Interior', seats: 4 });
        } catch (e) {
            console.error('Error saving table:', e);
        }
    };

    const handleStatusChange = async (table: Table, newStatus: TableStatus) => {
        try {
            await updateTableStatus(table.id, newStatus);
        } catch (e) {
            console.error('Error updating status:', e);
        }
    };

    const handleDelete = async () => {
        if (!tablePendingDelete) return;
        setDeleteLoading(true);
        try {
            await deleteTable(tablePendingDelete.id);
            setTablePendingDelete(null);
        } catch (e) {
            console.error('Error deleting table:', e);
        } finally {
            setDeleteLoading(false);
        }
    };

    const handleRelease = async (tableId: string) => {
        try {
            await releaseTable(tableId);
        } catch (e) {
            console.error('Error releasing table:', e);
        }
    };

    const handleTurnoverPredict = async () => {
        setTurnoverLoading(true);
        setShowTurnover(true);
        try {
            const now = new Date();
            const hour = now.getHours();
            const timeOfDay = hour < 11 ? 'morning' : hour < 15 ? 'lunch' : hour < 18 ? 'afternoon' : 'dinner';
            const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

            const tableData = tables.map(t => ({
                name: t.name,
                seats: t.seats,
                zone: t.zone,
                status: t.status,
            }));

            const result = await predictTableTurnover({
                tables: tableData,
                averageDiningTime: 60,
                dayOfWeek: days[now.getDay()],
                timeOfDay,
            });
            setTurnoverPredictions(result.predictions);
        } catch {
            /* silent */
        } finally {
            setTurnoverLoading(false);
        }
    };

    const openEdit = (table: Table) => {
        setEditingTable(table);
        setFormData({ number: table.number, name: table.name, zone: table.zone, seats: table.seats });
        setShowAddModal(true);
    };

    if (loading) {
        return (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '50vh' }}>
                <RefreshCw size={32} className="animate-spin" style={{ color: 'var(--color-primary, #6366f1)' }} />
            </div>
        );
    }

    return (
        <div style={{ padding: '0.5rem' }}>
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div>
                    <h1 style={{ fontSize: '1.5rem', fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}><Armchair size={24} /> {t('pages.tables.title')}</h1>
                    <p style={{ color: '#888', fontSize: '0.85rem', margin: '0.25rem 0 0 0' }}>{t('pages.tables.subtitle')}</p>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                    {tables.length === 0 && (
                        <button onClick={handleCreateDefaults} style={{ padding: '0.5rem 1rem', borderRadius: '0.5rem', border: '1px solid #6366f1', background: 'transparent', color: '#6366f1', cursor: 'pointer', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                            <RefreshCw size={16} /> {t('pages.tables.demo_button')}
                        </button>
                    )}
                    <button onClick={() => { setEditingTable(null); setFormData({ number: tables.length + 1, name: '', zone: 'Interior', seats: 4 }); setShowAddModal(true); }} style={{ padding: '0.5rem 1rem', borderRadius: '0.5rem', border: 'none', background: 'linear-gradient(135deg, #6366f1, #8b5cf6)', color: '#fff', cursor: 'pointer', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600 }}>
                        <Plus size={16} /> {t('pages.tables.new_button')}
                    </button>
                </div>
            </div>

            {/* Stats */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem', marginBottom: '1.5rem' }}>
                {[
                    { label: t('pages.tables.stat_total'), value: stats.total, color: '#6366f1', icon: <Coffee size={18} /> },
                    { label: t('pages.tables.stat_available'), value: stats.available, color: '#22c55e', icon: <Check size={18} /> },
                    { label: t('pages.tables.stat_occupied'), value: stats.occupied, color: '#ef4444', icon: <Users size={18} /> },
                    { label: t('pages.tables.stat_reserved'), value: stats.reserved, color: '#f59e0b', icon: <Calendar size={18} /> },
                    { label: t('pages.tables.stat_seats'), value: `${stats.occupiedSeats}/${stats.totalSeats}`, color: '#8b5cf6', icon: <Users size={18} /> },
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

            {/* AI Table Turnover Predictor */}
            <motion.div
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                style={{
                    background: 'var(--bg-secondary, white)',
                    borderRadius: '0.75rem',
                    padding: '1rem',
                    border: '1px solid var(--border-color, #e5e7eb)',
                    marginBottom: '1rem',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <Clock size={18} style={{ color: '#8b5cf6' }} />
                        <span style={{ fontSize: '0.875rem', fontWeight: 600 }}>AI Table Turnover Predictor</span>
                    </div>
                    <button
                        onClick={handleTurnoverPredict}
                        disabled={turnoverLoading}
                        style={{
                            padding: '0.4rem 1rem',
                            borderRadius: '0.5rem',
                            border: 'none',
                            background: turnoverLoading ? 'var(--bg-tertiary)' : 'linear-gradient(135deg, #8b5cf6, #7c3aed)',
                            color: turnoverLoading ? 'var(--text-muted)' : 'white',
                            cursor: turnoverLoading ? 'wait' : 'pointer',
                            fontSize: '0.8rem',
                            fontWeight: 600,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                        }}
                    >
                        {turnoverLoading ? <><Loader2 size={14} className="animate-spin" /> Predicting...</> : <><Sparkles size={14} /> Predict Availability</>}
                    </button>
                </div>

                {showTurnover && (
                    <div style={{ marginTop: '0.75rem' }}>
                        {turnoverLoading ? (
                            <div style={{ textAlign: 'center', padding: '1rem', color: 'var(--text-muted)' }}>
                                <Loader2 size={20} className="animate-spin" style={{ margin: '0 auto 0.5rem' }} />
                                <p style={{ margin: 0, fontSize: '0.8125rem' }}>Analyzing table patterns...</p>
                            </div>
                        ) : turnoverPredictions ? (
                            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                                {turnoverPredictions.map((p, i) => (
                                    <div key={i} style={{
                                        padding: '0.5rem 0.75rem',
                                        borderRadius: '0.5rem',
                                        background: 'var(--bg-tertiary, #f8fafc)',
                                        border: '1px solid var(--border-color)',
                                        fontSize: '0.75rem',
                                        display: 'flex', alignItems: 'center', gap: '0.5rem',
                                        flexWrap: 'wrap',
                                    }}>
                                        <span style={{ fontWeight: 700 }}>{p.tableName}</span>
                                        {p.estimatedMinutesRemaining !== null ? (
                                            <>
                                                <span style={{ color: '#ef4444' }}>~{p.estimatedMinutesRemaining}min left</span>
                                                {p.estimatedReadyTime && (
                                                    <span style={{ color: '#22c55e', fontWeight: 600 }}>Ready: {p.estimatedReadyTime}</span>
                                                )}
                                                <span style={{
                                                    padding: '0.1rem 0.35rem',
                                                    borderRadius: '999px',
                                                    fontSize: '0.625rem',
                                                    fontWeight: 600,
                                                    background: p.confidence === 'high' ? '#22c55e15' : p.confidence === 'medium' ? '#f59e0b15' : '#ef444415',
                                                    color: p.confidence === 'high' ? '#16a34a' : p.confidence === 'medium' ? '#d97706' : '#dc2626',
                                                }}>
                                                    {p.confidence}
                                                </span>
                                            </>
                                        ) : (
                                            <span style={{ color: '#22c55e' }}>Available now</span>
                                        )}
                                    </div>
                                ))}
                            </div>
                        ) : null}
                    </div>
                )}
            </motion.div>

            {/* Zone Filter */}
            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.25rem', flexWrap: 'wrap' }}>
                {zones.map(zone => (
                    <button key={zone} onClick={() => setSelectedZone(zone)} style={{ padding: '0.35rem 0.85rem', borderRadius: '999px', border: selectedZone === zone ? 'none' : '1px solid var(--border-color, #e5e7eb)', background: selectedZone === zone ? 'linear-gradient(135deg, #6366f1, #8b5cf6)' : 'transparent', color: selectedZone === zone ? '#fff' : 'inherit', cursor: 'pointer', fontSize: '0.8rem', fontWeight: selectedZone === zone ? 600 : 400, transition: 'all 0.2s' }}>
                        {zone === 'all' ? <><MapPin size={14} /> {t('pages.common.all')}</> : zoneLabel(zone)}
                    </button>
                ))}
            </div>

            {/* Table Grid */}
            {filteredTables.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '3rem 1rem', color: '#888' }}>
                    <MapPin size={48} style={{ marginBottom: '1rem', opacity: 0.3 }} />
                    <p>{t('pages.tables.empty_zone')}</p>
                </div>
            ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '0.75rem' }}>
                    <AnimatePresence>
                        {filteredTables.map((table, i) => {
                            const cfg = statusConfig[table.status];
                            return (
                                <motion.div key={table.id} initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} transition={{ delay: i * 0.03 }} style={{ padding: '1rem', borderRadius: '0.75rem', background: 'var(--card-bg, #fff)', border: `2px solid ${cfg.color}30`, position: 'relative', overflow: 'hidden' }}>
                                    {/* Status indicator strip */}
                                    <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, background: cfg.color }} />

                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.75rem' }}>
                                        <div>
                                            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700 }}>{table.name}</h3>
                                            <p style={{ margin: '0.15rem 0 0 0', fontSize: '0.75rem', color: '#888' }}>{zoneLabel(table.zone)}</p>
                                        </div>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', padding: '0.2rem 0.5rem', borderRadius: '999px', fontSize: '0.7rem', fontWeight: 600, background: cfg.bg, color: cfg.color }}>
                                            {cfg.icon} {cfg.label}
                                        </span>
                                    </div>

                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem', color: '#888', marginBottom: '0.75rem' }}>
                                        <Users size={14} /> {table.seats} {t('pages.reservations.seats')}
                                    </div>

                                    {/* Actions */}
                                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                                        {table.status === 'available' && (
                                            <button onClick={() => handleStatusChange(table, 'occupied')} style={{ flex: 1, padding: '0.35rem', borderRadius: '0.35rem', border: 'none', background: '#ef444420', color: '#ef4444', cursor: 'pointer', fontSize: '0.7rem', fontWeight: 600 }}>
                                                {t('pages.tables.action_occupy')}
                                            </button>
                                        )}
                                        {table.status === 'occupied' && (
                                            <button onClick={() => handleRelease(table.id)} style={{ flex: 1, padding: '0.35rem', borderRadius: '0.35rem', border: 'none', background: '#22c55e20', color: '#22c55e', cursor: 'pointer', fontSize: '0.7rem', fontWeight: 600 }}>
                                                {t('pages.tables.action_release')}
                                            </button>
                                        )}
                                        {table.status === 'reserved' && (
                                            <button onClick={() => handleStatusChange(table, 'occupied')} style={{ flex: 1, padding: '0.35rem', borderRadius: '0.35rem', border: 'none', background: '#22c55e20', color: '#22c55e', cursor: 'pointer', fontSize: '0.7rem', fontWeight: 600 }}>
                                                {t('pages.tables.action_seat')}
                                            </button>
                                        )}
                                        <button onClick={() => openEdit(table)} style={{ padding: '0.35rem', borderRadius: '0.35rem', border: '1px solid var(--border-color, #e5e7eb)', background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
                                            <Edit2 size={13} />
                                        </button>
                                        <button onClick={() => setTablePendingDelete(table)} style={{ padding: '0.35rem', borderRadius: '0.35rem', border: '1px solid #ef444440', background: 'transparent', color: '#ef4444', cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
                                            <Trash2 size={13} />
                                        </button>
                                    </div>
                                </motion.div>
                            );
                        })}
                    </AnimatePresence>
                </div>
            )}

            {/* Add/Edit Modal */}
            <AnimatePresence>
                {showAddModal && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowAddModal(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 9999, padding: '1rem' }}>
                        <motion.div initial={{ scale: 0.9, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.9, y: 20 }} onClick={e => e.stopPropagation()} style={{ background: 'var(--card-bg, #fff)', borderRadius: '1rem', padding: '1.5rem', width: '100%', maxWidth: 420 }}>
                            <h2 style={{ margin: '0 0 1.25rem 0', fontSize: '1.15rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                                {editingTable ? <><Pencil size={18} /> {t('pages.tables.edit_modal_title')}</> : <><Plus size={18} /> {t('pages.tables.add_modal_title')}</>}
                            </h2>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                                <div>
                                    <label style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>{t('pages.tables.field_number')}</label>
                                    <input type="number" value={formData.number} onChange={e => setFormData(p => ({ ...p, number: parseInt(e.target.value) || 1 }))} style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.9rem', background: 'transparent', boxSizing: 'border-box' }} />
                                </div>
                                <div>
                                    <label style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>{t('pages.tables.field_name')}</label>
                                    <input type="text" value={formData.name} onChange={e => setFormData(p => ({ ...p, name: e.target.value }))} placeholder={`Mesa ${formData.number}`} style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.9rem', background: 'transparent', boxSizing: 'border-box' }} />
                                </div>
                                <div>
                                    <label style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>{t('pages.tables.field_zone')}</label>
                                    <select value={formData.zone} onChange={e => setFormData(p => ({ ...p, zone: e.target.value }))} style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.9rem', background: 'transparent', boxSizing: 'border-box' }}>
                                        {ZONES.map(z => <option key={z.value} value={z.value}>{z.label}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>{t('pages.tables.field_seats')}</label>
                                    <input type="number" value={formData.seats} onChange={e => setFormData(p => ({ ...p, seats: parseInt(e.target.value) || 1 }))} min={1} max={20} style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', fontSize: '0.9rem', background: 'transparent', boxSizing: 'border-box' }} />
                                </div>
                            </div>
                            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1.25rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                                <button onClick={() => setShowAddModal(false)} style={{ padding: '0.5rem 1rem', borderRadius: '0.5rem', border: '1px solid var(--border-color, #e5e7eb)', background: 'transparent', cursor: 'pointer', fontSize: '0.85rem' }}>
                                    {t('pages.common.cancel')}
                                </button>
                                <button onClick={handleSubmit} style={{ padding: '0.5rem 1rem', borderRadius: '0.5rem', border: 'none', background: 'linear-gradient(135deg, #6366f1, #8b5cf6)', color: '#fff', cursor: 'pointer', fontSize: '0.85rem', fontWeight: 600 }}>
                                    {editingTable ? t('pages.tables.save_button') : t('pages.tables.create_button')}
                                </button>
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>

            <ConfirmDialog
                open={tablePendingDelete !== null}
                title={t('pages.tables.confirm_delete')}
                description={tablePendingDelete?.name}
                confirmLabel={t('pages.common.delete')}
                cancelLabel={t('pages.common.cancel')}
                loading={deleteLoading}
                onClose={() => setTablePendingDelete(null)}
                onConfirm={handleDelete}
            />
        </div>
    );
};

export default TablesPage;
