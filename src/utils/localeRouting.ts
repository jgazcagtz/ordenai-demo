import {
  DEFAULT_AGENT_LANGUAGES,
  isSupportedAgentLanguage,
  type OrderAgentLanguageCode,
} from './languages';

export const MARKETING_LOCALE_PATHS: Record<OrderAgentLanguageCode, string> = {
  es: '/',
  en: '/en',
  fr: '/fr',
  'pt-BR': '/pt-br',
  de: '/de',
  it: '/it',
  ja: '/ja',
  ar: '/ar',
  nl: '/nl',
  ko: '/ko',
  zh: '/zh',
};

export const MARKETING_LOCALES = DEFAULT_AGENT_LANGUAGES.map((language) => ({
  language,
  path: MARKETING_LOCALE_PATHS[language],
}));

const PATH_TO_LOCALE = new Map(
  MARKETING_LOCALES.map(({ language, path }) => [path, language] as const)
);

export function normalizeLocaleCode(value?: string): OrderAgentLanguageCode {
  if (!value) return 'es';
  if (isSupportedAgentLanguage(value)) return value;

  const normalized = value.toLowerCase();
  const exact = DEFAULT_AGENT_LANGUAGES.find(
    (language) => language.toLowerCase() === normalized
  );
  if (exact) return exact;

  const base = normalized.split('-')[0];
  return (
    DEFAULT_AGENT_LANGUAGES.find(
      (language) => language.toLowerCase().split('-')[0] === base
    ) ?? 'es'
  );
}

export function getMarketingLocaleFromPath(
  pathname: string
): OrderAgentLanguageCode | null {
  const normalizedPath =
    pathname.length > 1 ? pathname.replace(/\/+$/, '').toLowerCase() : '/';
  return PATH_TO_LOCALE.get(normalizedPath) ?? null;
}

export function getMarketingPath(language: string): string {
  return MARKETING_LOCALE_PATHS[normalizeLocaleCode(language)];
}
