import assert from 'node:assert/strict';
import test from 'node:test';
import { scrubTelemetry } from '../api/_observability.js';
import { scrubClientBreadcrumb } from '../src/services/observability.ts';

test('telemetry scrubbing removes direct and nested customer identifiers', () => {
    const result = scrubTelemetry({
        requestId: 'req-safe',
        customer: {
            name: 'Ada Lovelace',
            email: 'ada@example.com',
        },
        phone: '+52 55 1234 5678',
        note: 'Contact ada@example.com or +52 55 1234 5678',
        headers: {
            authorization: 'Bearer a-very-long-secret-token',
        },
    });

    assert.equal(result.requestId, 'req-safe');
    assert.equal(result.customer, '[redacted]');
    assert.equal(result.phone, '[redacted]');
    assert.equal(result.headers.authorization, '[redacted]');
    assert.equal(result.note.includes('ada@example.com'), false);
    assert.equal(result.note.includes('1234 5678'), false);
});

test('telemetry scrubbing strips order capabilities embedded in URLs', () => {
    const result = scrubTelemetry({
        url: 'https://ordenai.cloud/status?token=opaque-order-capability&code=invite',
        safeCode: 'inventory_unavailable',
    });

    assert.equal(
        result.url,
        'https://ordenai.cloud/status?token=[redacted]&code=[redacted]'
    );
    assert.equal(result.safeCode, 'inventory_unavailable');
});

test('client breadcrumbs drop clicks and remove URL details before delivery', () => {
    assert.equal(
        scrubClientBreadcrumb({
            category: 'ui.click',
            message: 'customer@example.com',
        }),
        null
    );

    const result = scrubClientBreadcrumb({
        category: 'navigation',
        message: 'Contact customer@example.com or +52 55 1234 5678',
        data: {
            from: '/menu/demo?token=opaque#cart',
            to: 'https://ordenai.cloud/order?email=customer@example.com#done',
            url: 'https://ordenai.cloud/api/orders?trackingToken=opaque',
            requestId: 'req-safe',
        },
    });

    assert.equal(result.data.from, '/menu/demo');
    assert.equal(result.data.to, 'https://ordenai.cloud/order');
    assert.equal(result.data.url, 'https://ordenai.cloud/api/orders');
    assert.equal(result.data.requestId, 'req-safe');
    assert.equal(result.message.includes('customer@example.com'), false);
    assert.equal(result.message.includes('1234 5678'), false);
});
