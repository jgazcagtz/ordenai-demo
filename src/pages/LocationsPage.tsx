import { useEffect, useRef, useState } from 'react';
import {
    Clock3,
    Globe2,
    Loader2,
    MapPinned,
    Plus,
    ReceiptText,
    Store,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Input, Select } from '../components/ui/Input';
import { useOrganization } from '../hooks/useOrganization';
import {
    createLocation,
    listLocations,
    type CreateOrganizationLocationInput,
} from '../services/enterpriseApi';
import type { Location } from '../types/enterprise';

const TIMEZONE_SUGGESTIONS = [
    'America/Mexico_City',
    'America/Cancun',
    'America/Monterrey',
    'America/Tijuana',
    'America/New_York',
    'America/Chicago',
    'America/Denver',
    'America/Los_Angeles',
    'America/Bogota',
    'America/Lima',
    'America/Santiago',
    'America/Sao_Paulo',
    'Europe/London',
    'Europe/Madrid',
    'Europe/Paris',
    'Europe/Berlin',
    'Asia/Tokyo',
    'Asia/Seoul',
    'Asia/Shanghai',
    'Asia/Dubai',
    'Australia/Sydney',
] as const;

const CURRENCY_SUGGESTIONS = [
    'MXN',
    'USD',
    'CAD',
    'BRL',
    'EUR',
    'GBP',
    'JPY',
    'KRW',
    'CNY',
    'COP',
    'PEN',
    'CLP',
    'ARS',
    'AED',
    'AUD',
] as const;

const LOCALE_SUGGESTIONS = [
    'es',
    'es-MX',
    'en',
    'en-US',
    'fr',
    'pt-BR',
    'de',
    'it',
    'ja',
    'ar',
    'nl',
    'ko',
    'zh',
] as const;

type LocationField =
    | 'name'
    | 'slug'
    | 'country'
    | 'timezone'
    | 'currency'
    | 'locale'
    | 'taxMode'
    | 'taxRatePercent';

type LocationFieldErrors = Partial<Record<LocationField, string>>;

interface LocationLoadState {
    orgId: string;
    locations: Location[];
    error: string;
}

function defaultTimezone(activeLocation: Location | null) {
    return activeLocation?.timezone ||
        Intl.DateTimeFormat().resolvedOptions().timeZone ||
        'UTC';
}

function slugify(value: string) {
    return value
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 120);
}

function isValidTimezone(timezone: string) {
    try {
        new Intl.DateTimeFormat('en', { timeZone: timezone }).format();
        return true;
    } catch {
        return false;
    }
}

function isValidLocale(locale: string) {
    if (locale.length > 20) return false;
    try {
        return Intl.getCanonicalLocales(locale).length === 1;
    } catch {
        return false;
    }
}

function validateLocationInput(form: HTMLFormElement) {
    const data = new FormData(form);
    const name = String(data.get('name') || '').trim();
    const slug = String(data.get('slug') || '').trim().toLowerCase();
    const country = String(data.get('country') || '').trim().toUpperCase();
    const timezone = String(data.get('timezone') || '').trim();
    const currency = String(data.get('currency') || '').trim().toUpperCase();
    const locale = String(data.get('locale') || '').trim();
    const taxModeValue = String(data.get('taxMode') || 'none');
    const taxRateRaw = String(data.get('taxRatePercent') || '0').trim();
    const taxRatePercent = Number(taxRateRaw);
    const errors: LocationFieldErrors = {};

    if (!name || name.length > 160) {
        errors.name = 'Enter a location name of 160 characters or fewer.';
    }
    if (!/^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/.test(slug)) {
        errors.slug = 'Use 1–120 lowercase letters, numbers, and internal hyphens.';
    }
    if (!/^[A-Z]{2}$/.test(country)) {
        errors.country = 'Use a two-letter country code such as MX or US.';
    }
    if (!isValidTimezone(timezone)) {
        errors.timezone = 'Enter a valid IANA timezone such as America/Mexico_City.';
    }
    if (!/^[A-Z]{3}$/.test(currency)) {
        errors.currency = 'Use a three-letter currency code such as MXN or USD.';
    }
    if (!isValidLocale(locale)) {
        errors.locale = 'Enter a valid locale such as es-MX, en, or pt-BR.';
    }
    if (!['none', 'exclusive', 'inclusive'].includes(taxModeValue)) {
        errors.taxMode = 'Select a supported tax mode.';
    }
    if (
        !/^\d{1,3}(?:\.\d{1,2})?$/.test(taxRateRaw) ||
        !Number.isFinite(taxRatePercent) ||
        taxRatePercent < 0 ||
        taxRatePercent > 100
    ) {
        errors.taxRatePercent = 'Enter a tax rate from 0 to 100 with up to two decimals.';
    }
    const taxMode = ['none', 'exclusive', 'inclusive'].includes(taxModeValue)
        ? taxModeValue as Location['taxMode']
        : 'none';

    const input: CreateOrganizationLocationInput = {
        name,
        slug,
        country,
        timezone,
        currency,
        locale,
        taxMode,
        taxRateBps: taxMode === 'none' ? 0 : Math.round(taxRatePercent * 100),
    };
    return { errors, input };
}

