import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import { useTheme } from '../hooks/useTheme';
import { db } from '../services/firebase';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { User, LogOut, Store, MapPin, Phone, Mail, Globe, Clock, Save, Edit2, Sun, Moon, Palette, Send, ShieldCheck, ArrowRight } from 'lucide-react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useToast } from '../hooks/useToast';
import SecurityMfaPanel from '../components/SecurityMfaPanel';
import BusinessProfileSettings from '../components/BusinessProfileSettings';
import DeliveryPolicySettings from '../components/DeliveryPolicySettings';
import { useNavigate } from 'react-router';

interface RestaurantProfile {
    name: string;
    description: string;
    address: string;
    phone: string;
    email: string;
    website: string;
    logoUrl: string;
    cuisine: string;
    businessHours: {
        monday: string;
        tuesday: string;
        wednesday: string;
        thursday: string;
        friday: string;
        saturday: string;
        sunday: string;
    };
}

type BusinessDay = keyof RestaurantProfile['businessHours'];

const SettingsPage: React.FC = () => {
    const { t } = useTranslation();
    const { user, signOut } = useAuth();
    const { theme, toggleTheme } = useTheme();
    const toast = useToast();
    const navigate = useNavigate();
    const { restaurantId, orgId, activeLocation } = useRestaurantScope();

    const [editingProfile, setEditingProfile] = useState(false);
    const [saving, setSaving] = useState(false);
    const [profile, setProfile] = useState<RestaurantProfile>({
        name: '',
        description: '',
        address: '',
        phone: '',
        email: '',
        website: '',
        logoUrl: '',
        cuisine: '',
        businessHours: {
            monday: '9:00 AM - 9:00 PM',
            tuesday: '9:00 AM - 9:00 PM',
            wednesday: '9:00 AM - 9:00 PM',
            thursday: '9:00 AM - 9:00 PM',
            friday: '9:00 AM - 10:00 PM',
            saturday: '9:00 AM - 10:00 PM',
            sunday: '10:00 AM - 8:00 PM',
        },
    });

    const loadProfile = useCallback(async () => {
        try {
            const profileRef = doc(db, 'restaurantProfiles', restaurantId);
            const profileDoc = await getDoc(profileRef);

            if (profileDoc.exists()) {
                setProfile(profileDoc.data() as RestaurantProfile);
            }
        } catch (error) {
            console.error('Error loading profile:', error);
        }
    }, [restaurantId]);

    useEffect(() => {
        void loadProfile();
    }, [loadProfile]);

    const handleSaveProfile = async () => {
        setSaving(true);
        try {
            const profileRef = doc(db, 'restaurantProfiles', restaurantId);
            const profileDoc = await getDoc(profileRef);

            if (profileDoc.exists()) {
                await updateDoc(profileRef, { ...profile });
            } else {
                await setDoc(profileRef, profile);
            }

            setEditingProfile(false);
            toast.success('Profile saved successfully!');
        } catch (error) {
            console.error('Error saving profile:', error);
            toast.error('Failed to save profile');
        } finally {
            setSaving(false);
        }
    };

    const updateProfileField = <Field extends keyof RestaurantProfile>(field: Field, value: RestaurantProfile[Field]) => {
        setProfile(prev => ({ ...prev, [field]: value }));
    };

    const updateBusinessHours = (day: BusinessDay, value: string) => {
        setProfile(prev => ({
            ...prev,
            businessHours: {
                ...prev.businessHours,
                [day]: value,
            },
        }));
    };

    const dayLabels: Record<string, string> = {
        monday: t('dashboard.monday', 'Monday'),
        tuesday: t('dashboard.tuesday', 'Tuesday'),
        wednesday: t('dashboard.wednesday', 'Wednesday'),
        thursday: t('dashboard.thursday', 'Thursday'),
        friday: t('dashboard.friday', 'Friday'),
        saturday: t('dashboard.saturday', 'Saturday'),
        sunday: t('dashboard.sunday', 'Sunday'),
    };

    const inputStyle: React.CSSProperties = {
        width: '100%',
        padding: '0.625rem 1rem',
        border: '1px solid var(--border-color)',
        borderRadius: '0.625rem',
        fontSize: '0.9375rem',
        fontFamily: 'inherit',
        background: 'var(--bg-primary)',
        color: 'var(--text-primary)',
        transition: 'all 0.2s',
    };

    const labelStyle: React.CSSProperties = {
        display: 'block',
        fontSize: '0.875rem',
        fontWeight: 600,
        color: 'var(--text-secondary)',
        marginBottom: '0.375rem',
    };

    const labelWithIconStyle: React.CSSProperties = {
        display: 'flex',
        alignItems: 'center',
        gap: '0.5rem',
        fontSize: '0.875rem',
        fontWeight: 600,
        color: 'var(--text-secondary)',
        marginBottom: '0.375rem',
    };

    return (
        <div className="dashboard-page">
            {/* Page Header */}
            <div className="dashboard-page-header">
                <div>
                    <h1 className="dashboard-page-title">{t('dashboard.nav_settings', 'Settings')}</h1>
                    <p className="dashboard-page-description">
                        {t('dashboard.settings_desc', 'Manage your restaurant profile and settings')}
                    </p>
                </div>
            </div>

            <BusinessProfileSettings key={activeLocation?.id} />
            <DeliveryPolicySettings key={`delivery-${activeLocation?.id}`} />
            {/* Restaurant Profile */}
            <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="dashboard-card"
            >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.5rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <div style={{
                            padding: '0.625rem',
                            background: 'linear-gradient(135deg, var(--orange-500), var(--orange-600))',
                            borderRadius: '0.75rem',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: '0 4px 12px rgba(249, 115, 22, 0.25)',
                        }}>
                            <Store style={{ color: 'white' }} size={20} />
                        </div>
                        <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
                            {t('dashboard.restaurant_profile', 'Restaurant Profile')}
                        </h2>
                    </div>
                    {!editingProfile ? (
                        <button
                            onClick={() => setEditingProfile(true)}
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.5rem',
                                padding: '0.5rem 1rem',
                                color: 'var(--accent-color)',
                                background: 'var(--bg-tertiary)',
                                border: '1px solid var(--border-color)',
                                borderRadius: '0.625rem',
                                cursor: 'pointer',
                                fontWeight: 600,
                                fontSize: '0.875rem',
                                transition: 'all 0.2s',
                            }}
                        >
                            <Edit2 size={16} />
                            {t('dashboard.edit', 'Edit')}
                        </button>
                    ) : (
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                            <button
                                onClick={handleSaveProfile}
                                disabled={saving}
                                className="dashboard-button-primary"
                                style={{ padding: '0.5rem 1.25rem', fontSize: '0.875rem' }}
                            >
                                <Save size={16} />
                                {saving ? t('dashboard.saving', 'Saving...') : t('dashboard.save', 'Save')}
                            </button>
                            <button
                                onClick={() => {
                                    setEditingProfile(false);
                                    loadProfile();
                                }}
                                style={{
                                    padding: '0.5rem 1rem',
                                    color: 'var(--text-secondary)',
                                    background: 'var(--bg-tertiary)',
                                    border: '1px solid var(--border-color)',
                                    borderRadius: '0.625rem',
                                    cursor: 'pointer',
                                    fontWeight: 500,
                                    fontSize: '0.875rem',
                                    transition: 'all 0.2s',
                                }}
                            >
                                {t('dashboard.cancel', 'Cancel')}
                            </button>
                        </div>
                    )}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                    {/* Basic Information */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '1rem' }}>
                        <div>
                            <label style={labelStyle}>
                                {t('dashboard.restaurant_name', 'Restaurant Name')} *
                            </label>
                            <input
                                type="text"
                                value={profile.name}
                                onChange={(e) => updateProfileField('name', e.target.value)}
                                disabled={!editingProfile}
                                style={{ ...inputStyle, opacity: editingProfile ? 1 : 0.7 }}
                                placeholder={t('dashboard.restaurant_name_placeholder', 'Your Restaurant Name')}
                            />
                        </div>

                        <div>
                            <label style={labelStyle}>
                                {t('dashboard.cuisine_type', 'Cuisine Type')}
                            </label>
                            <input
                                type="text"
                                value={profile.cuisine}
                                onChange={(e) => updateProfileField('cuisine', e.target.value)}
                                disabled={!editingProfile}
                                style={{ ...inputStyle, opacity: editingProfile ? 1 : 0.7 }}
                                placeholder={t('dashboard.cuisine_placeholder', 'e.g., Italian, Mexican, Asian Fusion')}
                            />
                        </div>
                    </div>

                    <div>
                        <label style={labelStyle}>
                            {t('dashboard.description', 'Description')}
                        </label>
                        <textarea
                            value={profile.description}
                            onChange={(e) => updateProfileField('description', e.target.value)}
                            disabled={!editingProfile}
                            rows={3}
                            style={{ ...inputStyle, resize: 'vertical', opacity: editingProfile ? 1 : 0.7 }}
                            placeholder={t('dashboard.description_placeholder', 'Tell customers about your restaurant...')}
                        />
                    </div>

                    {/* Contact Information */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '1rem' }}>
                        <div>
                            <label style={labelWithIconStyle}>
                                <Phone size={16} style={{ color: 'var(--text-muted)' }} />
                                {t('dashboard.phone', 'Phone Number')}
                            </label>
                            <input
                                type="tel"
                                value={profile.phone}
                                onChange={(e) => updateProfileField('phone', e.target.value)}
                                disabled={!editingProfile}
                                style={{ ...inputStyle, opacity: editingProfile ? 1 : 0.7 }}
                                placeholder="+1 (555) 123-4567"
                            />
                        </div>

                        <div>
                            <label style={labelWithIconStyle}>
                                <Mail size={16} style={{ color: 'var(--text-muted)' }} />
                                {t('dashboard.email_label', 'Email')}
                            </label>
                            <input
                                type="email"
                                value={profile.email}
                                onChange={(e) => updateProfileField('email', e.target.value)}
                                disabled={!editingProfile}
                                style={{ ...inputStyle, opacity: editingProfile ? 1 : 0.7 }}
                                placeholder="contact@restaurant.com"
                            />
                        </div>
                    </div>

                    <div>
                        <label style={labelWithIconStyle}>
                            <MapPin size={16} style={{ color: 'var(--text-muted)' }} />
                            {t('dashboard.address', 'Address')}
                        </label>
                        <input
                            type="text"
                            value={profile.address}
                            onChange={(e) => updateProfileField('address', e.target.value)}
                            disabled={!editingProfile}
                            style={{ ...inputStyle, opacity: editingProfile ? 1 : 0.7 }}
                            placeholder={t('dashboard.address_placeholder', '123 Main Street, City, State, ZIP')}
                        />
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '1rem' }}>
                        <div>
                            <label style={labelWithIconStyle}>
                                <Globe size={16} style={{ color: 'var(--text-muted)' }} />
                                {t('dashboard.website', 'Website')}
                            </label>
                            <input
                                type="url"
                                value={profile.website}
                                onChange={(e) => updateProfileField('website', e.target.value)}
                                disabled={!editingProfile}
                                style={{ ...inputStyle, opacity: editingProfile ? 1 : 0.7 }}
                                placeholder="https://yourrestaurant.com"
                            />
                        </div>

                        <div>
                            <label style={labelStyle}>
                                {t('dashboard.logo_url', 'Logo URL')}
                            </label>
                            <input
                                type="url"
                                value={profile.logoUrl}
                                onChange={(e) => updateProfileField('logoUrl', e.target.value)}
                                disabled={!editingProfile}
                                style={{ ...inputStyle, opacity: editingProfile ? 1 : 0.7 }}
                                placeholder="https://example.com/logo.svg"
                            />
                        </div>
                    </div>
                </div>
            </motion.div>

            {/* Business Hours */}
            <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1 }}
                className="dashboard-card"
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
                    <div style={{
                        padding: '0.625rem',
                        background: 'linear-gradient(135deg, #3b82f6, #2563eb)',
                        borderRadius: '0.75rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: '0 4px 12px rgba(59, 130, 246, 0.25)',
                    }}>
                        <Clock style={{ color: 'white' }} size={20} />
                    </div>
                    <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
                        {t('dashboard.business_hours', 'Business Hours')}
                    </h2>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    {(Object.entries(profile.businessHours) as Array<[BusinessDay, string]>).map(([day, hours]) => (
                        <div key={day} style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                            <span style={{
                                width: '7rem',
                                fontWeight: 600,
                                color: 'var(--text-secondary)',
                                fontSize: '0.9375rem',
                                textTransform: 'capitalize',
                            }}>
                                {dayLabels[day] || day}
                            </span>
                            <input
                                type="text"
                                value={hours}
                                onChange={(e) => updateBusinessHours(day, e.target.value)}
                                disabled={!editingProfile}
                                style={{ ...inputStyle, flex: 1, opacity: editingProfile ? 1 : 0.7 }}
                                placeholder="9:00 AM - 9:00 PM"
                            />
                        </div>
                    ))}
                </div>
            </motion.div>

            {/* Appearance Settings - SINGLE instance */}
            <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.2 }}
                className="dashboard-card"
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
                    <div style={{
                        padding: '0.625rem',
                        background: 'linear-gradient(135deg, #a855f7, #9333ea)',
                        borderRadius: '0.75rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: '0 4px 12px rgba(168, 85, 247, 0.25)',
                    }}>
                        <Palette style={{ color: 'white' }} size={20} />
                    </div>
                    <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
                        {t('dashboard.appearance', 'Appearance')}
                    </h2>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '1rem',
                        background: 'var(--bg-tertiary)',
                        borderRadius: '0.75rem',
                        border: '1px solid var(--border-color)',
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                            {theme === 'light' ? (
                                <Sun style={{ color: 'var(--orange-500)' }} size={22} />
                            ) : (
                                <Moon style={{ color: '#60a5fa' }} size={22} />
                            )}
                            <div>
                                <p style={{ fontWeight: 600, color: 'var(--text-primary)', margin: 0 }}>
                                    {t('dashboard.theme', 'Theme')}
                                </p>
                                <p style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', margin: '0.25rem 0 0 0' }}>
                                    {theme === 'light'
                                        ? t('dashboard.light_mode', 'Light mode')
                                        : t('dashboard.dark_mode', 'Dark mode')}
                                </p>
                            </div>
                        </div>
                        <button
                            onClick={toggleTheme}
                            className="dashboard-button-primary"
                            style={{ padding: '0.5rem 1.25rem', fontSize: '0.875rem' }}
                        >
                            {t('dashboard.switch_to', 'Switch to')} {theme === 'light'
                                ? t('dashboard.dark', 'Dark')
                                : t('dashboard.light', 'Light')}
                        </button>
                    </div>
                </div>
            </motion.div>

            {/* Secure channel setup */}
            <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.25 }}
                className="dashboard-card"
            >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.875rem' }}>
                    <div style={{
                        padding: '0.625rem',
                        background: 'linear-gradient(135deg, #0088cc, #0066aa)',
                        borderRadius: '0.75rem',
                        display: 'flex',
                        color: 'white',
                    }}>
                        <Send size={20} />
                    </div>
                    <div style={{ flex: 1 }}>
                        <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
                            Telegram channel setup
                        </h2>
                        <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.6, margin: '0.375rem 0 1rem' }}>
                            Legacy notification settings are retired. Connect and verify Telegram through the AI Agent channel wizard, where credentials are handled by the server instead of being saved in the browser.
                        </p>
                        <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            padding: '0.75rem',
                            marginBottom: '1rem',
                            borderRadius: '0.625rem',
                            background: 'var(--bg-tertiary)',
                            color: 'var(--text-secondary)',
                            fontSize: '0.8125rem',
                        }}>
                            <ShieldCheck size={17} />
                            Use AI Agent → Channels for the supported Telegram ordering bot.
                        </div>
                        <button
                            type="button"
                            onClick={() => navigate('/owner/agent?tab=channels')}
                            className="dashboard-button-primary"
                            style={{ padding: '0.625rem 1rem' }}
                        >
                            Open AI Agent channels
                            <ArrowRight size={16} />
                        </button>
                    </div>
                </div>
            </motion.div>

            <SecurityMfaPanel />

            {/* Account Info */}
            <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.3 }}
                className="dashboard-card"
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
                    <div style={{
                        padding: '0.625rem',
                        background: 'var(--bg-tertiary)',
                        borderRadius: '0.75rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        border: '1px solid var(--border-color)',
                    }}>
                        <User style={{ color: 'var(--text-primary)' }} size={20} />
                    </div>
                    <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
                        {t('dashboard.account_info', 'Account Information')}
                    </h2>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0' }}>
                    {[
                        { label: t('dashboard.email_label', 'Email'), value: user?.email || t('dashboard.not_set', 'Not set') },
                        { label: t('dashboard.role', 'Role'), value: t('dashboard.restaurant_owner', 'Restaurant Owner') },
                        { label: t('dashboard.organization_id', 'Organization ID'), value: orgId || t('dashboard.not_set', 'Not set'), small: true },
                        { label: t('dashboard.location_id', 'Location ID'), value: activeLocation?.id || t('dashboard.not_set', 'Not set'), small: true },
                    ].map((item, i, arr) => (
                        <div key={item.label} className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:justify-between" style={{
                            padding: '1rem 0',
                            borderBottom: i < arr.length - 1 ? '1px solid var(--border-color)' : 'none',
                        }}>
                            <span style={{ color: 'var(--text-secondary)', fontSize: '0.9375rem' }}>{item.label}</span>
                            <span className="w-full text-start sm:w-auto sm:max-w-[70%] sm:text-end" style={{
                                fontWeight: 600,
                                color: 'var(--text-primary)',
                                fontSize: item.small ? '0.8125rem' : '0.9375rem',
                                minWidth: 0,
                                overflowWrap: 'anywhere',
                            }}>{item.value}</span>
                        </div>
                    ))}
                </div>
            </motion.div>

            {/* Danger Zone */}
            <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.4 }}
                style={{
                    background: 'var(--error-light, rgba(239, 68, 68, 0.05))',
                    borderRadius: '1.25rem',
                    padding: '1.5rem',
                    border: '1px solid var(--error-border, rgba(239, 68, 68, 0.2))',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
                    <div style={{
                        padding: '0.625rem',
                        background: 'rgba(239, 68, 68, 0.1)',
                        borderRadius: '0.75rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                    }}>
                        <LogOut style={{ color: 'var(--error-color, #ef4444)' }} size={20} />
                    </div>
                    <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--error-color, #ef4444)', margin: 0 }}>
                        {t('dashboard.danger_zone', 'Danger Zone')}
                    </h2>
                </div>
                <p style={{
                    fontSize: '0.875rem',
                    color: 'var(--text-secondary)',
                    marginBottom: '1rem',
                    margin: '0 0 1rem 0',
                    lineHeight: 1.6,
                }}>
                    {t('dashboard.sign_out_desc', "Sign out of your account. You'll need to log in again to access the dashboard.")}
                </p>
                <button
                    onClick={signOut}
                    style={{
                        padding: '0.5rem 1.25rem',
                        background: 'var(--error-color, #ef4444)',
                        color: 'white',
                        borderRadius: '0.625rem',
                        fontWeight: 600,
                        fontSize: '0.875rem',
                        border: 'none',
                        cursor: 'pointer',
                        transition: 'all 0.2s',
                        boxShadow: '0 4px 12px rgba(239, 68, 68, 0.25)',
                    }}
                >
                    {t('dashboard.sign_out', 'Sign Out')}
                </button>
            </motion.div>
        </div>
    );
};

export default SettingsPage;
