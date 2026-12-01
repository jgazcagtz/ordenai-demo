export type BusinessType = 'restaurant' | 'retail_packaged' | 'retail_weighted' | 'florist' | 'services';
export interface BusinessCapabilities {
    orders: boolean;
    kitchen: boolean;
    tables: boolean;
    reservations: boolean;
    inventory: boolean;
    weightedProducts: boolean;
    retailPayments: boolean;
    pickup: boolean;
    delivery: boolean;
    serviceRequests: boolean;
}
export interface BusinessProfileInput {
    businessType?: BusinessType;
    capabilityOverrides?: Partial<BusinessCapabilities>;
    capabilities?: BusinessCapabilities;
}
export const BUSINESS_TYPES: readonly BusinessType[];
export class BusinessProfileError extends Error { statusCode: number; code: string; constructor(message: string, statusCode?: number, code?: string); }
export function normalizeBusinessProfile(input?: BusinessProfileInput | BusinessType | null, fallback?: BusinessProfileInput | BusinessType | null): { businessType: BusinessType; capabilities: BusinessCapabilities };
export function assertLocationCapability(location: BusinessProfileInput, capability: keyof BusinessCapabilities, organization?: BusinessProfileInput): { businessType: BusinessType; capabilities: BusinessCapabilities };