function publishBadgeVariant(state: Location['publishState']) {
    if (state === 'published') return 'success' as const;
    if (state === 'paused') return 'warning' as const;
    return 'default' as const;
}

export default function LocationsPage() {
    const { t, i18n } = useTranslation();
    const {
        activeOrganization,
        activeLocation,
        refresh,
    } = useOrganization();
    const [loadState, setLoadState] = useState<LocationLoadState>({
        orgId: '',
        locations: [],
        error: '',
    });
    const [retryRevision, setRetryRevision] = useState(0);
    const [submitting, setSubmitting] = useState(false);
    const [formFeedback, setFormFeedback] = useState<{
        orgId: string;
        error: string;
        success: string;
        fields: LocationFieldErrors;
    }>({
        orgId: '',
        error: '',
        success: '',
        fields: {},
    });
    const slugInputRef = useRef<HTMLInputElement>(null);
    const slugTouchedRef = useRef(false);
    const orgId = activeOrganization?.id || '';

    useEffect(() => {
        if (!orgId) return;
        let current = true;
        void listLocations(orgId)
            .then((locations) => {
                if (!current) return;
                setLoadState({
                    orgId,
                    locations: [...locations].sort((left, right) =>
                        left.name.localeCompare(right.name)
                    ),
                    error: '',
                });
            })
            .catch((error) => {
                if (!current) return;
                setLoadState({
                    orgId,
                    locations: [],
                    error: error instanceof Error
                        ? error.message
                        : 'Locations could not be loaded.',
                });
            });
        return () => {
            current = false;
        };
    }, [orgId, retryRevision]);

    if (!activeOrganization) return null;

    const loading = loadState.orgId !== orgId;
    const locations = loading ? [] : loadState.locations;
    const loadError = loading ? '' : loadState.error;
    const feedback: {
        error: string;
        success: string;
        fields: LocationFieldErrors;
    } = formFeedback.orgId === orgId
        ? formFeedback
        : { error: '', success: '', fields: {} };
    const numberFormatter = new Intl.NumberFormat(i18n.language, {
        maximumFractionDigits: 2,
    });

    const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = event.currentTarget;
        const { errors, input } = validateLocationInput(form);
        if (Object.keys(errors).length > 0) {
            setFormFeedback({
                orgId,
                error: t(
                    'locations.validation_error',
                    'Review the highlighted fields before creating this location.'
                ),
                success: '',
                fields: errors,
            });
            return;
        }

        setSubmitting(true);
        setFormFeedback({ orgId, error: '', success: '', fields: {} });
        try {
            const receipt = await createLocation(orgId, input);
            setLoadState((current) => {
                const scopedLocations = current.orgId === orgId
                    ? current.locations
                    : [];
                const nextLocations = [
                    ...scopedLocations.filter(
                        (location) => location.id !== receipt.location.id
                    ),
                    receipt.location,
                ].sort((left, right) => left.name.localeCompare(right.name));
                return { orgId, locations: nextLocations, error: '' };
            });
            setFormFeedback({
                orgId,
                error: '',
                success: receipt.replayed
                    ? t(
                        'locations.existing_configuration',
                        'This location already exists with the same configuration.'
                    )
                    : t(
                        'locations.created',
                        '{{name}} was created as a draft location.',
                        { name: receipt.location.name }
                    ),
                fields: {},
            });
            form.reset();
            slugTouchedRef.current = false;
            await refresh();
        } catch (error) {
            setFormFeedback({
                orgId,
                error: error instanceof Error
                    ? error.message
                    : t('locations.create_error', 'The location could not be created.'),
                success: '',
                fields: {},
            });
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="space-y-6">
            <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                <div>
                    <p className="text-sm font-semibold text-[color:var(--accent-color)]">
                        {activeOrganization.name}
                    </p>
                    <h1 className="mt-1 text-2xl font-bold text-[color:var(--text-primary)] sm:text-3xl">
                        {t('locations.title', 'Locations')}
                    </h1>
                    <p className="mt-2 max-w-3xl text-[color:var(--text-secondary)]">
                        {t(
                            'locations.subtitle',
                            'Create and review the operational defaults that keep orders, taxes, hours, and reporting scoped to the right venue.'
                        )}
                    </p>
                </div>
                <Badge variant="accent" size="lg">
                    {loading
                        ? t('locations.loading', 'Loading locations')
                        : t('locations.count', '{{count}} locations', {
                            count: locations.length,
                        })}
                </Badge>
            </header>

            {loadError && (
                <div
                    role="alert"
                    className="flex flex-col gap-3 rounded-xl border border-[color:var(--error-color)] bg-[color:var(--error-light)] p-4 text-sm text-[color:var(--error-color)] sm:flex-row sm:items-center sm:justify-between"
                >
                    <span>{loadError}</span>
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="min-h-11"
                        onClick={() => {
                            setLoadState({ orgId: '', locations: [], error: '' });
                            setRetryRevision((current) => current + 1);
                        }}
                    >
                        {t('common.retry', 'Try again')}
                    </Button>
                </div>
            )}

            <div className="grid gap-6 2xl:grid-cols-[minmax(0,1.35fr)_minmax(22rem,0.65fr)]">
                <section
                    aria-labelledby="location-list-title"
                    className="rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-4 sm:p-6"
                >
                    <div className="mb-5 flex items-start justify-between gap-4">
                        <div>
                            <h2
                                id="location-list-title"
                                className="flex items-center gap-2 text-lg font-bold text-[color:var(--text-primary)]"
                            >
                                <MapPinned size={20} />
                                {t('locations.configured', 'Configured locations')}
                            </h2>
                            <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
                                {t(
                                    'locations.configured_help',
                                    'Each location has its own public URL, currency, timezone, locale, and tax policy.'
                                )}
                            </p>
                        </div>
                    </div>

                    {loading ? (
                        <div
                            className="grid min-h-56 place-items-center text-[color:var(--accent-color)]"
                            role="status"
                            aria-live="polite"
                        >
                            <Loader2 className="animate-spin" size={28} />
                            <span className="sr-only">
                                {t('locations.loading', 'Loading locations')}
                            </span>
                        </div>
                    ) : locations.length === 0 && !loadError ? (
                        <EmptyState
                            compact
                            icon={<Store size={24} />}
                            title={t('locations.empty_title', 'No locations yet')}
                            description={t(
                                'locations.empty_description',
                                'Use the form to create the organization’s first operating location.'
                            )}
                        />
                    ) : (
                        <div className="grid gap-4 md:grid-cols-2">
                            {locations.map((location) => (
                                <article
                                    key={location.id}
                                    className="rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-4 sm:p-5"
                                >
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <h3 className="truncate text-base font-bold text-[color:var(--text-primary)]">
                                                {location.name}
                                            </h3>
                                            <p className="mt-1 truncate font-mono text-xs text-[color:var(--text-muted)]">
                                                /menu/{location.slug}
                                            </p>
                                        </div>
                                        <Badge
                                            variant={publishBadgeVariant(location.publishState)}
                                            dot
                                        >
                                            {location.publishState}
                                        </Badge>
                                    </div>

                                    <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                                        <div className="rounded-xl bg-[color:var(--card-bg)] p-3">
                                            <dt className="flex items-center gap-1.5 text-xs text-[color:var(--text-muted)]">
                                                <Globe2 size={14} />
                                                {t('locations.market', 'Market')}
                                            </dt>
                                            <dd className="mt-1 font-semibold text-[color:var(--text-primary)]">
                                                {location.country} · {location.locale}
                                            </dd>
                                        </div>
                                        <div className="rounded-xl bg-[color:var(--card-bg)] p-3">
                                            <dt className="flex items-center gap-1.5 text-xs text-[color:var(--text-muted)]">
                                                <Clock3 size={14} />
                                                {t('locations.timezone', 'Timezone')}
                                            </dt>
                                            <dd className="mt-1 break-words font-semibold text-[color:var(--text-primary)]">
                                                {location.timezone}
                                            </dd>
                                        </div>
                                        <div className="rounded-xl bg-[color:var(--card-bg)] p-3">
                                            <dt className="text-xs text-[color:var(--text-muted)]">
                                                {t('locations.currency', 'Currency')}
                                            </dt>
                                            <dd className="mt-1 font-mono font-bold text-[color:var(--text-primary)]">
                                                {location.currency}
                                            </dd>
                                        </div>
                                        <div className="rounded-xl bg-[color:var(--card-bg)] p-3">
                                            <dt className="flex items-center gap-1.5 text-xs text-[color:var(--text-muted)]">
                                                <ReceiptText size={14} />
                                                {t('locations.tax', 'Tax')}
                                            </dt>
                                            <dd className="mt-1 font-semibold capitalize text-[color:var(--text-primary)]">
                                                {location.taxMode === 'none'
                                                    ? t('locations.tax_none', 'None')
                                                    : `${location.taxMode} · ${numberFormatter.format(location.taxRateBps / 100)}%`}
                                            </dd>
                                        </div>
                                    </dl>
                                </article>
                            ))}
                        </div>
                    )}
                </section>

                <section
                    aria-labelledby="location-create-title"
                    className="rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-4 sm:p-6"
                >
                    <h2
                        id="location-create-title"
                        className="flex items-center gap-2 text-lg font-bold text-[color:var(--text-primary)]"
                    >
                        <Plus size={20} />
                        {t('locations.add_title', 'Add a location')}
                    </h2>
                    <p className="mt-2 text-sm text-[color:var(--text-secondary)]">
                        {t(
                            'locations.add_help',
                            'New locations start as drafts. Publish only after the catalog, hours, fulfillment, and channel checks are complete.'
                        )}
                    </p>

                    {feedback.error && (
                        <div
                            role="alert"
                            className="mt-4 rounded-xl border border-[color:var(--error-color)] bg-[color:var(--error-light)] p-3 text-sm text-[color:var(--error-color)]"
                        >
                            {feedback.error}
                        </div>
                    )}
                    {feedback.success && (
                        <div
                            role="status"
                            aria-live="polite"
                            className="mt-4 rounded-xl border border-[color:var(--success-color)] bg-[color:var(--success-light)] p-3 text-sm text-[color:var(--success-color)]"
                        >
                            {feedback.success}
                        </div>
                    )}

                    <form
                        key={orgId}
                        onSubmit={handleSubmit}
                        className="mt-5 grid gap-4"
                        noValidate
                    >
                        <Input
                            required
                            name="name"
                            label={t('locations.name', 'Location name')}
                            maxLength={160}
                            autoComplete="organization"
                            className="min-h-11"
                            error={feedback.fields.name}
                            onChange={(event) => {
                                if (!slugTouchedRef.current && slugInputRef.current) {
                                    slugInputRef.current.value = slugify(event.target.value);
                                }
                            }}
                        />
                        <Input
                            ref={slugInputRef}
                            required
                            name="slug"
                            label={t('locations.slug', 'Public menu slug')}
                            helperText={t(
                                'locations.slug_help',
                                'Lowercase letters, numbers, and hyphens. This URL is globally unique.'
                            )}
                            maxLength={120}
                            inputMode="url"
                            dir="ltr"
                            className="min-h-11 font-mono"
                            error={feedback.fields.slug}
                            onInput={(event) => {
                                slugTouchedRef.current = event.currentTarget.value.length > 0;
                                event.currentTarget.value = slugify(event.currentTarget.value);
                            }}
                        />

                        <div className="grid gap-4 sm:grid-cols-2">
                            <Input
                                required
                                name="country"
                                label={t('locations.country', 'Country code')}
                                defaultValue={activeLocation?.country || 'MX'}
                                maxLength={2}
                                minLength={2}
                                autoCapitalize="characters"
                                dir="ltr"
                                className="min-h-11 uppercase"
                                error={feedback.fields.country}
                            />
                            <Input
                                required
                                name="currency"
                                label={t('locations.currency', 'Currency')}
                                defaultValue={
                                    activeOrganization.defaultCurrency ||
                                    activeLocation?.currency ||
                                    'USD'
                                }
                                list="location-currencies"
                                maxLength={3}
                                minLength={3}
                                autoCapitalize="characters"
                                dir="ltr"
                                className="min-h-11 uppercase"
                                error={feedback.fields.currency}
                            />
                        </div>

                        <Input
                            required
                            name="timezone"
                            label={t('locations.timezone', 'IANA timezone')}
                            defaultValue={defaultTimezone(activeLocation)}
                            list="location-timezones"
                            maxLength={80}
                            dir="ltr"
                            className="min-h-11"
                            error={feedback.fields.timezone}
                        />
                        <Input
                            required
                            name="locale"
                            label={t('locations.locale', 'Default locale')}
                            defaultValue={
                                activeOrganization.defaultLocale ||
                                activeLocation?.locale ||
                                'en'
                            }
                            list="location-locales"
                            maxLength={20}
                            dir="ltr"
                            className="min-h-11"
                            error={feedback.fields.locale}
                        />

                        <div className="grid gap-4 sm:grid-cols-2">
                            <Select
                                name="taxMode"
                                label={t('locations.tax_mode', 'Tax mode')}
                                defaultValue="none"
                                className="min-h-11"
                                error={feedback.fields.taxMode}
                            >
                                <option value="none">
                                    {t('locations.tax_mode_none', 'No configured tax')}
                                </option>
                                <option value="exclusive">
                                    {t('locations.tax_mode_exclusive', 'Added at checkout')}
                                </option>
                                <option value="inclusive">
                                    {t('locations.tax_mode_inclusive', 'Included in prices')}
                                </option>
                            </Select>
                            <Input
                                name="taxRatePercent"
                                type="number"
                                label={t('locations.tax_rate', 'Tax rate (%)')}
                                defaultValue="0"
                                min="0"
                                max="100"
                                step="0.01"
                                inputMode="decimal"
                                dir="ltr"
                                className="min-h-11"
                                error={feedback.fields.taxRatePercent}
                            />
                        </div>

                        <div className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] px-4 py-2">
                            <span className="text-sm font-semibold text-[color:var(--text-primary)]">
                                {t('locations.publish_default', 'Publishing default')}
                            </span>
                            <Badge variant="default" dot>
                                {t('locations.draft', 'Draft')}
                            </Badge>
                        </div>

                        <Button
                            type="submit"
                            loading={submitting}
                            className="min-h-11"
                            leftIcon={<Plus size={18} />}
                            fullWidth
                        >
                            {t('locations.create', 'Create draft location')}
                        </Button>
                    </form>

                    <datalist id="location-timezones">
                        {TIMEZONE_SUGGESTIONS.map((timezone) => (
                            <option key={timezone} value={timezone} />
                        ))}
                    </datalist>
                    <datalist id="location-currencies">
                        {CURRENCY_SUGGESTIONS.map((currency) => (
                            <option key={currency} value={currency} />
                        ))}
                    </datalist>
                    <datalist id="location-locales">
                        {LOCALE_SUGGESTIONS.map((locale) => (
                            <option key={locale} value={locale} />
                        ))}
                    </datalist>
                </section>
            </div>
        </div>
    );
}
