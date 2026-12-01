import { useCallback, useEffect, useState } from 'react';
import {
    Building2,
    History,
    LogOut,
    RefreshCw,
    Search,
    ShieldAlert,
    ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import {
    changePlatformOrganizationStatus,
    searchPlatformOrganizations,
    type PlatformAuditEvent,
    type PlatformOrganization,
} from '../services/platformAdminApi';

export default function SuperAdminDashboard() {
    const { signOut } = useAuth();
    const [query, setQuery] = useState('');
    const [organizations, setOrganizations] = useState<PlatformOrganization[]>([]);
    const [selected, setSelected] = useState<PlatformOrganization | null>(null);
    const [history, setHistory] = useState<PlatformAuditEvent[]>([]);
    const [reason, setReason] = useState('');
    const [loading, setLoading] = useState(true);
    const [mutating, setMutating] = useState(false);
    const [error, setError] = useState('');

    const load = useCallback(async (selectedOrgId = selected?.id || '') => {
        setLoading(true);
        setError('');
        try {
            const result = await searchPlatformOrganizations(query, selectedOrgId);
            setOrganizations(result.organizations);
            setHistory(result.auditHistory);
            if (selectedOrgId) {
                setSelected(
                    result.organizations.find((organization) =>
                        organization.id === selectedOrgId
                    ) || null
                );
            }
        } catch (loadError) {
            setError(loadError instanceof Error ? loadError.message : 'Support data could not be loaded');
        } finally {
            setLoading(false);
        }
    }, [query, selected?.id]);

    useEffect(() => {
        void load('');
        // Initial support-console load only. Search remains explicit to avoid
        // issuing a privileged request on every keystroke.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const selectOrganization = async (organization: PlatformOrganization) => {
        setSelected(organization);
        setReason(organization.statusReason || '');
        await load(organization.id);
    };

    const changeStatus = async (status: 'active' | 'suspended') => {
        if (!selected) return;
        if (status === 'suspended' && !reason.trim()) {
            setError('A suspension reason is required.');
            return;
        }
        setMutating(true);
        setError('');
        try {
            await changePlatformOrganizationStatus(
                selected.id,
                status,
                status === 'suspended' ? reason.trim() : ''
            );
            await load(selected.id);
        } catch (statusError) {
            setError(statusError instanceof Error ? statusError.message : 'Status could not be changed');
        } finally {
            setMutating(false);
        }
    };

    return (
        <main id="main-content" className="min-h-screen bg-slate-50 p-4 text-slate-950 dark:bg-slate-950 dark:text-slate-50 sm:p-6 lg:p-10">
            <div className="mx-auto max-w-7xl space-y-6">
                <header className="flex flex-col gap-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center sm:justify-between sm:p-7">
                    <div>
                        <p className="text-sm font-bold uppercase tracking-[0.14em] text-orange-600">Platform support</p>
                        <h1 className="mt-1 text-2xl font-black sm:text-3xl">Organization support console</h1>
                        <p className="mt-2 max-w-2xl text-sm text-slate-600 dark:text-slate-300">
                            Search and investigate workspaces. Suspension is reserved for security, abuse, or support incidents—never routine onboarding approval.
                        </p>
                    </div>
                    <button type="button" onClick={() => void signOut()} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 font-bold dark:border-slate-700">
                        <LogOut size={18} /> Sign out
                    </button>
                </header>

                {error && <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-4 font-semibold text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100">{error}</div>}

                <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.8fr)]">
                    <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6">
                        <form onSubmit={(event) => { event.preventDefault(); void load(''); }} className="flex flex-col gap-3 sm:flex-row">
                            <label className="relative min-w-0 flex-1">
                                <span className="sr-only">Organization name or ID</span>
                                <Search className="absolute left-4 top-3.5 text-slate-400" size={18} />
                                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Organization name or ID" className="min-h-11 w-full rounded-xl border border-slate-300 bg-transparent pl-11 pr-4 dark:border-slate-700" />
                            </label>
                            <button type="submit" disabled={loading} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-slate-950 px-5 font-bold text-white disabled:opacity-60 dark:bg-white dark:text-slate-950">
                                {loading ? <RefreshCw className="animate-spin" size={18} /> : <Search size={18} />} Search
                            </button>
                        </form>
                        <div className="mt-5 grid gap-3">
                            {organizations.map((organization) => (
                                <button key={organization.id} type="button" onClick={() => void selectOrganization(organization)} className={`min-h-16 rounded-2xl border p-4 text-left transition ${selected?.id === organization.id ? 'border-orange-500 bg-orange-50 dark:bg-orange-950/30' : 'border-slate-200 hover:border-orange-300 dark:border-slate-800'}`}>
                                    <span className="flex items-start justify-between gap-3">
                                        <span className="min-w-0">
                                            <span className="block truncate font-black">{organization.name || 'Unnamed organization'}</span>
                                            <span className="mt-1 block truncate text-xs text-slate-500 dark:text-slate-400">{organization.id}</span>
                                        </span>
                                        <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${organization.status === 'active' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>{organization.status}</span>
                                    </span>
                                </button>
                            ))}
                            {!loading && organizations.length === 0 && <p className="p-6 text-center text-slate-500">No organizations matched.</p>}
                        </div>
                    </div>

                    <aside className="space-y-6">
                        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6">
                            <div className="flex items-center gap-3"><Building2 className="text-orange-600" /><h2 className="text-xl font-black">Selected organization</h2></div>
                            {selected ? (
                                <div className="mt-5 space-y-4">
                                    <div><p className="font-black">{selected.name}</p><p className="break-all text-xs text-slate-500">{selected.id}</p></div>
                                    <label className="grid gap-2 text-sm font-bold">Suspension reason<textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={4} className="rounded-xl border border-slate-300 bg-transparent p-3 font-normal dark:border-slate-700" /></label>
                                    <div className="grid gap-3 sm:grid-cols-2">
                                        <button type="button" disabled={mutating || selected.status === 'suspended'} onClick={() => void changeStatus('suspended')} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-red-700 px-4 font-bold text-white disabled:opacity-40"><ShieldAlert size={18} /> Suspend</button>
                                        <button type="button" disabled={mutating || selected.status === 'active'} onClick={() => void changeStatus('active')} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 font-bold text-white disabled:opacity-40"><ShieldCheck size={18} /> Reactivate</button>
                                    </div>
                                </div>
                            ) : <p className="mt-5 text-sm text-slate-500">Choose an organization to view support controls.</p>}
                        </section>

                        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6">
                            <div className="flex items-center gap-3"><History className="text-orange-600" /><h2 className="text-xl font-black">Audit history</h2></div>
                            <ol className="mt-5 space-y-3">
                                {history.map((event) => <li key={event.id} className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800"><p className="font-bold">{event.type}</p><p className="mt-1 text-xs text-slate-500">{event.fromStatus && event.toStatus ? `${event.fromStatus} → ${event.toStatus}` : 'Recorded event'} · {event.createdAt ? new Date(event.createdAt).toLocaleString() : 'Pending timestamp'}</p>{event.reason && <p className="mt-2 text-xs">{event.reason}</p>}</li>)}
                                {selected && !loading && history.length === 0 && <li className="text-sm text-slate-500">No audit events found.</li>}
                            </ol>
                        </section>
                    </aside>
                </section>
            </div>
        </main>
    );
}
