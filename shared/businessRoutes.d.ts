export interface BusinessRoute { key: string; language: 'es' | 'en'; path: string; label: string; title: string; description: string }
export const BUSINESS_ROUTES: BusinessRoute[];
export function getBusinessRoute(path: string): BusinessRoute | undefined;
export function businessAlternates(key: string): BusinessRoute[];
