import type { BusinessRoute } from './businessRoutes.js';
export interface BusinessPageContent extends BusinessRoute {
  heading: string; intro: string;
  sections: Array<{ heading: string; body: string; bullets: string[] }>;
  faqs: Array<[string, string]>;
}
export const BUSINESS_PAGES: BusinessPageContent[];
export function getBusinessPage(path: string): BusinessPageContent | undefined;
