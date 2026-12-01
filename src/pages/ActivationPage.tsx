import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
    ArrowRight,
    BadgeCheck,
    BookOpenCheck,
    CheckCircle2,
    CircleAlert,
    Clock3,
    CreditCard,
    Globe2,
    MapPinned,
    Radio,
    RefreshCw,
    Rocket,
    Settings2,
    ShoppingBag,
    Truck,
    UserPlus,
    type LucideIcon,
} from 'lucide-react';
import { useOrganization } from '../hooks/useOrganization';
import {
    getActivationReadiness,
    publishCatalog,
    type ActivationReadiness,
    type ActivationReadinessCheck,
    type ActivationReadinessCheckId,
} from '../services/enterpriseApi';

interface CheckPresentation {
    title: string;
    description: string;
    actionLabel: string;
    path: string;
    icon: LucideIcon;
}

const CHECK_PRESENTATION: Record<
    ActivationReadinessCheckId,
    CheckPresentation
> = {
    organization_defaults: {
        title: 'Organization defaults',
        description:
            'Confirm the organization name, home region, default locale, and reporting currency.',
        actionLabel: 'Review organization',
        path: '/owner/locations',
        icon: Globe2,
    },
    location_defaults: {
        title: 'Location settings',
        description:
            'Confirm this location’s locale, currency, country, and IANA timezone.',
        actionLabel: 'Review location',
        path: '/owner/locations',
        icon: MapPinned,
    },
    catalog_items: {
        title: 'Menu catalog',
        description:
            'Add at least one available menu item with a valid price.',
        actionLabel: 'Add menu items',
        path: '/owner/agent',
        icon: BookOpenCheck,
    },
    business_hours: {
        title: 'Business hours',
        description:
            'Record an opening schedule or an explicit closed state for every day.',
        actionLabel: 'Set business hours',
        path: '/owner/settings',
        icon: Clock3,
    },
    fulfillment_methods: {
        title: 'Fulfillment methods',
        description:
            'Enable at least one supported flow: dine-in, pickup, or delivery.',
        actionLabel: 'Configure fulfillment',
        path: '/owner/agent',
        icon: Truck,
    },
    contact_information: {
        title: 'Public contact information',
        description:
            'Add a valid public phone number or email so guests can contact this location.',
        actionLabel: 'Add contact information',
        path: '/owner/settings',
        icon: MapPinned,
    },
    payment_handoff: {
        title: 'Payment handoff link',
        description:
            'Configure a provider-hosted HTTPS payment link. Opening the link is not payment confirmation.',
        actionLabel: 'Configure handoff',
        path: '/owner/agent',
        icon: CreditCard,
    },
    staff_invitation: {
        title: 'Staff invitation',
        description:
            'Create at least one active, expiring staff invitation or accepted staff invite.',
        actionLabel: 'Invite staff',
        path: '/owner/team',
        icon: UserPlus,
    },
    channel_verification: {
        title: 'Ordering channel verification',
        description:
            'Verify at least one active WhatsApp or Telegram webhook connection.',
        actionLabel: 'Verify a channel',
        path: '/owner/agent',
        icon: Radio,
    },
    canonical_test_order: {
        title: 'Canonical test order',
        description:
            'Send one dashboard test order through the versioned canonical order writer.',
        actionLabel: 'Create test order',
        path: '/owner/create-order',
        icon: ShoppingBag,
    },
};

function humanize(value: string) {
    return value.replaceAll('_', ' ').replace(/\b\w/g, (letter) =>
        letter.toUpperCase()
    );
}

function evidenceText(check: ActivationReadinessCheck) {
    const evidence = check.evidence;
    switch (check.id) {
        case 'organization_defaults':
            return [evidence.locale, evidence.currency, evidence.homeRegion]
                .filter(Boolean)
                .join(' · ') || 'Organization defaults are incomplete.';
        case 'location_defaults':
            return [
                evidence.country,
                evidence.locale,
                evidence.currency,
                evidence.timezone,
            ]
                .filter(Boolean)
                .join(' · ') || 'Location defaults are incomplete.';
        case 'catalog_items':
            return `${evidence.availableItemCount || 0} available of ${evidence.itemCount || 0} menu items`;
        case 'business_hours':
            return `${evidence.daysConfigured || 0} of 7 days configured`;
        case 'fulfillment_methods':
            return evidence.methods?.length
                ? evidence.methods.map(humanize).join(' · ')
                : 'No fulfillment method is enabled.';
        case 'contact_information':
            return evidence.methods?.length
                ? `${evidence.methods.map(humanize).join(' · ')} available`
                : 'No valid public phone number or email.';
        case 'payment_handoff':
            return evidence.providers?.length
                ? `${evidence.providers.map(humanize).join(' · ')} link available`
                : 'No provider-hosted payment handoff link is configured.';
        case 'staff_invitation':
            return `${evidence.invitationCount || 0} active or accepted staff invitations`;
        case 'channel_verification':
            return evidence.channels?.length
                ? evidence.channels.map(humanize).join(' · ')
                : 'No active verified channel webhook.';
        case 'canonical_test_order':
            return `${evidence.canonicalOrderCount || 0} successful canonical dashboard orders`;
    }
}

