export interface CsvCatalogItem { name: string; price: string; description?: string; category?: string; sku?: string; barcode?: string; brand?: string; packLabel?: string; saleUnit?: 'each' | 'kg' | 'g' | 'l' | 'ml'; inventoryMode?: 'direct' | 'recipe' | 'untracked'; currency?: string }
export function parseCatalogCsv(content: string): { items: CsvCatalogItem[]; errors: string[] };
