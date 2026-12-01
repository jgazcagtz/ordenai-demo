import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { businessAlternates, getBusinessRoute } from '../../shared/businessRoutes.js';
import {
  getMarketingLocaleFromPath,
  MARKETING_LOCALES,
} from '../utils/localeRouting';
import {
  getMarketingCanonical,
  MARKETING_SEO,
  PUBLIC_ORIGIN,
} from '../utils/seo';

const PRIVATE_ROUTE_PREFIXES = [
  '/login',
  '/signup',
  '/forgot-password',
  '/build-agent',
  '/build-chatbot',
  '/owner',
  '/super-admin',
  '/invite',
];

const PUBLIC_PAGE_META: Record<string, { title: string; description: string }> = {
  '/privacy': {
    title: 'Privacy | OrdenAI',
    description: 'How OrdenAI handles account, restaurant and customer information.',
  },
  '/terms': {
    title: 'Terms of Service | OrdenAI',
    description: 'Terms for using the OrdenAI restaurant ordering platform.',
  },
  '/accessibility': {
    title: 'Accessibility | OrdenAI',
    description: 'OrdenAI accessibility commitments and support channels.',
  },
  '/security': {
    title: 'Security | OrdenAI',
    description: 'An overview of OrdenAI security practices and responsible reporting.',
  },
  '/status': {
    title: 'Service Status | OrdenAI',
    description: 'OrdenAI service notices and incident communication information.',
  },
};

function upsertMeta(
  attribute: 'name' | 'property',
  key: string,
  content: string
) {
  let element = document.head.querySelector<HTMLMetaElement>(
    `meta[${attribute}="${key}"]`
  );
  if (!element) {
    element = document.createElement('meta');
    element.setAttribute(attribute, key);
    document.head.appendChild(element);
  }
  element.content = content;
}

function upsertCanonical(href: string) {
  let canonical =
    document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.rel = 'canonical';
    document.head.appendChild(canonical);
  }
  canonical.href = href;
}

function syncPageSchema(title: string, description: string, url: string, language?: string) {
  let script = document.getElementById('ordenai-localized-webpage') as HTMLScriptElement | null;
  if (!script) {
    script = document.createElement('script'); script.id = 'ordenai-localized-webpage'; script.type = 'application/ld+json'; document.head.appendChild(script);
  }
  script.textContent = JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebPage', '@id': `${url}#webpage`, url, name: title, description, ...(language ? { inLanguage: language } : {}), isPartOf: { '@id': `${PUBLIC_ORIGIN}/#website` } });
}

function syncAlternates(show: boolean) {
  document.head
    .querySelectorAll<HTMLLinkElement>('link[data-ordenai-hreflang]')
    .forEach((link) => link.remove());

  if (!show) return;

  for (const { language } of MARKETING_LOCALES) {
    const link = document.createElement('link');
    link.rel = 'alternate';
    link.hreflang = language;
    link.href = getMarketingCanonical(language);
    link.dataset.ordenaiHreflang = 'true';
    document.head.appendChild(link);
  }

  const defaultLink = document.createElement('link');
  defaultLink.rel = 'alternate';
  defaultLink.hreflang = 'x-default';
  defaultLink.href = `${PUBLIC_ORIGIN}/`;
  defaultLink.dataset.ordenaiHreflang = 'true';
  document.head.appendChild(defaultLink);
}

export default function RouteEffects() {
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });

    const firstFrame = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document.getElementById('main-content')?.focus({ preventScroll: true });
      });
    });

    return () => window.cancelAnimationFrame(firstFrame);
  }, [pathname]);

  useEffect(() => {
    const normalizedPath =
      pathname.length > 1 ? pathname.replace(/\/+$/, '').toLowerCase() : '/';
    const marketingLocale = getMarketingLocaleFromPath(normalizedPath);
    // Published catalog pages manage metadata once their own public data resolves.
    // Their SSR metadata must survive hydration and must never inherit private-page robots.
    if (normalizedPath.startsWith('/menu/')) {
      syncAlternates(false);
      document.getElementById('ordenai-localized-webpage')?.remove();
      document.getElementById('ordenai-software')?.remove();
      return;
    }
    const isPrivate = PRIVATE_ROUTE_PREFIXES.some(
      (prefix) =>
        normalizedPath === prefix || normalizedPath.startsWith(`${prefix}/`)
    );
    const businessPage = getBusinessRoute(normalizedPath);
    const publicMeta = businessPage || PUBLIC_PAGE_META[normalizedPath];
    const isKnownPublicPage = Boolean(marketingLocale || publicMeta);
    const isNotFound = !isPrivate && !isKnownPublicPage;

    upsertMeta(
      'name',
      'robots',
      isPrivate || isNotFound
        ? 'noindex, nofollow, noarchive'
        : 'index, follow, max-image-preview:large'
    );

    if (marketingLocale) {
      const seo = MARKETING_SEO[marketingLocale];
      const canonical = getMarketingCanonical(marketingLocale);
      document.title = seo.title;
      upsertMeta('name', 'description', seo.description);
      upsertMeta('property', 'og:title', seo.title);
      upsertMeta('property', 'og:description', seo.description);
      upsertMeta('property', 'og:url', canonical);
      upsertMeta('property', 'og:locale', seo.locale);
      upsertMeta('name', 'twitter:title', seo.title);
      upsertMeta('name', 'twitter:description', seo.description);
      upsertCanonical(canonical);
      syncPageSchema(seo.title, seo.description, canonical, marketingLocale);
      syncAlternates(true);
      return;
    }

    syncAlternates(false);
    if (businessPage) {
      for (const route of businessAlternates(businessPage.key)) {
        const link = document.createElement('link'); link.rel = 'alternate'; link.hreflang = route.language;
        link.href = `${PUBLIC_ORIGIN}${route.path}`; link.dataset.ordenaiHreflang = 'true'; document.head.appendChild(link);
      }
      const fallback = document.createElement('link'); fallback.rel = 'alternate'; fallback.hreflang = 'x-default';
      fallback.href = `${PUBLIC_ORIGIN}${businessAlternates(businessPage.key).find(route => route.language === 'es')?.path}`;
      fallback.dataset.ordenaiHreflang = 'true'; document.head.appendChild(fallback);
      upsertMeta('property', 'og:locale', businessPage.language === 'es' ? 'es_MX' : 'en_US');
    }
    const routeMeta = publicMeta ?? {
      title: isNotFound ? 'Page not found | OrdenAI' : 'OrdenAI',
      description: 'OrdenAI local business ordering workspace.',
    };
    const canonical = `${PUBLIC_ORIGIN}${normalizedPath}`;
    document.title = routeMeta.title;
    upsertMeta('name', 'description', routeMeta.description);
    upsertMeta('property', 'og:title', routeMeta.title);
    upsertMeta('property', 'og:description', routeMeta.description);
    upsertMeta('property', 'og:url', canonical);
    upsertMeta('name', 'twitter:title', routeMeta.title);
    upsertMeta('name', 'twitter:description', routeMeta.description);
    upsertCanonical(canonical);
    if (isPrivate || isNotFound || businessPage) document.getElementById('ordenai-localized-webpage')?.remove();
    else syncPageSchema(routeMeta.title, routeMeta.description, canonical, 'en');
  }, [pathname]);

  return null;
}
