import { Building2, MapPin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useOrganization } from '../hooks/useOrganization';

export default function OrganizationSwitcher() {
    const { t } = useTranslation();
    const {
        organizations,
        activeOrganization,
        activeLocation,
        activeMembership,
        selectOrganization,
        selectLocation,
    } = useOrganization();
    const access = organizations.find(
        (entry) => entry.organization.id === activeOrganization?.id
    );

    return (
        <div className="grid gap-2 rounded-2xl border border-[color:var(--border-color)] bg-[color:var(--bg-secondary)] p-3">
            <label className="flex min-w-0 items-center gap-2 text-xs font-semibold text-[color:var(--text-muted)]">
                <Building2 size={15} className="shrink-0" aria-hidden="true" />
                <span className="sr-only">{t('workspace.organization', 'Organization')}</span>
                <select
                    value={activeOrganization?.id || ''}
                    onChange={(event) => selectOrganization(event.target.value)}
                    className="min-h-11 min-w-0 flex-1 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] px-3 text-sm font-semibold text-[color:var(--text-primary)]"
                    aria-label={t('workspace.organization', 'Organization')}
                >
                    {organizations.map(({ organization }) => (
                        <option key={organization.id} value={organization.id}>
                            {organization.name}
                        </option>
                    ))}
                </select>
            </label>
            <label className="flex min-w-0 items-center gap-2 text-xs font-semibold text-[color:var(--text-muted)]">
                <MapPin size={15} className="shrink-0" aria-hidden="true" />
                <span className="sr-only">{t('workspace.location', 'Location')}</span>
                <select
                    value={activeLocation?.id || ''}
                    onChange={(event) => selectLocation(event.target.value)}
                    className="min-h-11 min-w-0 flex-1 rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] px-3 text-sm font-semibold text-[color:var(--text-primary)]"
                    aria-label={t('workspace.location', 'Location')}
                >
                    {(access?.locations || []).map((location) => (
                        <option key={location.id} value={location.id}>
                            {location.name}
                        </option>
                    ))}
                </select>
            </label>
            <p className="truncate px-1 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--accent-color)]">
                {activeMembership?.role.replaceAll('_', ' ') || ''}
            </p>
        </div>
    );
}
