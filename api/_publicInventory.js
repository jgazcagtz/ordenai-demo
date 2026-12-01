import { directStockDocumentId } from './_commercePrimitives.js';
import { availableDirectQuantityScaled } from './_inventoryLots.js';

function hasSaleableStock(stock) {
    try { return availableDirectQuantityScaled(stock) > 0; }
    catch { return false; }
}

/** Read-only availability projection shared by HTML and JSON; no stock counts or costs leak. */
export async function annotatePublicInventory(catalog, { db }) {
    const items = await Promise.all(catalog.items.map(async item => {
        if (item.inventoryMode !== 'direct') return item;
        const stock = (await db.collection('inventoryStocks').doc(directStockDocumentId(catalog.orgId, catalog.locationId, item.id)).get()).data();
        const inStock = stock?.entityType === 'product' && stock?.quantityScale === item.quantityScale && stock?.orgId === catalog.orgId && stock?.locationId === catalog.locationId && stock?.productId === item.id &&
            stock?.currency === catalog.currency && stock?.saleUnit === item.saleUnit && hasSaleableStock(stock);
        return { ...item, merchantAvailable: item.available, available: item.available && inStock, stockAvailability: inStock ? 'in_stock' : 'out_of_stock' };
    }));
    return { ...catalog, items };
}
