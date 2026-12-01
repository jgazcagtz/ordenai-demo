import { getErrorMessage } from './errors';

export interface ParsedMenuItem {
    name: string;
    price: number;
    description?: string;
    category?: string;
}

export interface ParseResult {
    items: ParsedMenuItem[];
    errors: string[];
}

/**
 * Parse CSV file content
 */
export const parseCSV = (content: string): ParseResult => {
    const errors: string[] = [];
    const items: ParsedMenuItem[] = [];

    try {
        const lines = content.split('\n').filter(line => line.trim());

        if (lines.length < 2) {
            errors.push('CSV file must have at least a header row and one data row');
            return { items, errors };
        }

        // Parse header
        const headers = lines[0].split(',').map(h => h.trim().toLowerCase());

        // Find column indices
        const nameIndex = headers.findIndex(h => h.includes('name') || h.includes('item') || h.includes('product'));
        const priceIndex = headers.findIndex(h => h.includes('price') || h.includes('cost'));
        const descIndex = headers.findIndex(h => h.includes('desc') || h.includes('detail'));
        const categoryIndex = headers.findIndex(h => h.includes('category') || h.includes('type'));

        if (nameIndex === -1) {
            errors.push('Could not find "name" column in CSV');
            return { items, errors };
        }

        if (priceIndex === -1) {
            errors.push('Could not find "price" column in CSV');
            return { items, errors };
        }

        // Parse data rows
        for (let i = 1; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line) continue;

            const values = line.split(',').map(v => v.trim());

            const name = values[nameIndex];
            const priceStr = values[priceIndex]?.replace(/[^0-9.]/g, ''); // Remove currency symbols
            const price = parseFloat(priceStr);

            if (!name) {
                errors.push(`Row ${i + 1}: Missing name`);
                continue;
            }

            if (isNaN(price)) {
                errors.push(`Row ${i + 1}: Invalid price "${values[priceIndex]}"`);
                continue;
            }

            const item: ParsedMenuItem = {
                name,
                price,
            };

            if (descIndex !== -1 && values[descIndex]) {
                item.description = values[descIndex];
            }

            if (categoryIndex !== -1 && values[categoryIndex]) {
                item.category = values[categoryIndex];
            }

            items.push(item);
        }

    } catch (error: unknown) {
        errors.push(`CSV parsing error: ${getErrorMessage(error)}`);
    }

    return { items, errors };
};

/**
 * Main file parser - detects file type and parses accordingly
 */
export const parseFile = async (file: File): Promise<ParseResult> => {
    const extension = file.name.split('.').pop()?.toLowerCase();

    if (extension === 'csv') {
        const content = await file.text();
        return parseCSV(content);
    } else {
        return {
            items: [],
            errors: [`Unsupported file type: ${extension}. Please upload a CSV file.`]
        };
    }
};
