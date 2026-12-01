import i18n, {
    type BackendModule,
    type ReadCallback,
    type ResourceKey,
} from 'i18next';
import { initReactI18next } from 'react-i18next';

import {
    DEFAULT_AGENT_LANGUAGES,
    getAgentLanguage,
    isSupportedAgentLanguage,
    type OrderAgentLanguageCode,
} from './utils/languages';
import {
    getMarketingLocaleFromPath,
    normalizeLocaleCode,
} from './utils/localeRouting';

type LocaleModule = { default: ResourceKey };
type LocaleLoader = () => Promise<LocaleModule>;

const localeLoaders: Record<OrderAgentLanguageCode, LocaleLoader> = {
    es: () => import('./locales/es.json'),
    en: () => import('./locales/en.json'),
    fr: () => import('./locales/fr.json'),
    'pt-BR': () => import('./locales/pt-BR.json'),
    de: () => import('./locales/de.json'),
    it: () => import('./locales/it.json'),
    ja: () => import('./locales/ja.json'),
    ar: () => import('./locales/ar.json'),
    nl: () => import('./locales/nl.json'),
    ko: () => import('./locales/ko.json'),
    zh: () => import('./locales/zh.json'),
};

const retailLocaleLoaders: Record<OrderAgentLanguageCode, LocaleLoader> = {
    es: () => import('./locales/retail/es.json'),
    en: () => import('./locales/retail/en.json'),
    fr: () => import('./locales/retail/fr.json'),
    'pt-BR': () => import('./locales/retail/pt-BR.json'),
    de: () => import('./locales/retail/de.json'),
    it: () => import('./locales/retail/it.json'),
    ja: () => import('./locales/retail/ja.json'),
    ar: () => import('./locales/retail/ar.json'),
    nl: () => import('./locales/retail/nl.json'),
    ko: () => import('./locales/retail/ko.json'),
    zh: () => import('./locales/retail/zh.json'),
};

const localePromises = new Map<
    OrderAgentLanguageCode,
    Promise<ResourceKey>
>();

function loadLocale(language: OrderAgentLanguageCode): Promise<ResourceKey> {
    const cached = localePromises.get(language);
    if (cached) return cached;

    const pending = Promise.all([localeLoaders[language](), retailLocaleLoaders[language]()])
        .then(([base, commerce]) => {
            const primary = base.default as Record<string, unknown>;
            const additions = commerce.default as Record<string, unknown>;
            return {
                ...primary,
                ...additions,
                business: {
                    ...(primary.business as Record<string, unknown>),
                    ...(additions.business as Record<string, unknown>),
                },
            } as ResourceKey;
        });
    localePromises.set(language, pending);
    return pending;
}

const dynamicLocaleBackend: BackendModule = {
    type: 'backend',
    init() {
        // Locale chunks are fully configured at build time.
    },
    read(language: string, _namespace: string, callback: ReadCallback) {
        void loadLocale(normalizeLocaleCode(language))
            .then((resource) => callback(null, resource))
            .catch(() => callback(new Error('Translation could not be loaded'), false));
    },
};

function readSavedLanguage(): OrderAgentLanguageCode | null {
    if (typeof window === 'undefined') return null;
    try {
        const saved = window.localStorage.getItem('i18nextLng');
        return saved && isSupportedAgentLanguage(saved) ? saved : null;
    } catch {
        return null;
    }
}

function getInitialLanguage(): OrderAgentLanguageCode {
    if (typeof window !== 'undefined') {
        const routeLanguage = getMarketingLocaleFromPath(window.location.pathname);
        if (routeLanguage) return routeLanguage;

        if (
            window.location.pathname.startsWith('/menu/') &&
            typeof document !== 'undefined'
        ) {
            const documentLanguage = document.documentElement.lang;
            if (isSupportedAgentLanguage(documentLanguage)) {
                return documentLanguage;
            }
        }
    }
    return readSavedLanguage() || 'es';
}

function updateDocumentLanguage(language: string) {
    if (typeof document === 'undefined') return;
    const normalized = getAgentLanguage(normalizeLocaleCode(language));
    document.documentElement.lang = normalized.code;
    document.documentElement.dir = normalized.dir;
}

let initializationPromise: Promise<typeof i18n> | null = null;

export function initializeI18n(): Promise<typeof i18n> {
    if (initializationPromise) return initializationPromise;

    initializationPromise = (async () => {
        let initialLanguage = getInitialLanguage();
        let initialResource: ResourceKey;

        try {
            initialResource = await loadLocale(initialLanguage);
        } catch {
            initialLanguage = 'es';
            initialResource = await loadLocale('es');
        }

        i18n.use(dynamicLocaleBackend).use(initReactI18next);
        await i18n.init({
            resources: {
                [initialLanguage]: { translation: initialResource },
            },
            lng: initialLanguage,
            fallbackLng: false,
            supportedLngs: DEFAULT_AGENT_LANGUAGES,
            nonExplicitSupportedLngs: false,
            load: 'currentOnly',
            partialBundledLanguages: true,
            initAsync: false,
            interpolation: {
                escapeValue: false,
            },
        });

        updateDocumentLanguage(i18n.resolvedLanguage || i18n.language);
        return i18n;
    })();

    return initializationPromise;
}

i18n.on('languageChanged', (language) => {
    const normalized = normalizeLocaleCode(language);
    if (typeof window !== 'undefined') {
        try {
            window.localStorage.setItem('i18nextLng', normalized);
        } catch {
            // Storage can be unavailable in strict privacy modes.
        }
    }
    updateDocumentLanguage(normalized);
});

export default i18n;
