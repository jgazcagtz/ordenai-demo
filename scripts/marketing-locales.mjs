export { PUBLIC_ORIGIN } from '../shared/marketing-content.js';
import { PUBLIC_ORIGIN, MARKETING_CONTENT } from '../shared/marketing-content.js';
export const MARKETING_LOCALES = MARKETING_CONTENT;
export const HREFLANG_LINKS = [
  ...MARKETING_LOCALES.map(({ code, path }) => ({ hreflang: code, href: `${PUBLIC_ORIGIN}${path}` })),
  { hreflang: 'x-default', href: `${PUBLIC_ORIGIN}/` },
];
export function canonicalForLocale(locale) { return `${PUBLIC_ORIGIN}${locale.path}`; }
export function outputPathForLocale(locale) { return locale.path === '/' ? 'index.html' : `${locale.path.slice(1)}/index.html`; }
