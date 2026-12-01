import React, { useCallback, useEffect, useState } from 'react';
import { getChatbotConfig, updateChatbotConfig, validateChatbotConfig } from '../services/chatbotConfig';
import type { ChatbotConfig } from '../types';
import { Save, AlertCircle, AlertTriangle, CheckCircle, MessageCircle, CreditCard, ShoppingBag, Palette, Building2, MapPin, Phone, Mail, Globe, Facebook, Instagram, Twitter, Music, Banknote, Heart, UtensilsCrossed, Car } from 'lucide-react';
import { DEFAULT_AGENT_LANGUAGES, ORDER_AGENT_LANGUAGES, normalizeAgentLanguages } from '../utils/languages';
import {
    getLocationPaymentHandoffs,
    saveLocationPaymentHandoffs,
} from '../services/enterpriseApi';
import { useTranslation } from 'react-i18next';

interface ChatbotSettingsProps {
    restaurantId: string;
    demoMode?: boolean;
    initialConfig?: ChatbotConfig | null;
    onConfigChange?: (config: ChatbotConfig) => void;
    onSave?: (config: ChatbotConfig) => Promise<void> | void;
    orgId?: string;
    locationId?: string;
}

const ChatbotSettings: React.FC<ChatbotSettingsProps> = ({
    restaurantId,
    demoMode = false,
    initialConfig,
    onConfigChange,
    onSave,
    orgId,
    locationId,
}) => {
    const { t } = useTranslation();
    const [config, setConfig] = useState<ChatbotConfig | null>(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    const loadConfig = useCallback(async () => {
        try {
            setLoading(true);
            const data = await getChatbotConfig(restaurantId);
            if (data) {
                if (!demoMode && orgId && locationId) {
                    const withoutLegacyPaymentUrls: ChatbotConfig = {
                        ...data,
                        paymentMethods: {
                            ...data.paymentMethods,
                            paypal: {
                                ...data.paymentMethods.paypal,
                                link: '',
                            },
                            mercadoPago: {
                                ...data.paymentMethods.mercadoPago,
                                link: '',
                            },
                        },
                    };
                    try {
                        const settings = await getLocationPaymentHandoffs({
                            orgId,
                            locationId,
                        });
                        const byProvider = new Map(
                            settings.paymentHandoffs.map((handoff) => [
                                handoff.provider,
                                handoff,
                            ])
                        );
                        const paypal = byProvider.get('paypal');
                        const mercadoPago = byProvider.get('mercado_pago');
                        setConfig({
                            ...withoutLegacyPaymentUrls,
                            paymentMethods: {
                                ...withoutLegacyPaymentUrls.paymentMethods,
                                paypal: {
                                    enabled: paypal?.enabled === true,
                                    link: paypal?.url || '',
                                },
                                mercadoPago: {
                                    enabled: mercadoPago?.enabled === true,
                                    link: mercadoPago?.url || '',
                                },
                            },
                        });
                    } catch (error) {
                        console.warn(
                            'Canonical payment settings could not be loaded',
                            error
                        );
                        setConfig(withoutLegacyPaymentUrls);
                    }
                } else {
                    setConfig(data);
                }
            }
        } catch (error) {
            console.error('Error loading config:', error);
            showMessage('error', t('builder_settings.load_error'));
        } finally {
            setLoading(false);
        }
    }, [demoMode, locationId, orgId, restaurantId, t]);

    useEffect(() => {
        if (demoMode || initialConfig) {
            setConfig(initialConfig ?? null);
            setLoading(false);
            return;
        }

        void loadConfig();
    }, [restaurantId, demoMode, initialConfig, loadConfig]);

    const showMessage = (type: 'success' | 'error', text: string) => {
        setMessage({ type, text });
        setTimeout(() => setMessage(null), 5000);
    };

    const handleSave = async () => {
        if (!config) return;

        const validation = validateChatbotConfig(config);
        if (!validation.valid) {
            showMessage('error', validation.errors.join(', '));
            return;
        }

        try {
            setSaving(true);
            const canonicalPaymentScope =
                !demoMode && Boolean(orgId && locationId);
            if (canonicalPaymentScope) {
                const paymentHandoffs = [
                    {
                        provider: 'paypal',
                        label: 'PayPal',
                        url: config.paymentMethods.paypal.link,
                        enabled: config.paymentMethods.paypal.enabled,
                    },
                    {
                        provider: 'mercado_pago',
                        label: 'Mercado Pago',
                        url: config.paymentMethods.mercadoPago.link,
                        enabled: config.paymentMethods.mercadoPago.enabled,
                    },
                ].filter((handoff) => handoff.enabled);
                await saveLocationPaymentHandoffs({
                    orgId: orgId!,
                    locationId: locationId!,
                    paymentHandoffs,
                });
            }
            const persistedConfig = canonicalPaymentScope
                ? {
                    ...config,
                    paymentMethods: {
                        ...config.paymentMethods,
                        paypal: {
                            ...config.paymentMethods.paypal,
                            link: '',
                        },
                        mercadoPago: {
                            ...config.paymentMethods.mercadoPago,
                            link: '',
                        },
                    },
                }
                : config;
            if (onSave) {
                await onSave(persistedConfig);
            } else {
                await updateChatbotConfig(restaurantId, persistedConfig);
            }
            showMessage('success', t('builder_settings.save_success'));
        } catch (error) {
            console.error('Error saving config:', error);
            showMessage('error', t('builder_settings.save_error'));
        } finally {
            setSaving(false);
        }
    };

    const updateConfig = (updates: Partial<ChatbotConfig>) => {
        setConfig(prev => {
            const updated = prev ? { ...prev, ...updates } : null;
            if (updated && onConfigChange) {
                onConfigChange(updated);
            }
            return updated;
        });
    };

    const toggleSupportedLanguage = (languageCode: string) => {
        if (!config) return;
        const currentLanguages = normalizeAgentLanguages(config.supportedLanguages, DEFAULT_AGENT_LANGUAGES);
        const nextLanguages = currentLanguages.some(language => language === languageCode)
            ? currentLanguages.filter(language => language !== languageCode)
            : [...currentLanguages, languageCode];

        const safeLanguages = nextLanguages.length > 0 ? nextLanguages : [config.defaultLanguage || 'es'];
        updateConfig({
            supportedLanguages: safeLanguages,
            defaultLanguage: safeLanguages.some(language => language === (config.defaultLanguage || '')) ? config.defaultLanguage : safeLanguages[0],
        });
    };

    const testWhatsApp = () => {
        if (!config?.whatsappNumber) {
            showMessage('error', t('builder_settings.whatsapp_required'));
            return;
        }
        const testMessage = t('builder_settings.whatsapp_test_message');
        const url = `https://wa.me/${config.whatsappNumber}?text=${encodeURIComponent(testMessage)}`;
        window.open(url, '_blank');
    };

    if (loading) {
        return (
            <div style={{ textAlign: 'center', padding: '3rem' }}>
                <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-orange-500 mx-auto" aria-hidden="true"></div>
                <p style={{ marginTop: '1rem', color: 'var(--text-secondary)' }}>{t('builder_settings.loading')}</p>
            </div>
        );
    }

    if (!config) {
        return (
            <div style={{ textAlign: 'center', padding: '3rem' }}>
                <AlertCircle size={48} style={{ color: 'var(--error-500)', margin: '0 auto' }} />
                <p style={{ marginTop: '1rem', color: 'var(--text-secondary)' }}>{t('builder_settings.load_error')}</p>
            </div>
        );
    }

    return (
        <div style={{ maxWidth: '900px', margin: '0 auto' }}>
            {/* Message Banner */}
            {message && (
                <div style={{
                    padding: '1rem 1.5rem',
                    marginBottom: '1.5rem',
                    borderRadius: '0.75rem',
                    background: message.type === 'success' ? 'var(--success-bg)' : 'var(--error-bg)',
                    color: message.type === 'success' ? 'var(--success-color)' : 'var(--error-color)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.75rem',
                    animation: 'slideInRight 0.3s ease-out'
                }}>
                    {message.type === 'success' ? <CheckCircle size={20} /> : <AlertCircle size={20} />}
                    <span style={{ fontWeight: 500 }}>{message.text}</span>
                </div>
            )}

            {/* Restaurant Information */}
            <div className="card" style={{ marginBottom: '1.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
                    <Building2 size={24} style={{ color: 'var(--orange-500)' }} />
                    <h3 style={{ margin: 0 }}>{t('builder_settings.restaurant_information')}</h3>
                </div>

                <div style={{ marginBottom: '1.5rem' }}>
                    <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                        {t('builder_settings.restaurant_name')} *
                    </label>
                    <input
                        type="text"
                        value={config.restaurantName || ''}
                        onChange={(e) => updateConfig({ restaurantName: e.target.value })}
                        placeholder={t('builder_settings.restaurant_name_placeholder')}
                        className="dashboard-input"
                    />
                </div>

                <div style={{ marginBottom: '1.5rem' }}>
                    <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                        <MapPin size={16} style={{ display: 'inline', marginRight: '0.5rem', verticalAlign: 'middle' }} />
                        {t('builder_settings.address')}
                    </label>
                    <textarea
                        value={config.restaurantAddress || ''}
                        onChange={(e) => updateConfig({ restaurantAddress: e.target.value })}
                        placeholder="123 Main Street, City, State, ZIP"
                        rows={2}
                        className="dashboard-textarea"
                    />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
                    <div>
                        <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                            <Phone size={16} style={{ display: 'inline', marginRight: '0.5rem', verticalAlign: 'middle' }} />
                            {t('builder_settings.phone')}
                        </label>
                        <input
                            type="tel"
                            value={config.restaurantPhone || ''}
                            onChange={(e) => updateConfig({ restaurantPhone: e.target.value })}
                            placeholder="+1 (555) 123-4567"
                            className="dashboard-input"
                        />
                    </div>
                    <div>
                        <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                            <Mail size={16} style={{ display: 'inline', marginRight: '0.5rem', verticalAlign: 'middle' }} />
                            {t('builder_settings.email')}
                        </label>
                        <input
                            type="email"
                            value={config.restaurantEmail || ''}
                            onChange={(e) => updateConfig({ restaurantEmail: e.target.value })}
                            placeholder="info@restaurant.com"
                            className="dashboard-input"
                        />
                    </div>
                </div>

                <div style={{ marginBottom: '1.5rem' }}>
                    <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                        <Globe size={16} style={{ display: 'inline', marginRight: '0.5rem', verticalAlign: 'middle' }} />
                        {t('builder_settings.website')}
                    </label>
                    <input
                        type="url"
                        value={config.restaurantWebsite || ''}
                        onChange={(e) => updateConfig({ restaurantWebsite: e.target.value })}
                        placeholder="https://www.restaurant.com"
                        className="dashboard-input"
                    />
                </div>

                {/* Social Links */}
                <div style={{ marginBottom: '1rem' }}>
                    <label style={{ display: 'block', marginBottom: '0.75rem', fontWeight: 600 }}>
                        {t('builder_settings.social_links')}
                    </label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
                        <div>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                                <Facebook size={16} />
                                Facebook
                            </label>
                            <input
                                type="url"
                                value={config.socialLinks?.facebook || ''}
                                onChange={(e) => updateConfig({
                                    socialLinks: {
                                        ...config.socialLinks,
                                        facebook: e.target.value
                                    }
                                })}
                                placeholder="https://facebook.com/restaurant"
                                className="dashboard-input"
                            />
                        </div>
                        <div>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                                <Instagram size={16} />
                                Instagram
                            </label>
                            <input
                                type="url"
                                value={config.socialLinks?.instagram || ''}
                                onChange={(e) => updateConfig({
                                    socialLinks: {
                                        ...config.socialLinks,
                                        instagram: e.target.value
                                    }
                                })}
                                placeholder="https://instagram.com/restaurant"
                                className="dashboard-input"
                            />
                        </div>
                        <div>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                                <Twitter size={16} />
                                Twitter/X
                            </label>
                            <input
                                type="url"
                                value={config.socialLinks?.twitter || ''}
                                onChange={(e) => updateConfig({
                                    socialLinks: {
                                        ...config.socialLinks,
                                        twitter: e.target.value
                                    }
                                })}
                                placeholder="https://twitter.com/restaurant"
                                className="dashboard-input"
                            />
                        </div>
                        <div>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                                <Music size={16} />
                                TikTok
                            </label>
                            <input
                                type="url"
                                value={config.socialLinks?.tiktok || ''}
                                onChange={(e) => updateConfig({
                                    socialLinks: {
                                        ...config.socialLinks,
                                        tiktok: e.target.value
                                    }
                                })}
                                placeholder="https://tiktok.com/@restaurant"
                                className="dashboard-input"
                            />
                        </div>
                    </div>
                </div>
            </div>

            {/* WhatsApp Configuration */}
            <div className="card" style={{ marginBottom: '1.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
                    <MessageCircle size={24} style={{ color: '#25d366' }} />
                    <h3 style={{ margin: 0 }}>{t('builder_settings.whatsapp_title')}</h3>
                </div>

                <div style={{ marginBottom: '1.5rem' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                        <input
                            type="checkbox"
                            checked={config.whatsappEnabled}
                            onChange={(e) => updateConfig({ whatsappEnabled: e.target.checked })}
                            style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                        />
                        <span style={{ fontWeight: 600 }}>{t('builder_settings.whatsapp_enable')}</span>
                    </label>
                </div>

                {config.whatsappEnabled && (
                    <>
                        <div style={{ marginBottom: '1.5rem' }}>
                            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                                {t('builder_settings.whatsapp_number')}
                            </label>
                            <div style={{ display: 'flex', gap: '0.75rem' }}>
                                <input
                                    type="text"
                                    value={config.whatsappNumber}
                                    onChange={(e) => updateConfig({ whatsappNumber: e.target.value })}
                                    placeholder={t('builder_settings.whatsapp_number_placeholder')}
                                    style={{ flex: 1 }}
                                />
                                <button onClick={testWhatsApp} style={{ whiteSpace: 'nowrap' }}>
                                    {t('builder_settings.test')}
                                </button>
                            </div>
                            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginTop: '0.5rem' }}>
                                {t('builder_settings.whatsapp_format')}
                            </p>
                        </div>

                        <div style={{ marginBottom: '1rem' }}>
                            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                                {t('builder_settings.whatsapp_message')}
                            </label>
                            <textarea
                                value={config.whatsappMessage || ''}
                                onChange={(e) => updateConfig({ whatsappMessage: e.target.value })}
                                placeholder={t('builder_settings.whatsapp_message_placeholder')}
                                rows={3}
                                style={{ resize: 'vertical' }}
                            />
                            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginTop: '0.5rem' }}>
                                {t('builder_settings.whatsapp_message_help')}
                            </p>
                        </div>
                    </>
                )}
            </div>

            {/* Payment Methods */}
            <div className="card" style={{ marginBottom: '1.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
                    <CreditCard size={24} style={{ color: 'var(--orange-500)' }} />
                    <h3 style={{ margin: 0 }}>{t('builder_settings.payment_methods')}</h3>
                </div>

                {/* Cash */}
                <div style={{ marginBottom: '1.5rem' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                        <input
                            type="checkbox"
                            checked={config.paymentMethods.cash}
                            onChange={(e) => updateConfig({
                                paymentMethods: { ...config.paymentMethods, cash: e.target.checked }
                            })}
                            style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                        />
                        <Banknote size={16} />
                        <span style={{ fontWeight: 600 }}>{t('builder_settings.cash')}</span>
                    </label>
                </div>

                {/* PayPal */}
                <div style={{ marginBottom: '1.5rem', paddingBottom: '1.5rem', borderBottom: '1px solid var(--border-color)' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem', cursor: 'pointer' }}>
                        <input
                            type="checkbox"
                            checked={config.paymentMethods.paypal.enabled}
                            onChange={(e) => updateConfig({
                                paymentMethods: {
                                    ...config.paymentMethods,
                                    paypal: { ...config.paymentMethods.paypal, enabled: e.target.checked }
                                }
                            })}
                            style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                        />
                        <CreditCard size={16} />
                        <span style={{ fontWeight: 600 }}>PayPal</span>
                    </label>
                    {config.paymentMethods.paypal.enabled && (
                        <input
                            type="url"
                            value={config.paymentMethods.paypal.link}
                            onChange={(e) => updateConfig({
                                paymentMethods: {
                                    ...config.paymentMethods,
                                    paypal: { ...config.paymentMethods.paypal, link: e.target.value }
                                }
                            })}
                            placeholder="https://paypal.me/tu-usuario"
                            style={{ marginLeft: '1.625rem' }}
                        />
                    )}
                </div>

                {/* Mercado Pago */}
                <div style={{ marginBottom: '1rem' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem', cursor: 'pointer' }}>
                        <input
                            type="checkbox"
                            checked={config.paymentMethods.mercadoPago.enabled}
                            onChange={(e) => updateConfig({
                                paymentMethods: {
                                    ...config.paymentMethods,
                                    mercadoPago: { ...config.paymentMethods.mercadoPago, enabled: e.target.checked }
                                }
                            })}
                            style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                        />
                        <Heart size={16} />
                        <span style={{ fontWeight: 600 }}>Mercado Pago</span>
                    </label>
                    {config.paymentMethods.mercadoPago.enabled && (
                        <input
                            type="url"
                            value={config.paymentMethods.mercadoPago.link}
                            onChange={(e) => updateConfig({
                                paymentMethods: {
                                    ...config.paymentMethods,
                                    mercadoPago: { ...config.paymentMethods.mercadoPago, link: e.target.value }
                                }
                            })}
                            placeholder="https://mpago.la/tu-usuario"
                            style={{ marginLeft: '1.625rem' }}
                        />
                    )}
                </div>
            </div>

            {/* Order Types */}
            <div className="card" style={{ marginBottom: '1.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
                    <ShoppingBag size={24} style={{ color: 'var(--orange-500)' }} />
                    <h3 style={{ margin: 0 }}>{t('builder_settings.order_types')}</h3>
                </div>

                <div style={{ display: 'grid', gap: '1rem' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                        <input
                            type="checkbox"
                            checked={config.orderTypes.dineIn}
                            onChange={(e) => updateConfig({
                                orderTypes: { ...config.orderTypes, dineIn: e.target.checked }
                            })}
                            style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                        />
                        <UtensilsCrossed size={16} />
                        <span style={{ fontWeight: 600 }}>{t('builder_settings.dine_in')}</span>
                    </label>

                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                        <input
                            type="checkbox"
                            checked={config.orderTypes.delivery}
                            onChange={(e) => updateConfig({
                                orderTypes: { ...config.orderTypes, delivery: e.target.checked }
                            })}
                            style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                        />
                        <Car size={16} />
                        <span style={{ fontWeight: 600 }}>{t('builder_settings.delivery')}</span>
                    </label>

                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                        <input
                            type="checkbox"
                            checked={config.orderTypes.pickup}
                            onChange={(e) => updateConfig({
                                orderTypes: { ...config.orderTypes, pickup: e.target.checked }
                            })}
                            style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                        />
                        <ShoppingBag size={16} />
                        <span style={{ fontWeight: 600 }}>{t('builder_settings.pickup')}</span>
                    </label>
                </div>

                <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginTop: '1rem', marginBottom: 0, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                    <AlertTriangle size={14} /> {t('builder_settings.order_type_required')}
                </p>
            </div>

            {/* Branding */}
            <div className="card" style={{ marginBottom: '1.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
                    <Palette size={24} style={{ color: 'var(--orange-500)' }} />
                    <h3 style={{ margin: 0 }}>{t('builder_settings.personalization')}</h3>
                </div>

                <div style={{ marginBottom: '1.5rem' }}>
                    <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                        {t('builder_settings.welcome_message')}
                    </label>
                    <textarea
                        value={config.welcomeMessage}
                        onChange={(e) => updateConfig({ welcomeMessage: e.target.value })}
                        placeholder={t('builder_settings.welcome_placeholder')}
                        rows={3}
                        style={{ resize: 'vertical' }}
                    />
                </div>

                <div style={{ marginBottom: '1rem' }}>
                    <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                        {t('builder_settings.primary_color')}
                    </label>
                    <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                        <input
                            type="color"
                            aria-label={t('builder_settings.primary_color')}
                            value={config.primaryColor || '#f97316'}
                            onChange={(e) => updateConfig({ primaryColor: e.target.value })}
                            style={{ width: '60px', minWidth: '44px', height: '44px', flexShrink: 0, cursor: 'pointer', border: '2px solid var(--border-color)', borderRadius: '0.5rem' }}
                        />
                        <input
                            type="text"
                            value={config.primaryColor || '#f97316'}
                            onChange={(e) => updateConfig({ primaryColor: e.target.value })}
                            placeholder="#f97316"
                            style={{ flex: 1 }}
                        />
                    </div>
                </div>
            </div>

            {/* Language Options */}
            <div className="card" style={{ marginBottom: '1.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
                    <Globe size={24} style={{ color: 'var(--orange-500)' }} />
                    <div>
                        <h3 style={{ margin: 0 }}>{t('builder_settings.language_options')}</h3>
                        <p style={{ margin: '0.25rem 0 0', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                            {t('builder_settings.language_options_help')}
                        </p>
                    </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem', marginBottom: '1.25rem' }}>
                    <div>
                        <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                            {t('builder_settings.default_language')}
                        </label>
                        <select
                            value={config.defaultLanguage || 'es'}
                            onChange={(e) => {
                                const selectedLanguage = e.target.value;
                                const currentLanguages = normalizeAgentLanguages(config.supportedLanguages, DEFAULT_AGENT_LANGUAGES);
                                updateConfig({
                                    defaultLanguage: selectedLanguage,
                                    supportedLanguages: currentLanguages.some(language => language === selectedLanguage) ? currentLanguages : [...currentLanguages, selectedLanguage],
                                });
                            }}
                            className="dashboard-input"
                        >
                            {ORDER_AGENT_LANGUAGES.map(language => (
                                <option key={language.code} value={language.code}>
                                    {language.nativeLabel} ({language.code})
                                </option>
                            ))}
                        </select>
                    </div>

                    <div>
                        <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                            {t('builder_settings.currency_code')}
                        </label>
                        <input
                            type="text"
                            value={config.currencyCode || 'MXN'}
                            onChange={(e) => updateConfig({ currencyCode: e.target.value.toUpperCase().slice(0, 3) })}
                            placeholder="MXN"
                            maxLength={3}
                            className="dashboard-input"
                        />
                    </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.75rem', marginBottom: '1.25rem' }}>
                    {ORDER_AGENT_LANGUAGES.map(language => {
                        const selectedLanguages = normalizeAgentLanguages(config.supportedLanguages, DEFAULT_AGENT_LANGUAGES);
                        const checked = selectedLanguages.some(selectedLanguage => selectedLanguage === language.code);
                        return (
                            <label
                                key={language.code}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '0.5rem',
                                    padding: '0.75rem',
                                    borderRadius: '0.75rem',
                                    border: `1px solid ${checked ? 'var(--orange-500)' : 'var(--border-color)'}`,
                                    background: checked ? 'rgba(249, 115, 22, 0.08)' : 'var(--bg-secondary)',
                                    cursor: 'pointer',
                                }}
                            >
                                <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleSupportedLanguage(language.code)}
                                    style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                                />
                                <span style={{ fontWeight: 600, fontSize: '0.875rem' }}>{language.nativeLabel}</span>
                            </label>
                        );
                    })}
                </div>

                <div style={{ display: 'grid', gap: '0.875rem' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', cursor: 'pointer' }}>
                        <input
                            type="checkbox"
                            checked={config.autoDetectLanguage ?? true}
                            onChange={(e) => updateConfig({ autoDetectLanguage: e.target.checked })}
                            style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                        />
                        <span style={{ fontWeight: 600 }}>{t('builder_settings.auto_detect')}</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', cursor: 'pointer' }}>
                        <input
                            type="checkbox"
                            checked={config.kioskModeEnabled ?? true}
                            onChange={(e) => updateConfig({ kioskModeEnabled: e.target.checked })}
                            style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                        />
                        <span style={{ fontWeight: 600 }}>{t('builder_settings.kiosk')}</span>
                    </label>
                </div>
            </div>

            {/* Save Button */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem' }}>
                <button
                    onClick={handleSave}
                    disabled={saving}
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                        padding: '0.875rem 2rem',
                        fontSize: '1rem',
                        fontWeight: 700
                    }}
                >
                    {saving ? (
                        <>
                            <div className="pulse">⏳</div>
                            {t('builder_settings.saving')}
                        </>
                    ) : (
                        <>
                            <Save size={20} />
                            {t('builder_settings.save_settings')}
                        </>
                    )}
                </button>
            </div>
        </div>
    );
};

export default ChatbotSettings;
