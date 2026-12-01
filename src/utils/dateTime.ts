function asValidDate(value: Date | string | number): Date {
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) {
        throw new RangeError('Date value is invalid');
    }
    return date;
}

function dateKeyAsUtcDate(dateKey: string): Date {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
    if (!match) {
        throw new RangeError('Date key must use YYYY-MM-DD');
    }
    const date = new Date(Date.UTC(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
        12
    ));
    if (
        date.getUTCFullYear() !== Number(match[1]) ||
        date.getUTCMonth() !== Number(match[2]) - 1 ||
        date.getUTCDate() !== Number(match[3])
    ) {
        throw new RangeError('Date key is invalid');
    }
    return date;
}

export function dateKeyInTimeZone(
    value: Date | string | number,
    timeZone: string
): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(asValidDate(value));
    const values = Object.fromEntries(
        parts.map((part) => [part.type, part.value])
    );
    return `${values.year}-${values.month}-${values.day}`;
}

export function shiftDateKey(dateKey: string, days: number): string {
    if (!Number.isSafeInteger(days)) {
        throw new TypeError('Day offset must be an integer');
    }
    const date = dateKeyAsUtcDate(dateKey);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

export function formatDateTimeInTimeZone(
    value: Date | string | number,
    timeZone: string,
    locale = 'en'
): string {
    return new Intl.DateTimeFormat(locale || 'en', {
        timeZone,
        dateStyle: 'medium',
        timeStyle: 'short',
    }).format(asValidDate(value));
}

export function formatDateKeyWeekday(
    dateKey: string,
    locale = 'en'
): string {
    return new Intl.DateTimeFormat(locale || 'en', {
        timeZone: 'UTC',
        weekday: 'short',
    }).format(dateKeyAsUtcDate(dateKey));
}

export function calendarDaysBetween(
    earlier: Date | string | number,
    later: Date | string | number,
    timeZone: string
): number {
    const earlierDate = dateKeyAsUtcDate(
        dateKeyInTimeZone(earlier, timeZone)
    );
    const laterDate = dateKeyAsUtcDate(
        dateKeyInTimeZone(later, timeZone)
    );
    return Math.trunc(
        (laterDate.getTime() - earlierDate.getTime()) / 86_400_000
    );
}
