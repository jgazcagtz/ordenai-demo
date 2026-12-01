// Merchant-local order windows. These express requested fulfillment, not capacity reservations.
const TYPES = ['pickup', 'delivery'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const formatters = new Map();

function fail(code, message, statusCode = 409) {
    const error = new Error(message);
    error.code = code;
    error.statusCode = statusCode;
    throw error;
}
function invalid(message) { fail('invalid_delivery_policy', message, 400); }
function minutes(clock) { return Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)); }
function dateEpoch(date) {
    if (!DATE.test(date)) return NaN;
    const epoch = Date.parse(`${date}T00:00:00Z`);
    return Number.isFinite(epoch) && new Date(epoch).toISOString().slice(0, 10) === date ? epoch : NaN;
}
function partsAt(instant, timezone) {
    let formatter = formatters.get(timezone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
        formatters.set(timezone, formatter);
    }
    const parts = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(part => [part.type, part.value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}
export function localDateAt(instant, timezone) { return partsAt(instant, timezone).date; }

// Test plausible UTC offsets around the date; reject nonexistent and ambiguous
// local times instead of silently shifting a customer's requested window at DST.
function localInstant(date, time, timezone) {
    const target = dateEpoch(date) + minutes(time) * 60_000;
    const offsets = new Set();
    for (const hours of [-36, -24, -12, 0, 12, 24, 36]) {
        const instant = target + hours * 3_600_000;
        const local = partsAt(instant, timezone);
        offsets.add(dateEpoch(local.date) + minutes(local.time) * 60_000 - instant);
    }
    const matches = [...offsets].map(offset => target - offset).filter(instant => {
        const local = partsAt(instant, timezone);
        return local.date === date && local.time === time;
    });
    return matches.length === 1 ? new Date(matches[0]).toISOString() : null;
}

export function normalizeFulfillmentWindows(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !TYPES.includes(key))) invalid('Choose pickup or delivery windows');
    return Object.fromEntries(TYPES.map(type => {
        const source = input[type] ?? {};
        if (!source || typeof source !== 'object' || Array.isArray(source) || (source.allowAsap !== undefined && typeof source.allowAsap !== 'boolean')) invalid('Invalid fulfillment window settings');
        const allowAsap = source.allowAsap ?? true;
        if (source.windows !== undefined && (!Array.isArray(source.windows) || source.windows.length > 20)) invalid('At most 20 windows per fulfillment method are supported');
        const ids = new Set();
        const windows = (source.windows || []).map(window => {
            const id = String(window?.id || '').trim(), label = String(window?.label || '').trim();
            if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || ids.has(id) || !label || label.length > 80) invalid('Windows require unique identifiers and a name');
            ids.add(id);
            if (!Array.isArray(window.daysOfWeek) || !window.daysOfWeek.length || window.daysOfWeek.length > 7 || window.daysOfWeek.some(day => !Number.isInteger(day) || day < 0 || day > 6) || new Set(window.daysOfWeek).size !== window.daysOfWeek.length) invalid('Choose at least one valid weekday for each window');
            const startTime = String(window.startTime || ''), endTime = String(window.endTime || '');
            if (!CLOCK.test(startTime) || !CLOCK.test(endTime) || startTime >= endTime) invalid('Windows must start and end on the same day with an end after the start');
            return { id, label, daysOfWeek: [...window.daysOfWeek].sort(), startTime, endTime };
        });
        if (!allowAsap && !windows.length) invalid('Add a fulfillment window before disabling requests as soon as possible');
        return [type, { allowAsap, windows }];
    }));
}

export function fulfillmentWindowFitsHours(window, weekday, hours) {
    const names = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const start = minutes(window.startTime), end = minutes(window.endTime);
    const current = hours?.[names[weekday]];
    const previous = hours?.[names[(weekday + 6) % 7]];
    return (Array.isArray(current) && current.some(period => {
        if (!CLOCK.test(period.start) || !CLOCK.test(period.end)) return false;
        const opens = minutes(period.start), closes = minutes(period.end);
        return start >= opens && end <= (closes < opens ? 1440 : closes);
    })) || (Array.isArray(previous) && previous.some(period => CLOCK.test(period.start) && CLOCK.test(period.end) && period.start > period.end && end <= minutes(period.end)));
}

export function availableFulfillmentWindows(policy, type, date, timezone, now = new Date(), businessHours) {
    if (!TYPES.includes(type) || !Number.isFinite(dateEpoch(date))) return [];
    const today = localDateAt(now, timezone);
    const ahead = (dateEpoch(date) - dateEpoch(today)) / 86_400_000;
    if (ahead < 0 || ahead > (policy?.maxAdvanceDays ?? 30)) return [];
    const settings = normalizeFulfillmentWindows(policy?.fulfillmentWindows)[type];
    const weekday = new Date(dateEpoch(date)).getUTCDay();
    return settings.windows.filter(window => window.daysOfWeek.includes(weekday) && (!businessHours || fulfillmentWindowFitsHours(window, weekday, businessHours))).flatMap(window => {
        const startsAt = localInstant(date, window.startTime, timezone), endsAt = localInstant(date, window.endTime, timezone);
        if (!startsAt || !endsAt || Date.parse(startsAt) <= new Date(now).getTime() || Date.parse(endsAt) <= Date.parse(startsAt)) return [];
        return [{ id: window.id, label: window.label, date, startTime: window.startTime, endTime: window.endTime, timezone, startsAt, endsAt }];
    });
}

export function resolveFulfillmentWindow(policy, fulfillment, timezone, now = new Date()) {
    const requestedDate = fulfillment.requestedDate || '', windowId = fulfillment.windowId || '';
    const settings = normalizeFulfillmentWindows(policy?.fulfillmentWindows);
    if (requestedDate || windowId) {
        if (!TYPES.includes(fulfillment.type) || !requestedDate || !windowId) fail('fulfillment_window_required', 'Choose a date and fulfillment window');
        const window = availableFulfillmentWindows(policy, fulfillment.type, requestedDate, timezone, now).find(candidate => candidate.id === windowId);
        if (!window) fail('fulfillment_window_unavailable', 'That window is unavailable; choose a current date and window');
        if (fulfillment.requestedAt && Date.parse(fulfillment.requestedAt) !== Date.parse(window.startsAt)) fail('fulfillment_window_changed', 'The requested time does not match the selected window');
        return window;
    }
    if (TYPES.includes(fulfillment.type)) {
        const selected = settings[fulfillment.type];
        if (!selected.allowAsap || (fulfillment.requestedAt && selected.windows.length)) fail('fulfillment_window_required', 'Choose an available date and window');
    }
    return null;
}
