import { useCallback, useEffect, useState } from 'react';
import { useParams, useLocation, Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { fetchPublicCatalog } from '../services/publicOrdering';
import type { PublicCatalog } from '../types/enterprise';
import type { ChatbotConfig } from '../types';
import { normalizeLocaleCode } from '../utils/localeRouting';
import CanonicalStorefront from '../components/commerce/CanonicalStorefront';
import ServiceInquiry from '../components/commerce/ServiceInquiry';
import { buildCatalogMetadata, buildCatalogStructuredData } from '../../shared/catalogSeo.js';
import { PUBLIC_ORIGIN } from '../utils/seo';

export function publicCatalogConfig(catalog: PublicCatalog, welcome: string): ChatbotConfig {
    const fulfillmentMethods = new Set(catalog.fulfillmentMethods);
    const catalogLanguage = normalizeLocaleCode(catalog.locale);
    return {
        id: catalog.locationId, restaurantId: catalog.locationId, name: catalog.location.name,
        restaurantName: catalog.location.name, restaurantAddress: catalog.location.address,
        restaurantPhone: catalog.location.phone, whatsappEnabled: false, whatsappNumber: '',
        paymentMethods: { cash: true, paypal: { enabled: false, link: '' }, mercadoPago: { enabled: false, link: '' } },
        orderTypes: { dineIn: fulfillmentMethods.has('dine_in'), delivery: fulfillmentMethods.has('delivery'), pickup: fulfillmentMethods.has('pickup') },
        welcomeMessage: welcome, primaryColor: catalog.location.primaryColor, logoUrl: catalog.location.logoUrl,
        defaultLanguage: catalogLanguage, supportedLanguages: [catalogLanguage], autoDetectLanguage: false,
        currencyCode: catalog.currency, isActive: catalog.published, publicSlug: catalog.slug,
        createdAt: new Date(), updatedAt: new Date(),
    };
}

export default function PublicMenu() {
    const { id } = useParams<{ id: string }>();
    const location = useLocation();
    const requestedPage = Number(new URLSearchParams(location.search).get('page') || 1);
    const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
    const { t, i18n } = useTranslation();
    const [catalog, setCatalog] = useState<PublicCatalog | null>(null);
    const [loadError, setError] = useState(false);
    const missingIdError = !id;
    const error = missingIdError || loadError;
    const [refresh, setRefresh] = useState(0);
    const reload = useCallback(() => setRefresh(value => value + 1), []);
    useEffect(() => {
        let cancelled = false;
        if (!id) return;
        queueMicrotask(() => { if (!cancelled) { setCatalog(current => current?.slug === id ? current : null); setError(false); } });
        void fetchPublicCatalog(id, { page }).then(async result => {
            if (cancelled) return;
            await i18n.changeLanguage(normalizeLocaleCode(result.locale));
            if (!cancelled) { setCatalog(result); setError(false); }
        }).catch(() => { if (!cancelled) { setCatalog(null); setError(true); } });
        return () => { cancelled = true; };
    }, [id, i18n, refresh, page]);
    useEffect(() => {
        const meta = (name: string, content: string, property = false) => {
            const attr = property ? 'property' : 'name';
            let element = document.querySelector<HTMLMetaElement>(`meta[${attr}="${name}"]`);
            if (!element) { element = document.createElement('meta'); element.setAttribute(attr, name); document.head.append(element); }
            element.content = content;
        };
        if (error && !catalog) { meta('robots', 'noindex,nofollow'); document.getElementById('ordenai-catalog-schema')?.remove(); return; }
        if (!catalog) return;
        const canonical = new URL(`/menu/${encodeURIComponent(catalog.slug)}${page > 1 ? `?page=${page}` : ''}`, PUBLIC_ORIGIN).href;
        const details = buildCatalogMetadata(catalog, canonical);
        document.title = details.title;
        meta('description', details.description); meta('robots', catalog.published ? 'index,follow' : 'noindex,nofollow');
        meta('og:title', details.title, true); meta('og:description', details.description, true); meta('og:url', canonical, true); meta('og:image', details.image || '', true);
        meta('twitter:card', 'summary_large_image'); meta('twitter:title', details.title); meta('twitter:description', details.description); meta('twitter:image', details.image || '');
        let link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
        if (!link) { link = document.createElement('link'); link.rel = 'canonical'; document.head.append(link); }
        link.href = canonical;
        document.getElementById('ordenai-catalog-schema')?.remove();
        const schema = document.createElement('script'); schema.id = 'ordenai-catalog-schema'; schema.type = 'application/ld+json';
        schema.textContent = JSON.stringify(buildCatalogStructuredData(catalog, canonical)); document.head.append(schema);
    }, [catalog, page, error]);
    return <main id="main-content" tabIndex={-1} className="min-h-dvh bg-[color:var(--bg-primary)] focus:outline-none">
        {error && <div role="alert" className="p-6 text-center"><h1>{t('commerce.catalog_error', 'The catalog could not be loaded.')}</h1><button className="min-h-11 p-3" onClick={reload}>{t('commerce.refresh', 'Refresh catalog')}</button></div>}
        {!catalog && !error && <p role="status" className="p-6">{t('commerce.loading', 'Loading…')}</p>}
        {catalog && (catalog.businessType === 'services' ? <ServiceInquiry catalog={catalog}/> : <CanonicalStorefront key={catalog.orgId + ':' + catalog.locationId} catalog={catalog} onRefresh={reload} config={publicCatalogConfig(catalog, t('commerce.welcome', { name: catalog.location.name, defaultValue: 'Welcome to {{name}}. How can we help?' }))}/>)}
        {catalog && <nav className="mx-auto flex max-w-7xl justify-between gap-4 p-5" aria-label={t('commerce.catalog_pages', 'Catalog pages')}>{page > 1 && <Link className="min-h-11 p-3 underline" to={`?page=${page-1}`}>{t('commerce.previous', 'Previous')}</Link>}{catalog.pagination?.nextCursor && <Link className="min-h-11 p-3 underline" to={`?page=${page+1}`}>{t('commerce.next', 'Next')}</Link>}</nav>}
    </main>;
}
