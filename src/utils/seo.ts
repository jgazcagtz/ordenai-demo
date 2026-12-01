import type { OrderAgentLanguageCode } from './languages';
import { getMarketingPath } from './localeRouting';
import { MARKETING_CONTENT, PUBLIC_ORIGIN } from '../../shared/marketing-content.js';
export { PUBLIC_ORIGIN };
interface MarketingSeo { title: string; description: string; locale: string }
export const MARKETING_SEO = Object.fromEntries(MARKETING_CONTENT.map(content => [content.code, {
  title: content.title, description: content.description, locale: content.ogLocale,
}])) as Record<OrderAgentLanguageCode, MarketingSeo>;
export function getMarketingCanonical(language: OrderAgentLanguageCode): string {
  return `${PUBLIC_ORIGIN}${getMarketingPath(language)}`;
}
