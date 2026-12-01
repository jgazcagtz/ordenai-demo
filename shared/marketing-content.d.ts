export interface MarketingContent {
  code: string; path: string; dir: string; ogLocale: string; title: string; description: string;
  eyebrow: string; heading: string; intro: string; featureHeading: string; features: string[]; primaryCta: string; secondaryCta: string;
}
export const PUBLIC_ORIGIN: string;
export const MARKETING_CONTENT: MarketingContent[];
export function getMarketingContent(code: string): MarketingContent;
