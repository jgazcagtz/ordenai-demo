import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ShoppingCart, X, Trash2, Plus, Minus, Zap } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import type { OrderItem, ChatbotConfig } from '../../types';
import { formatCurrency } from '../../utils/languages';

interface CartPanelProps {
    cart: OrderItem[];
    config: ChatbotConfig | null;
    showCart: boolean;
    setShowCart: (show: boolean) => void;
    cartAnimation: boolean;
    updateCartQuantity: (productId: string, delta: number) => void;
    removeFromCart: (productId: string) => void;
    handleSend: (message?: string) => void;
    setCart: React.Dispatch<React.SetStateAction<OrderItem[]>>;
    addMessage: (sender: 'bot' | 'user', text: string, buttons?: Array<{ label: string; value: string }>) => void;
    currencyCode?: string;
    languageCode?: string;
}

const CartPanel: React.FC<CartPanelProps> = ({
    cart,
    config,
    showCart,
    setShowCart,
    cartAnimation,
    updateCartQuantity,
    removeFromCart,
    handleSend,
    setCart,
    addMessage,
    currencyCode = 'MXN',
    languageCode = 'es',
}) => {
    const { i18n } = useTranslation();
    const t = useMemo(
        () => i18n.getFixedT(languageCode),
        [i18n, languageCode]
    );
    const primaryColor = config?.primaryColor || '#f97316';
    const total = cart.reduce((sum, i) => sum + i.price * i.quantity, 0);
    const itemCount = cart.reduce((sum, i) => sum + i.quantity, 0);

    return (
        <AnimatePresence>
            {showCart && (
                <motion.div
                    initial={{ x: 300, opacity: 0 }}
                    animate={{ x: 0, opacity: 1 }}
                    exit={{ x: 300, opacity: 0 }}
                    transition={{ type: 'spring', damping: 25, stiffness: 300 }}
                    style={{
                        width: '320px',
                        background: 'var(--bg-secondary)',
                        borderLeft: '1px solid var(--border-color)',
                        display: 'flex',
                        flexDirection: 'column',
                        position: 'relative',
                    }}
                >
                    {/* Cart Header */}
                    <div style={{
                        padding: '1.25rem 1.5rem',
                        background: config?.primaryColor
                            ? `linear-gradient(135deg, ${config.primaryColor}15 0%, ${config.primaryColor}08 100%)`
                            : 'linear-gradient(135deg, rgba(249,115,22,0.1) 0%, rgba(249,115,22,0.05) 100%)',
                        borderBottom: '1px solid var(--border-color)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem' }}>
                            <motion.div
                                animate={cartAnimation ? { scale: [1, 1.2, 1], rotate: [0, -10, 10, 0] } : {}}
                                transition={{ duration: 0.5 }}
                            >
                                <ShoppingCart size={22} style={{ color: primaryColor }} strokeWidth={2.5} />
                            </motion.div>
                            <h3 style={{ margin: 0, fontSize: '1.125rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                                {t('chatbot.cart_title')}
                            </h3>
                        </div>
                        <motion.button
                            type="button"
                            whileHover={{ scale: 1.1 }}
                            whileTap={{ scale: 0.9 }}
                            onClick={() => setShowCart(false)}
                            aria-label={t('chatbot.cart_close', { defaultValue: 'Close cart' })}
                            style={{
                                background: 'transparent',
                                border: 'none',
                                color: 'var(--text-secondary)',
                                cursor: 'pointer',
                                width: '44px',
                                height: '44px',
                                padding: 0,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                            }}
                        >
                            <X size={20} />
                        </motion.button>
                    </div>

                    {/* Cart Items */}
                    <div style={{
                        flex: 1,
                        overflowY: 'auto',
                        padding: '1rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.75rem',
                    }}>
                        <AnimatePresence mode="popLayout">
                            {cart.length === 0 ? (
                                <motion.div
                                    initial={{ opacity: 0, y: 20 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, y: -20 }}
                                    style={{
                                        textAlign: 'center',
                                        padding: '3rem 1rem',
                                        color: 'var(--text-secondary)',
                                    }}
                                >
                                    <ShoppingCart size={48} style={{ margin: '0 auto 1rem', opacity: 0.3 }} />
                                    <p style={{ margin: 0, fontSize: '0.9375rem' }}>{t('chatbot.cart_empty')}</p>
                                    <p style={{ margin: '0.5rem 0 0 0', fontSize: '0.8125rem', opacity: 0.7 }}>{t('chatbot.cart_empty_hint')}</p>
                                </motion.div>
                            ) : (
                                cart.map((item, index) => (
                                    <CartItem
                                        key={item.productId}
                                        item={item}
                                        index={index}
                                        primaryColor={primaryColor}
                                        updateCartQuantity={updateCartQuantity}
                                        removeFromCart={removeFromCart}
                                        currencyCode={currencyCode}
                                        languageCode={languageCode}
                                    />
                                ))
                            )}
                        </AnimatePresence>
                    </div>

                    {/* Cart Footer */}
                    {cart.length > 0 && (
                        <motion.div
                            initial={{ y: 50, opacity: 0 }}
                            animate={{ y: 0, opacity: 1 }}
                            style={{
                                padding: '1.25rem 1.5rem',
                                background: config?.primaryColor
                                    ? `linear-gradient(135deg, ${config.primaryColor} 0%, ${config.primaryColor}dd 100%)`
                                    : 'linear-gradient(135deg, #f97316 0%, #ea580c 100%)',
                                borderTop: '1px solid var(--border-color)',
                                color: 'white',
                            }}
                        >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                                <span style={{ fontSize: '0.9375rem', fontWeight: 600 }}>
                                    {t('chatbot.cart_total', { count: itemCount })}
                                </span>
                                <motion.span
                                    key={total}
                                    initial={{ scale: 1.3 }}
                                    animate={{ scale: 1 }}
                                    style={{ fontSize: '1.5rem', fontWeight: 800 }}
                                >
                                    {formatCurrency(total, currencyCode, languageCode)}
                                </motion.span>
                            </div>
                            <motion.button
                                type="button"
                                whileHover={{ scale: 1.02, y: -2 }}
                                whileTap={{ scale: 0.98 }}
                                onClick={() => handleSend('continuar')}
                                style={{
                                    width: '100%',
                                    minHeight: '44px',
                                    padding: '0.875rem',
                                    background: 'white',
                                    color: config?.primaryColor || '#ea580c',
                                    border: 'none',
                                    borderRadius: '0.75rem',
                                    fontSize: '1rem',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '0.5rem',
                                }}
                            >
                                <Zap size={18} />
                                {t('chatbot.cart_checkout')}
                            </motion.button>
                            <motion.button
                                type="button"
                                whileHover={{ scale: 1.02 }}
                                whileTap={{ scale: 0.98 }}
                                onClick={() => {
                                    setCart([]);
                                    addMessage('bot', t('chatbot.cart_cleared_msg'), [
                                        { label: t('chatbot.view_menu_button'), value: 'ver menú' },
                                    ]);
                                }}
                                style={{
                                    width: '100%',
                                    minHeight: '44px',
                                    padding: '0.625rem',
                                    background: 'rgba(255,255,255,0.2)',
                                    color: 'white',
                                    border: '1px solid rgba(255,255,255,0.3)',
                                    borderRadius: '0.5rem',
                                    fontSize: '0.8125rem',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    marginTop: '0.5rem',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '0.375rem',
                                }}
                            >
                                <Trash2 size={14} />
                                {t('chatbot.cart_clear')}
                            </motion.button>
                        </motion.div>
                    )}
                </motion.div>
            )}
        </AnimatePresence>
    );
};

interface ProductThumbProps {
    imageUrl?: string;
    name: string;
    size: number;
    primaryColor: string;
}

const ProductThumb: React.FC<ProductThumbProps> = ({ imageUrl, name, size, primaryColor }) => {
    const [failed, setFailed] = React.useState(false);
    const showImage = imageUrl && !failed;
    const initial = name.trim().charAt(0).toUpperCase() || '?';
    return (
        <div
            aria-hidden
            style={{
                width: size,
                height: size,
                flexShrink: 0,
                borderRadius: '0.625rem',
                overflow: 'hidden',
                background: showImage
                    ? 'var(--bg-tertiary)'
                    : `linear-gradient(135deg, ${primaryColor} 0%, ${primaryColor}cc 100%)`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'white',
                fontWeight: 700,
                fontSize: size * 0.42,
                boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
            }}
        >
            {showImage ? (
                <img
                    src={imageUrl}
                    alt=""
                    width={size}
                    height={size}
                    loading="lazy"
                    decoding="async"
                    onError={() => setFailed(true)}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
            ) : (
                initial
            )}
        </div>
    );
};

// Extracted cart item sub-component to avoid repetition between desktop and mobile
interface CartItemProps {
    item: OrderItem;
    index: number;
    primaryColor: string;
    updateCartQuantity: (productId: string, delta: number) => void;
    removeFromCart: (productId: string) => void;
    isMobile?: boolean;
    currencyCode?: string;
    languageCode?: string;
}

export const CartItem: React.FC<CartItemProps> = ({
    item, index, primaryColor, updateCartQuantity, removeFromCart, isMobile = false, currencyCode = 'MXN', languageCode = 'es'
}) => {
    const { i18n } = useTranslation();
    const t = useMemo(
        () => i18n.getFixedT(languageCode),
        [i18n, languageCode]
    );
    const btnSize = 44;
    const iconSize = isMobile ? 18 : 14;

    return (
        <motion.div
            key={item.productId}
            initial={{ opacity: 0, x: isMobile ? 0 : 50, y: isMobile ? 20 : 0, scale: 0.9 }}
            animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
            exit={{ opacity: 0, x: isMobile ? -50 : -50, scale: 0.9 }}
            transition={{ delay: index * 0.05 }}
            layout
            style={{
                background: isMobile ? 'var(--bg-secondary)' : 'var(--bg-primary)',
                border: '1px solid var(--border-color)',
                borderRadius: isMobile ? '1rem' : '0.75rem',
                padding: isMobile ? '1rem' : '0.875rem',
                boxShadow: '0 2px 8px rgba(0,0,0,0.05)',
            }}
        >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: '0.625rem', marginBottom: isMobile ? '0.75rem' : '0.5rem' }}>
                <ProductThumb
                    imageUrl={item.imageUrl}
                    name={item.name}
                    size={isMobile ? 48 : 40}
                    primaryColor={primaryColor}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                    <h4 style={{
                        margin: 0,
                        fontSize: isMobile ? '1rem' : '0.9375rem',
                        fontWeight: 600,
                        color: 'var(--text-primary)',
                        overflow: isMobile ? undefined : 'hidden',
                        textOverflow: isMobile ? undefined : 'ellipsis',
                        whiteSpace: isMobile ? undefined : 'nowrap',
                    }}>
                        {item.name}
                    </h4>
                    <p style={{
                        margin: isMobile ? '0.375rem 0 0 0' : '0.25rem 0 0 0',
                        fontSize: '0.875rem',
                        color: primaryColor,
                        fontWeight: 600,
                    }}>
                        {formatCurrency(item.price, currencyCode, languageCode)} c/u
                    </p>
                </div>
                <motion.button
                    type="button"
                    whileHover={{ scale: 1.1, rotate: 5 }}
                    whileTap={{ scale: 0.9 }}
                    onClick={() => removeFromCart(item.productId)}
                    aria-label={t('chatbot.cart_remove_item', {
                        defaultValue: 'Remove {{name}}',
                        name: item.name,
                    })}
                    style={{
                        background: 'var(--error-50)',
                        border: 'none',
                        borderRadius: '0.5rem',
                        padding: isMobile ? '0.5rem' : '0.375rem',
                        color: 'var(--error-500)',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        minWidth: '44px',
                        minHeight: '44px',
                    }}
                >
                    <Trash2 size={iconSize} />
                </motion.button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: isMobile ? undefined : '0.625rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? '0.75rem' : '0.5rem' }}>
                    <motion.button
                        type="button"
                        whileHover={{ scale: 1.1 }}
                        whileTap={{ scale: 0.9 }}
                        onClick={() => updateCartQuantity(item.productId, -1)}
                        aria-label={t('chatbot.cart_decrease_item', {
                            defaultValue: 'Decrease {{name}} quantity',
                            name: item.name,
                        })}
                        style={{
                            width: `${btnSize}px`,
                            height: `${btnSize}px`,
                            borderRadius: '0.5rem',
                            border: '1px solid var(--border-color)',
                            background: 'var(--bg-tertiary)',
                            color: 'var(--text-primary)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            fontWeight: 600,
                        }}
                    >
                        <Minus size={iconSize} strokeWidth={3} />
                    </motion.button>

                    <motion.span
                        key={item.quantity}
                        initial={{ scale: 1.3, color: primaryColor }}
                        animate={{ scale: 1, color: 'var(--text-primary)' }}
                        style={{
                            fontSize: isMobile ? '1.125rem' : '1rem',
                            fontWeight: 700,
                            minWidth: isMobile ? '2.5rem' : '2rem',
                            textAlign: 'center',
                        }}
                    >
                        {item.quantity}
                    </motion.span>

                    <motion.button
                        type="button"
                        whileHover={{ scale: 1.1 }}
                        whileTap={{ scale: 0.9 }}
                        onClick={() => updateCartQuantity(item.productId, 1)}
                        aria-label={t('chatbot.cart_increase_item', {
                            defaultValue: 'Increase {{name}} quantity',
                            name: item.name,
                        })}
                        style={{
                            width: `${btnSize}px`,
                            height: `${btnSize}px`,
                            borderRadius: '0.5rem',
                            border: 'none',
                            background: primaryColor,
                            color: 'white',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            fontWeight: 600,
                        }}
                    >
                        <Plus size={iconSize} strokeWidth={3} />
                    </motion.button>
                </div>

                <motion.div
                    key={item.quantity * item.price}
                    initial={{ scale: 1.2 }}
                    animate={{ scale: 1 }}
                    style={{
                        fontSize: isMobile ? '1.125rem' : '1rem',
                        fontWeight: 700,
                        color: primaryColor,
                    }}
                >
                    {formatCurrency(item.quantity * item.price, currencyCode, languageCode)}
                </motion.div>
            </div>
        </motion.div>
    );
};

export default CartPanel;
