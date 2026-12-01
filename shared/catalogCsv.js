/** RFC 4180 records, including quoted commas, escaped quotes and newlines. */
export function parseCatalogCsv(content) {
    if (typeof content !== 'string' || content.length > 5 * 1024 * 1024) throw new Error('csv_too_large');
    const text = content.replace(/^\uFEFF/, '');
    const delimiter = text.split(/\r?\n/, 1)[0].split(';').length > text.split(/\r?\n/, 1)[0].split(',').length ? ';' : ',';
    const records = []; let record = [], value = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (char === '"') {
            if (quoted && text[i + 1] === '"') { value += '"'; i++; }
            else if (quoted || !value.trim()) quoted = !quoted;
            else throw new Error('csv_invalid_quote');
        } else if (!quoted && (char === delimiter || char === '\n' || char === '\r')) {
            record.push(value.trim()); value = '';
            if (char !== delimiter) { if (record.some(Boolean)) records.push(record); record = []; if (char === '\r' && text[i + 1] === '\n') i++; }
        } else value += char;
    }
    if (quoted) throw new Error('csv_unclosed_quote');
    record.push(value.trim()); if (record.some(Boolean)) records.push(record);
    if (records.length < 2 || records.length > 5001) throw new Error('csv_row_limit');
    const columns = records.shift().map(value => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[ _-]/g, ''));
    const names = { name: ['name', 'nombre', 'product', 'producto'], price: ['price', 'precio'], description: ['description', 'descripcion'], category: ['category', 'categoria'], sku: ['sku'], barcode: ['barcode', 'codigodebarras'], brand: ['brand', 'marca'], packLabel: ['packlabel', 'pack', 'presentacion'], saleUnit: ['saleunit', 'unidad'], inventoryMode: ['inventorymode', 'stockmode'], currency: ['currency', 'moneda'] };
    const positions = Object.fromEntries(Object.entries(names).map(([key, aliases]) => [key, columns.findIndex(column => aliases.includes(column))]));
    if (positions.name < 0 || positions.price < 0) throw new Error('csv_required_columns');
    const errors = [], items = []; const identities = new Set();
    records.forEach((row, index) => {
        const item = Object.fromEntries(Object.entries(positions).filter(([, position]) => position >= 0).map(([key, position]) => [key, row[position] || '']));
        const price = Number(item.price);
        if (!item.name || !item.price || !Number.isFinite(price) || price < 0) { errors.push(`Row ${index + 2}: csv_invalid_name_or_price`); return; }
        const identity = item.sku || item.barcode;
        if (identity && identities.has(identity.toLowerCase())) { errors.push(`Row ${index + 2}: csv_duplicate_identity (${identity})`); return; }
        if (identity) identities.add(identity.toLowerCase());
        if (item.saleUnit && !['each', 'kg', 'g', 'l', 'ml'].includes(item.saleUnit)) { errors.push(`Row ${index + 2}: csv_invalid_unit`); return; }
        if (item.inventoryMode && !['direct', 'recipe', 'untracked'].includes(item.inventoryMode)) { errors.push(`Row ${index + 2}: csv_invalid_inventory_mode`); return; }
        items.push(item);
    });
    return { items, errors };
}
