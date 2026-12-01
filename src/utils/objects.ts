export function omitUndefined<T extends Record<string, unknown>>(value: T): Record<string, unknown> {
    return Object.fromEntries(
        Object.entries(value).filter(([, entryValue]) => entryValue !== undefined)
    );
}
