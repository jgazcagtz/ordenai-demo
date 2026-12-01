import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import { subscribeToCategories, addCategory, updateCategory, deleteCategory, createDefaultCategories } from '../services/categories';
import { Plus, Edit2, Trash2, FolderTree, X, Sparkles, CheckSquare, Square, Trash, Edit } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useToast } from '../hooks/useToast';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import type { Category } from '../services/categories';

const categoryColors = [
    { name: 'Orange', value: '#f97316' },
    { name: 'Blue', value: '#3b82f6' },
    { name: 'Green', value: '#22c55e' },
    { name: 'Purple', value: '#a855f7' },
    { name: 'Pink', value: '#ec4899' },
    { name: 'Red', value: '#ef4444' },
    { name: 'Yellow', value: '#eab308' },
    { name: 'Teal', value: '#14b8a6' },
];

type CategoryDeleteRequest =
    | { type: 'single'; id: string }
    | { type: 'bulk'; ids: string[]; count: number };

const CategoriesPage: React.FC = () => {
    const { t } = useTranslation();
    const { user } = useAuth();
    const toast = useToast();
    const { restaurantId } = useRestaurantScope();
    
    const [categories, setCategories] = useState<Category[]>([]);
    const [loading, setLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);
    const [editingCategory, setEditingCategory] = useState<Category | null>(null);
    const [creatingDefaults, setCreatingDefaults] = useState(false);
    const [selectedCategories, setSelectedCategories] = useState<Set<string>>(new Set());
    const [showBulkEdit, setShowBulkEdit] = useState(false);
    const [deleteRequest, setDeleteRequest] = useState<CategoryDeleteRequest | null>(null);
    const [deleteLoading, setDeleteLoading] = useState(false);
    const creatingDefaultsRef = useRef(false);

    useEffect(() => {
        setLoading(true);
        
        const unsubscribe = subscribeToCategories(
            restaurantId, 
            (categories) => {
                setCategories(categories);
                setLoading(false);
                
                // Auto-create default categories if none exist (only for authenticated users)
                if (
                    categories.length === 0 &&
                    !creatingDefaultsRef.current &&
                    restaurantId &&
                    restaurantId !== 'demo-restaurant' &&
                    user
                ) {
                    creatingDefaultsRef.current = true;
                    setCreatingDefaults(true);
                    createDefaultCategories(restaurantId)
                        .catch((error) => {
                            console.error('Error creating default categories:', error);
                        })
                        .finally(() => {
                            creatingDefaultsRef.current = false;
                            setCreatingDefaults(false);
                        });
                }
            },
            (error) => {
                console.error('Error loading categories:', error);
                setLoading(false);
            }
        );

        return () => {
            unsubscribe();
        };
    }, [restaurantId, user]);

    useEffect(() => {
        setSelectedCategories(prev => {
            const validIds = new Set(categories.map(category => category.id));
            const next = new Set(Array.from(prev).filter(id => validIds.has(id)));
            return next.size === prev.size ? prev : next;
        });
    }, [categories]);

    const handleCreateDefaultCategories = async () => {
        if (creatingDefaultsRef.current) return;
        
        try {
            creatingDefaultsRef.current = true;
            setCreatingDefaults(true);
            await createDefaultCategories(restaurantId);
        } catch (error) {
            console.error('Error creating default categories:', error);
        } finally {
            creatingDefaultsRef.current = false;
            setCreatingDefaults(false);
        }
    };

    const handleDelete = async (id: string) => {
        setDeleteRequest({ type: 'single', id });
    };

    const handleBulkDelete = async () => {
        if (selectedCategories.size === 0) return;
        const count = selectedCategories.size;

        setDeleteRequest({ type: 'bulk', ids: Array.from(selectedCategories), count });
    };

    const confirmDelete = async () => {
        if (!deleteRequest) return;

        setDeleteLoading(true);
        try {
            if (deleteRequest.type === 'single') {
                await deleteCategory(deleteRequest.id);
                setSelectedCategories(prev => {
                    const next = new Set(prev);
                    next.delete(deleteRequest.id);
                    return next;
                });
                toast.success(t('categories.delete_success').replace('{{count}}', '1'));
            } else {
                await Promise.all(deleteRequest.ids.map(id => deleteCategory(id)));
                setSelectedCategories(new Set());
                toast.success(t('categories.delete_success').replace('{{count}}', deleteRequest.count.toString()));
            }
            setDeleteRequest(null);
        } catch (error) {
            console.error('Error deleting category:', error);
            toast.error(deleteRequest.type === 'single' ? t('categories.delete_error') : t('categories.delete_some_error'));
        } finally {
            setDeleteLoading(false);
        }
    };

    const handleBulkEdit = async (updates: Partial<Category>) => {
        if (selectedCategories.size === 0) return;
        if (Object.keys(updates).length === 0) {
            toast.warning(t('categories.no_bulk_changes', 'Choose at least one change before updating categories.'));
            return;
        }
        const count = selectedCategories.size;
        
        try {
            const updatePromises = Array.from(selectedCategories).map(id => 
                updateCategory(id, updates)
            );
            await Promise.all(updatePromises);
            setSelectedCategories(new Set());
            setShowBulkEdit(false);
            toast.success(t('categories.update_success').replace('{{count}}', count.toString()));
        } catch (error) {
            console.error('Error bulk updating categories:', error);
            toast.error(t('categories.update_error'));
        }
    };

    const toggleCategorySelection = (id: string) => {
        const newSelection = new Set(selectedCategories);
        if (newSelection.has(id)) {
            newSelection.delete(id);
        } else {
            newSelection.add(id);
        }
        setSelectedCategories(newSelection);
    };

    const toggleSelectAll = () => {
        if (selectedCategories.size === categories.length) {
            setSelectedCategories(new Set());
        } else {
            setSelectedCategories(new Set(categories.map(c => c.id)));
        }
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'clamp(1.5rem, 3vw, 2.5rem)' }}>
            {/* Header */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }} className="sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 style={{ fontSize: 'clamp(1.875rem, 4vw, 2.25rem)', fontWeight: 700, color: 'var(--slate-900)', marginBottom: '0.5rem', margin: 0, lineHeight: 1.2 }}>{t('categories.title')}</h1>
                    <p style={{ color: 'var(--slate-600)', fontSize: 'clamp(0.875rem, 2vw, 1rem)', margin: 0 }}>
                        {selectedCategories.size > 0 ? `${selectedCategories.size} ${t('categories.selected_count')}` : t('categories.subtitle')}
                    </p>
                </div>
                <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                    {categories.length > 0 && (
                        <button
                            onClick={toggleSelectAll}
                            className="flex items-center gap-2 px-6 py-3 border-2 border-slate-300 text-slate-700 rounded-xl font-semibold hover:bg-slate-50 hover:border-slate-400 transition-all duration-200 active:scale-95"
                        >
                            {selectedCategories.size === categories.length ? (
                                <>
                                    <CheckSquare size={20} />
                                    {t('categories.deselect_all')}
                                </>
                            ) : (
                                <>
                                    <Square size={20} />
                                    {t('categories.select_all')}
                                </>
                            )}
                        </button>
                    )}
                    <button
                        onClick={() => {
                            setEditingCategory(null);
                            setShowForm(true);
                        }}
                        className="flex items-center gap-2.5 px-8 py-4 bg-gradient-to-r from-orange-500 to-orange-600 text-white rounded-xl font-semibold hover:shadow-xl hover:scale-105 transition-all duration-200 active:scale-95"
                    >
                        <Plus size={22} />
                        {t('categories.create_button')}
                    </button>
                </div>
            </div>

            {/* Bulk Actions Toolbar */}
            <AnimatePresence>
                {selectedCategories.size > 0 && (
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
                                    {selectedCategories.size} {t('categories.items_selected')}
                                </span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                <button
                                    onClick={() => setShowBulkEdit(true)}
                                    className="flex items-center gap-2 px-6 py-3 bg-white/20 backdrop-blur-sm text-white rounded-lg font-semibold hover:bg-white/30 transition-all duration-200 active:scale-95 border border-white/30"
                                >
                                    <Edit size={18} />
                                    {t('categories.bulk_edit')}
                                </button>
                                <button
                                    onClick={handleBulkDelete}
                                    className="flex items-center gap-2 px-6 py-3 bg-red-600 text-white rounded-lg font-semibold hover:bg-red-700 hover:shadow-xl transition-all duration-200 active:scale-95"
                                >
                                    <Trash size={18} />
                                    {t('categories.delete_all')}
                                </button>
                                <button
                                    onClick={() => setSelectedCategories(new Set())}
                                    className="flex items-center gap-2 px-6 py-3 bg-white/20 backdrop-blur-sm text-white rounded-lg font-semibold hover:bg-white/30 transition-all duration-200 active:scale-95 border border-white/30"
                                >
                                    <X size={18} />
                                    {t('categories.clear')}
                                </button>
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Categories Grid */}
            {loading ? (
                <div className="flex items-center justify-center py-20">
                    <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-orange-500"></div>
                </div>
            ) : categories.length === 0 ? (
                <div style={{ background: 'var(--card-bg)', borderRadius: '1.5rem', padding: 'clamp(2.5rem, 5vw, 4rem)', textAlign: 'center', border: '1px solid var(--card-border)', boxShadow: 'var(--card-shadow)' }}>
                    <FolderTree style={{ margin: '0 auto 1rem', color: 'var(--slate-400)' }} size={56} />
                    <h3 style={{ fontSize: 'clamp(1.25rem, 3vw, 1.5rem)', fontWeight: 600, color: 'var(--slate-900)', marginBottom: '0.5rem', margin: 0 }}>{t('categories.no_categories')}</h3>
                    <p style={{ color: 'var(--slate-600)', marginBottom: '1.5rem', margin: 0 }}>{t('categories.create_first')}</p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', alignItems: 'center', justifyContent: 'center' }}>
                        <button
                            onClick={handleCreateDefaultCategories}
                            disabled={creatingDefaults}
                            className="inline-flex items-center gap-2.5 px-8 py-4 bg-gradient-to-r from-purple-500 to-purple-600 text-white rounded-xl font-semibold hover:shadow-xl hover:scale-105 transition-all duration-200 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {creatingDefaults ? (
                                <>
                                    <div className="animate-spin rounded-full h-5 w-5 border-t-2 border-b-2 border-white"></div>
                                    {t('categories.creating')}
                                </>
                            ) : (
                                <>
                                    <Sparkles size={22} />
                                    {t('categories.create_defaults')}
                                </>
                            )}
                        </button>
                        <span style={{ color: 'var(--slate-500)', fontSize: '0.875rem' }}>{t('products.or')}</span>
                        <button
                            onClick={() => setShowForm(true)}
                            className="inline-flex items-center gap-2.5 px-8 py-4 bg-gradient-to-r from-orange-500 to-orange-600 text-white rounded-xl font-semibold hover:shadow-xl hover:scale-105 transition-all duration-200 active:scale-95"
                        >
                            <Plus size={22} />
                            {t('categories.create_custom')}
                        </button>
                    </div>
                </div>
            ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 240px), 1fr))', gap: 'clamp(1rem, 2vw, 1.5rem)' }}>
                    <AnimatePresence>
                        {categories.map((category) => {
                            const isSelected = selectedCategories.has(category.id);
                            return (
                                <motion.div
                                    key={category.id}
                                    initial={{ opacity: 0, scale: 0.95 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    exit={{ opacity: 0, scale: 0.95 }}
                                    style={{ 
                                        background: 'var(--card-bg)',
                                        borderRadius: '1rem', 
                                        padding: 'clamp(1.25rem, 2vw, 1.5rem)', 
                                        border: isSelected ? '2px solid var(--orange-500)' : '1px solid var(--card-border)',
                                        transition: 'all 0.2s', 
                                        boxShadow: isSelected ? '0 8px 24px rgba(249, 115, 22, 0.15)' : '0 1px 3px rgba(0, 0, 0, 0.05)',
                                        position: 'relative'
                                    }}
                                    className="hover:shadow-lg group"
                                >
                                    {/* Selection Checkbox */}
                                    <div style={{ position: 'absolute', top: '1rem', right: '1rem', zIndex: 10 }}>
                                        <button
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                toggleCategorySelection(category.id);
                                            }}
                                            className="p-1 rounded-md hover:bg-slate-100 transition-colors"
                                            style={{ 
                                                background: isSelected ? 'var(--orange-500)' : 'white',
                                                border: isSelected ? '2px solid var(--orange-500)' : '2px solid var(--slate-300)',
                                                width: '24px',
                                                height: '24px',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center'
                                            }}
                                        >
                                            {isSelected && <CheckSquare size={16} style={{ color: 'white' }} />}
                                        </button>
                                    </div>

                                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '1.25rem' }}>
                                        <div 
                                            style={{
                                                width: '3.5rem',
                                                height: '3.5rem',
                                                borderRadius: '1rem',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                color: 'white',
                                                fontWeight: 700,
                                                fontSize: '1.25rem',
                                                backgroundColor: category.color || '#f97316',
                                                boxShadow: `0 4px 12px ${category.color || '#f97316'}40`,
                                            }}
                                        >
                                            {category.name[0]?.toUpperCase()}
                                        </div>
                                    </div>
                                    <h3 style={{ fontWeight: 600, fontSize: 'clamp(1rem, 2vw, 1.125rem)', color: 'var(--slate-900)', marginBottom: '0.5rem', margin: 0, lineHeight: 1.3 }}>{category.name}</h3>
                                    {category.description && (
                                        <p style={{ fontSize: '0.875rem', color: 'var(--slate-600)', margin: 0, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', lineHeight: 1.5, marginBottom: '1rem' }}>{category.description}</p>
                                    )}
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--slate-200)' }}>
                                        <span style={{ fontSize: '0.75rem', color: 'var(--slate-500)', fontWeight: 500 }}>{t('categories.order')}: {category.order}</span>
                                        <div style={{ display: 'flex', gap: '0.375rem' }}>
                                            <button
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setEditingCategory(category);
                                                    setShowForm(true);
                                                }}
                                                className="p-2 rounded-lg transition-all duration-200 active:scale-90"
                                                style={{ 
                                                    background: 'var(--orange-100)',
                                                    color: 'var(--orange-600)',
                                                    border: '1px solid var(--orange-200)',
                                                }}
                                                onMouseEnter={(e) => {
                                                    e.currentTarget.style.background = 'var(--orange-200)';
                                                    e.currentTarget.style.borderColor = 'var(--orange-300)';
                                                }}
                                                onMouseLeave={(e) => {
                                                    e.currentTarget.style.background = 'var(--orange-100)';
                                                    e.currentTarget.style.borderColor = 'var(--orange-200)';
                                                }}
                                                title="Edit category"
                                            >
                                                <Edit2 size={16} />
                                            </button>
                                            <button
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    handleDelete(category.id);
                                                }}
                                                className="p-2 rounded-lg transition-all duration-200 active:scale-90"
                                                style={{ 
                                                    background: 'var(--red-100)',
                                                    color: 'var(--red-600)',
                                                    border: '1px solid var(--red-200)',
                                                }}
                                                onMouseEnter={(e) => {
                                                    e.currentTarget.style.background = 'var(--red-200)';
                                                    e.currentTarget.style.borderColor = 'var(--red-300)';
                                                }}
                                                onMouseLeave={(e) => {
                                                    e.currentTarget.style.background = 'var(--red-100)';
                                                    e.currentTarget.style.borderColor = 'var(--red-200)';
                                                }}
                                                title="Delete category"
                                            >
                                                <Trash2 size={16} />
                                            </button>
                                        </div>
                                    </div>
                                </motion.div>
                            );
                        })}
                    </AnimatePresence>
                </div>
            )}

            {/* Bulk Edit Modal */}
            <AnimatePresence>
                {showBulkEdit && (
                    <BulkEditCategoryModal
                        onClose={() => setShowBulkEdit(false)}
                        onSave={handleBulkEdit}
                        count={selectedCategories.size}
                        colors={categoryColors}
                    />
                )}
            </AnimatePresence>

            {/* Category Form Modal */}
            <AnimatePresence>
                {showForm && (
                    <CategoryFormModal
                        category={editingCategory}
                        restaurantId={restaurantId}
                        existingCategories={categories}
                        onClose={() => {
                            setShowForm(false);
                            setEditingCategory(null);
                        }}
                        onSave={() => {
                            setShowForm(false);
                            setEditingCategory(null);
                        }}
                    />
                )}
            </AnimatePresence>

            <ConfirmDialog
                open={deleteRequest !== null}
                title={deleteRequest?.type === 'bulk' ? t('categories.delete_all') : t('categories.delete_category')}
                description={
                    deleteRequest?.type === 'bulk'
                        ? t('categories.bulk_delete_confirm').replace('{{count}}', deleteRequest.count.toString())
                        : t('categories.delete_confirm')
                }
                confirmLabel={deleteRequest?.type === 'bulk' ? t('categories.delete_all') : t('categories.delete_category')}
                cancelLabel={t('categories.cancel')}
                loading={deleteLoading}
                onClose={() => setDeleteRequest(null)}
                onConfirm={confirmDelete}
            />
        </div>
    );
};

