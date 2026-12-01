import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/utils/fulfillmentSchedule.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
    .replace('../../shared/fulfillmentWindows.js', new URL('../shared/fulfillmentWindows.js', import.meta.url).href);
const { initialSchedule, restoreSchedule, scheduleCommandFields, formatFulfillmentWindow, formatRequestedInstant } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
const timezone = 'America/Mexico_City';
const now = new Date('2026-09-06T01:00:00Z');
const policy = { feeMinor: 0, minimumOrderMinor: 0, maxAdvanceDays: 30, fulfillmentWindows: { pickup: { allowAsap: false, windows: [{ id: 'morning', label: 'Morning', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: '09:00', endTime: '11:00' }] } } };

test('initial date uses the merchant calendar and required windows never default to ASAP', () => {
    assert.deepEqual(initialSchedule(policy, 'pickup', timezone, now), { mode: 'window', date: '2026-09-05', windowId: '' });
    assert.equal(initialSchedule(undefined, 'pickup', timezone, now).mode, 'asap');
    assert.equal(initialSchedule(policy, 'dine_in', timezone, now).mode, 'asap');
});

test('selected local date and window reach the command unchanged without browser UTC conversion', () => {
    const selection = { mode: 'window', date: '2026-09-06', windowId: 'morning' };
    const fulfillment = scheduleCommandFields(selection, 'pickup', policy, timezone, now);
    assert.deepEqual(fulfillment, { requestedDate: '2026-09-06', windowId: 'morning' });
    assert.equal(fulfillment.requestedAt, undefined);
    assert.deepEqual(scheduleCommandFields(selection, 'dine_in', policy, timezone, now), {});
});

test('restoring a pending draft retains its selected date and window and expired drafts require review', () => {
    const selection = restoreSchedule({ type: 'pickup', requestedDate: '2026-09-05', windowId: 'morning' }, policy, timezone, now);
    assert.deepEqual(selection, { mode: 'window', date: '2026-09-05', windowId: 'morning' });
    assert.throws(() => scheduleCommandFields(selection, 'pickup', policy, timezone, now), /fulfillment_window_unavailable/);
    assert.throws(() => scheduleCommandFields({ mode: 'asap', date: '', windowId: '' }, 'pickup', policy, timezone, now), /fulfillment_window_required/);
});

test('a removed window requires an explicit new choice while a now-allowed ASAP choice clears schedule fields', () => {
    const removed = { ...policy, fulfillmentWindows: { pickup: { allowAsap: true, windows: [] } } };
    const selection = restoreSchedule({ type: 'pickup', requestedDate: '2026-09-06', windowId: 'morning' }, removed, timezone, now);
    assert.equal(selection.mode, 'window');
    assert.throws(() => scheduleCommandFields(selection, 'pickup', removed, timezone, now), /fulfillment_window_unavailable/);
    assert.deepEqual(scheduleCommandFields({ ...selection, mode: 'asap' }, 'pickup', removed, timezone, now), {});
});

test('closed business hours cannot be submitted as a valid scheduled selection', () => {
    assert.throws(() => scheduleCommandFields({ mode: 'window', date: '2026-09-06', windowId: 'morning' }, 'pickup', policy, timezone, now, { sunday: [] }), /fulfillment_window_unavailable/);
});

test('receipt formatting retains the snapshot date and timezone across UTC day boundaries', () => {
    const window = { id: 'late', label: 'Late', date: '2026-09-05', startTime: '23:00', endTime: '23:30', timezone, startsAt: '2026-09-06T05:00:00Z', endsAt: '2026-09-06T05:30:00Z' };
    const formatted = formatFulfillmentWindow(window, 'en-US');
    assert.match(formatted, /Sep 5, 2026/);
    assert.match(formatted, /23:00–23:30/);
    assert.match(formatted, /America\/Mexico_City/);
});

test('legacy scheduled timestamps display the requested merchant-local instant instead of ASAP', () => {
    const formatted = formatRequestedInstant('2026-09-06T05:00:00Z', timezone, 'en-US');
    assert.match(formatted, /Sep 5, 2026/);
    assert.match(formatted, /11:00 PM/);
    assert.match(formatted, /America\/Mexico_City/);
    assert.equal(formatRequestedInstant('invalid', timezone, 'en-US'), '');
});
