import { formatMajorCurrency } from './currency';

export const ORDER_AGENT_LANGUAGES = [
    { code: 'es', label: 'Espanol', nativeLabel: 'Espanol', dir: 'ltr', speech: 'es-MX' },
    { code: 'en', label: 'English', nativeLabel: 'English', dir: 'ltr', speech: 'en-US' },
    { code: 'fr', label: 'French', nativeLabel: 'Francais', dir: 'ltr', speech: 'fr-FR' },
    { code: 'pt-BR', label: 'Portuguese (Brazil)', nativeLabel: 'Portugues (BR)', dir: 'ltr', speech: 'pt-BR' },
    { code: 'de', label: 'German', nativeLabel: 'Deutsch', dir: 'ltr', speech: 'de-DE' },
    { code: 'it', label: 'Italian', nativeLabel: 'Italiano', dir: 'ltr', speech: 'it-IT' },
    { code: 'ja', label: 'Japanese', nativeLabel: 'Japanese', dir: 'ltr', speech: 'ja-JP' },
    { code: 'ar', label: 'Arabic', nativeLabel: 'Arabic', dir: 'rtl', speech: 'ar' },
    { code: 'nl', label: 'Dutch', nativeLabel: 'Nederlands', dir: 'ltr', speech: 'nl-NL' },
    { code: 'ko', label: 'Korean', nativeLabel: 'Korean', dir: 'ltr', speech: 'ko-KR' },
    { code: 'zh', label: 'Chinese', nativeLabel: 'Chinese', dir: 'ltr', speech: 'zh-CN' },
] as const;

export type OrderAgentLanguageCode = typeof ORDER_AGENT_LANGUAGES[number]['code'];

export const DEFAULT_AGENT_LANGUAGES: OrderAgentLanguageCode[] = [
    'es',
    'en',
    'fr',
    'pt-BR',
    'de',
    'it',
    'ja',
    'ar',
    'nl',
    'ko',
    'zh',
];

export const isSupportedAgentLanguage = (value: string): value is OrderAgentLanguageCode =>
    ORDER_AGENT_LANGUAGES.some(language => language.code === value);

export const normalizeAgentLanguages = (
    languages?: string[],
    fallback: OrderAgentLanguageCode[] = DEFAULT_AGENT_LANGUAGES
): OrderAgentLanguageCode[] => {
    const normalized = (languages || [])
        .filter(isSupportedAgentLanguage)
        .filter((language, index, array) => array.indexOf(language) === index);

    return normalized.length > 0 ? normalized : fallback;
};

export const getAgentLanguage = (code?: string) =>
    ORDER_AGENT_LANGUAGES.find(language => language.code === code) || ORDER_AGENT_LANGUAGES[0];

export const pickBrowserAgentLanguage = (
    supportedLanguages: string[],
    fallback: string = 'es'
): OrderAgentLanguageCode => {
    const supported = normalizeAgentLanguages(supportedLanguages);
    const browserLanguages = typeof navigator === 'undefined'
        ? []
        : [navigator.language, ...(navigator.languages || [])].filter(Boolean);

    for (const browserLanguage of browserLanguages) {
        const exact = supported.find(language => language.toLowerCase() === browserLanguage.toLowerCase());
        if (exact) return exact;

        const base = browserLanguage.split('-')[0].toLowerCase();
        const baseMatch = supported.find(language => language.split('-')[0].toLowerCase() === base);
        if (baseMatch) return baseMatch;
    }

    return isSupportedAgentLanguage(fallback) && supported.includes(fallback) ? fallback : supported[0];
};

export const formatCurrency = (amount: number, currencyCode = 'MXN', language = 'es') =>
    formatMajorCurrency(
        Number.isFinite(amount) ? amount : 0,
        currencyCode || 'MXN',
        language
    );
