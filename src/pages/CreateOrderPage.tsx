import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import { useAuth } from '../hooks/useAuth';
import { fetchPublicCatalog } from '../services/publicOrdering';
import type { PublicCatalog } from '../types/enterprise';
import CanonicalStorefront from '../components/commerce/CanonicalStorefront';

function CounterWorkspace() {
    const { t } = useTranslation();
    const { orgId, locationId, activeLocation } = useRestaurantScope();
    const [catalog, setCatalog] = useState<PublicCatalog | null>(null);
    const [error, setError] = useState(false);
    const [refresh, setRefresh] = useState(0);
    useEffect(() => {
        let cancelled = false;
        if (!activeLocation?.slug) return;
        void fetchPublicCatalog(activeLocation.slug).then(result => {
            if (cancelled) return;
            if (result.orgId !== orgId || result.locationId !== locationId) throw new Error('scope_mismatch');
            setCatalog(result); setError(false);
        }).catch(() => { if (!cancelled) setError(true); });
        return () => { cancelled = true; };
    }, [orgId, locationId, activeLocation?.slug, refresh]);
    return <>{error && <p role="alert" className="p-4">{t('commerce.published_required', 'Publish this location catalog before recording counter sales.')} <button className="min-h-11 p-3" onClick={() => setRefresh(value => value + 1)}>{t('commerce.refresh', 'Refresh catalog')}</button></p>}{!catalog && !error && <p role="status">{t('commerce.loading', 'Loading…')}</p>}{catalog && <CanonicalStorefront catalog={catalog} counter onRefresh={() => setRefresh(value => value + 1)}/>}</>;
}
export default function CreateOrderPage() {
    const { orgId, locationId } = useRestaurantScope();
    const { user } = useAuth();
    return <CounterWorkspace key={user?.uid + ':' + orgId + ':' + locationId}/>;
}
