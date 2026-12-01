const DAY_NAMES = Object.freeze([
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
]);
const FULFILLMENT_METHODS = new Set(['dine_in', 'pickup', 'delivery']);
const MAX_WINDOWS_PER_DAY = 8;

function clockMinutes(value) {
    const match = String(value || '')
        .trim()
        .match(/^(\d{1,2}):([0-5]\d)\s*([ap]\.?m\.?)?$/i);
    if (!match) return null;
    let hour = Number(match[1]);
    const minute = Number(match[2]);
    const period = String(match[3] || '')
        .toLowerCase()
        .replaceAll('.', '');
    if (period) {
        if (hour < 1 || hour > 12) return null;
        if (period === 'am') hour %= 12;
        else if (period === 'pm') hour = (hour % 12) + 12;
        else return null;
    } else if (hour > 23) {
        return null;
    }
    return {
        value: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
        minutes: hour * 60 + minute,
    };
}

function dayIndex(value) {
    if (Number.isInteger(value) && value >= 0 && value <= 6) return value;
    const normalized = String(value || '').trim().toLowerCase();
    const index = DAY_NAMES.indexOf(normalized);
    return index >= 0 ? index : null;
}

function emptyHours() {
    return Object.fromEntries(DAY_NAMES.map((day) => [day, []]));
}

function windowValue(value) {
    const start = clockMinutes(value?.start ?? value?.opens ?? value?.open);
    const end = clockMinutes(value?.end ?? value?.closes ?? value?.close);
    if (!start || !end || start.minutes === end.minutes) return null;
    return { start: start.value, end: end.value };
}

function stringWindow(value) {
    const normalized = String(value || '').trim();
    if (/^closed$/i.test(normalized)) return { closed: true };
    const match = normalized.match(/^(.+?)\s*[-–—]\s*(.+)$/);
    if (!match) return null;
    const window = windowValue({ start: match[1], end: match[2] });
    return window ? { window } : null;
}

function addWindow(result, day, window) {
    const name = DAY_NAMES[day];
    if (result.hours[name].length >= MAX_WINDOWS_PER_DAY) {
        result.valid = false;
        return;
    }
    result.hours[name].push(window);
}

function addDayValue(result, day, value) {
    result.configuredDays.add(day);
    if (typeof value === 'string') {
        const parsed = stringWindow(value);
        if (!parsed) {
            result.valid = false;
            return;
        }
        if (parsed.window) addWindow(result, day, parsed.window);
        return;
    }
    if (Array.isArray(value)) {
        for (const candidate of value) {
            const window = windowValue(candidate);
            if (!window) {
                result.valid = false;
                continue;
            }
            addWindow(result, day, window);
        }
        return;
    }
    if (!value || typeof value !== 'object') {
        result.valid = false;
        return;
    }
    if (value.closed === true) return;
    const values = Array.isArray(value.windows) ? value.windows : [value];
    if (!values.length) return;
    for (const candidate of values) {
        const window = windowValue(candidate);
        if (!window) {
            result.valid = false;
            continue;
        }
        addWindow(result, day, window);
    }
}

/**
 * Convert legacy profile schedules and canonical location schedules into the
 * public contract: day names mapped to zero or more 24-hour clock windows.
 * An empty array means explicitly closed; a missing/unparseable day is not
 * considered configured.
 */
export function normalizeBusinessHours(value) {
    const result = {
        hours: emptyHours(),
        configuredDays: new Set(),
        valid: true,
    };
    if (value === undefined || value === null) return result;

    if (Array.isArray(value)) {
        for (const entry of value) {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
                result.valid = false;
                continue;
            }
            if (Array.isArray(entry.days)) {
                const days = [...new Set(entry.days.map(dayIndex))];
                if (days.some((day) => day === null) || !days.length) {
                    result.valid = false;
                    continue;
                }
                const window = windowValue(entry);
                if (!window) {
                    result.valid = false;
                    continue;
                }
                for (const day of days) {
                    result.configuredDays.add(day);
                    addWindow(result, day, window);
                }
                continue;
            }
            const day = dayIndex(entry.day);
            if (day === null) {
                result.valid = false;
                continue;
            }
            addDayValue(result, day, entry);
        }
    } else if (typeof value === 'object') {
        for (const [name, day] of DAY_NAMES.entries()) {
            if (Object.hasOwn(value, day)) {
                addDayValue(result, name, value[day]);
            }
        }
    } else {
        result.valid = false;
    }

    for (const windows of Object.values(result.hours)) {
        windows.sort((left, right) =>
            left.start.localeCompare(right.start) ||
            left.end.localeCompare(right.end)
        );
    }
    return result;
}

