import React, { useState, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle, XCircle, AlertCircle, Info, X } from 'lucide-react';
import { ToastContext, type Toast, type ToastType } from './toastContextCore';

// ─── Types ────────────────────────────────────────────────────────────────────
// ─── Context ──────────────────────────────────────────────────────────────────
// ─── Config ───────────────────────────────────────────────────────────────────
const TOAST_CONFIG: Record<ToastType, { icon: React.ElementType; colors: string; iconColor: string; borderColor: string; progressColor: string }> = {
    success: {
        icon: CheckCircle,
        colors: ':root.dark & { background: rgba(6,78,59,0.95) } background: rgba(240,253,244,0.98)',
        iconColor: 'var(--success-color)',
        borderColor: 'var(--success-color)',
        progressColor: 'var(--success-color)',
    },
    error: {
        icon: XCircle,
        colors: '',
        iconColor: 'var(--error-color)',
        borderColor: 'var(--error-color)',
        progressColor: 'var(--error-color)',
    },
    warning: {
        icon: AlertCircle,
        colors: '',
        iconColor: 'var(--warning-color)',
        borderColor: 'var(--warning-color)',
        progressColor: 'var(--warning-color)',
    },
    info: {
        icon: Info,
        colors: '',
        iconColor: 'var(--info-color)',
        borderColor: 'var(--info-color)',
        progressColor: 'var(--info-color)',
    },
};

const BG_STYLES: Record<ToastType, React.CSSProperties> = {
    success: { background: 'var(--card-bg)', borderLeft: '4px solid var(--success-color)' },
    error:   { background: 'var(--card-bg)', borderLeft: '4px solid var(--error-color)' },
    warning: { background: 'var(--card-bg)', borderLeft: '4px solid var(--warning-color)' },
    info:    { background: 'var(--card-bg)', borderLeft: '4px solid var(--info-color)' },
};

// ─── Single Toast Item ────────────────────────────────────────────────────────
const ToastItem: React.FC<{ toast: Toast; onRemove: (id: string) => void }> = ({ toast, onRemove }) => {
    const cfg = TOAST_CONFIG[toast.type];
    const Icon = cfg.icon;
    const duration = toast.duration ?? 4000;

    return (
        <motion.div
            layout
            initial={{ opacity: 0, x: 80, scale: 0.92 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 80, scale: 0.92 }}
            transition={{ type: 'spring', damping: 24, stiffness: 280 }}
            style={{
                ...BG_STYLES[toast.type],
                display: 'flex',
                alignItems: 'flex-start',
                gap: '0.75rem',
                padding: '1rem 1rem 1rem 0',
                borderRadius: '0.875rem',
                boxShadow: 'var(--shadow-lg)',
                backdropFilter: 'blur(12px)',
                WebkitBackdropFilter: 'blur(12px)',
                width: '100%',
                minWidth: 0,
                maxWidth: 'min(420px, calc(100vw - 2rem))',
                position: 'relative',
                overflow: 'hidden',
            }}
            role={toast.type === 'error' ? 'alert' : 'status'}
        >
            {/* Icon */}
            <div style={{ padding: '0 0 0 1rem', flexShrink: 0, marginTop: '0.1rem' }}>
                <Icon size={20} style={{ color: cfg.iconColor }} />
            </div>

            {/* Message */}
            <p style={{
                flex: 1,
                margin: 0,
                fontSize: '0.9375rem',
                fontWeight: 500,
                color: 'var(--text-primary)',
                lineHeight: 1.5,
                paddingRight: '0.5rem',
            }}>
                {toast.message}
            </p>

            {/* Close button */}
            <button
                onClick={() => onRemove(toast.id)}
                style={{
                    flexShrink: 0,
                    padding: '0.25rem',
                    borderRadius: '0.375rem',
                    marginRight: '0.5rem',
                    marginTop: '-0.1rem',
                    background: 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'var(--text-muted)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'color 0.15s',
                }}
                onMouseEnter={e => (e.currentTarget.style.color = 'var(--text-primary)')}
                onMouseLeave={e => (e.currentTarget.style.color = 'var(--text-muted)')}
                aria-label="Dismiss notification"
            >
                <X size={15} />
            </button>

            {/* Auto-dismiss progress bar */}
            <motion.div
                initial={{ scaleX: 1 }}
                animate={{ scaleX: 0 }}
                transition={{ duration: duration / 1000, ease: 'linear' }}
                onAnimationComplete={() => onRemove(toast.id)}
                style={{
                    position: 'absolute',
                    bottom: 0,
                    left: 0,
                    right: 0,
                    height: '3px',
                    background: cfg.iconColor,
                    transformOrigin: 'left',
                    opacity: 0.6,
                }}
            />
        </motion.div>
    );
};

// ─── Provider ─────────────────────────────────────────────────────────────────
export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [toasts, setToasts] = useState<Toast[]>([]);
    const counterRef = useRef(0);

    const addToast = useCallback((type: ToastType, message: string, duration?: number) => {
        const id = `toast-${++counterRef.current}-${Date.now()}`;
        setToasts(prev => [...prev, { id, type, message, duration: duration ?? 4000 }]);
    }, []);

    const removeToast = useCallback((id: string) => {
        setToasts(prev => prev.filter(t => t.id !== id));
    }, []);

    const toast = {
        success: (message: string, duration?: number) => addToast('success', message, duration),
        error:   (message: string, duration?: number) => addToast('error',   message, duration),
        warning: (message: string, duration?: number) => addToast('warning', message, duration),
        info:    (message: string, duration?: number) => addToast('info',    message, duration),
    };

    return (
        <ToastContext.Provider value={{ toast }}>
            {children}

            {/* Toast Container — bottom-right */}
            <div
                style={{
                    position: 'fixed',
                    bottom: 'max(1rem, env(safe-area-inset-bottom))',
                    right: 'max(1rem, env(safe-area-inset-right))',
                    width: 'min(420px, calc(100vw - 2rem))',
                    zIndex: 9999,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.625rem',
                    pointerEvents: 'none',
                }}
                aria-live="polite"
                aria-atomic="true"
            >
                <AnimatePresence mode="popLayout">
                    {toasts.map(t => (
                        <div key={t.id} style={{ pointerEvents: 'auto' }}>
                            <ToastItem toast={t} onRemove={removeToast} />
                        </div>
                    ))}
                </AnimatePresence>
            </div>
        </ToastContext.Provider>
    );
};

// ─── Hook ────────────────────────────────────────────────────────────────────