function approvalContent(
    status: string,
    canPublish: boolean,
    publishState: string
) {
    if (status === 'active') {
        if (publishState === 'published') {
            return {
                title: 'Published automatically',
                body:
                    'This location is live. The server revalidated the menu, hours, fulfillment, and contact essentials before publishing.',
                tone:
                    'border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-100',
                icon: BadgeCheck,
            };
        }
        return canPublish
            ? {
                title: 'Ready to publish',
                body:
                    'The server has verified the menu, hours, fulfillment, and contact essentials.',
                tone:
                    'border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-100',
                icon: BadgeCheck,
            }
            : {
                title: 'Complete the publishing essentials',
                body:
                    'Your workspace is active. Complete the required items below to publish this location.',
                tone:
                    'border-blue-200 bg-blue-50 text-blue-950 dark:border-blue-700 dark:bg-blue-950/30 dark:text-blue-100',
                icon: Rocket,
            };
    }
    if (status === 'suspended' || status === 'closed') {
        return {
            title: status === 'suspended'
                ? 'Organization is suspended'
                : 'Organization is closed',
            body:
                'Configuration remains visible, but this organization cannot publish or accept traffic.',
            tone:
                'border-red-200 bg-red-50 text-red-950 dark:border-red-800 dark:bg-red-950/30 dark:text-red-100',
            icon: CircleAlert,
        };
    }
    return null;
}