interface BulkEditCategoryModalProps {
    onClose: () => void;
    onSave: (updates: Partial<Category>) => void;
    count: number;
    colors: Array<{ name: string; value: string }>;
}

const BulkEditCategoryModal: React.FC<BulkEditCategoryModalProps> = ({ onClose, onSave, count, colors }) => {
    const { t } = useTranslation();
    const [color, setColor] = useState('');

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const updates: Partial<Category> = {};
        
        if (color) updates.color = color;
        
        onSave(updates);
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
                
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '2rem', paddingBottom: '1rem', borderBottom: '1px solid var(--slate-200)' }}>
                    <div>
                        <h2 style={{ fontSize: 'clamp(1.375rem, 4vw, 2rem)', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.5rem', margin: 0 }}>
                            {t('categories.bulk_edit_title')}
                        </h2>
                        <p style={{ color: 'var(--text-secondary)', fontSize: 'clamp(0.875rem, 2vw, 0.9375rem)', margin: 0 }}>
                            {t('categories.bulk_edit_subtitle').replace('{{count}}', count.toString())}
                        </p>
                    </div>
                    <button
                        onClick={onClose}
                        style={{ padding: '0.625rem', borderRadius: '0.75rem', background: 'transparent', border: 'none', cursor: 'pointer', transition: 'all 0.2s' }}
                        className="hover:bg-slate-100 hover:scale-110 active:scale-95"
                    >
                        <X size={22} style={{ color: 'var(--slate-500)' }} />
                    </button>
                </div>

                <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                    <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-3">
                            {t('categories.change_color')}
                        </label>
                        <div className="flex gap-2 mb-4">
                            <input
                                type="color"
                                value={color}
                                onChange={(e) => setColor(e.target.value)}
                                className="w-24 h-12 rounded-xl border-2 border-slate-200 cursor-pointer hover:border-purple-400 transition-all shadow-sm"
                            />
                            {color && (
                                <button
                                    type="button"
                                    onClick={() => setColor('')}
                                    className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-all"
                                >
                                    {t('categories.clear')}
                                </button>
                            )}
                        </div>
                        <div className="flex flex-wrap gap-3">
                            {colors.map((colorOption) => (
                                <button
                                    key={colorOption.value}
                                    type="button"
                                    onClick={() => setColor(colorOption.value)}
                                    className={`w-14 h-14 rounded-xl border-3 transition-all hover:scale-110 active:scale-95 shadow-sm ${
                                        color === colorOption.value 
                                            ? 'border-slate-900 scale-110 shadow-xl ring-4 ring-purple-500/30' 
                                            : 'border-slate-200 hover:border-slate-400 hover:shadow-md'
                                    }`}
                                    style={{ backgroundColor: colorOption.value }}
                                    title={colorOption.name}
                                />
                            ))}
                        </div>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 pt-6 border-t border-slate-200">
                        <button
                            type="button"
                            onClick={onClose}
                            className="flex-1 px-8 py-4 border-2 border-slate-300 text-slate-700 rounded-xl font-semibold hover:bg-slate-50 hover:border-slate-400 transition-all duration-200 active:scale-95"
                        >
                            {t('categories.cancel')}
                        </button>
                        <button
                            type="submit"
                            disabled={!color}
                            className="flex-1 px-8 py-4 bg-gradient-to-r from-purple-500 to-purple-600 text-white rounded-xl font-semibold hover:shadow-xl hover:shadow-purple-500/30 hover:scale-[1.02] transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed active:scale-95"
                        >
                            {t('categories.update_category')} {count}
                        </button>
                    </div>
                </form>
            </motion.div>
        </motion.div>
    );
};

