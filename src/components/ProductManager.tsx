import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Edit2, Trash2, Package, DollarSign, Image as ImageIcon, CheckCircle, AlertCircle, Search } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import type { Product } from '../types';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';

interface ProductManagerProps {
    restaurantId: string;
    isDemoMode?: boolean;
    onProductsChange?: (products: Product[]) => void;
}

const ProductManager: React.FC<ProductManagerProps> = ({ restaurantId, isDemoMode = false, onProductsChange }) => {
    const navigate = useNavigate();
    const { t } = useTranslation();
    const [products, setProducts] = useState<Product[]>([]);
    const [loading, setLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);
    const [editingProduct, setEditingProduct] = useState<Product | null>(null);
    const [productPendingDelete, setProductPendingDelete] = useState<Product | null>(null);
    const [deleteLoading, setDeleteLoading] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    // Form state
    const [formData, setFormData] = useState({
        name: '',
        price: '',
        category: '',
        description: '',
        imageUrl: '',
        available: true
    });

    const showMessage = useCallback((type: 'success' | 'error', text: string) => {
        setMessage({ type, text });
        setTimeout(() => setMessage(null), 5000);
    }, []);

    const loadProducts = useCallback(async () => {
        try {
            setLoading(true);
            if (isDemoMode) {
                // Load from localStorage
                const savedProducts = localStorage.getItem('demo_products');
                const parsedProducts = savedProducts ? JSON.parse(savedProducts) : [];
                setProducts(parsedProducts);
                onProductsChange?.(parsedProducts);
            } else setProducts([]);
        } catch (error) {
            console.error('Error loading products:', error);
            showMessage('error', t('products.save_error'));
        } finally {
            setLoading(false);
        }
    }, [isDemoMode, onProductsChange, showMessage, t]);

    useEffect(() => {
        void loadProducts();
    }, [loadProducts]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!formData.name || !formData.price || !formData.category) {
            showMessage('error', t('products.save_error'));
            return;
        }

        const productData = {
            name: formData.name,
            price: parseFloat(formData.price),
            category: formData.category,
            description: formData.description,
            imageUrl: formData.imageUrl,
            available: formData.available,
            restaurantId
        };

        try {
            if (editingProduct) {
                // Update existing product
                if (isDemoMode) {
                    const updatedProducts = products.map(p => 
                        p.id === editingProduct.id ? { ...productData, id: editingProduct.id } as Product : p
                    );
                    setProducts(updatedProducts);
                    localStorage.setItem('demo_products', JSON.stringify(updatedProducts));
                    if (onProductsChange) onProductsChange(updatedProducts);
                } else return;
                showMessage('success', t('products.update_success', { count: 1 }));
            } else {
                // Add new product
                if (isDemoMode) {
                    const newProduct: Product = {
                        ...productData,
                        id: Date.now().toString(),
                        createdAt: new Date()
                    };
                    const updatedProducts = [...products, newProduct];
                    setProducts(updatedProducts);
                    localStorage.setItem('demo_products', JSON.stringify(updatedProducts));
                    if (onProductsChange) onProductsChange(updatedProducts);
                } else return;
                showMessage('success', t('products.update_success', { count: 1 }));
            }
            
            resetForm();
        } catch (error) {
            console.error('Error saving product:', error);
            showMessage('error', t('products.save_error'));
        }
    };

    const handleEdit = (product: Product) => {
        setEditingProduct(product);
        setFormData({
            name: product.name,
            price: product.price.toString(),
            category: product.category,
            description: product.description || '',
            imageUrl: product.imageUrl || '',
            available: product.available
        });
        setShowForm(true);
    };

    const handleDelete = async () => {
        if (!productPendingDelete) return;

        setDeleteLoading(true);
        try {
            if (isDemoMode) {
                const updatedProducts = products.filter(p => p.id !== productPendingDelete.id);
                setProducts(updatedProducts);
                localStorage.setItem('demo_products', JSON.stringify(updatedProducts));
                if (onProductsChange) onProductsChange(updatedProducts);
            } else return;
            setProductPendingDelete(null);
            showMessage('success', t('products.delete_success', { count: 1 }));
        } catch (error) {
            console.error('Error deleting product:', error);
            showMessage('error', t('products.delete_error'));
        } finally {
            setDeleteLoading(false);
        }
    };

    const resetForm = () => {
        setFormData({
            name: '',
            price: '',
            category: '',
            description: '',
            imageUrl: '',
            available: true
        });
        setEditingProduct(null);
        setShowForm(false);
    };

    const filteredProducts = products.filter(p => 
        p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        p.category.toLowerCase().includes(searchQuery.toLowerCase())
    );

    const categories = Array.from(new Set(products.map(p => p.category)));

    if (!isDemoMode) {
        return (
            <div className="dashboard-empty-state">
                <Package
                    aria-hidden="true"
                    className="dashboard-empty-state-icon"
                    size={48}
                />
                <h3 className="dashboard-empty-state-title">
                    {t('products.title')}
                </h3>
                <p className="dashboard-empty-state-desc">
                    {t('products.subtitle')}
                </p>
                <button
                    type="button"
                    className="dashboard-button-primary"
                    onClick={() => navigate('/owner/products')}
                >
                    {t('products.title')}
                </button>
            </div>
        );
    }

    if (loading) {
        return (
            <div style={{ textAlign: 'center', padding: '3rem' }}>
                <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-orange-500 mx-auto"></div>
                <p style={{ marginTop: '1rem', color: 'var(--text-secondary)' }}>{t('products.saving')}</p>
            </div>
        );
    }

    return (
        <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
            {/* Message Banner */}
            <AnimatePresence>
                {message && (
                    <motion.div
                        initial={{ opacity: 0, y: -20 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -20 }}
                        style={{
                            padding: '1rem 1.5rem',
                            marginBottom: '1.5rem',
                            borderRadius: '0.75rem',
                            background: message.type === 'success' ? 'var(--success-bg)' : 'var(--error-bg)',
                            color: message.type === 'success' ? 'var(--success-color)' : 'var(--error-color)',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.75rem'
                        }}
                    >
                        {message.type === 'success' ? <CheckCircle size={20} /> : <AlertCircle size={20} />}
                        <span style={{ fontWeight: 500 }}>{message.text}</span>
                    </motion.div>
                )}
            </AnimatePresence>

            <ConfirmDialog
                open={productPendingDelete !== null}
                title={t('products.delete_product')}
                description={
                    productPendingDelete ? (
                        <>
                            {t('products.delete_confirm')} <strong>{productPendingDelete.name}</strong>
                        </>
                    ) : undefined
                }
                confirmLabel={t('products.delete_product')}
                cancelLabel={t('products.cancel')}
                loading={deleteLoading}
                onClose={() => setProductPendingDelete(null)}
                onConfirm={handleDelete}
            />

            {/* Header & Actions */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem', flexWrap: 'wrap', gap: '1rem' }}>
                <div>
                    <h2 style={{ fontSize: '1.875rem', fontWeight: 700, margin: 0, marginBottom: '0.5rem' }}>
                        {t('products.title')}
                    </h2>
                    <p style={{ color: 'var(--text-secondary)', margin: 0 }}>
                        {products.length} {t('products.title')} • {categories.length} {t('categories.title')}
                    </p>
                </div>
                <motion.button
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => setShowForm(!showForm)}
                    style={{
                        padding: '0.75rem 1.5rem',
                        background: 'linear-gradient(135deg, var(--orange-500), var(--orange-600))',
                        color: 'white',
                        border: 'none',
                        borderRadius: '0.75rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                        boxShadow: '0 4px 12px rgba(249, 115, 22, 0.3)'
                    }}
                >
                    <Plus size={20} />
                    {showForm ? t('products.cancel') : t('products.create_button')}
                </motion.button>
            </div>

            {/* Search Bar */}
            <div style={{ marginBottom: '1.5rem' }}>
                <div style={{ position: 'relative' }}>
                    <Search size={20} style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)' }} />
                    <input
                        type="text"
                        placeholder={t('products.search_placeholder')}
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        style={{
                            width: '100%',
                            padding: '0.875rem 1rem 0.875rem 3rem',
                            border: '2px solid var(--border-color)',
                            borderRadius: '0.75rem',
                            fontSize: '1rem',
                            outline: 'none',
                            transition: 'all 0.2s'
                        }}
                        onFocus={(e) => {
                            e.currentTarget.style.borderColor = 'var(--orange-500)';
                            e.currentTarget.style.boxShadow = '0 0 0 3px rgba(249, 115, 22, 0.1)';
                        }}
                        onBlur={(e) => {
                            e.currentTarget.style.borderColor = 'var(--border-color)';
                            e.currentTarget.style.boxShadow = 'none';
                        }}
                    />
                </div>
            </div>

            {/* Product Form */}
            <AnimatePresence>
                {showForm && (
                    <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        style={{
                            background: 'white',
                            borderRadius: '1rem',
                            padding: '1.5rem',
                            marginBottom: '2rem',
                            border: '2px solid var(--orange-200)',
                            boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)'
                        }}
                    >
                        <h3 style={{ fontSize: '1.25rem', fontWeight: 600, marginBottom: '1.5rem' }}>
                            {editingProduct ? t('products.form_title_edit') : t('products.form_title_create')}
                        </h3>
                        <form onSubmit={handleSubmit}>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '1rem', marginBottom: '1rem' }}>
                                <div>
                                    <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                                        {t('products.product_name')} {t('products.required')}
                                    </label>
                                    <input
                                        type="text"
                                        value={formData.name}
                                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                        placeholder={t('products.placeholder_name')}
                                        required
                                        className="dashboard-input"
                                        style={{ width: '100%' }}
                                    />
                                </div>
                                <div>
                                    <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                                        {t('products.price')} {t('products.required')}
                                    </label>
                                    <input
                                        type="number"
                                        step="0.01"
                                        value={formData.price}
                                        onChange={(e) => setFormData({ ...formData, price: e.target.value })}
                                        placeholder={t('products.placeholder_price')}
                                        required
                                        className="dashboard-input"
                                        style={{ width: '100%' }}
                                    />
                                </div>
                                <div>
                                    <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                                        {t('products.category')} {t('products.required')}
                                    </label>
                                    <input
                                        type="text"
                                        value={formData.category}
                                        onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                                        placeholder={t('categories.placeholder_name')}
                                        required
                                        className="dashboard-input"
                                        style={{ width: '100%' }}
                                        list="categories"
                                    />
                                    <datalist id="categories">
                                        {categories.map(cat => (
                                            <option key={cat} value={cat} />
                                        ))}
                                    </datalist>
                                </div>
                            </div>
                            <div style={{ marginBottom: '1rem' }}>
                                <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                                    {t('products.description')}
                                </label>
                                <textarea
                                    value={formData.description}
                                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                                    placeholder={t('products.placeholder_description')}
                                    rows={3}
                                    className="dashboard-textarea"
                                    style={{ width: '100%', resize: 'vertical' }}
                                />
                            </div>
                            <div style={{ marginBottom: '1rem' }}>
                                <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                                    {t('products.image_url')}
                                </label>
                                <input
                                    type="url"
                                    value={formData.imageUrl}
                                    onChange={(e) => setFormData({ ...formData, imageUrl: e.target.value })}
                                    placeholder={t('products.image_url_placeholder')}
                                    className="dashboard-input"
                                    style={{ width: '100%' }}
                                />
                            </div>
                            <div style={{ marginBottom: '1.5rem' }}>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={formData.available}
                                        onChange={(e) => setFormData({ ...formData, available: e.target.checked })}
                                        style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                                    />
                                    <span style={{ fontWeight: 600 }}>{t('products.available')}</span>
                                </label>
                            </div>
                            <div style={{ display: 'flex', gap: '1rem' }}>
                                <button
                                    type="submit"
                                    style={{
                                        padding: '0.75rem 1.5rem',
                                        background: 'linear-gradient(135deg, var(--orange-500), var(--orange-600))',
                                        color: 'white',
                                        border: 'none',
                                        borderRadius: '0.75rem',
                                        fontWeight: 600,
                                        cursor: 'pointer'
                                    }}
                                >
                                    {editingProduct ? t('products.update_product') : t('products.create_button')}
                                </button>
                                {editingProduct && (
                                    <button
                                        type="button"
                                        onClick={resetForm}
                                        style={{
                                            padding: '0.75rem 1.5rem',
                                            background: 'var(--slate-200)',
                                            color: 'var(--text-primary)',
                                            border: 'none',
                                            borderRadius: '0.75rem',
                                            fontWeight: 600,
                                            cursor: 'pointer'
                                        }}
                                    >
                                        {t('products.cancel')}
                                    </button>
                                )}
                            </div>
                        </form>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Products Grid */}
            {filteredProducts.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '3rem', background: 'white', borderRadius: '1rem', border: '2px dashed var(--border-color)' }}>
                    <Package size={48} style={{ color: 'var(--text-secondary)', margin: '0 auto 1rem' }} />
                    <p style={{ fontSize: '1.125rem', fontWeight: 600, marginBottom: '0.5rem' }}>
                        {searchQuery ? t('products.adjust_filters') : t('products.no_products')}
                    </p>
                    <p style={{ color: 'var(--text-secondary)' }}>
                        {searchQuery ? t('products.adjust_filters') : t('products.get_started')}
                    </p>
                </div>
            ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '1.5rem' }}>
                    {filteredProducts.map((product, index) => (
                        <motion.div
                            key={product.id}
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: index * 0.05 }}
                            style={{
                                background: 'white',
                                borderRadius: '1rem',
                                overflow: 'hidden',
                                boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)',
                                border: '1px solid var(--border-color)',
                                transition: 'transform 0.2s, box-shadow 0.2s'
                            }}
                            onMouseEnter={(e) => {
                                e.currentTarget.style.transform = 'translateY(-4px)';
                                e.currentTarget.style.boxShadow = '0 12px 24px -4px rgba(0, 0, 0, 0.15)';
                            }}
                            onMouseLeave={(e) => {
                                e.currentTarget.style.transform = 'translateY(0)';
                                e.currentTarget.style.boxShadow = '0 4px 6px -1px rgba(0, 0, 0, 0.1)';
                            }}
                        >
                            {/* Product Image */}
                            <div style={{
                                height: '180px',
                                background: product.imageUrl 
                                    ? `url(${product.imageUrl}) center/cover` 
                                    : 'linear-gradient(135deg, var(--orange-100), var(--orange-200))',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                position: 'relative'
                            }}>
                                {!product.imageUrl && (
                                    <ImageIcon size={48} style={{ color: 'var(--orange-400)' }} />
                                )}
                                {!product.available && (
                                    <div style={{
                                        position: 'absolute',
                                        top: '0.75rem',
                                        right: '0.75rem',
                                        background: 'var(--red-500)',
                                        color: 'white',
                                        padding: '0.25rem 0.75rem',
                                        borderRadius: '0.5rem',
                                        fontSize: '0.75rem',
                                        fontWeight: 600
                                    }}>
                                        {t('products.unavailable')}
                                    </div>
                                )}
                            </div>

                            {/* Product Info */}
                            <div style={{ padding: '1rem' }}>
                                <div style={{ marginBottom: '0.75rem' }}>
                                    <h3 style={{ fontSize: '1.125rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                                        {product.name}
                                    </h3>
                                    <p style={{ fontSize: '0.875rem', color: 'var(--orange-600)', fontWeight: 500 }}>
                                        {product.category}
                                    </p>
                                </div>
                                {product.description && (
                                    <p style={{
                                        fontSize: '0.875rem',
                                        color: 'var(--text-secondary)',
                                        marginBottom: '0.75rem',
                                        display: '-webkit-box',
                                        WebkitLineClamp: 2,
                                        WebkitBoxOrient: 'vertical',
                                        overflow: 'hidden'
                                    }}>
                                        {product.description}
                                    </p>
                                )}
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '1rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                                        <DollarSign size={20} style={{ color: 'var(--orange-500)' }} />
                                        <span style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--orange-500)' }}>
                                            {product.price.toFixed(2)}
                                        </span>
                                    </div>
                                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                                        <button
                                            aria-label={`${t('products.edit_product')}: ${product.name}`}
                                            onClick={() => handleEdit(product)}
                                            style={{
                                                padding: '0.5rem',
                                                minWidth: '44px',
                                                minHeight: '44px',
                                                background: 'var(--blue-50)',
                                                border: 'none',
                                                borderRadius: '0.5rem',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                transition: 'all 0.2s'
                                            }}
                                            onMouseEnter={(e) => {
                                                e.currentTarget.style.background = 'var(--blue-100)';
                                            }}
                                            onMouseLeave={(e) => {
                                                e.currentTarget.style.background = 'var(--blue-50)';
                                            }}
                                        >
                                            <Edit2 size={16} style={{ color: 'var(--blue-600)' }} />
                                        </button>
                                        <button
                                            aria-label={`${t('products.delete_product')}: ${product.name}`}
                                            onClick={() => setProductPendingDelete(product)}
                                            style={{
                                                padding: '0.5rem',
                                                minWidth: '44px',
                                                minHeight: '44px',
                                                background: 'var(--red-50)',
                                                border: 'none',
                                                borderRadius: '0.5rem',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                transition: 'all 0.2s'
                                            }}
                                            onMouseEnter={(e) => {
                                                e.currentTarget.style.background = 'var(--red-100)';
                                            }}
                                            onMouseLeave={(e) => {
                                                e.currentTarget.style.background = 'var(--red-50)';
                                            }}
                                        >
                                            <Trash2 size={16} style={{ color: 'var(--red-600)' }} />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </motion.div>
                    ))}
                </div>
            )}
        </div>
    );
};

export default ProductManager;

