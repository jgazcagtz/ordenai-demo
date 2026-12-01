import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useOrganization } from '../hooks/useOrganization';
import { normalizeBusinessProfile, type BusinessCapabilities } from '../../shared/businessProfiles.js';

export default function BusinessCapabilityGuard({ capability, children }: { capability: keyof BusinessCapabilities; children: ReactNode }) {
    const { t } = useTranslation();
    const { activeLocation, activeOrganization } = useOrganization();
    const { capabilities } = normalizeBusinessProfile(activeLocation, activeOrganization);
    if (capabilities[capability]) return children;
    return <section className="dashboard-card" role="status">
        <p>{t('business.unavailable', 'This feature is not available for this business type.')}</p>
        <Link to="/owner" className="inline-flex min-h-11 items-center font-semibold underline">{t('dashboard.nav_dashboard', 'Dashboard')}</Link>
    </section>;
}
