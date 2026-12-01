import React, {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import { uploadProductImage, ProductImageError } from '../services/productImages';
import { Plus, Edit2, EyeOff, Search, Package, X, CheckSquare, Square, Edit, Upload, Loader2, Sparkles, Heart, Calculator, RefreshCw } from 'lucide-react';
import { generateProductDescription, generateHealthLabels, getRecipeCosting } from '../services/aiService';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useToast } from '../hooks/useToast';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Modal } from '../components/ui/Modal';
import { CatalogPublishingPanel } from '../components/catalog/CatalogPublishingPanel';
import RetailProductFields, { type RetailProductDetails } from '../components/commerce/RetailProductFields';
import {
    getCatalogWorkspace,
    saveCatalogItem,
} from '../services/enterpriseApi';
import type {
    CatalogWorkspace,
    CatalogWorkspaceItem,
} from '../types/enterprise';
import {
    currencyInputStep,
    formatMajorCurrency,
    formatMinorCurrency,
    majorToMinor,
    minorToDecimalString,
} from '../utils/currency';

interface CatalogProductView {
    id: string;
    name: string;
    description: string;
    imageUrl: string;
    category: string;
    priceMinor: number;
    currency: string;
    available: boolean;
    baseItem: CatalogWorkspaceItem;
}

interface CatalogProductDraft extends RetailProductDetails {
    name: string;
    description: string;
    imageUrl: string;
    categoryId: string;
    priceMinor: number;
    available: boolean;
    quantityScale: number;
    modifiers: CatalogWorkspaceItem['modifiers'];
}

interface BulkCatalogUpdate {
    categoryId?: string;
    available?: boolean;
}

type ProductDeleteRequest =
    | { type: 'single'; id: string }
    | { type: 'bulk'; ids: string[]; count: number };