export default function ActivationPage() {
    const {
        activeOrganization,
        activeLocation,
        role,
        refresh,
    } = useOrganization();
    const [readiness, setReadiness] = useState<ActivationReadiness | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [errorCode, setErrorCode] = useState('');
    const [publishing, setPublishing] = useState(false);
    const [publicationNotice, setPublicationNotice] = useState('');
    const publicationAttempt = useRef('');

    const loadReadiness = useCallback(async () => {
        if (!activeOrganization || !activeLocation) {
            setReadiness(null);
            setLoading(false);
            return;
        }
        setLoading(true);
        setError('');
        try {
            const result = await getActivationReadiness(
                activeOrganization.id,
                activeLocation.id
            );
            setReadiness(result);
        } catch (loadError) {
            setErrorCode((loadError as { code?: string })?.code || '');
            setError(
                loadError instanceof Error
                    ? loadError.message
                    : 'Activation readiness could not be loaded.'
            );
        } finally {
            setLoading(false);
        }
    }, [activeLocation, activeOrganization]);

    useEffect(() => {
        void loadReadiness();
    }, [loadReadiness]);

    useEffect(() => {
        if (
            !readiness?.canPublish ||
            !activeOrganization ||
            !activeLocation ||
            activeLocation.publishState === 'published'
        ) return;
        const attemptKey = `${activeOrganization.id}:${activeLocation.id}`;
        if (publicationAttempt.current === attemptKey) return;
        publicationAttempt.current = attemptKey;
        setPublishing(true);
        setPublicationNotice('Publishing automatically after server validation…');
        void publishCatalog({
            orgId: activeOrganization.id,
            locationId: activeLocation.id,
        }).then(async () => {
            setPublicationNotice('Published. This location can now accept real traffic.');
            await refresh();
        }).catch((publicationError) => {
            publicationAttempt.current = '';
            setPublicationNotice('');
            setError(
                publicationError instanceof Error
                    ? publicationError.message
                    : 'Automatic publication could not be completed.'
            );
        }).finally(() => {
            setPublishing(false);
        });
    }, [
        activeLocation,
        activeOrganization,
        readiness?.canPublish,
        refresh,
    ]);

    const approval = useMemo(
        () => readiness
            ? approvalContent(
                readiness.organization.status,
                readiness.canPublish,
                activeLocation?.publishState || 'draft'
            )
            : null,
        [activeLocation?.publishState, readiness]
    );

    if (!activeOrganization || !activeLocation) {
        return (
            <div
                role="status"
                className="rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-6 text-[color:var(--text-secondary)]"
            >
                Select an organization and location to review activation.
            </div>
        );
    }

    return (
        <div className="mx-auto w-full max-w-6xl space-y-6">
            <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                    <p className="text-sm font-bold uppercase tracking-[0.12em] text-[color:var(--accent-color)]">
                        Publishing readiness
                    </p>
                    <h1 className="mt-2 text-2xl font-extrabold text-[color:var(--text-primary)] sm:text-3xl">
                        Ready-to-publish checklist
                    </h1>
                    <p className="mt-2 max-w-3xl text-sm leading-6 text-[color:var(--text-secondary)] sm:text-base">
                        Evidence-backed setup for {activeLocation.name}. Status is
                        scoped to this organization and location and refreshes from
                        server-owned records.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold text-[color:var(--text-secondary)]">
                        <span className="rounded-full border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] px-3 py-1.5">
                            {activeOrganization.name}
                        </span>
                        <span className="rounded-full border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] px-3 py-1.5">
                            {activeLocation.name}
                        </span>
                        <span className="rounded-full border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] px-3 py-1.5">
                            {role === 'org_owner'
                                ? 'Organization owner'
                                : 'Organization admin'}
                        </span>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={() => void loadReadiness()}
                    disabled={loading}
                    className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] px-4 text-sm font-bold text-[color:var(--text-primary)] hover:border-[color:var(--accent-color)] disabled:opacity-60"
                >
                    <RefreshCw
                        size={17}
                        className={loading ? 'animate-spin' : ''}
                        aria-hidden="true"
                    />
                    Refresh evidence
                </button>
            </header>

            {error && (
                <div
                    role="alert"
                    className="flex flex-col gap-3 rounded-2xl border border-red-200 bg-red-50 p-5 text-red-950 sm:flex-row sm:items-center sm:justify-between"
                >
                    <p className="text-sm font-semibold">{error}</p>
                    {errorCode === 'mfa_required' && (
                        <Link to="/owner/settings#mfa-heading" className="inline-flex min-h-11 items-center font-semibold underline">Set up your authenticator, then retry</Link>
                    )}
                    <button
                        type="button"
                        onClick={() => void loadReadiness()}
                        className="min-h-11 rounded-xl bg-red-800 px-4 text-sm font-bold text-white"
                    >
                        Try again
                    </button>
                </div>
            )}

            {publicationNotice && (
                <div
                    role="status"
                    aria-live="polite"
                    className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-100"
                >
                    {publicationNotice}
                </div>
            )}

            {loading && !readiness ? (
                <div
                    role="status"
                    aria-live="polite"
                    className="grid min-h-64 place-items-center rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-6"
                >
                    <div className="text-center">
                        <RefreshCw
                            className="mx-auto animate-spin text-[color:var(--accent-color)]"
                            aria-hidden="true"
                        />
                        <p className="mt-3 font-semibold text-[color:var(--text-secondary)]">
                            Checking tenant-scoped activation evidence…
                        </p>
                    </div>
                </div>
            ) : readiness ? (
                <>
                    {approval && (
                        <section
                            aria-labelledby="publish-readiness-title"
                            className={`rounded-2xl border p-5 sm:p-6 ${approval.tone}`}
                        >
                            <div className="flex items-start gap-3">
                                <approval.icon
                                    className="mt-0.5 shrink-0"
                                    size={23}
                                    aria-hidden="true"
                                />
                                <div>
                                    <h2
                                        id="publish-readiness-title"
                                        className="text-lg font-extrabold"
                                    >
                                        {approval.title}
                                    </h2>
                                    <p className="mt-1 text-sm leading-6">
                                        {approval.body}
                                        {publishing ? ' Publication is in progress.' : ''}
                                    </p>
                                </div>
                            </div>
                        </section>
                    )}

                    <section
                        aria-labelledby="activation-progress-title"
                        className="rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-5 shadow-sm sm:p-6"
                    >
                        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                            <div>
                                <p className="text-sm font-semibold text-[color:var(--text-secondary)]">
                                    Location configuration
                                </p>
                                <h2
                                    id="activation-progress-title"
                                    className="mt-1 text-2xl font-extrabold text-[color:var(--text-primary)]"
                                >
                                    {readiness.summary.blockersCompleted} of{' '}
                                    {readiness.summary.blockersTotal} publishing essentials complete
                                </h2>
                            </div>
                            <span
                                aria-live="polite"
                                className="text-sm font-bold text-[color:var(--accent-color)]"
                            >
                                {Math.round(
                                    (readiness.summary.blockersCompleted /
                                        readiness.summary.blockersTotal) *
                                    100
                                )}
                                %
                            </span>
                        </div>
                        <progress
                            className="mt-4 h-3 w-full overflow-hidden rounded-full accent-orange-600"
                            max={readiness.summary.blockersTotal}
                            value={readiness.summary.blockersCompleted}
                            aria-label="Publishing checklist progress"
                        >
                            {readiness.summary.blockersCompleted} of{' '}
                            {readiness.summary.blockersTotal}
                        </progress>
                    </section>

                    <ol className="grid list-none gap-4 p-0 md:grid-cols-2">
                        {readiness.checks.map((check) => {
                            const presentation = CHECK_PRESENTATION[check.id];
                            const Icon = presentation.icon;
                            const complete = check.status === 'complete';
                            return (
                                <li
                                    key={check.id}
                                    className={`flex min-w-0 flex-col rounded-2xl border bg-[color:var(--card-bg)] p-5 shadow-sm sm:p-6 ${
                                        complete
                                            ? 'border-emerald-200 dark:border-emerald-800'
                                            : 'border-amber-200 dark:border-amber-800'
                                    }`}
                                >
                                    <div className="flex items-start gap-3">
                                        <div
                                            className={`grid size-11 shrink-0 place-items-center rounded-xl ${
                                                complete
                                                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200'
                                            }`}
                                        >
                                            <Icon size={21} aria-hidden="true" />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-start justify-between gap-2">
                                                <h3 className="font-extrabold text-[color:var(--text-primary)]">
                                                    {presentation.title}
                                                </h3>
                                                {check.kind === 'recommendation' && (
                                                    <span className="rounded-full bg-blue-50 px-2 py-1 text-xs font-bold text-blue-800 dark:bg-blue-950 dark:text-blue-200">
                                                        Optional
                                                    </span>
                                                )}
                                                <span
                                                    className={`inline-flex min-h-7 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${
                                                        complete
                                                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
                                                            : 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100'
                                                    }`}
                                                >
                                                    {complete ? (
                                                        <CheckCircle2
                                                            size={14}
                                                            aria-hidden="true"
                                                        />
                                                    ) : (
                                                        <CircleAlert
                                                            size={14}
                                                            aria-hidden="true"
                                                        />
                                                    )}
                                                    {complete
                                                        ? 'Complete'
                                                        : 'Action required'}
                                                </span>
                                            </div>
                                            <p className="mt-2 text-sm leading-6 text-[color:var(--text-secondary)]">
                                                {presentation.description}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="mt-4 rounded-xl bg-[color:var(--bg-secondary)] p-3 text-sm font-semibold text-[color:var(--text-secondary)]">
                                        {evidenceText(check)}
                                    </div>
                                    <Link
                                        to={presentation.path}
                                        className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 self-start rounded-xl border border-[color:var(--border-color)] px-4 text-sm font-bold text-[color:var(--accent-color)] hover:border-[color:var(--accent-color)]"
                                    >
                                        {complete
                                            ? 'Review'
                                            : presentation.actionLabel}
                                        <ArrowRight
                                            size={16}
                                            aria-hidden="true"
                                        />
                                    </Link>
                                </li>
                            );
                        })}
                    </ol>

                    <aside className="rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-5 text-sm leading-6 text-[color:var(--text-secondary)]">
                        <div className="flex items-start gap-3">
                            <Settings2
                                className="mt-0.5 shrink-0 text-[color:var(--accent-color)]"
                                size={20}
                                aria-hidden="true"
                            />
                            <p>
                                Publishing is authorized server-side only after the
                                four essentials pass. Staff, payment handoffs,
                                external channels, and a test order remain useful
                                recommendations and never block a restaurant from
                                going live.
                            </p>
                        </div>
                    </aside>
                </>
            ) : null}
        </div>
    );
}
