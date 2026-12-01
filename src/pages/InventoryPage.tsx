import React, { useState, useEffect, useCallback } from 'react';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import { getProducts } from '../services/products';
import { Package, AlertTriangle, Edit2, Search, TrendingDown, TrendingUp, Check, Sparkles, Loader2, X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useToast } from '../hooks/useToast';
import type { Product } from '../types';
import type { Category } from '../services/categories';
import { getInventorySuggestions } from '../services/aiService';
import {
    adjustInventory,
    getCatalogWorkspace,
} from '../services/enterpriseApi';
import { InventoryOperationsPanel } from '../components/inventory/InventoryOperationsPanel';
import { DirectStockPanel } from '../components/inventory/DirectStockPanel';
import { minorToMajor } from '../utils/currency';

type InventoryProduct = Product & {
    catalogSource?: 'legacy' | 'organization';
};

const InventoryPage: React.FC = () => {
    const { restaurantId, orgId, locationId } = useRestaurantScope();
    const toast = useToast();
    
    const [products, setProducts] = useState<InventoryProduct[]>([]);
    const [categories, setCategories] = useState<Category[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedCategory, setSelectedCategory] = useState<string>('all');
    const [filterType, setFilterType] = useState<'all' | 'low-stock' | 'out-of-stock'>('all');
    const [editingProduct, setEditingProduct] = useState<string | null>(null);
    const [editingValues, setEditingValues] = useState<{
        stockQuantity: number;
        lowStockThreshold: number;
    }>({ stockQuantity: 0, lowStockThreshold: 5 });
    const [aiSuggestions, setAiSuggestions] = useState<string | null>(null);
    const [aiLoading, setAiLoading] = useState(false);

    const loadInventoryProducts = useCallback(async () => {
        if (!orgId || !locationId) {
            setProducts([]);
            setCategories([]);
            setLoading(false);
            return;
        }
        setLoading(true);
        try {
            const [workspace, legacyProducts] = await Promise.all([
                getCatalogWorkspace({ orgId, locationId }),
                getProducts(restaurantId),
            ]);
            const legacyById = new Map(
                legacyProducts
                    .filter((product) => product.id)
                    .map((product) => [product.id as string, product])
            );
            const catalogProducts: InventoryProduct[] = workspace.items.filter(item => item.inventoryMode !== 'direct').map(
                (item) => {
                    const effective = item.effective;
                    const legacy = legacyById.get(item.id);
                    return {
                        ...legacy,
                        id: item.id,
                        restaurantId,
                        name: effective.name,
                        description: effective.description,
                        imageUrl: effective.imageUrl,
                        category: effective.categoryId || 'Uncategorized',
                        price: minorToMajor(
                            effective.priceMinor,
                            workspace.currency
                        ),
                        available: effective.available,
                        trackInventory:
                            item.source === 'legacy' &&
                            legacy?.trackInventory === true,
                        stockQuantity: legacy?.stockQuantity,
                        lowStockThreshold: legacy?.lowStockThreshold,
                        catalogSource: item.source,
                    };
                }
            );
            setProducts(catalogProducts);
            setCategories(
                [...new Set(catalogProducts.map((product) => product.category))]
                    .sort((left, right) => left.localeCompare(right))
                    .map((name, index) => ({
                        id: `catalog-${index}`,
                        name,
                        description: '',
                        order: index,
                        restaurantId,
                        createdAt: new Date(),
                    }))
            );
        } catch (error) {
            console.error('Error loading canonical inventory products:', error);
            setProducts([]);
            setCategories([]);
            toast.error('Failed to load the location catalog');
        } finally {
            setLoading(false);
        }
    }, [locationId, orgId, restaurantId, toast]);

    useEffect(() => {
        void loadInventoryProducts();
    }, [loadInventoryProducts]);

    const filteredProducts = products.filter(product => {
        const matchesSearch = product.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                            product.description?.toLowerCase().includes(searchQuery.toLowerCase());
        const matchesCategory = selectedCategory === 'all' || product.category === selectedCategory;
        
        let matchesFilter = true;
        if (filterType === 'low-stock') {
            const stockQty = product.stockQuantity ?? 0;
            const threshold = product.lowStockThreshold ?? 5;
            matchesFilter = (product.trackInventory ?? false) && stockQty > 0 && stockQty <= threshold;
        } else if (filterType === 'out-of-stock') {
            matchesFilter = (product.trackInventory ?? false) && (product.stockQuantity ?? 0) === 0;
        }
        
        return matchesSearch && matchesCategory && matchesFilter;
    });

    const getStockStatus = (product: Product) => {
        if (!product.trackInventory) return 'not-tracked';
        const stockQty = product.stockQuantity ?? 0;
        const threshold = product.lowStockThreshold ?? 5;
        
        if (stockQty === 0) return 'out-of-stock';
        if (stockQty <= threshold) return 'low-stock';
        return 'in-stock';
    };

    const getStockStatusColor = (status: string) => {
        switch (status) {
            case 'out-of-stock': return 'text-red-600 bg-red-100';
            case 'low-stock': return 'text-orange-600 bg-orange-100';
            case 'in-stock': return 'text-green-600 bg-green-100';
            default: return 'text-slate-600 bg-slate-100';
        }
    };

    const getStockStatusLabel = (status: string) => {
        switch (status) {
            case 'out-of-stock': return 'Out of Stock';
            case 'low-stock': return 'Low Stock';
            case 'in-stock': return 'In Stock';
            default: return 'Not Tracked';
        }
    };

    const handleEnableTracking = (productId: string) => {
        const product = products.find((candidate) => candidate.id === productId);
        if (!product) return;
        if (product.catalogSource !== 'legacy') {
            toast.info(
                'Configure ingredients and a recipe in Inventory Operations for organization catalog items.'
            );
            return;
        }
        startEditing(product);
        toast.warning(
            'Enter a non-zero starting count. Tracking begins through the audited inventory ledger.'
        );
    };

    const startEditing = (product: Product) => {
        setEditingProduct(product.id!);
        setEditingValues({
            stockQuantity: product.stockQuantity ?? 0,
            lowStockThreshold: product.lowStockThreshold ?? 5,
        });
    };

    const saveChanges = async (productId: string) => {
        try {
            const product = products.find((candidate) => candidate.id === productId);
            if (!product) return;
            const quantityDelta = editingValues.stockQuantity - (product.stockQuantity ?? 0);
            if (quantityDelta !== 0) {
                await adjustInventory({
                    orgId,
                    locationId,
                    productId,
                    quantityDelta,
                    reason: 'count',
                    note: 'Inventory count from dashboard',
                    idempotencyKey: `inventory-${crypto.randomUUID()}`,
                });
                await loadInventoryProducts();
            }
            if (quantityDelta === 0 && !product.trackInventory) {
                toast.warning(
                    'A non-zero count is required to start ledger-backed tracking.'
                );
                return;
            }
            setEditingProduct(null);
        } catch (error) {
            console.error('Error updating inventory:', error);
            toast.error('Failed to update inventory');
        }
    };

    const adjustStock = async (productId: string, change: number) => {
        const product = products.find(p => p.id === productId);
        if (!product) return;

        if ((product.stockQuantity ?? 0) + change < 0) return;
        try {
            await adjustInventory({
                orgId,
                locationId,
                productId,
                quantityDelta: change,
                reason: 'adjustment',
                note: 'Quick adjustment from dashboard',
                idempotencyKey: `inventory-${crypto.randomUUID()}`,
            });
            await loadInventoryProducts();
        } catch (error) {
            console.error('Error adjusting stock:', error);
            toast.error('Failed to adjust stock');
        }
    };

    const handleGetAISuggestions = async () => {
        setAiLoading(true);
        setAiSuggestions(null);
        try {
            const tracked = products.filter(p => p.trackInventory).map(p => ({
                name: p.name,
                stockQuantity: p.stockQuantity,
                lowStockThreshold: p.lowStockThreshold,
                trackInventory: p.trackInventory,
                category: p.category,
            }));
            const suggestions = await getInventorySuggestions(tracked.length > 0 ? tracked : products.map(p => ({ name: p.name, category: p.category })));
            setAiSuggestions(suggestions);
        } catch (error) {
            console.error('AI suggestions error:', error);
            setAiSuggestions('Could not generate suggestions. Please try again.');
        } finally {
            setAiLoading(false);
        }
    };

    const lowStockCount = products.filter(p => getStockStatus(p) === 'low-stock').length;
    const outOfStockCount = products.filter(p => getStockStatus(p) === 'out-of-stock').length;
    const totalTracked = products.filter(p => p.trackInventory).length;

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-screen">
                <div className="text-center">
                    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-orange-500 mx-auto"></div>
                    <p className="mt-4 text-slate-600">Loading inventory...</p>
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-6">
            {/* Header */}
            <div>
                <h1 className="text-3xl font-bold text-slate-900">Inventory Management</h1>
                <p className="text-slate-600 mt-1">Track and manage your product stock levels</p>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-sm text-slate-600">Products Tracked</p>
                            <p className="text-3xl font-bold text-slate-900 mt-1">{totalTracked}</p>
                        </div>
                        <Package className="w-10 h-10 text-blue-500" />
                    </div>
                </div>

                <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-sm text-slate-600">Low Stock Items</p>
                            <p className="text-3xl font-bold text-orange-600 mt-1">{lowStockCount}</p>
                        </div>
                        <AlertTriangle className="w-10 h-10 text-orange-500" />
                    </div>
                </div>

                <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-sm text-slate-600">Out of Stock</p>
                            <p className="text-3xl font-bold text-red-600 mt-1">{outOfStockCount}</p>
                        </div>
                        <TrendingDown className="w-10 h-10 text-red-500" />
                    </div>
                </div>
            </div>

            <DirectStockPanel key={`direct:${orgId}:${locationId}`} orgId={orgId} locationId={locationId}/>
            <InventoryOperationsPanel
                key={`${orgId}:${locationId}`}
                orgId={orgId}
                locationId={locationId}
                products={products}
            />

            {/* AI Inventory Suggestions */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6" style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <Sparkles size={22} style={{ color: 'var(--orange-500)' }} />
                        <h3 style={{ margin: 0, fontWeight: 600 }}>AI Inventory Suggestions</h3>
                    </div>
                    <button
                        onClick={handleGetAISuggestions}
                        disabled={aiLoading || products.length === 0}
                        style={{
                            padding: '0.5rem 1rem',
                            background: 'var(--orange-500)',
                            color: 'white',
                            border: 'none',
                            borderRadius: '0.5rem',
                            fontWeight: 600,
                            cursor: aiLoading || products.length === 0 ? 'not-allowed' : 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                        }}
                    >
                        {aiLoading ? <><Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} /> Generating...</> : <><Sparkles size={18} /> Get AI Suggestions</>}
                    </button>
                </div>
                {aiSuggestions && (
                    <div style={{ marginTop: '1rem', padding: '1rem', background: 'var(--bg-primary)', borderRadius: '0.5rem', border: '1px solid var(--border-color)', whiteSpace: 'pre-wrap', fontSize: '0.9375rem', lineHeight: 1.7 }}>
                        {aiSuggestions}
                    </div>
                )}
            </div>

            {/* Filters */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="relative">
                        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400 w-5 h-5" />
                        <input
                            type="text"
                            placeholder="Search products..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full pl-10 pr-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-orange-500 focus:border-transparent"
                        />
                    </div>

                    <select
                        value={selectedCategory}
                        onChange={(e) => setSelectedCategory(e.target.value)}
                        className="px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-orange-500 focus:border-transparent"
                    >
                        <option value="all">All Categories</option>
                        {categories.map(cat => (
                            <option key={cat.id} value={cat.name}>{cat.name}</option>
                        ))}
                    </select>

                    <select
                        value={filterType}
                        onChange={(e) => setFilterType(e.target.value as typeof filterType)}
                        className="px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-orange-500 focus:border-transparent"
                    >
                        <option value="all">All Products</option>
                        <option value="low-stock">Low Stock</option>
                        <option value="out-of-stock">Out of Stock</option>
                    </select>
                </div>
            </div>

            {/* Products Table */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full">
                        <thead className="bg-slate-50 border-b border-slate-200">
                            <tr>
                                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                                    Product
                                </th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                                    Category
                                </th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                                    Stock
                                </th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                                    Threshold
                                </th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                                    Status
                                </th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                                    Actions
                                </th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                            <AnimatePresence>
                                {filteredProducts.map(product => {
                                    const status = getStockStatus(product);
                                    const isEditing = editingProduct === product.id;

                                    return (
                                        <motion.tr
                                            key={product.id}
                                            initial={{ opacity: 0 }}
                                            animate={{ opacity: 1 }}
                                            exit={{ opacity: 0 }}
                                            className="hover:bg-slate-50"
                                        >
                                            <td className="px-6 py-4 whitespace-nowrap">
                                                <div>
                                                    <div className="font-medium text-slate-900">{product.name}</div>
                                                    <div className="text-sm text-slate-500">${product.price.toFixed(2)}</div>
                                                </div>
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap">
                                                <span className="px-2 py-1 text-xs font-medium bg-slate-100 text-slate-700 rounded-full">
                                                    {product.category}
                                                </span>
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap">
                                                {!product.trackInventory ? (
                                                    <span className="text-sm text-slate-500">Not tracked</span>
                                                ) : isEditing ? (
                                                    <div className="flex items-center gap-2">
                                                        <button
                                                            onClick={() => setEditingValues(prev => ({
                                                                ...prev,
                                                                stockQuantity: Math.max(0, prev.stockQuantity - 1)
                                                            }))}
                                                            className="p-1 hover:bg-slate-200 rounded"
                                                        >
                                                            <TrendingDown className="w-4 h-4" />
                                                        </button>
                                                        <input
                                                            type="number"
                                                            value={editingValues.stockQuantity}
                                                            onChange={(e) => setEditingValues(prev => ({
                                                                ...prev,
                                                                stockQuantity: Math.max(0, parseInt(e.target.value) || 0)
                                                            }))}
                                                            className="w-20 px-2 py-1 border border-slate-300 rounded text-center"
                                                        />
                                                        <button
                                                            onClick={() => setEditingValues(prev => ({
                                                                ...prev,
                                                                stockQuantity: prev.stockQuantity + 1
                                                            }))}
                                                            className="p-1 hover:bg-slate-200 rounded"
                                                        >
                                                            <TrendingUp className="w-4 h-4" />
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-lg font-semibold">{product.stockQuantity ?? 0}</span>
                                                        <div className="flex gap-1">
                                                            <button
                                                                onClick={() => adjustStock(product.id!, -1)}
                                                                className="p-1 hover:bg-red-100 text-red-600 rounded"
                                                                title="Decrease"
                                                            >
                                                                <TrendingDown className="w-4 h-4" />
                                                            </button>
                                                            <button
                                                                onClick={() => adjustStock(product.id!, 1)}
                                                                className="p-1 hover:bg-green-100 text-green-600 rounded"
                                                                title="Increase"
                                                            >
                                                                <TrendingUp className="w-4 h-4" />
                                                            </button>
                                                        </div>
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap">
                                                {!product.trackInventory ? (
                                                    <span className="text-sm text-slate-500">-</span>
                                                ) : isEditing ? (
                                                    <input
                                                        type="number"
                                                        value={editingValues.lowStockThreshold}
                                                        disabled
                                                        title="Legacy threshold is read-only; stock counts are changed through the inventory ledger."
                                                        className="w-20 px-2 py-1 border border-slate-300 rounded text-center opacity-60"
                                                    />
                                                ) : (
                                                    <span className="text-sm font-medium">{product.lowStockThreshold ?? 5}</span>
                                                )}
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap">
                                                <span className={`px-2 py-1 text-xs font-medium rounded-full ${getStockStatusColor(status)}`}>
                                                    {getStockStatusLabel(status)}
                                                </span>
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap">
                                                {!product.trackInventory ? (
                                                    <button
                                                        onClick={() => handleEnableTracking(product.id!)}
                                                        className="text-orange-600 hover:text-orange-700 text-sm font-medium"
                                                    >
                                                        {product.catalogSource === 'legacy'
                                                            ? 'Enable Tracking'
                                                            : 'Use ingredient ledger'}
                                                    </button>
                                                ) : isEditing ? (
                                                    <div className="flex gap-2">
                                                        <button
                                                            onClick={() => saveChanges(product.id!)}
                                                            className="p-2 text-green-600 hover:bg-green-100 rounded"
                                                        >
                                                            <Check className="w-4 h-4" />
                                                        </button>
                                                        <button
                                                            onClick={() => setEditingProduct(null)}
                                                            className="p-2 text-slate-600 hover:bg-slate-100 rounded"
                                                        >
                                                            <X size={16} />
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <button
                                                        onClick={() => startEditing(product)}
                                                        className="p-2 text-orange-600 hover:bg-orange-100 rounded"
                                                    >
                                                        <Edit2 className="w-4 h-4" />
                                                    </button>
                                                )}
                                            </td>
                                        </motion.tr>
                                    );
                                })}
                            </AnimatePresence>
                        </tbody>
                    </table>
                </div>

                {filteredProducts.length === 0 && (
                    <div className="text-center py-12 text-slate-500">
                        No products found
                    </div>
                )}
            </div>
        </div>
    );
};

export default InventoryPage;

