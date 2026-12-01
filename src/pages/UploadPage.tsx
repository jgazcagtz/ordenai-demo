import { useTranslation } from 'react-i18next';
import { useRestaurantScope } from '../hooks/useRestaurantScope';
import CatalogImportPanel from '../components/commerce/CatalogImportPanel';
export default function UploadPage() {
    const { t } = useTranslation();
    const { orgId, locationId, activeOrganization, role } = useRestaurantScope();
    if (role !== 'org_owner' && role !== 'org_admin') return <p role="status">{t('catalog.base_read_only', 'Only organization owners and administrators can import base catalog items.')}</p>;
    return <CatalogImportPanel key={orgId + ':' + locationId} orgId={orgId} locationId={locationId} currency={activeOrganization?.defaultCurrency || 'MXN'}/>;
}
