import assert from 'node:assert/strict';
import test from 'node:test';
import {
    businessHoursAllow,
    normalizeBusinessHours,
    normalizeFulfillmentMethods,
} from '../api/_locationAvailability.js';

const completeHours = {
    sunday: 'Closed',
    monday: '9:00 AM - 6:00 PM',
    tuesday: '09:00 - 18:00',
    wednesday: '09:00 - 18:00',
    thursday: '09:00 - 18:00',
    friday: '09:00 - 18:00',
    saturday: '10:00 - 14:00',
};

test('legacy business-hour strings normalize to a canonical seven-day contract', () => {
    const normalized = normalizeBusinessHours(completeHours);
    assert.equal(normalized.valid, true);
    assert.equal(normalized.configuredDays.size, 7);
    assert.deepEqual(normalized.hours.sunday, []);
    assert.deepEqual(normalized.hours.monday, [{
        start: '09:00',
        end: '18:00',
    }]);
});

test('business-hour checks use the location timezone instead of the server day', () => {
    const hours = normalizeBusinessHours(completeHours).hours;
    // Monday 09:30 in Mexico City, while the UTC clock is already 15:30.
    assert.equal(
        businessHoursAllow(
            hours,
            'America/Mexico_City',
            new Date('2026-07-27T15:30:00.000Z')
        ),
        true
    );
    // Sunday local time is explicitly closed.
    assert.equal(
        businessHoursAllow(
            hours,
            'America/Mexico_City',
            new Date('2026-07-26T18:00:00.000Z')
        ),
        false
    );
});

test('overnight windows remain attached to the day they open', () => {
    const hours = {
        sunday: [],
        monday: [{ start: '22:00', end: '02:00' }],
        tuesday: [],
        wednesday: [],
        thursday: [],
        friday: [],
        saturday: [],
    };
    assert.equal(
        businessHoursAllow(
            hours,
            'America/Mexico_City',
            new Date('2026-07-28T06:30:00.000Z')
        ),
        true
    );
    assert.equal(
        businessHoursAllow(
            hours,
            'America/Mexico_City',
            new Date('2026-07-28T08:30:00.000Z')
        ),
        false
    );
});

test('reservation duration must fit before the published closing time', () => {
    const hours = normalizeBusinessHours(completeHours).hours;
    const saturdayAtOne = new Date('2026-08-01T19:00:00.000Z');
    assert.equal(
        businessHoursAllow(
            hours,
            'America/Mexico_City',
            saturdayAtOne,
            { durationMinutes: 60 }
        ),
        true
    );
    assert.equal(
        businessHoursAllow(
            hours,
            'America/Mexico_City',
            saturdayAtOne,
            { durationMinutes: 90 }
        ),
        false
    );
});

test('fulfillment methods normalize legacy and canonical spellings', () => {
    assert.deepEqual(
        normalizeFulfillmentMethods(
            ['dine-in', 'pickup', 'not-supported'],
            { delivery: true }
        ),
        ['delivery', 'dine_in', 'pickup']
    );
});