interface CategoryFormModalProps {
    category: Category | null;
    restaurantId: string;
    existingCategories: Category[];
    onClose: () => void;
    onSave: () => void;
}

const CategoryFormModal: React.FC<CategoryFormModalProps> = ({
    category,
    restaurantId,
    existingCategories,
    onClose,
    onSave,
}) => {
    const { t } = useTranslation();
    const toast = useToast();
    const [name, setName] = useState(category?.name || '');
    const [description, setDescription] = useState(category?.description || '');
    const [color, setColor] = useState(category?.color || '#f97316');
    const [order, setOrder] = useState(category?.order?.toString() || (existingCategories.length + 1).toString());
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!name) return;

        setLoading(true);
        try {
            const categoryData = {
                name,
                description,
                color,
                order: parseInt(order) || existingCategories.length + 1,
                restaurantId,
            };

            if (category) {
                await updateCategory(category.id, categoryData);
            } else {
                await addCategory(categoryData);
            }
            onSave();
        } catch (error) {
            console.error('Error saving category:', error);
            toast.error(t('categories.save_error'));
        } finally {
            setLoading(false);
        }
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
                className="max-w-2xl w-full max-h-[calc(100vh-2rem)] relative overflow-y-auto"
                style={{
                    background: 'var(--card-bg)',
                    borderRadius: 'clamp(1rem, 4vw, 1.75rem)',
                    padding: 'clamp(1.25rem, 4vw, 3rem)',
                    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25), 0 0 0 1px rgba(255, 255, 255, 0.05)',
                }}
            >
                {/* Decorative gradient background */}
                <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-orange-500 via-orange-400 to-orange-600" />
                
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem', marginBottom: '2rem', position: 'sticky', top: 0, background: 'var(--card-bg)', paddingBottom: '1rem', borderBottom: '1px solid var(--border-color)', zIndex: 10 }}>
                    <div>
                        <h2 style={{ fontSize: 'clamp(1.375rem, 4vw, 2rem)', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.5rem', margin: 0, lineHeight: 1.2 }}>
                            {category ? t('categories.form_title_edit') : t('categories.form_title_create')}
                        </h2>
                        <p style={{ color: 'var(--text-secondary)', fontSize: 'clamp(0.875rem, 2vw, 0.9375rem)', margin: 0 }}>
                            {category ? t('categories.form_subtitle_edit') : t('categories.form_subtitle_create')}
                        </p>
                    </div>
                    <button
                        onClick={onClose}
                        style={{ padding: '0.625rem', borderRadius: '0.75rem', background: 'transparent', border: 'none', cursor: 'pointer', transition: 'all 0.2s', flexShrink: 0 }}
                        className="hover:bg-slate-100 hover:scale-110 active:scale-95 group"
                        aria-label="Close modal"
                    >
                        <X size={22} style={{ color: 'var(--slate-500)', transition: 'color 0.2s' }} className="group-hover:text-slate-700" />
                    </button>
                </div>

                <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 'clamp(1.5rem, 3vw, 2rem)' }}>
                    <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-3">
                            {t('categories.category_name')} <span className="text-orange-500">{t('categories.required')}</span>
                        </label>
                        <input
                            type="text"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            required
                            className="w-full px-5 py-4 text-base border-2 border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-orange-500/20 focus:border-orange-500 transition-all bg-white hover:border-slate-300 placeholder:text-slate-400"
                            placeholder={t('categories.placeholder_name')}
                        />
                    </div>

                    <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-3">
                            {t('categories.description')}
                        </label>
                        <textarea
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            rows={4}
                            className="w-full px-5 py-4 text-base border-2 border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-orange-500/20 focus:border-orange-500 transition-all bg-white hover:border-slate-300 resize-none placeholder:text-slate-400"
                            placeholder={t('categories.placeholder_description')}
                        />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
                        <div>
                            <label className="block text-sm font-semibold text-slate-700 mb-3">
                                {t('categories.display_order')}
                            </label>
                            <input
                                type="number"
                                min="1"
                                value={order}
                                onChange={(e) => setOrder(e.target.value)}
                                className="w-full px-5 py-4 text-base border-2 border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-orange-500/20 focus:border-orange-500 transition-all bg-white hover:border-slate-300"
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-semibold text-slate-700 mb-3">
                                {t('categories.category_color')}
                            </label>
                            <div className="flex gap-2">
                                <input
                                    type="color"
                                    value={color}
                                    onChange={(e) => setColor(e.target.value)}
                                    className="w-full h-12 rounded-xl border-2 border-slate-200 cursor-pointer hover:border-orange-400 transition-all shadow-sm"
                                />
                            </div>
                        </div>
                    </div>

                    <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-4">
                            {t('categories.quick_color')}
                        </label>
                        <div className="flex flex-wrap gap-3">
                            {categoryColors.map((colorOption) => (
                                <button
                                    key={colorOption.value}
                                    type="button"
                                    onClick={() => setColor(colorOption.value)}
                                    className={`w-14 h-14 rounded-xl border-3 transition-all hover:scale-110 active:scale-95 shadow-sm ${
                                        color === colorOption.value 
                                            ? 'border-slate-900 scale-110 shadow-xl ring-4 ring-orange-500/30' 
                                            : 'border-slate-200 hover:border-slate-400 hover:shadow-md'
                                    }`}
                                    style={{ backgroundColor: colorOption.value }}
                                    title={colorOption.name}
                                />
                            ))}
                        </div>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 pt-6 sm:pt-8 border-t border-slate-200 mt-6 sm:mt-8">
                        <button
                            type="button"
                            onClick={onClose}
                            className="flex-1 px-8 py-4 border-2 border-slate-300 text-slate-700 rounded-xl font-semibold hover:bg-slate-50 hover:border-slate-400 transition-all duration-200 active:scale-95 shadow-sm hover:shadow"
                        >
                            {t('categories.cancel')}
                        </button>
                        <button
                            type="submit"
                            disabled={loading}
                            className="flex-1 px-8 py-4 bg-gradient-to-r from-orange-500 to-orange-600 text-white rounded-xl font-semibold hover:shadow-xl hover:shadow-orange-500/30 hover:scale-[1.02] transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100 disabled:hover:shadow-none active:scale-95"
                        >
                            {loading ? (
                                <span className="flex items-center justify-center gap-2">
                                    <span className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent"></span>
                                    {t('categories.saving')}
                                </span>
                            ) : (
                                category ? t('categories.update_category') : t('categories.create_category_btn')
                            )}
                        </button>
                    </div>
                </form>
            </motion.div>
        </motion.div>
    );
};

export default CategoriesPage;