const ProductsPageWorkspace: React.FC = () => {
    const { t, i18n } = useTranslation();
    const toast = useToast();
    const {
        orgId,
        locationId,
        activeOrganization,
        role,
    } = useRestaurantScope();
    const canEditBaseCatalog = role === 'org_owner' || role === 'org_admin';
    const [workspace, setWorkspace] = useState<CatalogWorkspace | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [searchQuery, setSearchQuery] = useState('');
    const [visibleProducts, setVisibleProducts] = useState(60);
    const [selectedCategory, setSelectedCategory] = useState<string>('all');
    const [showForm, setShowForm] = useState(false);
    const [editingItem, setEditingItem] =
        useState<CatalogWorkspaceItem | null>(null);
    const [selectedProducts, setSelectedProducts] = useState<Set<string>>(new Set());
    const [showBulkEdit, setShowBulkEdit] = useState(false);
    const [deleteRequest, setDeleteRequest] = useState<ProductDeleteRequest | null>(null);
    const [deleteLoading, setDeleteLoading] = useState(false);
    const requestSequence = useRef(0);
    const newProductId = useRef(crypto.randomUUID());

    const loadWorkspace = useCallback(async () => {
        const requestId = ++requestSequence.current;
        if (!orgId || !locationId) {
            setWorkspace(null);
            setLoading(false);
            return;
        }
        setLoading(true);
        setLoadError('');
        try {
            const nextWorkspace = await getCatalogWorkspace({
                orgId,
                locationId,
            });
            if (requestId !== requestSequence.current) return;
            setWorkspace(nextWorkspace);
            setSelectedProducts((current) => new Set(
                Array.from(current).filter((id) =>
                    nextWorkspace.items.some((item) => item.id === id)
                )
            ));
        } catch (error) {
            if (requestId !== requestSequence.current) return;
            console.error('Failed to load canonical catalog workspace', error);
            setWorkspace(null);
            setLoadError(t(
                'catalog.load_error',
                'The location catalog could not be loaded.'
            ));
        } finally {
            if (requestId === requestSequence.current) setLoading(false);
        }
    }, [locationId, orgId, t]);

    useEffect(() => {
        void loadWorkspace();
        return () => {
            requestSequence.current += 1;
        };
    }, [loadWorkspace]);

    const products = useMemo<CatalogProductView[]>(
        () => (workspace?.items || []).map((item) => ({
            id: item.id,
            name: item.effective.name,
            description: item.effective.description,
            imageUrl: item.effective.imageUrl,
            category: item.effective.categoryId,
            priceMinor: item.effective.priceMinor,
            currency: item.effective.currency,
            available: item.effective.available,
            baseItem: item,
        })),
        [workspace]
    );

    const categoryOptions = useMemo(() => {
        const names = new Set<string>();
        products.forEach(product => {
            if (product.category?.trim()) names.add(product.category);
        });
        return Array.from(names).sort((a, b) => a.localeCompare(b));
    }, [products]);

    const filteredProducts = useMemo(() => products.filter(product => {
        const matchesSearch = [product.name, product.description, product.baseItem.sku, product.baseItem.barcode, product.baseItem.brand].some(value => value?.toLowerCase().includes(searchQuery.toLowerCase()));
        const matchesCategory = selectedCategory === 'all' || product.category === selectedCategory;
        return matchesSearch && matchesCategory;
    }), [products, searchQuery, selectedCategory]);

    const filteredProductIds = useMemo(() => filteredProducts.map(product => product.id), [filteredProducts]);
    const productIds = useMemo(() => new Set(products.map(product => product.id)), [products]);
    const validSelectedProductIds = useMemo(
        () => new Set(Array.from(selectedProducts).filter(id => productIds.has(id))),
        [productIds, selectedProducts]
    );
    const selectedProductCount = validSelectedProductIds.size;
    const visibleSelectedCount = filteredProductIds.filter(id => validSelectedProductIds.has(id)).length;
    const allVisibleProductsSelected = filteredProductIds.length > 0 && visibleSelectedCount === filteredProductIds.length;

    const saveExistingBaseItem = async (
        item: CatalogWorkspaceItem,
        updates: BulkCatalogUpdate
    ) => saveCatalogItem({
        orgId,
        locationId,
        itemId: item.id,
        name: item.name,
        description: item.description,
        imageUrl: item.imageUrl,
        categoryId: updates.categoryId ?? item.categoryId,
        priceMinor: item.priceMinor,
        available: updates.available ?? item.available,
        schedule: item.schedule ?? null,
        modifiers: item.modifiers,
        sku: item.sku, barcode: item.barcode, brand: item.brand, packLabel: item.packLabel,
        inventoryMode: item.inventoryMode, saleUnit: item.saleUnit, quantityScale: item.quantityScale,
    });

    const handleProductSave = async (draft: CatalogProductDraft) => {
        if (!canEditBaseCatalog || !orgId || !locationId) {
            throw new Error('Base catalog editing requires an owner or administrator.');
        }
        await saveCatalogItem({
            orgId,
            locationId,
            itemId: editingItem?.id || newProductId.current,
            ...draft,
            schedule: editingItem?.schedule ?? null,
            modifiers: draft.modifiers,
        });
        await loadWorkspace();
        setShowForm(false);
        setEditingItem(null);
        newProductId.current = crypto.randomUUID();
    };

    const handleDelete = (id: string) => {
        if (!canEditBaseCatalog) return;
        setDeleteRequest({ type: 'single', id });
    };

    const handleBulkDelete = () => {
        if (!canEditBaseCatalog) return;
        const selectedIds = Array.from(validSelectedProductIds);
        if (selectedIds.length === 0) return;
        const count = selectedIds.length;

        setDeleteRequest({ type: 'bulk', ids: selectedIds, count });
    };

    const confirmDelete = async () => {
        if (!deleteRequest || !canEditBaseCatalog) return;

        setDeleteLoading(true);
        try {
            const itemIds = deleteRequest.type === 'single'
                ? [deleteRequest.id]
                : deleteRequest.ids;
            const items = itemIds.map((id) =>
                workspace?.items.find((item) => item.id === id)
            );
            if (items.some((item) => !item)) {
                throw new Error('A selected catalog item is no longer available.');
            }
            await Promise.all(items.map((item) =>
                saveExistingBaseItem(item!, { available: false })
            ));
            setSelectedProducts(new Set());
            toast.success(t(
                'products.retire_success',
                `${items.length} base menu item(s) marked unavailable.`
            ));
            await loadWorkspace();
            setDeleteRequest(null);
        } catch (error) {
            console.error('Error retiring catalog item:', error);
            toast.error(t(
                'products.retire_error',
                'The selected base menu items could not be marked unavailable.'
            ));
        } finally {
            setDeleteLoading(false);
        }
    };

    const handleBulkEdit = async (updates: BulkCatalogUpdate) => {
        if (!canEditBaseCatalog) return;
        const selectedIds = Array.from(validSelectedProductIds);
        if (selectedIds.length === 0) return;
        if (Object.keys(updates).length === 0) {
            toast.warning(t('products.no_bulk_changes'));
            return;
        }
        const count = selectedIds.length;
        
        try {
            const items = selectedIds.map((id) =>
                workspace?.items.find((item) => item.id === id)
            );
            if (items.some((item) => !item)) {
                throw new Error('A selected catalog item is no longer available.');
            }
            await Promise.all(items.map((item) =>
                saveExistingBaseItem(item!, updates)
            ));
            await loadWorkspace();
            setSelectedProducts(new Set());
            setShowBulkEdit(false);
            toast.success(t('products.update_success').replace('{{count}}', count.toString()));
        } catch (error) {
            console.error('Error bulk updating products:', error);
            toast.error(t('products.update_error'));
        }
    };

    const toggleProductSelection = (id: string) => {
        if (!canEditBaseCatalog) return;
        const newSelection = new Set(selectedProducts);
        if (newSelection.has(id)) {
            newSelection.delete(id);
        } else {
            newSelection.add(id);
        }
        setSelectedProducts(newSelection);
    };

    const toggleSelectAll = () => {
        if (!canEditBaseCatalog) return;
        setSelectedProducts(prev => {
            const next = new Set(Array.from(prev).filter(id => productIds.has(id)));
            if (allVisibleProductsSelected) {
                filteredProductIds.forEach(id => next.delete(id));
            } else {
                filteredProductIds.forEach(id => next.add(id));
            }
            return next;
        });
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'clamp(1.5rem, 3vw, 2.5rem)' }}>
            {/* Header */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }} className="sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 style={{ fontSize: 'clamp(1.875rem, 4vw, 2.25rem)', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.5rem', margin: 0, lineHeight: 1.2 }}>{t('products.title')}</h1>
                    <p style={{ color: 'var(--text-secondary)', fontSize: 'clamp(0.875rem, 2vw, 1rem)', margin: 0 }}>
                        {selectedProductCount > 0 ? `${selectedProductCount} ${t('products.selected_count')}` : t('products.subtitle')}
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <button
                        type="button"
                        onClick={() => void loadWorkspace()}
                        className="flex items-center gap-2 px-4 py-3 rounded-xl border border-[color:var(--border-color)] text-[color:var(--text-primary)] font-semibold"
                    >
                        <RefreshCw aria-hidden="true" size={18} />
                        {t('catalog.refresh', 'Refresh')}
                    </button>
                    {canEditBaseCatalog ? (
                        <button
                            type="button"
                            onClick={() => {
                                setEditingItem(null);
                                setShowForm(true);
                            }}
                            className="flex items-center gap-2.5 px-8 py-4 bg-gradient-to-r from-orange-500 to-orange-600 text-white rounded-xl font-semibold hover:shadow-xl hover:scale-105 transition-all duration-200 active:scale-95"
                        >
                            <Plus aria-hidden="true" size={22} />
                            {t('products.create_button')}
                        </button>
                    ) : null}
                </div>
            </div>

            <CatalogPublishingPanel />

            {!canEditBaseCatalog ? (
                <p className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm font-medium text-blue-900">
                    {t(
                        'catalog.manager_base_readonly',
                        'Organization menu items are read-only for location managers. Use the location menu panel above for location prices, schedules, options, and availability.'
                    )}
                </p>
            ) : null}

            {/* Bulk Actions Toolbar */}
            <AnimatePresence>
                {canEditBaseCatalog && selectedProductCount > 0 && (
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
                                    {selectedProductCount} {t('products.items_selected')}
                                </span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                <button
                                    onClick={() => setShowBulkEdit(true)}
                                    className="flex items-center gap-2 px-6 py-3 bg-white/20 backdrop-blur-sm text-white rounded-lg font-semibold hover:bg-white/30 transition-all duration-200 active:scale-95 border border-white/30"
                                >
                                    <Edit size={18} />
                                    {t('products.bulk_edit')}
                                </button>
                                <button
                                    onClick={handleBulkDelete}
                                    className="flex items-center gap-2 px-6 py-3 bg-red-600 text-white rounded-lg font-semibold hover:bg-red-700 hover:shadow-xl transition-all duration-200 active:scale-95"
                                >
                                    <EyeOff aria-hidden="true" size={18} />
                                    {t(
                                        'products.mark_unavailable',
                                        'Mark base unavailable'
                                    )}
                                </button>
                                <button
                                    onClick={() => setSelectedProducts(new Set())}
                                    className="flex items-center gap-2 px-6 py-3 bg-white/20 backdrop-blur-sm text-white rounded-lg font-semibold hover:bg-white/30 transition-all duration-200 active:scale-95 border border-white/30"
                                >
                                    <X size={18} />
                                    {t('products.clear')}
                                </button>
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Filters */}
            <div className="dashboard-section" style={{ borderRadius: '1.25rem', padding: 'clamp(1rem, 2vw, 1.5rem)' }}>
                <div className="flex flex-col sm:flex-row gap-4">
                    <div className="flex-1 relative">
                        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400" size={20} />
                        <input
                            type="text"
                            placeholder={t('products.search_placeholder')}
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="dashboard-input"
                            style={{ width: '100%', paddingLeft: '2.5rem', paddingRight: '1rem', paddingTop: '0.75rem', paddingBottom: '0.75rem' }}
                        />
                    </div>
                    <select
                        value={selectedCategory}
                        onChange={(e) => setSelectedCategory(e.target.value)}
                        className="dashboard-select"
                        style={{ padding: '0.75rem 1rem', minWidth: '180px' }}
                    >
                        <option value="all">{t('products.all_categories')}</option>
                        {categoryOptions.map(cat => (
                            <option key={cat} value={cat}>{cat}</option>
                        ))}
                    </select>
                    {canEditBaseCatalog && filteredProducts.length > 0 && (
                        <button
                            onClick={toggleSelectAll}
                            className="flex items-center gap-2 px-4 py-2.5 border-2 border-slate-300 text-slate-700 rounded-lg font-semibold hover:bg-slate-50 hover:border-slate-400 transition-all duration-200 active:scale-95"
                        >
                            {allVisibleProductsSelected ? (
                                <>
                                    <CheckSquare size={20} />
                                    {t('products.deselect_all')}
                                </>
                            ) : (
                                <>
                                    <Square size={20} />
                                    {t('products.select_all')}
                                </>
                            )}
                        </button>
                    )}
                </div>
            </div>

            {/* Products Grid */}
            {loadError ? (
                <div role="alert" className="dashboard-empty-state">
                    <p className="dashboard-empty-state-desc">{loadError}</p>
                    <button
                        type="button"
                        onClick={() => void loadWorkspace()}
                        className="dashboard-button-primary"
                    >
                        <RefreshCw aria-hidden="true" size={18} />
                        {t('catalog.try_again', 'Try again')}
                    </button>
                </div>
            ) : loading ? (
                <div className="flex items-center justify-center py-20">
                    <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-orange-500"></div>
                </div>
            ) : filteredProducts.length === 0 ? (
                <div className="dashboard-empty-state">
                    <Package className="dashboard-empty-state-icon" style={{ margin: '0 auto 1rem' }} size={56} />
                    <h3 className="dashboard-empty-state-title" style={{ fontSize: 'clamp(1.25rem, 3vw, 1.5rem)', fontWeight: 600, marginBottom: '0.5rem', margin: 0 }}>{t('products.no_products')}</h3>
                    <p className="dashboard-empty-state-desc" style={{ marginBottom: '1.5rem', margin: 0 }}>
                        {searchQuery || selectedCategory !== 'all' 
                            ? t('products.adjust_filters')
                            : t('products.get_started')}
                    </p>
                    {canEditBaseCatalog &&
                        !searchQuery &&
                        selectedCategory === 'all' && (
                        <button
                            onClick={() => setShowForm(true)}
                            className="inline-flex items-center gap-2.5 px-8 py-4 bg-gradient-to-r from-orange-500 to-orange-600 text-white rounded-xl font-semibold hover:shadow-xl hover:scale-105 transition-all duration-200 active:scale-95"
                        >
                            <Plus size={22} />
                            {t('products.create_button')}
                        </button>
                    )}
                </div>
            ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 260px), 1fr))', gap: 'clamp(1rem, 2vw, 1.5rem)' }}>
                    <AnimatePresence>
                        {filteredProducts.slice(0, visibleProducts).map((product) => {
                            const isSelected = selectedProducts.has(product.id);
                            return (
                                <motion.div
                                    key={product.id}
                                    initial={{ opacity: 0, scale: 0.95 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    exit={{ opacity: 0, scale: 0.95 }}
                                    style={{ 
                                        background: 'var(--card-bg)',
                                        borderRadius: '1rem', 
                                        padding: 'clamp(1.25rem, 2vw, 1.5rem)', 
                                        border: isSelected ? '2px solid var(--orange-500)' : '1px solid var(--card-border)',
                                        transition: 'all 0.2s',
                                        boxShadow: isSelected ? '0 8px 24px rgba(249, 115, 22, 0.15)' : 'var(--card-shadow)',
                                        position: 'relative',
                                    }}
                                    className="hover:shadow-lg hover:border-orange-300 group"
                                >
                                    {/* Selection Checkbox */}
                                    {canEditBaseCatalog ? (
                                        <div style={{ position: 'absolute', top: '1rem', left: '1rem', zIndex: 10 }}>
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    toggleProductSelection(product.id);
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
                                                aria-label={isSelected ? t('products.deselect_product', 'Deselect product') : t('products.select_product', 'Select product')}
                                            >
                                                {isSelected && <CheckSquare size={16} style={{ color: 'white' }} />}
                                            </button>
                                        </div>
                                    ) : null}

                                    {/* Product Image */}
                                    {product.imageUrl && (
                                        <div style={{ marginBottom: '1rem', marginTop: '1.5rem' }}>
                                            <img 
                                                src={product.imageUrl}
                                                alt={product.name}
                                                style={{
                                                    width: '100%',
                                                    height: '160px',
                                                    objectFit: 'cover',
                                                    borderRadius: '0.75rem',
                                                    border: '1px solid var(--slate-200)',
                                                }}
                                                onError={(e) => {
                                                    e.currentTarget.style.display = 'none';
                                                }}
                                                loading="lazy"
                                            />
                                        </div>
                                    )}
                                    
                                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '1rem', marginTop: product.imageUrl ? '0.5rem' : '1.5rem' }}>
                                        <div style={{ flex: 1 }}>
                                            <h3 style={{ fontWeight: 600, fontSize: 'clamp(1rem, 2vw, 1.125rem)', color: 'var(--text-primary)', marginBottom: '0.5rem', margin: 0, lineHeight: 1.3 }}>{product.name}</h3>
                                            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: 0, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{product.description || t('products.no_description', 'No description')}</p>
                                        </div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid var(--border-color)' }}>
                                        <div>
                                            <span style={{ fontSize: 'clamp(1.125rem, 2vw, 1.375rem)', fontWeight: 700, color: 'var(--orange-600)' }}>
                                                {formatMinorCurrency(
                                                    product.priceMinor,
                                                    product.currency,
                                                    i18n.resolvedLanguage || i18n.language || 'en'
                                                )}
                                            </span>
                                        </div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '1rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                            <span style={{ fontSize: '0.75rem', padding: '0.375rem 0.75rem', background: 'var(--slate-100)', color: 'var(--slate-700)', borderRadius: '0.5rem', fontWeight: 500 }}>
                                                {product.category}
                                            </span>
                                            <span style={{ fontSize: '0.75rem', padding: '0.375rem 0.75rem', borderRadius: '0.5rem', fontWeight: 500 }} className={product.available ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}>
                                                {product.available ? t('products.available') : t('products.unavailable')}
                                            </span>
                                            <span className="rounded-lg bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-800">
                                                {product.baseItem.override
                                                    ? t('catalog.location_effective', 'Location override')
                                                    : t('catalog.organization_effective', 'Organization base')}
                                            </span>
                                            {!product.baseItem.currencyOverride.complete ? (
                                                <span className="rounded-lg bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">
                                                    {t('catalog.location_price_required', 'Location price required')}
                                                </span>
                                            ) : null}
                                        </div>
                                        {canEditBaseCatalog ? (
                                            <div style={{ display: 'flex', gap: '0.375rem' }}>
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setEditingItem(product.baseItem);
                                                        setShowForm(true);
                                                    }}
                                                    className="p-2 rounded-lg transition-all duration-200 active:scale-90"
                                                    style={{
                                                        background: 'var(--orange-100)',
                                                        color: 'var(--orange-600)',
                                                        border: '1px solid var(--orange-200)',
                                                    }}
                                                    title={t('products.edit_base_item', 'Edit organization item')}
                                                    aria-label={t('products.edit_base_item', 'Edit organization item')}
                                                >
                                                    <Edit2 aria-hidden="true" size={16} />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleDelete(product.id);
                                                    }}
                                                    className="p-2 rounded-lg transition-all duration-200 active:scale-90"
                                                    style={{
                                                        background: 'var(--red-100)',
                                                        color: 'var(--red-600)',
                                                        border: '1px solid var(--red-200)',
                                                    }}
                                                    title={t('products.mark_base_unavailable', 'Mark organization item unavailable')}
                                                    aria-label={t('products.mark_base_unavailable', 'Mark organization item unavailable')}
                                                >
                                                    <EyeOff aria-hidden="true" size={16} />
                                                </button>
                                            </div>
                                        ) : null}
                                    </div>
                                </motion.div>
                            );
                        })}
                    </AnimatePresence>
                </div>
            )}

            {filteredProducts.length > visibleProducts && <button className="min-h-11 rounded-xl border px-5 py-3" onClick={() => setVisibleProducts(value => value + 60)}>{t('commerce.load_more', 'Load more')}</button>}
            {/* Bulk Edit Modal */}
            <AnimatePresence>
                {canEditBaseCatalog && showBulkEdit && (
                    <BulkEditModal
                        categories={categoryOptions}
                        onClose={() => setShowBulkEdit(false)}
                        onSave={handleBulkEdit}
                        count={selectedProductCount}
                    />
                )}
            </AnimatePresence>

            {/* Product Form Modal */}
            <AnimatePresence>
                {canEditBaseCatalog && showForm && (
                    <ProductFormModal
                        product={editingItem}
                        categories={categoryOptions}
                        currency={
                            editingItem?.currency ||
                            activeOrganization?.defaultCurrency ||
                            workspace?.currency ||
                            'USD'
                        }
                        orgId={orgId}
                        locationId={locationId}
                        onClose={() => {
                            setShowForm(false);
                            setEditingItem(null);
                        }}
                        onSave={handleProductSave}
                    />
                )}
            </AnimatePresence>

            <ConfirmDialog
                open={canEditBaseCatalog && deleteRequest !== null}
                title={t(
                    'products.retire_title',
                    'Mark organization item unavailable?'
                )}
                description={
                    deleteRequest?.type === 'bulk'
                        ? t(
                            'products.bulk_retire_confirm',
                            `This keeps all ${deleteRequest.count} records and marks their organization availability off. Location overrides are not deleted.`
                        )
                        : t(
                            'products.retire_confirm',
                            'This keeps the catalog record and marks its organization availability off. Location overrides are not deleted.'
                        )
                }
                confirmLabel={t(
                    'products.mark_unavailable',
                    'Mark base unavailable'
                )}
                cancelLabel={t('products.cancel')}
                loading={deleteLoading}
                onClose={() => setDeleteRequest(null)}
                onConfirm={confirmDelete}
            />
        </div>
    );
};

