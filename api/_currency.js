export const MAX_CURRENCY_FRACTION_DIGITS = 4;
const SUPPORTED_CURRENCIES = typeof Intl.supportedValuesOf === 'function'
    ? new Set(Intl.supportedValuesOf('currency'))
    : null;

export function normalizeCurrencyCode(value) {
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

export function currencyFractionDigits(value) {
    const currency = normalizeCurrencyCode(value);
    const digits = new Intl.NumberFormat('en', {
        style: 'currency',
        currency,
    }).resolvedOptions().maximumFractionDigits;
    if (
        !Number.isSafeInteger(digits) ||
        digits < 0 ||
        digits > MAX_CURRENCY_FRACTION_DIGITS
    ) {
        throw new RangeError('Currency minor-unit precision is not supported');
    }
    return digits;
}

export function currencyMinorScale(value) {
    return 10 ** currencyFractionDigits(value);
}

function decimalParts(value) {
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

export function majorToMinorUnits(
    value,
    currency,
    { maximum = Number.MAX_SAFE_INTEGER } = {}
) {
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

export function minorToMajorUnits(value, currency) {
    const minor = Number(value);
    if (!Number.isSafeInteger(minor)) {
        throw new TypeError('Money amount must use integer minor units');
    }
    return minor / currencyMinorScale(currency);
}

export function minorUnitsToDecimalString(value, currency) {
    const minor = Number(value);
    if (!Number.isSafeInteger(minor)) {
        throw new TypeError('Money amount must use integer minor units');
    }
    const fractionDigits = currencyFractionDigits(currency);
    const sign = minor < 0 ? '-' : '';
    const absolute = BigInt(Math.abs(minor));
    if (fractionDigits === 0) return `${sign}${absolute}`;
    const scale = 10n ** BigInt(fractionDigits);
    const whole = absolute / scale;
    const fraction = String(absolute % scale).padStart(fractionDigits, '0');
    return `${sign}${whole}.${fraction}`;
}

export function formatMinorCurrency(value, currency, locale = 'en') {
    const normalizedCurrency = normalizeCurrencyCode(currency);
    return new Intl.NumberFormat(locale || 'en', {
        style: 'currency',
        currency: normalizedCurrency,
    }).format(minorToMajorUnits(value, normalizedCurrency));
}

export function formatMajorCurrency(value, currency, locale = 'en') {
    const normalizedCurrency = normalizeCurrencyCode(currency);
    return formatMinorCurrency(
        majorToMinorUnits(value, normalizedCurrency),
        normalizedCurrency,
        locale
    );
}
