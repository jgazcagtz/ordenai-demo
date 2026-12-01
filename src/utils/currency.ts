export const MAX_CURRENCY_FRACTION_DIGITS = 4;
const intlWithSupportedValues = Intl as typeof Intl & {
    supportedValuesOf?: (key: 'currency') => string[];
};
const SUPPORTED_CURRENCIES = typeof intlWithSupportedValues.supportedValuesOf === 'function'
    ? new Set(intlWithSupportedValues.supportedValuesOf('currency'))
    : null;

export function normalizeCurrencyCode(value: string): string {
    const currency = String(value || '').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
        throw new RangeError('Currency must be a three-letter ISO 4217 code');
    }
    if (SUPPORTED_CURRENCIES && !SUPPORTED_CURRENCIES.has(currency)) {
        throw new RangeError('Currency is not supported by this runtime');
    }
    try {
        new Intl.NumberFormat('en', {
            style: 'currency',
            currency,
        }).format(0);
    } catch {
        throw new RangeError('Currency is not supported by this runtime');
    }
    return currency;
}

export function currencyFractionDigits(value: string): number {
    const currency = normalizeCurrencyCode(value);
    const digits = new Intl.NumberFormat('en', {
        style: 'currency',
        currency,
    }).resolvedOptions().maximumFractionDigits;
    if (
        typeof digits !== 'number' ||
        !Number.isSafeInteger(digits) ||
        digits < 0 ||
        digits > MAX_CURRENCY_FRACTION_DIGITS
    ) {
        throw new RangeError('Currency minor-unit precision is not supported');
    }
    return digits;
}

export function currencyMinorScale(value: string): number {
    return 10 ** currencyFractionDigits(value);
}

function decimalParts(value: number | string) {
    const text = typeof value === 'number'
        ? String(value)
        : String(value ?? '').trim();
    const match = /^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text);
    if (!match || !Number.isFinite(Number(value))) {
        throw new TypeError('Money amount must be a finite decimal');
    }
    const exponent = Number(match[4] || 0);
    if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 100) {
        throw new RangeError('Money amount exponent is outside the supported range');
    }
    return {
        negative: match[1] === '-',
        digits: `${match[2]}${match[3] || ''}`,
        decimalPosition: match[2].length + exponent,
    };
}

export function majorToMinor(
    value: number | string,
    currency: string,
    maximum = Number.MAX_SAFE_INTEGER
): number {
    const fractionDigits = currencyFractionDigits(currency);
    const parts = decimalParts(value);
    const retainedLength = parts.decimalPosition + fractionDigits;
    let retained = '';
    let roundUp = false;

    if (retainedLength <= 0) {
        roundUp = retainedLength === 0 && Number(parts.digits[0] || 0) >= 5;
    } else if (retainedLength >= parts.digits.length) {
        const zeroCount = retainedLength - parts.digits.length;
        if (zeroCount > 18) {
            throw new RangeError('Money amount is outside the supported range');
        }
        retained = `${parts.digits}${'0'.repeat(zeroCount)}`;
    } else {
        retained = parts.digits.slice(0, retainedLength);
        roundUp = Number(parts.digits[retainedLength] || 0) >= 5;
    }

    let minor = BigInt(retained || '0');
    if (roundUp) minor += 1n;
    if (parts.negative) minor = -minor;
    const absoluteMaximum = BigInt(maximum);
    if (minor > absoluteMaximum || minor < -absoluteMaximum) {
        throw new RangeError('Money amount is outside the supported range');
    }
    const result = Number(minor);
    if (!Number.isSafeInteger(result)) {
        throw new RangeError('Money amount is outside the supported range');
    }
    return result;
}

export function minorToMajor(value: number, currency: string): number {
    if (!Number.isSafeInteger(value)) {
        throw new TypeError('Money amount must use integer minor units');
    }
    return value / currencyMinorScale(currency);
}

/**
 * Prefer an authoritative integer minor-unit value and only convert the
 * historical major-unit projection when reading a legacy document.
 */
export function resolveMinorAmount(
    minorValue: unknown,
    legacyMajorValue: unknown,
    currency: string
): number {
    if (
        typeof minorValue === 'number' &&
        Number.isSafeInteger(minorValue)
    ) {
        return minorValue;
    }
    const legacyAmount =
        typeof legacyMajorValue === 'number' ||
        typeof legacyMajorValue === 'string'
            ? legacyMajorValue
            : 0;
    return majorToMinor(legacyAmount, currency);
}

export function minorToDecimalString(value: number, currency: string): string {
    if (!Number.isSafeInteger(value)) {
        throw new TypeError('Money amount must use integer minor units');
    }
    const fractionDigits = currencyFractionDigits(currency);
    const sign = value < 0 ? '-' : '';
    const absolute = BigInt(Math.abs(value));
    if (fractionDigits === 0) return `${sign}${absolute}`;
    const scale = 10n ** BigInt(fractionDigits);
    const whole = absolute / scale;
    const fraction = String(absolute % scale).padStart(fractionDigits, '0');
    return `${sign}${whole}.${fraction}`;
}

export function currencyInputStep(currency: string): string {
    const digits = currencyFractionDigits(currency);
    return digits === 0 ? '1' : `0.${'0'.repeat(digits - 1)}1`;
}

export function formatMinorCurrency(
    value: number,
    currency: string,
    locale = 'en'
): string {
    const normalizedCurrency = normalizeCurrencyCode(currency);
    return new Intl.NumberFormat(locale || 'en', {
        style: 'currency',
        currency: normalizedCurrency,
    }).format(minorToMajor(value, normalizedCurrency));
}

export function formatMajorCurrency(
    value: number | string,
    currency: string,
    locale = 'en'
): string {
    const normalizedCurrency = normalizeCurrencyCode(currency);
    return formatMinorCurrency(
        majorToMinor(value, normalizedCurrency),
        normalizedCurrency,
        locale
    );
}
