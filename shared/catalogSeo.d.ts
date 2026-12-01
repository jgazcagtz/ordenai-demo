interface CatalogInput {
  businessType?: string; locale: string; currency: string; taxMode?: string;
  businessHours?: Record<string, { start: string; end: string }[]>;
  location: { name: string; description?: string; address?: string; phone?: string; logoUrl?: string };
  items: Array<{ id: string; name: string; priceMinor: number; available?: boolean; description?: string; imageUrl?: string; sku?: string; barcode?: string; brand?: string; packLabel?: string; saleUnit?: string; stockAvailability?: string }>;
}
export function buildCatalogMetadata(catalog: CatalogInput, canonical: string): { title: string; description: string; canonical: string; language: string; direction: string; label: string; jsRequired: string; previous: string; next: string; priceBeforeTax: string; image: string };
export function buildCatalogStructuredData(catalog: CatalogInput, canonical: string): Record<string, unknown>;
export function catalogOpeningHours(catalog: CatalogInput): Array<{ day: string; label: string; opens: string; closes: string }>;
