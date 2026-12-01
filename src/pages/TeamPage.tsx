import { useEffect, useMemo, useState } from 'react';
import { Check, Clipboard, Loader2, MailPlus, ShieldCheck, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useOrganization } from '../hooks/useOrganization';
import {
    createInvitation,
    listMemberships,
    type InvitationReceipt,
} from '../services/enterpriseApi';
import type { OrganizationMembership, OrganizationRole } from '../types/enterprise';

const INVITABLE_ROLES: Array<Exclude<OrganizationRole, 'org_owner'>> = [
    'org_admin',
    'location_manager',
    'cashier',
    'server',
    'kitchen',
    'analyst',
];

function invitationUrl(receipt: InvitationReceipt) {
    const fragment = new URLSearchParams({
        orgId: receipt.invitation.orgId,
        invitationId: receipt.invitationId,
        token: receipt.token,
    });
    return `${window.location.origin}/invite#${fragment.toString()}`;
}

export default function TeamPage() {
    const { t } = useTranslation();
    const {
        activeOrganization,
        activeLocation,
        organizations,
        role: actorRole,
    } = useOrganization();
    const [memberships, setMemberships] = useState<OrganizationMembership[]>([]);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');
    const [receipt, setReceipt] = useState<InvitationReceipt | null>(null);
    const [copied, setCopied] = useState(false);
    const [email, setEmail] = useState('');
    const [role, setRole] = useState<Exclude<OrganizationRole, 'org_owner'>>(
        actorRole === 'org_admin' ? 'location_manager' : 'org_admin'
    );
    const [selectedLocations, setSelectedLocations] = useState<string[]>(
        activeLocation ? [activeLocation.id] : []
    );
    const locations = useMemo(
        () => organizations.find(
            (entry) => entry.organization.id === activeOrganization?.id
        )?.locations || [],
        [activeOrganization?.id, organizations]
    );

    useEffect(() => {
        let active = true;
        if (!activeOrganization) {
            setLoading(false);
            return;
        }
        setLoading(true);
        setError('');
        void listMemberships(activeOrganization.id)
            .then((next) => {
                if (active) setMemberships(next);
            })
            .catch((loadError) => {
                if (active) {
                    setError(
                        loadError instanceof Error
                            ? loadError.message
                            : t('team.load_error', 'Team members could not be loaded.')
                    );
                }
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [activeOrganization, t]);

    const submitInvitation = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!activeOrganization) return;
        const locationIds = role === 'org_admin' ? ['*'] : selectedLocations;
        if (locationIds.length === 0) {
            setError(t('team.location_required', 'Select at least one location for this role.'));
            return;
        }
        setSubmitting(true);
        setError('');
        setReceipt(null);
        try {
            const nextReceipt = await createInvitation(activeOrganization.id, {
                email: email.trim().toLowerCase(),
                role,
                locationIds,
                expiresInHours: 72,
            });
            setReceipt(nextReceipt);
            setEmail('');
        } catch (inviteError) {
            setError(
                inviteError instanceof Error
                    ? inviteError.message
                    : t('team.invite_error', 'The invitation could not be created.')
            );
        } finally {
            setSubmitting(false);
        }
    };

    const copyReceipt = async () => {
        if (!receipt) return;
        await navigator.clipboard.writeText(invitationUrl(receipt));
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
    };

    return (
        <div className="space-y-6">
            <header>
                <p className="text-sm font-semibold text-[color:var(--accent-color)]">
                    {activeOrganization?.name}
                </p>
                <h1 className="mt-1 text-2xl font-bold text-[color:var(--text-primary)] sm:text-3xl">
                    {t('team.title', 'Team and access')}
                </h1>
                <p className="mt-2 max-w-3xl text-[color:var(--text-secondary)]">
                    {t(
                        'team.subtitle',
                        'Invite staff with expiring, single-use links. Access is enforced by organization membership and selected locations.'
                    )}
                </p>
            </header>

            {error && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
                    {error}
                </div>
            )}

            <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(22rem,0.7fr)]">
                <section className="rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-5 sm:p-6">
                    <div className="mb-5 flex items-center justify-between gap-3">
                        <div>
                            <h2 className="flex items-center gap-2 text-lg font-bold text-[color:var(--text-primary)]">
                                <Users size={20} />
                                {t('team.members', 'Active members')}
                            </h2>
                            <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
                                {t('team.members_description', 'Server-managed roles; members cannot promote themselves.')}
                            </p>
                        </div>
                        <span className="rounded-full bg-[color:var(--accent-light)] px-3 py-1 text-sm font-bold text-[color:var(--accent-color)]">
                            {memberships.length}
                        </span>
                    </div>
                    {loading ? (
                        <div className="grid min-h-40 place-items-center" role="status">
                            <Loader2 className="animate-spin text-[color:var(--accent-color)]" />
                        </div>
                    ) : memberships.length === 0 ? (
                        <p className="rounded-xl bg-[color:var(--bg-secondary)] p-5 text-sm text-[color:var(--text-secondary)]">
                            {t('team.no_members', 'No active members were returned.')}
                        </p>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[34rem] border-collapse text-left">
                                <thead>
                                    <tr className="border-b border-[color:var(--border-color)] text-xs uppercase tracking-wide text-[color:var(--text-muted)]">
                                        <th className="px-3 py-3">{t('team.user', 'User')}</th>
                                        <th className="px-3 py-3">{t('team.role', 'Role')}</th>
                                        <th className="px-3 py-3">{t('team.locations', 'Locations')}</th>
                                        <th className="px-3 py-3">{t('team.status', 'Status')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {memberships.map((membership) => (
                                        <tr key={membership.userId} className="border-b border-[color:var(--border-color)] last:border-0">
                                            <td className="max-w-48 truncate px-3 py-4 font-mono text-xs text-[color:var(--text-secondary)]">
                                                {membership.userId}
                                            </td>
                                            <td className="px-3 py-4 text-sm font-semibold capitalize text-[color:var(--text-primary)]">
                                                {membership.role.replaceAll('_', ' ')}
                                            </td>
                                            <td className="px-3 py-4 text-sm text-[color:var(--text-secondary)]">
                                                {membership.locationIds.includes('*')
                                                    ? t('team.all_locations', 'All locations')
                                                    : membership.locationIds.length}
                                            </td>
                                            <td className="px-3 py-4">
                                                <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800">
                                                    {membership.status}
                                                </span>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </section>

                <section className="rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-5 sm:p-6">
                    <h2 className="flex items-center gap-2 text-lg font-bold text-[color:var(--text-primary)]">
                        <MailPlus size={20} />
                        {t('team.invite_title', 'Invite a staff member')}
                    </h2>
                    <p className="mt-2 text-sm text-[color:var(--text-secondary)]">
                        {t('team.invite_description', 'The link expires in 72 hours and can be used once by the invited email.')}
                    </p>
                    <form onSubmit={submitInvitation} className="mt-5 grid gap-4">
                        <label className="grid gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
                            {t('team.email', 'Email')}
                            <input
                                required
                                type="email"
                                autoComplete="email"
                                maxLength={160}
                                value={email}
                                onChange={(event) => setEmail(event.target.value)}
                                className="min-h-11 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] px-4"
                            />
                        </label>
                        <label className="grid gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
                            {t('team.role', 'Role')}
                            <select
                                value={role}
                                onChange={(event) => {
                                    const nextRole = event.target.value as Exclude<OrganizationRole, 'org_owner'>;
                                    setRole(nextRole);
                                    if (nextRole !== 'org_admin' && selectedLocations.length === 0 && activeLocation) {
                                        setSelectedLocations([activeLocation.id]);
                                    }
                                }}
                                className="min-h-11 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] px-4 capitalize"
                            >
                                {INVITABLE_ROLES
                                    .filter((item) => actorRole === 'org_owner' || item !== 'org_admin')
                                    .map((item) => (
                                        <option key={item} value={item}>
                                            {item.replaceAll('_', ' ')}
                                        </option>
                                    ))}
                            </select>
                        </label>
                        {role !== 'org_admin' && (
                            <fieldset className="grid gap-2">
                                <legend className="text-sm font-semibold text-[color:var(--text-primary)]">
                                    {t('team.locations', 'Locations')}
                                </legend>
                                <div className="grid max-h-44 gap-2 overflow-y-auto rounded-xl border border-[color:var(--border-color)] p-3">
                                    {locations.map((location) => (
                                        <label key={location.id} className="flex min-h-11 items-center gap-3 rounded-lg px-2 text-sm text-[color:var(--text-primary)] hover:bg-[color:var(--bg-hover)]">
                                            <input
                                                type="checkbox"
                                                checked={selectedLocations.includes(location.id)}
                                                onChange={(event) => setSelectedLocations((current) =>
                                                    event.target.checked
                                                        ? [...new Set([...current, location.id])]
                                                        : current.filter((id) => id !== location.id)
                                                )}
                                            />
                                            {location.name}
                                        </label>
                                    ))}
                                </div>
                            </fieldset>
                        )}
                        <button
                            type="submit"
                            disabled={submitting}
                            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[color:var(--accent-color)] px-5 font-bold text-white disabled:opacity-60"
                        >
                            {submitting ? <Loader2 className="animate-spin" size={18} /> : <ShieldCheck size={18} />}
                            {t('team.create_invitation', 'Create invitation')}
                        </button>
                    </form>

                    {receipt && (
                        <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
                            <p className="font-bold">
                                {t('team.invitation_ready', 'Single-use invitation ready')}
                            </p>
                            <p className="mt-1 break-all text-xs">{invitationUrl(receipt)}</p>
                            <button
                                type="button"
                                onClick={() => void copyReceipt()}
                                className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg bg-emerald-800 px-4 text-sm font-bold text-white"
                            >
                                {copied ? <Check size={17} /> : <Clipboard size={17} />}
                                {copied
                                    ? t('team.copied', 'Copied')
                                    : t('team.copy_link', 'Copy secure link')}
                            </button>
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
}