interface BulkEditModalProps {
    categories: string[];
    onClose: () => void;
    onSave: (updates: BulkCatalogUpdate) => void;
    count: number;
}

const BulkEditModal: React.FC<BulkEditModalProps> = ({ categories, onClose, onSave, count }) => {
    const { t } = useTranslation();
    const [category, setCategory] = useState('');
    const [available, setAvailable] = useState<string>('');

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const updates: BulkCatalogUpdate = {};
        
        if (category) updates.categoryId = category;
        if (available) updates.available = available === 'true';
        
        onSave(updates);
    };

    return (
        <Modal open onClose={onClose} ariaLabel={t('commerce.update', 'Update')} showCloseButton={false} size="xl">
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
                            {t('products.bulk_edit_title')}
                        </h2>
                        <p style={{ color: 'var(--text-secondary)', fontSize: 'clamp(0.875rem, 2vw, 0.9375rem)', margin: 0 }}>
                            {t('products.bulk_edit_subtitle').replace('{{count}}', count.toString())}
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
                            {t('products.change_category')}
                        </label>
                        <select
                            value={category}
                            onChange={(e) => setCategory(e.target.value)}
                            className="w-full px-5 py-4 text-base border-2 border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-purple-500/20 focus:border-purple-500 transition-all bg-white"
                        >
                            <option value="">{t('products.keep_current_categories')}</option>
                            {categories.map((categoryOption) => (
                                <option key={categoryOption} value={categoryOption}>
                                    {categoryOption}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-3">
                            {t('products.change_availability')}
                        </label>
                        <select
                            value={available}
                            onChange={(e) => setAvailable(e.target.value)}
                            className="w-full px-5 py-4 text-base border-2 border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-purple-500/20 focus:border-purple-500 transition-all bg-white"
                        >
                            <option value="">{t('products.keep_current_availability')}</option>
                            <option value="true">{t('products.set_available')}</option>
                            <option value="false">{t('products.set_unavailable')}</option>
                        </select>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 pt-6 border-t border-slate-200">
                        <button
                            type="button"
                            onClick={onClose}
                            className="flex-1 px-8 py-4 border-2 border-slate-300 text-slate-700 rounded-xl font-semibold hover:bg-slate-50 hover:border-slate-400 transition-all duration-200 active:scale-95"
                        >
                            {t('products.cancel')}
                        </button>
                        <button
                            type="submit"
                            className="flex-1 px-8 py-4 bg-gradient-to-r from-purple-500 to-purple-600 text-white rounded-xl font-semibold hover:shadow-xl hover:shadow-purple-500/30 hover:scale-[1.02] transition-all duration-200 active:scale-95"
                        >
                            {t('products.update_product')} {count}
                        </button>
                    </div>
                </form>
            </motion.div>
        </Modal>
    );
};

interface ProductFormModalProps {
    product: CatalogWorkspaceItem | null;
    categories: string[];
    currency: string;
    orgId: string;
    locationId: string;
    onClose: () => void;
    onSave: (draft: CatalogProductDraft) => Promise<void>;
}

const ProductFormModal: React.FC<ProductFormModalProps> = ({
    product,
    categories,
    currency,
    orgId,
    locationId,
    onClose,
    onSave,
}) => {
    const { t, i18n } = useTranslation();
    const toast = useToast();
    const [name, setName] = useState(product?.name || '');
    const [price, setPrice] = useState(
        product ? minorToDecimalString(product.priceMinor, currency) : ''
    );
    const [description, setDescription] = useState(product?.description || '');
    const [category, setCategory] = useState(product?.categoryId || '');
    const [imageUrl, setImageUrl] = useState(product?.imageUrl || '');
    const [available, setAvailable] = useState(product?.available ?? true);
    const [retail, setRetail] = useState<RetailProductDetails>({
        sku: product?.sku || '', barcode: product?.barcode || '', brand: product?.brand || '', packLabel: product?.packLabel || '',
        saleUnit: product?.saleUnit || 'each', inventoryMode: product?.inventoryMode || 'untracked',
    });
    const [modifierDrafts, setModifierDrafts] = useState(() => (product?.modifiers || []).map(option => ({
        ...option, price: minorToDecimalString(option.priceMinor, currency),
    })));
    const [loading, setLoading] = useState(false);
    const [newCategory, setNewCategory] = useState('');
    const [uploading, setUploading] = useState(false);
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    // AI-powered features
    const [aiDescription, setAiDescription] = useState<{ short: string; storytelling: string; health: string; seo: string } | null>(null);
    const [aiDescLoading, setAiDescLoading] = useState(false);
    const [healthLabels, setHealthLabels] = useState<{ allergens: string[]; dietaryLabels: string[]; estimatedCalories: string; nutritionSummary: string; warning: string } | null>(null);
    const [healthLoading, setHealthLoading] = useState(false);
    const [recipeCosting, setRecipeCosting] = useState<{ estimatedFoodCost: number; estimatedFoodCostPercent: number; grossMargin: number; grossMarginPercent: number; profitability: string; ingredientBreakdown: Array<{ ingredient: string; estimatedCost: number; percentOfTotal: number }>; suggestedPrice: number | null; analysis: string } | null>(null);
    const [costingLoading, setCostingLoading] = useState(false);
    const [ingredientCostRows, setIngredientCostRows] = useState('');

    const parsedIngredients = () => ingredientCostRows
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
            const [ingredientName = '', quantity = '', unit = '', unitCost = ''] =
                line.split('|').map((part) => part.trim());
            return {
                name: ingredientName,
                quantity: Number(quantity),
                unit,
                unitCost: Number(unitCost),
            };
        });

    const handleGenerateDescription = async () => {
        if (!name) return;
        setAiDescLoading(true);
        try {
            const result = await generateProductDescription({
                productName: name,
                category: newCategory || category,
                price: parseFloat(price) || 0,
                description,
            });
            setAiDescription(result);
        } catch { /* silent */ }
        finally { setAiDescLoading(false); }
    };

    const handleGenerateHealthLabels = async () => {
        if (!name) return;
        const ingredients = parsedIngredients();
        if (!ingredients.length || ingredients.some((item) => !item.name)) {
            toast.error(t('products.ingredients_required', 'Add the complete ingredient list first.'));
            return;
        }
        setHealthLoading(true);
        try {
            const result = await generateHealthLabels({
                productName: name,
                description,
                category: newCategory || category,
                ingredients: ingredients.map((item) => item.name),
            });
            setHealthLabels(result);
        } catch { /* silent */ }
        finally { setHealthLoading(false); }
    };

    const handleRecipeCosting = async () => {
        if (!name || !price) return;
        const ingredients = parsedIngredients();
        if (!ingredients.length) {
            toast.error(t('products.ingredient_costs_required', 'Add ingredient quantities and unit costs first.'));
            return;
        }
        setCostingLoading(true);
        try {
            const result = await getRecipeCosting({
                productName: name,
                price: parseFloat(price),
                category: newCategory || category,
                description,
                ingredients,
            });
            setRecipeCosting(result);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : t('products.costing_failed', 'Cost calculation failed.'));
        }
        finally { setCostingLoading(false); }
    };

    const applyAiDescription = (variant: 'short' | 'storytelling' | 'health') => {
        if (aiDescription) {
            setDescription(aiDescription[variant]);
            toast.success(t('products.ai_desc_applied', 'Description applied!'));
        }
    };

    const handleImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        setUploading(true);
        try {
            const url = await uploadProductImage(orgId, locationId, file);
            setImageUrl(url);
        } catch (err) {
            if (err instanceof ProductImageError) {
                toast.error(
                    err.code === 'too-large'
                        ? t('products.image_too_large', 'Image must be under 5 MB')
                        : err.code === 'bad-type'
                        ? t('products.image_bad_type', 'Use JPG, PNG, WebP, or AVIF')
                        : t('products.image_upload_failed', 'Upload failed — try again')
                );
            } else {
                toast.error(t('products.image_upload_failed', 'Upload failed — try again'));
            }
        } finally {
            setUploading(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const categoryId = (newCategory || category).trim();
        if (!name.trim() || !price.trim() || !categoryId) return;

        setLoading(true);
        try {
            const priceMinor = majorToMinor(price, currency);
            if (priceMinor < 0) {
                throw new Error('invalid_price');
            }
            await onSave({
                name: name.trim(),
                priceMinor,
                description: description.trim(),
                categoryId,
                imageUrl: imageUrl.trim(),
                available,
                ...retail,
                quantityScale: retail.saleUnit === 'each' ? 1 : 1000,
                modifiers: modifierDrafts.map(option => ({ id: option.id, name: option.name.trim(), priceMinor: majorToMinor(option.price, currency), available: option.available })),
            });
        } catch (error) {
            console.error('Error saving canonical catalog item:', error);
            toast.error(error instanceof Error && error.message === 'invalid_price'
                ? t('catalog.invalid_price', 'Enter a valid non-negative price.')
                : t('products.save_error'));
        } finally {
            setLoading(false);
        }
    };

    return (
        <Modal open onClose={() => !loading && onClose()} ariaLabel={product ? t('products.form_title_edit') : t('products.form_title_create')} showCloseButton={false} size="xl" closeOnBackdrop={!loading} closeOnEscape={!loading}>
            <motion.div
                initial={{ scale: 0.96, opacity: 0, y: 20 }}
                animate={{ scale: 1, opacity: 1, y: 0 }}
                exit={{ scale: 0.96, opacity: 0, y: 20 }}
                transition={{ type: "spring", damping: 25, stiffness: 300 }}
                onClick={(e) => e.stopPropagation()}
                className="max-w-3xl w-full max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain relative"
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
                            {product ? t('products.form_title_edit') : t('products.form_title_create')}
                        </h2>
                        <p style={{ color: 'var(--text-secondary)', fontSize: 'clamp(0.875rem, 2vw, 0.9375rem)', margin: 0 }}>
                            {product ? t('products.form_subtitle_edit') : t('products.form_subtitle_create')}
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
                    <RetailProductFields value={retail} onChange={setRetail}/>
                    <fieldset className="space-y-3"><legend className="font-bold">{t('commerce.options', 'Product options')}</legend>
                        {modifierDrafts.map((option, index) => <div key={option.id} className="grid gap-2 sm:grid-cols-[1fr_8rem_auto]">
                            <label>{t('commerce.name', 'Name')}<input required maxLength={120} value={option.name} className="min-h-11 w-full rounded-lg border p-2 bg-[color:var(--bg-primary)]" onChange={event => setModifierDrafts(current => current.map((row, i) => i === index ? { ...row, name: event.target.value } : row))}/></label>
                            <label>{t('products.price')}<input type="number" min="0" step={currencyInputStep(currency)} required value={option.price} className="min-h-11 w-full rounded-lg border p-2 bg-[color:var(--bg-primary)]" onChange={event => setModifierDrafts(current => current.map((row, i) => i === index ? { ...row, price: event.target.value } : row))}/></label>
                            <button type="button" className="min-h-11 rounded-lg border p-2 self-end" onClick={() => setModifierDrafts(current => current.filter(row => row.id !== option.id))}>{t('commerce.remove', 'Remove')}</button>
                        </div>)}
                        <button type="button" className="min-h-11 rounded-lg border p-2" onClick={() => setModifierDrafts(current => [...current, { id: crypto.randomUUID(), name: '', price: '0', priceMinor: 0, available: true }])}>{t('commerce.add_option', 'Add option')}</button>
                    </fieldset>
                    <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-3">
                            {t('products.product_name')} <span className="text-orange-500">{t('products.required')}</span>
                        </label>
                        <input
                            type="text"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            required
                            className="w-full px-5 py-4 text-base border-2 border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-orange-500/20 focus:border-orange-500 transition-all bg-white hover:border-slate-300 placeholder:text-slate-400"
                            placeholder={t('products.placeholder_name')}
                        />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
                        <div>
                            <label className="block text-sm font-semibold text-slate-700 mb-3">
                                {t('products.price')} <span className="text-orange-500">{t('products.required')}</span>
                            </label>
                            <div className="relative">
                                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500">
                                    {currency}
                                </span>
                                <input
                                    type="number"
                                    step={currencyInputStep(currency)}
                                    min="0"
                                    value={price}
                                    onChange={(e) => setPrice(e.target.value)}
                                    required
                                    className="w-full pl-16 pr-5 py-4 text-base border-2 border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-orange-500/20 focus:border-orange-500 transition-all bg-white hover:border-slate-300"
                                    placeholder={t('products.placeholder_price')}
                                />
                            </div>
                        </div>
                        <div>
                            <label className="block text-sm font-semibold text-slate-700 mb-3">
                                {t('products.availability')}
                            </label>
                            <select
                                value={available.toString()}
                                onChange={(e) => setAvailable(e.target.value === 'true')}
                                className="w-full px-5 py-4 text-base border-2 border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-orange-500/20 focus:border-orange-500 transition-all bg-white hover:border-slate-300 cursor-pointer"
                            >
                                <option value="true">{t('products.available')}</option>
                                <option value="false">{t('products.unavailable')}</option>
                            </select>
                        </div>
                    </div>

                    <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-3">
                            {t('products.category')} <span className="text-orange-500">{t('products.required')}</span>
                        </label>
                        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                            <select
                                value={category}
                                onChange={(e) => {
                                    setCategory(e.target.value);
                                    setNewCategory('');
                                }}
                                required={!newCategory}
                                className="flex-1 px-5 py-4 text-base border-2 border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-orange-500/20 focus:border-orange-500 transition-all bg-white hover:border-slate-300 cursor-pointer"
                            >
                                <option value="">{t('products.select_category')}</option>
                                {categories.map((categoryOption) => (
                                    <option key={categoryOption} value={categoryOption}>
                                        {categoryOption}
                                    </option>
                                ))}
                            </select>
                            <span className="text-slate-500 font-medium whitespace-nowrap px-2 text-center">{t('products.or')}</span>
                            <input
                                type="text"
                                value={newCategory}
                                onChange={(e) => {
                                    setNewCategory(e.target.value);
                                    if (e.target.value) setCategory('');
                                }}
                                placeholder={t('products.new_category')}
                                className="flex-1 px-5 py-4 text-base border-2 border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-orange-500/20 focus:border-orange-500 transition-all bg-white hover:border-slate-300 placeholder:text-slate-400"
                            />
                        </div>
                    </div>

                    <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-3">
                            {t('products.description')}
                        </label>
                        <textarea
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            rows={4}
                            className="w-full px-5 py-4 text-base border-2 border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-orange-500/20 focus:border-orange-500 transition-all bg-white hover:border-slate-300 resize-none placeholder:text-slate-400"
                            placeholder={t('products.placeholder_description')}
                        />
                        <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
                            <button
                                type="button"
                                onClick={handleGenerateDescription}
                                disabled={aiDescLoading || !name}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold border-2 border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100 hover:border-purple-300 transition-all disabled:opacity-50"
                            >
                                {aiDescLoading ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                                AI Generate Description
                            </button>
                            {aiDescription && (
                                <>
                                    <button type="button" onClick={() => applyAiDescription('short')} className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-green-200 bg-green-50 text-green-700 hover:bg-green-100 transition-all">Apply Short</button>
                                    <button type="button" onClick={() => applyAiDescription('storytelling')} className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 transition-all">Apply Story</button>
                                    <button type="button" onClick={() => applyAiDescription('health')} className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 transition-all">Apply Health</button>
                                </>
                            )}
                        </div>
                        {aiDescription && (
                            <div style={{ marginTop: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem', padding: '1rem', background: 'var(--bg-tertiary, #f8fafc)', borderRadius: '0.75rem', border: '1px solid var(--border-color)' }}>
                                <p style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', margin: 0 }}>Short:</p>
                                <p style={{ fontSize: '0.8125rem', margin: 0, color: 'var(--text-primary)' }}>{aiDescription.short}</p>
                                <p style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', margin: 0 }}>Storytelling:</p>
                                <p style={{ fontSize: '0.8125rem', margin: 0, color: 'var(--text-primary)' }}>{aiDescription.storytelling}</p>
                                <p style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', margin: 0 }}>Health-focused:</p>
                                <p style={{ fontSize: '0.8125rem', margin: 0, color: 'var(--text-primary)' }}>{aiDescription.health}</p>
                            </div>
                        )}
                    </div>

                    <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-3">
                            {t('products.image_url')}
                        </label>
                        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
                            <button
                                type="button"
                                onClick={() => fileInputRef.current?.click()}
                                disabled={uploading}
                                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl border-2 border-orange-200 bg-orange-50 text-orange-700 font-semibold hover:bg-orange-100 hover:border-orange-300 transition-all disabled:opacity-60 disabled:cursor-not-allowed"
                            >
                                {uploading ? (
                                    <>
                                        <Loader2 size={18} className="animate-spin" />
                                        {t('products.image_uploading', 'Uploading...')}
                                    </>
                                ) : (
                                    <>
                                        <Upload size={18} />
                                        {t('products.image_upload', 'Upload image')}
                                    </>
                                )}
                            </button>
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/jpeg,image/png,image/webp,image/avif"
                                onChange={handleImageFile}
                                className="hidden"
                            />
                            <input
                                type="url"
                                value={imageUrl}
                                onChange={(e) => setImageUrl(e.target.value)}
                                className="flex-1 min-w-0 px-5 py-3 text-base border-2 border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-orange-500/20 focus:border-orange-500 transition-all bg-white hover:border-slate-300 placeholder:text-slate-400"
                                placeholder={t('products.image_url_placeholder')}
                            />
                        </div>
                        {imageUrl && (
                            <div className="mt-3">
                                <p className="text-sm text-slate-600 mb-2">{t('products.image_preview')}</p>
                                <img
                                    src={imageUrl}
                                    alt="Product preview"
                                    width={128}
                                    height={128}
                                    loading="lazy"
                                    decoding="async"
                                    className="w-32 h-32 object-cover rounded-lg border-2 border-slate-200"
                                    onError={(e) => {
                                        e.currentTarget.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="100" height="100"%3E%3Crect fill="%23f1f5f9" width="100" height="100"/%3E%3Ctext x="50%25" y="50%25" dominant-baseline="middle" text-anchor="middle" fill="%2394a3b8" font-size="14"%3ENo Image%3C/text%3E%3C/svg%3E';
                                    }}
                                />
                            </div>
                        )}
                    </div>

                    <div className="rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-4">
                        <label htmlFor="ingredient-cost-rows" className="block text-sm font-bold text-[color:var(--text-primary)]">
                            {t('products.ingredient_cost_rows', 'Ingredients, quantities, and unit costs')}
                        </label>
                        <p className="mt-1 text-xs leading-5 text-[color:var(--text-secondary)]">
                            {t('products.ingredient_cost_format', 'One per line: ingredient | quantity | unit | cost per unit. These owner-entered numbers drive costing; AI never invents prices.')}
                        </p>
                        <textarea
                            id="ingredient-cost-rows"
                            value={ingredientCostRows}
                            onChange={(event) => setIngredientCostRows(event.target.value)}
                            rows={4}
                            placeholder="Tomato | 0.2 | kg | 45.00"
                            className="mt-3 min-h-28 w-full rounded-xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-3 text-sm text-[color:var(--text-primary)]"
                        />
                    </div>

                    {/* AI Health Labels & Recipe Costing */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: '1rem', padding: '1rem', background: 'linear-gradient(135deg, rgba(168,85,247,0.04), rgba(249,115,22,0.04))', borderRadius: '1rem', border: '1px solid var(--border-color)' }}>
                        <div>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                                <span style={{ fontSize: '0.8rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                                    <Heart size={14} style={{ color: '#ef4444' }} /> Health & Allergens
                                </span>
                                <button
                                    type="button"
                                    onClick={handleGenerateHealthLabels}
                                    disabled={healthLoading || !name}
                                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 transition-all disabled:opacity-50"
                                >
                                    {healthLoading ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                                    Analyze
                                </button>
                            </div>
                            {healthLabels && (
                                <div style={{ fontSize: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                                    {healthLabels.allergens.length > 0 && (
                                        <div><span style={{ fontWeight: 600 }}>Possible allergens (draft):</span> {healthLabels.allergens.join(', ')}</div>
                                    )}
                                    {healthLabels.dietaryLabels.length > 0 && (
                                        <div style={{ display: 'flex', gap: '0.25rem', flexWrap: 'wrap' }}>
                                            {healthLabels.dietaryLabels.map(l => (
                                                <span key={l} style={{ padding: '0.125rem 0.5rem', borderRadius: '999px', background: '#22c55e15', color: '#16a34a', fontSize: '0.6875rem', fontWeight: 600 }}>{l}</span>
                                            ))}
                                        </div>
                                    )}
                                    <div><span style={{ fontWeight: 600 }}>Est. Calories:</span> {healthLabels.estimatedCalories}</div>
                                    <div style={{ color: 'var(--text-secondary)', fontStyle: 'italic' }}>{healthLabels.nutritionSummary}</div>
                                    <div className="rounded-lg bg-amber-50 p-2 font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-100">
                                        {healthLabels.warning}
                                    </div>
                                </div>
                            )}
                        </div>
                        <div>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                                <span style={{ fontSize: '0.8rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                                    <Calculator size={14} style={{ color: '#f59e0b' }} /> Recipe Costing
                                </span>
                                <button
                                    type="button"
                                    onClick={handleRecipeCosting}
                                    disabled={costingLoading || !name || !price}
                                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 transition-all disabled:opacity-50"
                                >
                                    {costingLoading ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                                    Calculate
                                </button>
                            </div>
                            {recipeCosting && (
                                <div style={{ fontSize: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                                    <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                                        <span style={{ padding: '0.125rem 0.5rem', borderRadius: '999px', background: recipeCosting.profitability === 'high' ? '#22c55e15' : recipeCosting.profitability === 'medium' ? '#f59e0b15' : '#ef444415', color: recipeCosting.profitability === 'high' ? '#16a34a' : recipeCosting.profitability === 'medium' ? '#d97706' : '#dc2626', fontWeight: 600, fontSize: '0.6875rem' }}>
                                            {recipeCosting.profitability === 'high' ? 'High Margin' : recipeCosting.profitability === 'medium' ? 'Medium Margin' : recipeCosting.profitability === 'low' ? 'Low Margin' : 'Loss'}
                                        </span>
                                        <span style={{ fontWeight: 600 }}>Food Cost: {recipeCosting.estimatedFoodCostPercent.toFixed(0)}%</span>
                                        <span style={{ fontWeight: 600 }}>Margin: {recipeCosting.grossMarginPercent.toFixed(0)}%</span>
                                    </div>
                                    <div style={{ color: 'var(--text-secondary)', fontStyle: 'italic' }}>{recipeCosting.analysis}</div>
                                    {recipeCosting.suggestedPrice !== null && (
                                        <div style={{ color: '#f97316', fontWeight: 600 }}>
                                            Suggested price:{' '}
                                            {formatMajorCurrency(
                                                recipeCosting.suggestedPrice,
                                                currency,
                                                i18n.resolvedLanguage || i18n.language || 'en'
                                            )}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 pt-6 sm:pt-8 border-t border-slate-200 mt-6 sm:mt-8 sticky bottom-0 bg-[color:var(--card-bg)] pb-2">
                        <button
                            type="button"
                            onClick={onClose}
                            className="flex-1 px-8 py-4 border-2 border-slate-300 text-slate-700 rounded-xl font-semibold hover:bg-slate-50 hover:border-slate-400 transition-all duration-200 active:scale-95 shadow-sm hover:shadow"
                        >
                            {t('products.cancel')}
                        </button>
                        <button
                            type="submit"
                            disabled={loading}
                            className="flex-1 px-8 py-4 bg-gradient-to-r from-orange-500 to-orange-600 text-white rounded-xl font-semibold hover:shadow-xl hover:shadow-orange-500/30 hover:scale-[1.02] transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100 disabled:hover:shadow-none active:scale-95"
                        >
                            {loading ? (
                                <span className="flex items-center justify-center gap-2">
                                    <span className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent"></span>
                                    {t('products.saving')}
                                </span>
                            ) : (
                                product ? t('products.update_product') : t('products.create_button')
                            )}
                        </button>
                    </div>
                </form>
            </motion.div>
        </Modal>
    );
};

const ProductsPage: React.FC = () => {
    const { orgId, locationId } = useRestaurantScope();

    return <ProductsPageWorkspace key={`${orgId}:${locationId}`} />;
};

export default ProductsPage;