export function publicBusinessHours(value) {
    const normalized = normalizeBusinessHours(value);
    return normalized.valid ? normalized.hours : null;
}

export function normalizeFulfillmentMethod(value) {
    const normalized = String(value || '')
        .trim()
        .toLowerCase()
        .replaceAll('-', '_');
    return normalized === 'dinein' ? 'dine_in' : normalized;
}

export function normalizeFulfillmentMethods(...sources) {
    const methods = new Set();
    for (const source of sources) {
        if (Array.isArray(source)) {
            for (const value of source) {
                const normalized = normalizeFulfillmentMethod(value);
                if (FULFILLMENT_METHODS.has(normalized)) methods.add(normalized);
            }
            continue;
        }
        if (!source || typeof source !== 'object') continue;
        if (source.dineIn === true || source.dine_in === true) {
            methods.add('dine_in');
        }
        if (source.pickup === true) methods.add('pickup');
        if (source.delivery === true) methods.add('delivery');
    }
    return [...methods].sort();
}

function zonedDayAndMinutes(instant, timezone) {
    const date = instant instanceof Date ? instant : new Date(instant);
    if (!Number.isFinite(date.getTime())) return null;
    let parts;
    try {
        parts = new Intl.DateTimeFormat('en-US', {
            timeZone: timezone,
            weekday: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
        }).formatToParts(date);
    } catch {
        return null;
    }
    const part = (type) => parts.find((entry) => entry.type === type)?.value;
    const weekday = {
        Sun: 0,
        Mon: 1,
        Tue: 2,
        Wed: 3,
        Thu: 4,
        Fri: 5,
        Sat: 6,
    }[part('weekday')];
    const hour = Number(part('hour'));
    const minute = Number(part('minute'));
    if (
        !Number.isInteger(weekday) ||
        !Number.isInteger(hour) ||
        !Number.isInteger(minute)
    ) {
        return null;
    }
    return { weekday, minutes: hour * 60 + minute };
}

function windowContains(start, end, local, durationMinutes) {
    const startClock = clockMinutes(start);
    const endClock = clockMinutes(end);
    if (!startClock || !endClock || startClock.minutes === endClock.minutes) {
        return false;
    }
    const duration = Number(durationMinutes || 0);
    if (!Number.isSafeInteger(duration) || duration < 0 || duration > 24 * 60) {
        return false;
    }
    const finish = local.minutes + duration;
    if (startClock.minutes < endClock.minutes) {
        return local.minutes >= startClock.minutes && finish <= endClock.minutes;
    }
    return local.minutes >= startClock.minutes &&
        finish <= endClock.minutes + 24 * 60;
}

/**
 * Evaluate an instant against the location-local wall clock. Overnight
 * windows remain owned by the day on which they open.
 */
export function businessHoursAllow(
    value,
    timezone,
    instant = new Date(),
    { durationMinutes = 0 } = {}
) {
    const normalized = normalizeBusinessHours(value);
    if (!normalized.valid || normalized.configuredDays.size !== 7) return false;
    const local = zonedDayAndMinutes(instant, timezone);
    if (!local) return false;
    const current = normalized.hours[DAY_NAMES[local.weekday]];
    if (current.some((window) =>
        windowContains(window.start, window.end, local, durationMinutes)
    )) {
        return true;
    }
    const previousDay = (local.weekday + 6) % 7;
    const previous = normalized.hours[DAY_NAMES[previousDay]];
    return previous.some((window) => {
        const start = clockMinutes(window.start);
        const end = clockMinutes(window.end);
        if (!start || !end || start.minutes <= end.minutes) return false;
        const finish = local.minutes + Number(durationMinutes || 0);
        return finish <= end.minutes;
    });
}

export const LOCATION_DAY_NAMES = DAY_NAMES;
