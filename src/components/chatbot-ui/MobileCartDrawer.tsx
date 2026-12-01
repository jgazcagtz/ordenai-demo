import React, { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ShoppingCart, X, Trash2, Zap } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { CartItem } from './CartPanel';
import type { OrderItem, ChatbotConfig } from '../../types';
import { formatCurrency } from '../../utils/languages';

interface MobileCartDrawerProps {
    cart: OrderItem[];
    config: ChatbotConfig | null;
    showMobileCart: boolean;
    setShowMobileCart: (show: boolean) => void;
    updateCartQuantity: (productId: string, delta: number) => void;
    removeFromCart: (productId: string) => void;
    showOrderSummary: () => void;
    setCart: React.Dispatch<React.SetStateAction<OrderItem[]>>;
    addMessage: (sender: 'bot' | 'user', text: string, buttons?: Array<{ label: string; value: string }>) => void;
    currencyCode?: string;
    languageCode?: string;
}

const MobileCartDrawer: React.FC<MobileCartDrawerProps> = ({
    cart,
    config,
    showMobileCart,
    setShowMobileCart,
    updateCartQuantity,
    removeFromCart,
    showOrderSummary,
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
    const drawerRef = useRef<HTMLDivElement | null>(null);
    const closeButtonRef = useRef<HTMLButtonElement | null>(null);
    const previousFocusRef = useRef<HTMLElement | null>(null);

    useEffect(() => {
        if (!showMobileCart) return;

        previousFocusRef.current = document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const focusFrame = window.requestAnimationFrame(() => {
            closeButtonRef.current?.focus();
        });

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                setShowMobileCart(false);
                return;
            }
            if (event.key !== 'Tab' || !drawerRef.current) return;

            const focusable = Array.from(
                drawerRef.current.querySelectorAll<HTMLElement>(
                    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
                )
            );
            if (focusable.length === 0) {
                event.preventDefault();
                return;
            }

            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            const activeElement = document.activeElement;
            if (
                event.shiftKey &&
                (activeElement === first || !drawerRef.current.contains(activeElement))
            ) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => {
            window.cancelAnimationFrame(focusFrame);
            document.removeEventListener('keydown', handleKeyDown);
            document.body.style.overflow = previousOverflow;
            previousFocusRef.current?.focus();
        };
    }, [setShowMobileCart, showMobileCart]);

    return (
        <AnimatePresence>
            {showMobileCart && (
                <>
                    {/* Backdrop */}
                    <motion.div
                        aria-hidden="true"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={() => setShowMobileCart(false)}
                        style={{
                            position: 'fixed',
                            top: 0,
                            left: 0,
                            right: 0,
                            bottom: 0,
                            background: 'rgba(0, 0, 0, 0.5)',
                            backdropFilter: 'blur(4px)',
                            zIndex: 200,
                        }}
                    />
                    {/* Cart Drawer */}
                    <motion.div
                        ref={drawerRef}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="mobile-cart-title"
                        initial={{ y: '100%' }}
                        animate={{ y: 0 }}
                        exit={{ y: '100%' }}
                        transition={{ type: 'spring', damping: 25, stiffness: 300 }}
                        style={{
                            position: 'fixed',
                            bottom: 0,
                            left: 0,
                            right: 0,
                            top: 'auto',
                            maxHeight: '85vh',
                            background: 'var(--bg-primary)',
                            borderTopLeftRadius: '1.5rem',
                            borderTopRightRadius: '1.5rem',
                            boxShadow: '0 -4px 24px rgba(0,0,0,0.2)',
                            zIndex: 201,
                            display: 'flex',
                            flexDirection: 'column',
                            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
                        }}
                    >
                        {/* Cart Header */}
                        <div style={{
                            padding: '1.25rem 1.5rem',
                            paddingTop: 'max(1.25rem, calc(env(safe-area-inset-top, 0px) + 1.25rem))',
                            background: config?.primaryColor
                                ? `linear-gradient(135deg, ${config.primaryColor} 0%, ${config.primaryColor}dd 100%)`
                                : 'linear-gradient(135deg, #f97316 0%, #ea580c 100%)',
                            color: 'white',
                            borderTopLeftRadius: '1.5rem',
                            borderTopRightRadius: '1.5rem',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                <ShoppingCart size={24} />
                                <h3 id="mobile-cart-title" style={{ margin: 0, fontSize: '1.25rem', fontWeight: 700 }}>
                                    {t('chatbot.cart_title')} ({itemCount})
                                </h3>
                            </div>
                            <motion.button
                                ref={closeButtonRef}
                                type="button"
                                whileHover={{ scale: 1.1 }}
                                whileTap={{ scale: 0.9 }}
                                onClick={() => setShowMobileCart(false)}
                                aria-label={t('chatbot.cart_close', { defaultValue: 'Close cart' })}
                                style={{
                                    background: 'rgba(255, 255, 255, 0.2)',
                                    border: 'none',
                                    borderRadius: '50%',
                                    width: '44px',
                                    height: '44px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    cursor: 'pointer',
                                    color: 'white',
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
                            gap: '0.875rem',
                            WebkitOverflowScrolling: 'touch',
                        }}>
                            <AnimatePresence mode="popLayout">
                                {cart.map((item, index) => (
                                    <CartItem
                                        key={item.productId}
                                        item={item}
                                        index={index}
                                        primaryColor={primaryColor}
                                        updateCartQuantity={updateCartQuantity}
                                        removeFromCart={removeFromCart}
                                        isMobile={true}
                                        currencyCode={currencyCode}
                                        languageCode={languageCode}
                                    />
                                ))}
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
                                    borderTop: '1px solid rgba(255,255,255,0.2)',
                                    color: 'white',
                                }}
                            >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                                    <span style={{ fontSize: '1rem', fontWeight: 600 }}>
                                        {t('chatbot.cart_total', { count: itemCount })}
                                    </span>
                                    <motion.span
                                        key={total}
                                        initial={{ scale: 1.3 }}
                                        animate={{ scale: 1 }}
                                        style={{ fontSize: '1.75rem', fontWeight: 800 }}
                                    >
                                        {formatCurrency(total, currencyCode, languageCode)}
                                    </motion.span>
                                </div>
                                <motion.button
                                    type="button"
                                    whileHover={{ scale: 1.02, y: -2 }}
                                    whileTap={{ scale: 0.98 }}
                                    onClick={() => {
                                        setShowMobileCart(false);
                                        showOrderSummary();
                                    }}
                                    style={{
                                        width: '100%',
                                        minHeight: '44px',
                                        padding: '1rem',
                                        background: 'white',
                                        color: config?.primaryColor || '#ea580c',
                                        border: 'none',
                                        borderRadius: '0.75rem',
                                        fontSize: '1.125rem',
                                        fontWeight: 700,
                                        cursor: 'pointer',
                                        boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '0.5rem',
                                    }}
                                >
                                    <Zap size={20} />
                                    {t('chatbot.cart_checkout')}
                                </motion.button>
                                <motion.button
                                    type="button"
                                    whileHover={{ scale: 1.02 }}
                                    whileTap={{ scale: 0.98 }}
                                    onClick={() => {
                                        setCart([]);
                                        setShowMobileCart(false);
                                        addMessage('bot', t('chatbot.cart_cleared_msg'), [
                                            { label: t('chatbot.view_menu_button'), value: 'ver menú' },
                                        ]);
                                    }}
                                    style={{
                                        width: '100%',
                                        minHeight: '44px',
                                        padding: '0.75rem',
                                        background: 'rgba(255,255,255,0.2)',
                                        color: 'white',
                                        border: '1px solid rgba(255,255,255,0.3)',
                                        borderRadius: '0.5rem',
                                        fontSize: '0.9375rem',
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                        marginTop: '0.75rem',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '0.5rem',
                                    }}
                                >
                                    <Trash2 size={16} />
                                    {t('chatbot.cart_clear')}
                                </motion.button>
                            </motion.div>
                        )}
                    </motion.div>
                </>
            )}
        </AnimatePresence>
    );
};

export default MobileCartDrawer;
