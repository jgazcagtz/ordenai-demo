import React, { useEffect, useMemo, useRef, useState } from 'react';
import { sendEmailVerification } from 'firebase/auth';
import { Link } from 'react-router';
import { Building2, CheckCircle2, Loader2, MailCheck, MapPin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import { useOrganization } from '../hooks/useOrganization';
import { bootstrapOrganization } from '../services/enterpriseApi';
import { BUSINESS_TYPES, type BusinessType } from '../../shared/businessProfiles.js';
import {
    hasDemoDataToMigrate,
    importDemoDataToWorkspace,
} from '../services/dataMigration';

interface OrganizationWorkspaceGateProps {
    children: React.ReactNode;
}

function suggestedSlug(email: string) {
    return email
        .split('@')[0]
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40);
}

const OrganizationWorkspaceGate: React.FC<OrganizationWorkspaceGateProps> = ({ children }) => {
    const { t, i18n } = useTranslation();
    const { user } = useAuth();
    const {
        organizations,
        loading,
        error,
        requiresEmailVerification,
        activeOrganization,
        activeLocation,
        role,
        refresh,
    } = useOrganization();
    const timezone = useMemo(
        () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        []
    );
    const locale = (i18n.resolvedLanguage || i18n.language || 'en').toLowerCase();
    const [form, setForm] = useState({
        organizationName: '',
        locationName: '',
        slug: suggestedSlug(user?.email || 'restaurant'),
        country: 'MX',
        timezone,
        currency: 'MXN',
        locale,
        businessType: (() => {
            try {
                const type = JSON.parse(localStorage.getItem('demo_chatbot_config') || '{}').businessType;
                return BUSINESS_TYPES.includes(type) ? type as BusinessType : 'restaurant';
            } catch { return 'restaurant'; }
        })() as BusinessType,
    });
    const [submitting, setSubmitting] = useState(false);
    const [message, setMessage] = useState('');
    const [formError, setFormError] = useState('');
    const [importNotice, setImportNotice] = useState('');
    const [importErrorCode, setImportErrorCode] = useState('');
    const [retryVersion, setRetryVersion] = useState(0);
    const importAttemptRef = useRef('');

    useEffect(() => {
        if (
            !activeOrganization ||
            !activeLocation ||
            !user?.emailVerified ||
            (!hasDemoDataToMigrate() && String(activeOrganization.status) !== 'pilot_pending')
        ) return;
        if (String(activeOrganization.status) === 'pilot_pending' && activeOrganization.id !== user.uid) return;
        const attempt = `${activeOrganization.id}:${activeLocation.id}`;
        if (importAttemptRef.current === attempt) return;
        importAttemptRef.current = attempt;
        setImportErrorCode('');
        setImportNotice(t('onboarding.importing_draft', 'Importing your sandbox draft…'));
        void (async () => {
            // Older self-service workspaces can still be returned as
            // pilot_pending. Activate only that transitional state through
            // the idempotent bootstrap endpoint before importing the draft.
            // Suspended/closed organizations must remain blocked.
            if (String(activeOrganization.status) === 'pilot_pending') {
                await bootstrapOrganization({
                    organizationName: activeOrganization.name,
                    locationName: activeLocation.name,
                    slug: activeLocation.slug,
                    country: activeLocation.country,
                    timezone: activeLocation.timezone,
                    currency: activeLocation.currency,
                    locale: activeLocation.locale,
                });
                await refresh();
            }
            if (!hasDemoDataToMigrate()) return null;
            return importDemoDataToWorkspace(
                activeOrganization.id,
                activeLocation.id
            );
        })().then((receipt) => {
            if (!receipt) {
                setImportNotice(t('onboarding.activation_complete', 'Your workspace is active. Continue with the publishing checklist.'));
                return;
            }
            setImportNotice(t(
                'onboarding.import_complete',
                'Sandbox draft imported: {{count}} menu items. Receipt {{receipt}}.',
                {
                    count: receipt.importedProducts,
                    receipt: receipt.receiptId.slice(0, 12),
                }
            ));
        }).catch((importError) => {
            setImportErrorCode((importError as { code?: string })?.code || 'import_failed');
            setImportNotice(t(
                'onboarding.import_retry',
                'Your sandbox draft is still safe in this browser. Reload to retry the import: {{error}}',
                {
                    error: importError instanceof Error
                        ? importError.message
                        : 'Import failed',
                }
            ));
        });
    }, [activeLocation, activeOrganization, refresh, retryVersion, t, user]);

    if (loading) {
        return (
            <main id="main-content" className="min-h-screen grid place-items-center bg-[color:var(--bg-primary)] px-6">
                <div role="status" className="text-center text-[color:var(--text-secondary)]">
                    <Loader2 className="mx-auto mb-4 animate-spin text-[color:var(--accent-color)]" size={36} />
                    {t('dashboard.loading_workspace', 'Loading your workspace…')}
                </div>
            </main>
        );
    }

    if (requiresEmailVerification || user?.emailVerified === false) {
        return (
            <main id="main-content" className="min-h-screen grid place-items-center bg-[color:var(--bg-primary)] px-6">
                <section className="w-full max-w-lg rounded-3xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-6 sm:p-10 shadow-xl">
                    <MailCheck className="mb-5 text-[color:var(--accent-color)]" size={42} />
                    <h1 className="text-2xl font-bold text-[color:var(--text-primary)]">
                        {t('onboarding.verify_email_title', 'Verify your email')}
                    </h1>
                    <p className="mt-3 text-[color:var(--text-secondary)]">
                        {t(
                            'onboarding.verify_email_body',
                            'Open the verification email we sent before creating or joining a business workspace.'
                        )}
                    </p>
                    {message && (
                        <p className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800" role="status">
                            {message}
                        </p>
                    )}
                    <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                        <button
                            type="button"
                            className="min-h-11 rounded-xl bg-[color:var(--accent-color)] px-5 font-semibold text-white"
                            onClick={async () => {
                                if (!user) return;
                                setMessage('');
                                await user.reload();
                                await user.getIdToken(true);
                                await refresh();
                            }}
                        >
                            {t('onboarding.verified_refresh', 'I verified my email')}
                        </button>
                        <button
                            type="button"
                            className="min-h-11 rounded-xl border border-[color:var(--border-color)] px-5 font-semibold text-[color:var(--text-primary)]"
                            onClick={async () => {
                                if (!user) return;
                                await sendEmailVerification(user, {
                                    url: `${window.location.origin}/login?verified=1`,
                                });
                                setMessage(t('onboarding.verification_resent', 'Verification email sent again.'));
                            }}
                        >
                            {t('onboarding.resend_verification', 'Resend email')}
                        </button>
                    </div>
                </section>
            </main>
        );
    }

    if (organizations.length > 0) {
        return (
            <>
                {importNotice && (
                    <div
                        role="status"
                        aria-live="polite"
                        className="border-b border-blue-200 bg-blue-50 px-4 py-3 text-center text-sm font-semibold text-blue-950 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-100"
                    >
                        {importNotice}
                        {importErrorCode && (
                            <div className="mt-3 flex flex-wrap items-center gap-3">
                                {importErrorCode === 'mfa_required' && ['org_owner', 'org_admin'].includes(role || '') && (
                                    <Link to="/owner/settings#mfa-heading" className="font-semibold underline">
                                        {t('onboarding.mfa_action', 'Set up authenticator')}
                                    </Link>
                                )}
                                <button type="button" className="min-h-11 rounded-lg border px-4 font-semibold" onClick={() => {
                                    importAttemptRef.current = '';
                                    setRetryVersion((current) => current + 1);
                                }}>{t('onboarding.retry_import', 'Retry setup')}</button>
                            </div>
                        )}
                    </div>
                )}
                {children}
            </>
        );
    }

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        setSubmitting(true);
        setFormError('');
        try {
            await bootstrapOrganization({
                ...form,
                slug: form.slug.trim().toLowerCase(),
                country: form.country.trim().toUpperCase(),
                currency: form.currency.trim().toUpperCase(),
            });
            await refresh();
        } catch (submitError) {
            setFormError(
                submitError instanceof Error
                    ? submitError.message
                    : t('onboarding.bootstrap_error', 'Your workspace could not be created.')
            );
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <main id="main-content" className="min-h-screen bg-[color:var(--bg-primary)] px-4 py-8 sm:px-6 sm:py-12">
            <section className="mx-auto w-full max-w-3xl rounded-3xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-5 shadow-xl sm:p-10">
                <div className="mb-8 flex items-start gap-4">
                    <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[color:var(--accent-light)] text-[color:var(--accent-color)]">
                        <Building2 size={25} />
                    </div>
                    <div>
                        <p className="text-sm font-semibold text-[color:var(--accent-color)]">
                            {t('onboarding.pilot_label', 'Verified self-service onboarding')}
                        </p>
                        <h1 className="mt-1 text-2xl font-bold text-[color:var(--text-primary)] sm:text-3xl">
                            {t('onboarding.workspace_title', 'Create your business workspace')}
                        </h1>
                        <p className="mt-2 text-[color:var(--text-secondary)]">
                            {t(
                                'onboarding.workspace_body',
                                'Set the legal business defaults and first location. You can add staff and more locations after setup.'
                            )}
                        </p>
                    </div>
                </div>

                {(error || formError) && (
                    <div className="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">
                        {formError || error}
                    </div>
                )}

                <form onSubmit={submit} className="grid gap-5 sm:grid-cols-2">
                    <label className="grid gap-2 text-sm font-semibold text-[color:var(--text-primary)] sm:col-span-2">
                        {t('business.type_label', 'Business type')}
                        <select value={form.businessType} onChange={(event) => setForm((current) => ({ ...current, businessType: event.target.value as BusinessType }))} className="min-h-11 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] px-4">
                            {BUSINESS_TYPES.map((type) => <option key={type} value={type}>{t(`business.${type}`, type.replaceAll('_', ' '))}</option>)}
                        </select>
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
                        {t('onboarding.organization_name', 'Organization name')}
                        <input
                            required
                            maxLength={160}
                            value={form.organizationName}
                            onChange={(event) => setForm((current) => ({
                                ...current,
                                organizationName: event.target.value,
                                locationName: current.locationName || event.target.value,
                            }))}
                            className="min-h-11 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] px-4"
                        />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
                        {t('onboarding.location_name', 'First location name')}
                        <input
                            required
                            maxLength={160}
                            value={form.locationName}
                            onChange={(event) => setForm((current) => ({ ...current, locationName: event.target.value }))}
                            className="min-h-11 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] px-4"
                        />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-[color:var(--text-primary)] sm:col-span-2">
                        {t('onboarding.public_slug', 'Public menu URL')}
                        <div className="flex min-h-11 items-center overflow-hidden rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)]">
                            <span className="hidden px-4 text-[color:var(--text-muted)] sm:inline">/menu/</span>
                            <input
                                required
                                minLength={3}
                                maxLength={80}
                                pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                                value={form.slug}
                                onChange={(event) => setForm((current) => ({
                                    ...current,
                                    slug: event.target.value
                                        .toLowerCase()
                                        .replace(/[^a-z0-9-]+/g, '-')
                                        .replace(/^-+|-+$/g, ''),
                                }))}
                                className="min-h-11 min-w-0 flex-1 bg-transparent px-4 sm:px-0"
                            />
                        </div>
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
                        {t('onboarding.country', 'Country code')}
                        <input
                            required
                            minLength={2}
                            maxLength={2}
                            value={form.country}
                            onChange={(event) => setForm((current) => ({ ...current, country: event.target.value }))}
                            className="min-h-11 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] px-4 uppercase"
                        />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
                        {t('onboarding.currency', 'Currency')}
                        <input
                            required
                            minLength={3}
                            maxLength={3}
                            value={form.currency}
                            onChange={(event) => setForm((current) => ({ ...current, currency: event.target.value }))}
                            className="min-h-11 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] px-4 uppercase"
                        />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
                        {t('onboarding.timezone', 'IANA timezone')}
                        <input
                            required
                            maxLength={80}
                            value={form.timezone}
                            onChange={(event) => setForm((current) => ({ ...current, timezone: event.target.value }))}
                            className="min-h-11 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] px-4"
                        />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
                        {t('onboarding.locale', 'Default locale')}
                        <input
                            required
                            maxLength={20}
                            value={form.locale}
                            onChange={(event) => setForm((current) => ({ ...current, locale: event.target.value }))}
                            className="min-h-11 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] px-4"
                        />
                    </label>
                    <div className="mt-2 flex flex-col gap-3 sm:col-span-2 sm:flex-row sm:items-center sm:justify-between">
                        <p className="flex items-start gap-2 text-sm text-[color:var(--text-secondary)]">
                            <CheckCircle2 className="mt-0.5 shrink-0 text-emerald-600" size={18} />
                            {t(
                                'onboarding.region_notice',
                                'Your workspace uses the configured Firestore region; no unsupported data-residency claim is made.'
                            )}
                        </p>
                        <button
                            type="submit"
                            disabled={submitting}
                            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[color:var(--accent-color)] px-6 font-bold text-white disabled:opacity-60"
                        >
                            {submitting ? <Loader2 className="animate-spin" size={18} /> : <MapPin size={18} />}
                            {t('onboarding.create_workspace', 'Create workspace')}
                        </button>
                    </div>
                </form>
            </section>
        </main>
    );
};

export default OrganizationWorkspaceGate;
