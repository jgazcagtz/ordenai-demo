import assert from 'node:assert/strict';
import test from 'node:test';
import {
    __clearTestAdmin,
    __setTestAdminAuth,
    __setTestAdminDb,
} from '../api/_firebaseAdmin.js';
import {
    __test__ as channelEngineTest,
    processChannelMessage,
} from '../api/_channelEngine.js';
import twilioWebhookHandler from '../api/channels/twilio-whatsapp.js';
import twilioIntegrationHandler from '../api/integrations/twilio.js';
import telegramIntegrationHandler from '../api/integrations/telegram.js';
import { __test__ as telegramIntegrationTest } from '../api/integrations/telegram.js';
import { __test__ as twilioIntegrationTest } from '../api/integrations/twilio.js';
import {
    resolveEnterpriseChannelScope,
} from '../api/_channelEnterpriseRouting.js';
import { buildTwilioSignature } from '../api/_channelSecurity.js';

process.env.ORDENAI_CREDENTIALS_KEY = 'test-only-channel-credential-key';
process.env.ORDENAI_PUBLIC_URL = 'https://ordenai.cloud';
process.env.ORDENAI_ALLOW_LEGACY_CHANNEL_ORDERS = 'true';
const TEST_TWILIO_AUTH_TOKEN = Array(4).fill('TwilioTest').join('');
const TEST_BUSINESS_HOURS = Object.freeze({
    sunday: [{ start: '00:00', end: '23:59' }],
    monday: [{ start: '00:00', end: '23:59' }],
    tuesday: [{ start: '00:00', end: '23:59' }],
    wednesday: [{ start: '00:00', end: '23:59' }],
    thursday: [{ start: '00:00', end: '23:59' }],
    friday: [{ start: '00:00', end: '23:59' }],
    saturday: [{ start: '00:00', end: '23:59' }],
});
const TEST_FULFILLMENT_METHODS = Object.freeze([
    'delivery',
    'dine_in',
    'pickup',
]);

class MockDocumentSnapshot {
    constructor(id, data, ref) {
        this.id = id;
        this.ref = ref;
        this.exists = data !== undefined;
        this._data = data;
    }

    data() {
        return this._data;
    }
}

class MockQuerySnapshot {
    constructor(docs) {
        this.docs = docs;
        this.empty = docs.length === 0;
    }
}

class MockDocumentRef {
    constructor(db, path, id) {
        this.db = db;
        this.path = path;
        this.id = id;
    }

    async get() {
        return new MockDocumentSnapshot(this.id, this.db.read(this.path), this);
    }

    async set(data, options = {}) {
        this.db.write(this.path, data, { merge: Boolean(options.merge) });
    }

    async update(data) {
        this.db.write(this.path, data, { merge: true });
    }

    collection(name) {
        return new MockCollectionRef(this.db, `${this.path}/${name}`);
    }
}

class MockQuery {
    constructor(collectionRef, filters = [], order = null, limitCount = null) {
        this.collectionRef = collectionRef;
        this.filters = filters;
        this.order = order;
        this.limitCount = limitCount;
    }

    where(field, operator, value) {
        assert.equal(operator, '==');
        return new MockQuery(this.collectionRef, [...this.filters, { field, value }], this.order, this.limitCount);
    }

    orderBy(field, direction = 'asc') {
        return new MockQuery(this.collectionRef, this.filters, { field, direction }, this.limitCount);
    }

    limit(count) {
        return new MockQuery(this.collectionRef, this.filters, this.order, count);
    }

    async get() {
        return this.collectionRef.query(this.filters, this.order, this.limitCount);
    }
}

class MockCollectionRef {
    constructor(db, path) {
        this.db = db;
        this.path = path;
    }

    doc(id = this.db.nextId(this.path)) {
        return new MockDocumentRef(this.db, `${this.path}/${id}`, id);
    }

    async add(data) {
        const ref = this.doc();
        await ref.set(data);
        return ref;
    }

    where(field, operator, value) {
        assert.equal(operator, '==');
        return new MockQuery(this, [{ field, value }]);
    }

    orderBy(field, direction = 'asc') {
        return new MockQuery(this, [], { field, direction });
    }

    limit(count) {
        return new MockQuery(this, [], null, count);
    }

    async get() {
        return this.query([], null, null);
    }

    query(filters, order, limitCount) {
        let docs = this.db.collectionRows(this.path)
            .filter(({ data }) => filters.every(({ field, value }) => data?.[field] === value));

        if (order) {
            docs = [...docs].sort((a, b) => {
                const left = sortableValue(a.data?.[order.field], a.writeIndex);
                const right = sortableValue(b.data?.[order.field], b.writeIndex);
                const result = left < right ? -1 : left > right ? 1 : 0;
                return order.direction === 'desc' ? -result : result;
            });
        }

        if (typeof limitCount === 'number') docs = docs.slice(0, limitCount);
        return new MockQuerySnapshot(docs.map(({ id, path, data }) => new MockDocumentSnapshot(id, data, new MockDocumentRef(this.db, path, id))));
    }
}

class MockFirestore {
    constructor() {
        this.store = new Map();
        this.counters = new Map();
        this.writeIndex = 0;
        this.transactionTail = Promise.resolve();
        this.writeFailures = [];
    }

    collection(name) {
        return new MockCollectionRef(this, name);
    }

    nextId(path) {
        const next = (this.counters.get(path) || 0) + 1;
        this.counters.set(path, next);
        const prefix = path.split('/').filter(Boolean).at(-1)?.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'doc';
        return `${prefix}-${next}`;
    }

    read(path) {
        return this.store.get(path)?.data;
    }

    failNextWrite(predicate, message = 'Injected Firestore write failure') {
        this.writeFailures.push({
            predicate,
            error: Object.assign(new Error(message), {
                code: 'mock_write_failed',
            }),
        });
    }

    consumeWriteFailure(operation) {
        const index = this.writeFailures.findIndex(({ predicate }) =>
            predicate(operation)
        );
        if (index < 0) return;
        const [{ error }] = this.writeFailures.splice(index, 1);
        throw error;
    }

    applyWrite(path, data, { merge }) {
        const existing = this.store.get(path)?.data || {};
        this.writeIndex += 1;
        this.store.set(path, {
            data: merge ? { ...existing, ...data } : { ...data },
            writeIndex: this.writeIndex,
        });
    }

    write(path, data, { merge }) {
        this.consumeWriteFailure({
            path,
            data,
            merge,
            transactional: false,
        });
        this.applyWrite(path, data, { merge });
    }

    collectionRows(collectionPath) {
        const prefix = `${collectionPath}/`;
        return [...this.store.entries()]
            .filter(([path]) => path.startsWith(prefix) && path.slice(prefix.length).split('/').length === 1)
            .map(([path, row]) => ({
                path,
                id: path.slice(prefix.length),
                data: row.data,
                writeIndex: row.writeIndex,
            }));
    }

    async runTransaction(callback) {
        const execute = async () => {
            const operations = [];
            const transaction = {
                get: async (ref) => new MockDocumentSnapshot(
                    ref.id,
                    this.read(ref.path),
                    ref
                ),
                set: (ref, data, options = {}) =>
                    operations.push({
                        path: ref.path,
                        data,
                        merge: Boolean(options.merge),
                        transactional: true,
                    }),
                update: (ref, data) =>
                    operations.push({
                        path: ref.path,
                        data,
                        merge: true,
                        transactional: true,
                    }),
            };
            const callbackResult = await callback(transaction);
            for (const operation of operations) {
                this.consumeWriteFailure(operation);
            }
            for (const operation of operations) {
                this.applyWrite(
                    operation.path,
                    operation.data,
                    { merge: operation.merge }
                );
            }
            return callbackResult;
        };
        const result = this.transactionTail.then(execute, execute);
        this.transactionTail = result.then(() => undefined, () => undefined);
        return result;
    }
}

function sortableValue(value, fallback) {
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'number' || typeof value === 'string') return value;
    return fallback;
}

function seedRestaurant(db, restaurantId = 'restaurant-a') {
    db.write(`chatbotConfigs/${restaurantId}`, {
        restaurantId,
        welcomeMessage: 'Hola, soy OrdenAI.',
    }, { merge: false });
    db.write('categories/cat-tacos', {
        restaurantId,
        name: 'Tacos',
        order: 1,
    }, { merge: false });
    db.write('products/prod-taco', {
        restaurantId,
        name: 'Taco',
        category: 'Tacos',
        price: 25,
        available: true,
    }, { merge: false });
    return restaurantId;
}

function makeIntegration(channel, restaurantId = 'restaurant-a') {
    return {
        id: `${channel}-integration`,
        restaurantId,
        channel,
        provider: channel === 'whatsapp' ? 'twilio' : 'telegram',
        status: 'active',
    };
}

function makeEnterpriseIntegration(db, channel, restaurantId = 'restaurant-a') {
    const integration = makeIntegration(channel, restaurantId);
    const orgId = 'organization-a';
    const catalogSlug = 'restaurant-a-menu';
    db.write(`organizations/${orgId}`, {
        name: 'Restaurant A Group',
        status: 'active',
        pilotStatus: 'active',
        schemaVersion: 1,
    }, { merge: false });
    db.write(`locations/${restaurantId}`, {
        orgId,
        name: 'Restaurant A',
        slug: catalogSlug,
        country: 'MX',
        timezone: 'America/Mexico_City',
        currency: 'MXN',
        locale: 'es',
        taxMode: 'none',
        taxRateBps: 0,
        publishState: 'published',
        legacyRestaurantId: restaurantId,
        businessHours: TEST_BUSINESS_HOURS,
        fulfillmentMethods: TEST_FULFILLMENT_METHODS,
    }, { merge: false });
    db.write(`publicCatalogs/${catalogSlug}`, {
        orgId,
        locationId: restaurantId,
        published: true,
        revision: 'menu-v1',
        currency: 'MXN',
        timezone: 'America/Mexico_City',
        locale: 'es',
        taxMode: 'none',
        taxRateBps: 0,
        businessHours: TEST_BUSINESS_HOURS,
        fulfillmentMethods: TEST_FULFILLMENT_METHODS,
        location: { name: 'Restaurant A' },
        items: [{
            id: 'prod-taco',
            name: 'Taco',
            priceMinor: 2500,
            available: true,
        }],
    }, { merge: false });
    return {
        ...integration,
        enterpriseRouting: {
            orgId,
            locationId: restaurantId,
            catalogSlug,
            catalogRevision: 'menu-v1',
        },
    };
}

async function prepareOrderForFinalConfirmation(
    db,
    channel,
    {
        enterprise = false,
        externalConversationId = `${channel}-customer-1`,
    } = {}
) {
    const restaurantId = seedRestaurant(db);
    const integration = enterprise
        ? makeEnterpriseIntegration(db, channel, restaurantId)
        : makeIntegration(channel, restaurantId);
    const base = {
        integration,
        channel,
        externalConversationId,
        customer: { name: 'Ada', phone: '+15551234567' },
        providerMetadata: { provider: channel === 'whatsapp' ? 'twilio' : 'telegram' },
    };

    await processChannelMessage({ ...base, text: 'quiero 2 tacos y confirmar', providerMessageId: `${channel}-1` });
    await processChannelMessage({ ...base, text: 'Ada Lovelace', providerMessageId: `${channel}-2` });
    await processChannelMessage({ ...base, text: '+15551234567', providerMessageId: `${channel}-3` });
    await processChannelMessage({ ...base, text: 'recoger', providerMessageId: `${channel}-4` });
    await processChannelMessage({ ...base, text: 'efectivo', providerMessageId: `${channel}-5` });

    return { base, integration };
}

async function completeOrder(db, channel, { enterprise = false } = {}) {
    const { base, integration } = await prepareOrderForFinalConfirmation(
        db,
        channel,
        { enterprise }
    );
    const result = await processChannelMessage({ ...base, text: 'confirmo', providerMessageId: `${channel}-6` });

    return {
        result,
        integration,
        orders: db.collectionRows('orders').map((row) => ({ id: row.id, ...row.data })),
        events: db.collectionRows('channelWebhookEvents').map((row) => row.data),
    };
}

function makeResponse() {
    return {
        statusCode: 200,
        headers: {},
        body: '',
        status(code) {
            this.statusCode = code;
            return this;
        },
        setHeader(name, value) {
            this.headers[name.toLowerCase()] = value;
            return this;
        },
        end(value = '') {
            this.body = String(value);
            return this;
        },
    };
}

function makeIntegrationApiRequest(body, token = 'member-token') {
    return {
        method: 'POST',
        url: '/api/integrations/channel',
        headers: {
            host: 'ordenai.cloud',
            origin: 'https://ordenai.cloud',
            'content-type': 'application/json',
            authorization: `Bearer ${token}`,
        },
        body,
    };
}

function makeTwilioWebhookRequest(webhookUrl, body, options = {}) {
    const url = new URL(webhookUrl);
    const authToken = options.authToken || TEST_TWILIO_AUTH_TOKEN;
    const signedUrl = options.signedUrl || webhookUrl;
    const signedBody = options.signedBody || body;
    return {
        method: 'POST',
        url: `${url.pathname}${url.search}`,
        headers: {
            host: url.host,
            'content-type': 'application/x-www-form-urlencoded',
            ...(!options.omitSignature ? {
                'x-twilio-signature': buildTwilioSignature(
                    authToken,
                    signedUrl,
                    signedBody
                ),
            } : {}),
        },
        body,
    };
}

async function callTwilioWebhook(webhookUrl, body, options = {}) {
    const res = makeResponse();
    await twilioWebhookHandler(
        makeTwilioWebhookRequest(webhookUrl, body, options),
        res
    );
    return res;
}

async function connectManualTwilio(db, senderId = '+15557654321') {
    __setTestAdminDb(db);
    seedRestaurant(db);
    makeEnterpriseIntegration(db, 'whatsapp');
    const scope = await resolveEnterpriseChannelScope(db, 'restaurant-a');
    return twilioIntegrationTest.connectManualIntegration(
        { headers: { host: 'localhost:5173' }, url: '/api/integrations/twilio' },
        {
            restaurantId: 'restaurant-a',
            senderId,
            authToken: TEST_TWILIO_AUTH_TOKEN,
        },
        scope
    );
}

test.afterEach(() => {
    __clearTestAdmin();
});

test('WhatsApp channel flow creates exactly one dashboard order', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);

    const { result, orders } = await completeOrder(db, 'whatsapp');

    assert.equal(orders.length, 1);
    assert.equal(result.orderId, orders[0].id);
    assert.equal(orders[0].sourceChannel, 'whatsapp');
    assert.equal(orders[0].sourceLabel, 'WhatsApp');
    assert.equal(orders[0].status, 'pending');
    assert.equal(orders[0].total, 50);
    assert.equal(orders[0].items[0].quantity, 2);
    assert.equal(orders[0].channelIntegrationId, 'whatsapp-integration');
    assert.equal(orders[0].channelCustomerId, 'whatsapp-customer-1');
    assert.ok(orders[0].conversationTranscript.length >= 10);
});

test('Telegram channel flow creates exactly one dashboard order', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);

    const { orders } = await completeOrder(db, 'telegram');

    assert.equal(orders.length, 1);
    assert.equal(orders[0].sourceChannel, 'telegram');
    assert.equal(orders[0].sourceLabel, 'Telegram');
    assert.equal(orders[0].status, 'pending');
    assert.equal(orders[0].total, 50);
    assert.equal(orders[0].channelIntegrationId, 'telegram-integration');
});

test('duplicate provider event returns cached result without creating another order', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);

    const { orders } = await completeOrder(db, 'whatsapp');
    const integration = makeIntegration('whatsapp');
    const duplicate = await processChannelMessage({
        integration,
        channel: 'whatsapp',
        externalConversationId: 'whatsapp-customer-1',
        text: 'confirmo',
        providerMessageId: 'whatsapp-6',
    });

    assert.equal(orders.length, 1);
    assert.equal(db.collectionRows('orders').length, 1);
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.orderId, orders[0].id);
});

test('distinct concurrent messages serialize one conversation without losing cart state', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);
    const restaurantId = seedRestaurant(db);
    const integration = makeEnterpriseIntegration(
        db,
        'telegram',
        restaurantId
    );
    const base = {
        integration,
        channel: 'telegram',
        externalConversationId: 'telegram-concurrent-cart',
        customer: { name: 'Ada', phone: '+15551234567' },
        providerMetadata: { provider: 'telegram' },
    };

    const results = await Promise.all([
        processChannelMessage({
            ...base,
            text: 'un taco',
            providerMessageId: 'telegram-cart-1',
        }),
        processChannelMessage({
            ...base,
            text: 'dos tacos',
            providerMessageId: 'telegram-cart-2',
        }),
    ]);

    assert.equal(results.every((result) => result.duplicate === false), true);
    const conversations = db.collectionRows('channelConversations');
    assert.equal(conversations.length, 1);
    assert.equal(conversations[0].data.cart.length, 1);
    assert.equal(conversations[0].data.cart[0].productId, 'prod-taco');
    assert.equal(conversations[0].data.cart[0].quantity, 3);
    assert.equal(conversations[0].data.processingClaimToken, null);
    assert.equal(conversations[0].data.processingGeneration, 2);
    const events = db.collectionRows('channelWebhookEvents');
    assert.equal(events.length, 2);
    const messages = db.collectionRows(
        `${conversations[0].path}/messages`
    );
    assert.equal(messages.length, 4);
    assert.equal(
        messages.every((message) =>
            message.id ===
                `${message.data.eventKey}_${message.data.role}`
        ),
        true
    );
});

test('stale conversation generations cannot mutate or release newer state', async () => {
    const db = new MockFirestore();
    const conversationRef = db.collection('channelConversations')
        .doc('fenced-conversation');
    const eventRef = db.collection('channelWebhookEvents')
        .doc('fenced-event');
    db.write(conversationRef.path, {
        step: 'complete',
        status: 'complete',
        cart: [],
        orderDetails: {},
        lastOrderId: 'order-original',
        processingGeneration: 0,
    }, { merge: false });

    const first = await channelEngineTest
        .acquireConversationProcessingLease(
            db,
            conversationRef,
            'worker-one'
        );
    db.write(conversationRef.path, {
        processingLeaseUntil: new Date(0),
    }, { merge: true });
    const second = await channelEngineTest
        .acquireConversationProcessingLease(
            db,
            conversationRef,
            'worker-two'
        );
    assert.equal(first.processingGeneration, 1);
    assert.equal(second.processingGeneration, 2);
    db.write(eventRef.path, {
        status: 'processing',
        processingClaimToken: 'worker-one',
    }, { merge: false });

    const regressingResult = {
        replyText: 'stale response',
        orderId: null,
        allowCompleteReset: false,
        conversationUpdate: {
            step: 'collecting',
            status: 'active',
            cart: [],
            orderDetails: {},
        },
    };
    await assert.rejects(
        channelEngineTest.commitConversationProcessingResult({
            db,
            conversationRef,
            eventRef,
            eventKey: eventRef.id,
            processingClaimToken: 'worker-one',
            processingGeneration: first.processingGeneration,
            result: regressingResult,
        }),
        (error) => error.code === 'channel_conversation_lease_lost'
    );
    assert.equal(
        await channelEngineTest.releaseConversationProcessingLease(
            db,
            conversationRef,
            'worker-one',
            first.processingGeneration
        ),
        false
    );

    db.write(eventRef.path, {
        processingClaimToken: 'worker-two',
    }, { merge: true });
    await assert.rejects(
        channelEngineTest.commitConversationProcessingResult({
            db,
            conversationRef,
            eventRef,
            eventKey: eventRef.id,
            processingClaimToken: 'worker-two',
            processingGeneration: second.processingGeneration,
            result: regressingResult,
        }),
        (error) =>
            error.code === 'channel_conversation_terminal_regression'
    );
    assert.equal(db.read(conversationRef.path).step, 'complete');
    assert.equal(db.read(eventRef.path).status, 'processing');
    assert.equal(
        await channelEngineTest.releaseConversationProcessingLease(
            db,
            conversationRef,
            'worker-two',
            second.processingGeneration
        ),
        true
    );
});

test('unrouted integrations fail closed unless the explicit migration flag is enabled', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);
    seedRestaurant(db);
    const previous = process.env.ORDENAI_ALLOW_LEGACY_CHANNEL_ORDERS;
    delete process.env.ORDENAI_ALLOW_LEGACY_CHANNEL_ORDERS;
    try {
        await assert.rejects(
            processChannelMessage({
                integration: makeIntegration('telegram'),
                channel: 'telegram',
                externalConversationId: 'legacy-default-denied',
                text: 'menu',
                providerMessageId: 'legacy-default-denied-1',
            }),
            (error) =>
                error.code === 'channel_enterprise_routing_required' &&
                error.statusCode === 409
        );
    } finally {
        process.env.ORDENAI_ALLOW_LEGACY_CHANNEL_ORDERS = previous;
    }

    assert.equal(db.collectionRows('channelWebhookEvents').length, 0);
    assert.equal(db.collectionRows('orders').length, 0);
});

test('tenant rollback delegates only channel orders to bounded legacy compatibility', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);
    const { base, integration } = await prepareOrderForFinalConfirmation(
        db,
        'telegram',
        { enterprise: true }
    );
    db.write('organizations/organization-a', {
        orderRouting: {
            mode: 'legacy_channel_compatibility',
            expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
    }, { merge: true });
    const previous = process.env.ORDENAI_ALLOW_LEGACY_CHANNEL_ORDERS;
    delete process.env.ORDENAI_ALLOW_LEGACY_CHANNEL_ORDERS;
    try {
        const created = await processChannelMessage({
            ...base,
            integration,
            text: 'confirmo',
            providerMessageId: 'telegram-rollback-6',
        });
        const duplicate = await processChannelMessage({
            ...base,
            integration,
            text: 'confirmo',
            providerMessageId: 'telegram-rollback-6',
        });
        const orders = db.collectionRows('orders');
        assert.ok(created.orderId);
        assert.equal(duplicate.duplicate, true);
        assert.equal(orders.length, 1);
        assert.equal(orders[0].data.orgId, 'organization-a');
        assert.equal(orders[0].data.locationId, 'restaurant-a');
        assert.equal(orders[0].data.restaurantId, 'restaurant-a');
        assert.equal(orders[0].data.schemaVersion, 1);
        assert.equal(db.collectionRows('orderEvents').length, 0);
        assert.equal(db.collectionRows('notificationOutbox').length, 0);
        assert.equal(db.collectionRows('notifications').length, 1);
    } finally {
        process.env.ORDENAI_ALLOW_LEGACY_CHANNEL_ORDERS = previous;
    }
});

test('enterprise-routed webhook replay and canonical idempotency converge on one order', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);

    const { integration, orders } = await completeOrder(db, 'telegram', {
        enterprise: true,
    });
    const duplicate = await processChannelMessage({
        integration,
        channel: 'telegram',
        externalConversationId: 'telegram-customer-1',
        text: 'confirmo',
        providerMessageId: 'telegram-6',
    });

    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.orderId, orders[0].id);
    assert.equal(db.collectionRows('orders').length, 1);
    assert.equal(db.collectionRows('orderIdempotency').length, 1);
    assert.equal(db.collectionRows('orderEvents').length, 1);
    assert.equal(db.collectionRows('customers').length, 1);
    assert.equal(db.collectionRows('customers')[0].data.totalOrders, 1);
    assert.equal(orders[0].orgId, 'organization-a');
    assert.equal(orders[0].locationId, 'restaurant-a');
    assert.equal(orders[0].totalMinor, 5000);
    assert.equal(
        db.collectionRows('channelConversations')[0].data.orgId,
        'organization-a'
    );
    assert.equal(
        db.collectionRows('channelConversations')[0].data.locationId,
        'restaurant-a'
    );
});

test('channel checkout refreshes a newly published catalog revision without reconnecting', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);
    const restaurantId = seedRestaurant(db);
    const integration = makeEnterpriseIntegration(
        db,
        'telegram',
        restaurantId
    );
    db.write(`channelIntegrations/${integration.id}`, integration, {
        merge: false,
    });
    const base = {
        integration,
        channel: 'telegram',
        externalConversationId: 'telegram-revision-rollover',
        customer: { name: 'Ada', phone: '+15551234567' },
        providerMetadata: { provider: 'telegram' },
    };
    const setupMessages = [
        'quiero 2 tacos y confirmar',
        'Ada Lovelace',
        '+15551234567',
        'recoger',
        'efectivo',
    ];
    for (const [index, text] of setupMessages.entries()) {
        await processChannelMessage({
            ...base,
            text,
            providerMessageId: `telegram-rollover-${index + 1}`,
        });
    }

    db.write('publicCatalogs/restaurant-a-menu', {
        revision: 'menu-v2',
        items: [{
            id: 'prod-taco',
            name: 'Taco',
            priceMinor: 3000,
            available: true,
        }],
    }, { merge: true });
    db.write('locations/restaurant-a', {
        currentCatalogRevision: 'menu-v2',
    }, { merge: true });

    const updatedQuote = await processChannelMessage({
        ...base, text: 'confirmo', providerMessageId: 'telegram-rollover-final',
    });
    assert.equal(db.collectionRows('orders').length, 0, 'A changed price requires another customer confirmation');
    assert.match(updatedQuote.replyText, /60/);
    const result = await processChannelMessage({
        ...base, text: 'confirmo', providerMessageId: 'telegram-rollover-reconfirmed',
    });
    const order = db.read(`orders/${result.orderId}`);
    const cachedIntegration = db.read(
        `channelIntegrations/${integration.id}`
    );
    const conversation = db.collectionRows('channelConversations')[0].data;

    assert.equal(order.catalogRevision, 'menu-v2');
    assert.equal(order.totalMinor, 6000);
    assert.equal(
        cachedIntegration.enterpriseRouting.catalogRevision,
        'menu-v2'
    );
    assert.equal(conversation.catalogRevision, 'menu-v2');
});

test('concurrent Twilio and Telegram provider duplicates create equivalent canonical effects exactly once', async () => {
    const records = [];
    for (const channel of ['whatsapp', 'telegram']) {
        const db = new MockFirestore();
        __setTestAdminDb(db);
        const restaurantId = seedRestaurant(db);
        const integration = makeEnterpriseIntegration(db, channel, restaurantId);
        const base = {
            integration,
            channel,
            externalConversationId: `${channel}-concurrent-customer`,
            customer: { name: 'Ada', phone: '+15551234567' },
            providerMetadata: {
                provider: channel === 'whatsapp' ? 'twilio' : 'telegram',
            },
        };
        const setupMessages = [
            'quiero 2 tacos y confirmar',
            'Ada Lovelace',
            '+15551234567',
            'recoger',
            'efectivo',
        ];
        for (const [index, text] of setupMessages.entries()) {
            await processChannelMessage({
                ...base,
                text,
                providerMessageId: `${channel}-concurrent-${index + 1}`,
            });
        }

        const results = await Promise.all([
            processChannelMessage({
                ...base,
                text: 'confirmo',
                providerMessageId: `${channel}-concurrent-final`,
            }),
            processChannelMessage({
                ...base,
                text: 'confirmo',
                providerMessageId: `${channel}-concurrent-final`,
            }),
        ]);
        const orders = db.collectionRows('orders');
        const finalWebhookEvents = db.collectionRows('channelWebhookEvents')
            .filter((row) =>
                row.data.providerMessageId === `${channel}-concurrent-final`
            );

        assert.equal(results.filter((result) => result.duplicate).length, 1);
        assert.equal(orders.length, 1);
        assert.equal(db.collectionRows('orderIdempotency').length, 1);
        assert.equal(db.collectionRows('orderEvents').length, 1);
        assert.equal(db.collectionRows('notificationOutbox').length, 1);
        assert.equal(db.collectionRows('customers').length, 1);
        assert.equal(db.collectionRows('customers')[0].data.totalOrders, 1);
        assert.equal(db.collectionRows('inventoryLedger').length, 0);
        assert.equal(finalWebhookEvents.length, 1);
        assert.equal(finalWebhookEvents[0].data.status, 'complete');

        const order = orders[0].data;
        records.push({
            orgId: order.orgId,
            locationId: order.locationId,
            status: order.status,
            currency: order.currency,
            timezone: order.timezone,
            catalogSlug: order.catalogSlug,
            catalogRevision: order.catalogRevision,
            items: order.items.map((item) => ({
                productId: item.productId,
                quantity: item.quantity,
                lineTotalMinor: item.lineTotalMinor,
            })),
            subtotalMinor: order.subtotalMinor,
            taxMinor: order.taxMinor,
            totalMinor: order.totalMinor,
        });
    }

    assert.deepEqual(records[0], records[1]);
});

test('Twilio and Telegram management authorize scoped multi-location members and reject forged scope', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);
    seedRestaurant(db);
    makeEnterpriseIntegration(db, 'whatsapp');
    db.write('locations/restaurant-b', {
        orgId: 'organization-a',
        name: 'Restaurant B',
        slug: 'restaurant-b-menu',
        publishState: 'published',
        legacyRestaurantId: 'restaurant-b',
    }, { merge: false });
    db.write('publicCatalogs/restaurant-b-menu', {
        orgId: 'organization-a',
        locationId: 'restaurant-b',
        published: true,
        revision: 'menu-b-v1',
        currency: 'MXN',
        timezone: 'America/Mexico_City',
        locale: 'es',
        taxMode: 'none',
        taxRateBps: 0,
        location: { name: 'Restaurant B' },
        items: [],
    }, { merge: false });
    db.write('organizations/organization-a/members/location-manager', {
        orgId: 'organization-a',
        userId: 'location-manager',
        role: 'location_manager',
        locationIds: ['restaurant-a'],
        status: 'active',
    }, { merge: false });
    db.write('organizations/organization-a/members/cashier-user', {
        orgId: 'organization-a',
        userId: 'cashier-user',
        role: 'cashier',
        locationIds: ['restaurant-a', 'restaurant-b'],
        status: 'active',
    }, { merge: false });
    __setTestAdminAuth({
        verifyIdToken: async (token) => {
            const users = {
                'member-token': {
                    uid: 'location-manager',
                    email_verified: true,
                },
                'cashier-token': {
                    uid: 'cashier-user',
                    email_verified: true,
                },
            };
            return users[token] || {
                uid: 'unknown-user',
                email_verified: true,
            };
        },
    });

    for (const handler of [
        twilioIntegrationHandler,
        telegramIntegrationHandler,
    ]) {
        const allowed = makeResponse();
        await handler(makeIntegrationApiRequest({
            action: 'get',
            locationId: 'restaurant-a',
            orgId: 'organization-a',
        }), allowed);
        assert.equal(allowed.statusCode, 200);

        const crossLocation = makeResponse();
        await handler(makeIntegrationApiRequest({
            action: 'get',
            locationId: 'restaurant-b',
            orgId: 'organization-a',
        }), crossLocation);
        assert.equal(crossLocation.statusCode, 403);

        const forgedOrg = makeResponse();
        await handler(makeIntegrationApiRequest({
            action: 'get',
            locationId: 'restaurant-a',
            orgId: 'organization-forged',
        }), forgedOrg);
        assert.equal(forgedOrg.statusCode, 403);

        const disallowedRole = makeResponse();
        await handler(makeIntegrationApiRequest({
            action: 'get',
            locationId: 'restaurant-a',
            orgId: 'organization-a',
        }, 'cashier-token'), disallowedRole);
        assert.equal(disallowedRole.statusCode, 403);
    }
});

test('legacy owner markers cannot restore revoked channel-management access', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);
    seedRestaurant(db);
    makeEnterpriseIntegration(db, 'telegram');
    db.write('organizations/organization-a', {
        legacyOwnerUid: 'legacy-owner',
    }, { merge: true });
    db.write('locations/restaurant-a', {
        legacyOwnerUid: 'legacy-owner',
    }, { merge: true });
    __setTestAdminAuth({
        verifyIdToken: async () => ({
            uid: 'legacy-owner',
            email_verified: true,
        }),
    });

    const response = makeResponse();
    await telegramIntegrationHandler(makeIntegrationApiRequest({
        action: 'get',
        locationId: 'restaurant-a',
        orgId: 'organization-a',
    }, 'legacy-owner-token'), response);

    assert.equal(response.statusCode, 403);
    assert.equal(
        db.read(
            'organizations/organization-a/members/legacy-owner'
        ),
        undefined
    );
});

test('failed atomic completion retries through the canonical receipt without split state', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);
    const { base, integration } = await prepareOrderForFinalConfirmation(
        db,
        'telegram',
        { enterprise: true }
    );
    db.failNextWrite(
        ({ path, data, transactional }) =>
            transactional &&
            path.startsWith('channelWebhookEvents/') &&
            data.status === 'complete' &&
            Boolean(data.orderId),
        'Injected atomic completion failure'
    );
    await assert.rejects(
        processChannelMessage({
            ...base,
            text: 'confirmo',
            providerMessageId: 'telegram-6',
        }),
        (error) => error.code === 'mock_write_failed'
    );

    const failedEvent = db.collectionRows('channelWebhookEvents')
        .find((row) => row.data.providerMessageId === 'telegram-6');
    const conversation = db.collectionRows('channelConversations')[0];
    const originalOrder = db.collectionRows('orders')[0];
    assert.equal(db.read(failedEvent.path).status, 'failed');
    assert.equal(db.read(conversation.path).step, 'final_confirm');
    assert.equal(db.read(conversation.path).status, 'active');
    assert.equal(db.collectionRows('orders').length, 1);

    const recovered = await processChannelMessage({
        integration,
        channel: 'telegram',
        externalConversationId: 'telegram-customer-1',
        text: 'confirmo',
        providerMessageId: 'telegram-6',
    });

    assert.equal(recovered.duplicate, false);
    assert.equal(recovered.orderId, originalOrder.id);
    assert.equal(db.collectionRows('orders').length, 1);
    assert.equal(db.collectionRows('orderIdempotency').length, 1);
    assert.equal(db.collectionRows('customers')[0].data.totalOrders, 1);
    assert.equal(db.read(failedEvent.path).status, 'complete');
    assert.equal(db.read(failedEvent.path).retryCount, 1);
    assert.equal(db.read(conversation.path).step, 'complete');
    assert.equal(db.read(conversation.path).lastOrderId, originalOrder.id);
    const eventMessages = db.collectionRows(`${conversation.path}/messages`)
        .filter((message) => message.data.eventKey === failedEvent.id);
    assert.deepEqual(
        eventMessages.map((message) => message.data.role).sort(),
        ['assistant', 'customer']
    );
});

test('post-commit assistant failure cannot fail or regress a completed event', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);
    const { base, integration } = await prepareOrderForFinalConfirmation(
        db,
        'telegram',
        {
            enterprise: true,
            externalConversationId: 'telegram-post-commit-failure',
        }
    );
    db.failNextWrite(
        ({ path, data, transactional }) =>
            transactional &&
            path.includes('/messages/') &&
            data.role === 'assistant' &&
            Boolean(data.metadata?.orderId),
        'Injected assistant transcript failure'
    );

    const result = await processChannelMessage({
        ...base,
        text: 'confirmo',
        providerMessageId: 'telegram-post-commit-6',
    });
    const event = db.collectionRows('channelWebhookEvents')
        .find((row) =>
            row.data.providerMessageId === 'telegram-post-commit-6'
        );
    const conversation = db.collectionRows('channelConversations')[0];
    assert.equal(result.duplicate, false);
    assert.equal(db.read(event.path).status, 'complete');
    assert.equal(db.read(conversation.path).step, 'complete');
    assert.equal(db.collectionRows('orders').length, 1);

    const duplicate = await processChannelMessage({
        integration,
        channel: 'telegram',
        externalConversationId: base.externalConversationId,
        text: 'confirmo',
        providerMessageId: 'telegram-post-commit-6',
    });
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.orderId, result.orderId);
    assert.equal(db.read(event.path).status, 'complete');
    assert.equal(db.read(conversation.path).step, 'complete');
    assert.equal(db.collectionRows('orders').length, 1);
    assert.equal(
        db.collectionRows(`${conversation.path}/messages`)
            .filter((message) => message.data.eventKey === event.id)
            .length,
        1
    );
});

test('a distinct confirmation after completion reuses the order without regressing state', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);
    const { integration, orders } = await completeOrder(db, 'telegram', {
        enterprise: true,
    });
    const conversation = db.collectionRows('channelConversations')[0];

    const repeatedConfirmation = await processChannelMessage({
        integration,
        channel: 'telegram',
        externalConversationId: 'telegram-customer-1',
        text: 'confirmo',
        providerMessageId: 'telegram-distinct-confirmation',
    });

    assert.equal(repeatedConfirmation.duplicate, false);
    assert.equal(repeatedConfirmation.orderId, orders[0].id);
    assert.equal(db.collectionRows('orders').length, 1);
    assert.equal(db.read(conversation.path).step, 'complete');
    assert.equal(db.read(conversation.path).status, 'complete');
    assert.equal(db.read(conversation.path).lastOrderId, orders[0].id);
});

test('canonical-only retail products are discoverable and ordered through a confirmed quote', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);
    seedRestaurant(db);
    const integration = makeEnterpriseIntegration(db, 'whatsapp');
    db.store.delete('products/prod-taco');
    db.write('locations/restaurant-a', { businessType: 'retail_packaged' }, { merge: true });
    db.write('publicCatalogs/restaurant-a-menu', {
        items: [{ id: 'milk-1l', name: 'Leche 1 litro', priceMinor: 2800, available: true }],
    }, { merge: true });
    const base = { integration, channel: 'whatsapp', externalConversationId: 'canonical-only-retail', customer: { name: 'Ada', phone: '+15551234567' }, providerMetadata: { provider: 'twilio' } };
    const menu = await processChannelMessage({ ...base, text: 'menu', providerMessageId: 'retail-menu' });
    assert.match(menu.replyText, /Leche 1 litro/);
    let quote;
    for (const [index, text] of ['1 Leche 1 litro y confirmar', 'Ada', '+15551234567', 'recoger', 'efectivo'].entries()) {
        quote = await processChannelMessage({ ...base, text, providerMessageId: `retail-setup-${index}` });
    }
    assert.match(quote.replyText, /TOTAL:.*28/);
    assert.equal(db.collectionRows('orders').length, 0);
    const result = await processChannelMessage({ ...base, text: 'confirmo', providerMessageId: 'retail-final' });
    assert.equal(db.read(`orders/${result.orderId}`).totalMinor, 2800);
    assert.equal(db.collectionRows('orders').length, 1);
});

for (const channel of ['whatsapp', 'telegram']) {
    for (const changedAfterQuote of [false, true]) {
        test(`${channel} scheduling handoff preserves the cart ${changedAfterQuote ? 'when ASAP is disabled after quoting' : 'when a window is required initially'}`, async () => {
            const db = new MockFirestore();
            __setTestAdminDb(db);
            try {
                let base;
                if (changedAfterQuote) {
                    ({ base } = await prepareOrderForFinalConfirmation(db, channel, { enterprise: true }));
                    assert.ok(db.collectionRows('channelConversations')[0].data.orderDetails.quote);
                } else {
                    seedRestaurant(db);
                    const integration = makeEnterpriseIntegration(db, channel);
                    base = { integration, channel, externalConversationId: `${channel}-scheduled-customer`, customer: { name: 'Ada', phone: '+15551234567' }, providerMetadata: { provider: integration.provider } };
                }
                db.write('locations/restaurant-a', { deliveryPolicy: { fulfillmentWindows: { pickup: { allowAsap: false, windows: [{ id: 'morning', label: 'Mañana', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: '09:00', endTime: '11:00' }] } } } }, { merge: true });
                let result;
                if (!changedAfterQuote) {
                    for (const [index, text] of ['quiero 2 tacos y confirmar', 'Ada Lovelace', '+15551234567', 'recoger', 'efectivo'].entries()) {
                        result = await processChannelMessage({ ...base, text, providerMessageId: `${channel}-schedule-${index}` });
                    }
                } else result = await processChannelMessage({ ...base, text: 'confirmo', providerMessageId: `${channel}-schedule-confirm` });
                assert.match(result.replyText, /https:\/\/ordenai\.cloud\/menu\/restaurant-a-menu/);
                assert.match(result.replyText, /Selecciona allí los productos, la fecha y la franja horaria/);
                assert.match(result.replyText, /no se transfiere al catálogo/);
                assert.match(result.replyText, /No se ha registrado ningún pedido/);
                assert.equal(db.collectionRows('orders').length, 0);
                assert.equal(db.collectionRows('notificationOutbox').length, 0);
                const conversation = db.collectionRows('channelConversations')[0].data;
                assert.equal(conversation.step, 'collecting');
                assert.equal(conversation.orderDetails.quote, undefined);
                assert.deepEqual(conversation.cart.map(item => [item.productId, item.quantity]), [['prod-taco', 2]]);
                assert.ok(db.collectionRows('channelWebhookEvents').every(event => event.data.status === 'complete'));
                const retried = await processChannelMessage({ ...base, text: 'confirmar', providerMessageId: `${channel}-schedule-retry` });
                assert.match(retried.replyText, /https:\/\/ordenai\.cloud\/menu\/restaurant-a-menu/);
                assert.equal(db.collectionRows('orders').length, 0);
                assert.equal(db.collectionRows('channelConversations')[0].data.cart[0].quantity, 2);
            } finally { __clearTestAdmin(); }
        });
    }
}

test('retail channel parsing preserves package identity and typed fractional quantities', () => {
    const variants = [{ id: 'cola-600', name: 'Coca Cola 600 ml', price: 18 }, { id: 'cola-2l', name: 'Coca Cola 2 L', price: 38 }];
    const selected = channelEngineTest.parseRequestedItems('2 Coca Cola 600 ml', variants);
    assert.deepEqual(selected.map(item => [item.productId, item.quantity]), [['cola-600', 2]]);
    assert.throws(() => channelEngineTest.parseRequestedItems('Coca Cola', variants), error => error.code === 'channel_product_ambiguous');
    assert.throws(() => channelEngineTest.parseRequestedItems('0.5 Azucar', [{ id: 'sugar', name: 'Azucar', price: 30 }]), error => error.code === 'channel_quantity_invalid');
    const weighted = channelEngineTest.parseRequestedItems('0.5 kg Azucar', [{ id: 'sugar', name: 'Azucar', saleUnit: 'kg', price: 30 }]);
    assert.equal(weighted[0].quantityScaled, 500);
    assert.equal(weighted[0].saleUnit, 'kg');
    assert.equal(weighted[0].quantity, 0.5);
    const sugar = [{ id: 'sugar', name: 'Azucar', saleUnit: 'kg', price: 30 }];
    assert.equal(channelEngineTest.parseRequestedItems('250 g de Azucar', sugar)[0].quantityScaled, 250);
    assert.equal(channelEngineTest.parseRequestedItems('1.001 kg Azucar', sugar)[0].quantityScaled, 1001);
    assert.equal(channelEngineTest.parseRequestedItems('0,5 kg Azucar', sugar)[0].quantityScaled, 500);
    assert.throws(() => channelEngineTest.parseRequestedItems('250 ml Azucar', sugar), error => error.code === 'channel_quantity_invalid');
    assert.throws(() => channelEngineTest.parseRequestedItems('-5 kg Azucar', sugar), error => error.code === 'channel_quantity_invalid');
    assert.throws(() => channelEngineTest.parseRequestedItems('0.0001 kg Azucar', sugar), error => error.code === 'channel_quantity_invalid');
});

test('empty channel text does not create an order', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);
    seedRestaurant(db);

    const result = await processChannelMessage({
        integration: makeIntegration('telegram'),
        channel: 'telegram',
        externalConversationId: 'telegram-empty-text',
        text: '',
        providerMessageId: 'telegram-empty-1',
    });

    assert.equal(result.orderId, null);
    assert.equal(db.collectionRows('orders').length, 0);
});

test('manual Twilio connect creates a webhook-only integration without storing the raw secret', async () => {
    const db = new MockFirestore();

    const result = await connectManualTwilio(db, '+1 (555) 765-4321');
    const integrationRow = db.collectionRows('channelIntegrations')[0].data;
    const rawSecret = new URL(result.webhookUrl).searchParams.get('secret');

    assert.equal(result.integration.status, 'webhook_manual_required');
    assert.equal(result.integration.setupMode, 'manual_webhook');
    assert.equal(result.integration.senderId, 'whatsapp:+15557654321');
    assert.equal(result.integration.routingMode, 'enterprise');
    assert.deepEqual(result.integration.enterpriseRouting, {
        orgId: 'organization-a',
        locationId: 'restaurant-a',
        catalogSlug: 'restaurant-a-menu',
        catalogRevision: 'menu-v1',
    });
    assert.equal(result.webhookUrl.startsWith('https://ordenai.cloud/api/channels/twilio-whatsapp'), true);
    assert.equal(Boolean(integrationRow.webhookSecretHash), true);
    assert.equal(JSON.stringify(integrationRow).includes(rawSecret), false);
    assert.equal(integrationRow.accountSid, undefined);
    assert.equal(integrationRow.apiKeySid, undefined);
    assert.equal(integrationRow.encryptedApiKeySecret, undefined);
    assert.equal(Boolean(integrationRow.encryptedAuthToken), true);
    assert.equal(
        JSON.stringify(integrationRow).includes(TEST_TWILIO_AUTH_TOKEN),
        false
    );
});

test('Twilio connect rejects tokenless webhook setup before persisting an integration', async () => {
    const db = new MockFirestore();
    __setTestAdminDb(db);
    seedRestaurant(db);
    makeEnterpriseIntegration(db, 'whatsapp');
    const scope = await resolveEnterpriseChannelScope(db, 'restaurant-a');

    await assert.rejects(
        twilioIntegrationTest.connectManualIntegration(
            {
                headers: { host: 'localhost:5173' },
                url: '/api/integrations/twilio',
            },
            {
                restaurantId: 'restaurant-a',
                senderId: '+15557654321',
            },
            scope
        ),
        (error) =>
            error.code === 'twilio_auth_token_required' &&
            error.statusCode === 400
    );
    assert.equal(db.collectionRows('channelIntegrations').length, 0);
});

test('valid Twilio webhook activates manual integration and creates exactly one dashboard order', async () => {
    const db = new MockFirestore();
    const result = await connectManualTwilio(db);
    const integrationId = new URL(result.webhookUrl).searchParams.get('integrationId');
    const basePayload = {
        AccountSid: 'ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        From: 'whatsapp:+15551234567',
        To: 'whatsapp:+15557654321',
        ProfileName: 'Ada',
    };
    const messages = [
        'quiero 2 tacos y confirmar',
        'Ada Lovelace',
        '+15551234567',
        'recoger',
        'efectivo',
        'confirmo',
    ];

    for (const [index, Body] of messages.entries()) {
        const res = await callTwilioWebhook(result.webhookUrl, {
            ...basePayload,
            Body,
            MessageSid: `SMmanual${index}`,
        });
        assert.equal(res.statusCode, 200);
    }

    const integration = db.read(`channelIntegrations/${integrationId}`);
    const orders = db.collectionRows('orders').map((row) => row.data);
    assert.equal(integration.status, 'active');
    assert.ok(integration.lastInboundAt);
    assert.equal(orders.length, 1);
    assert.equal(orders[0].sourceChannel, 'whatsapp');
    assert.equal(orders[0].status, 'pending');
    assert.equal(orders[0].providerMetadata.provider, 'twilio');

    await callTwilioWebhook(result.webhookUrl, {
        ...basePayload,
        Body: 'confirmo',
        MessageSid: 'SMmanual5',
    });
    assert.equal(db.collectionRows('orders').length, 1);
});

test('production Twilio verification binds the exact URL/body and rejects tokenless legacy setup', async () => {
    const previousVercelEnv = process.env.VERCEL_ENV;
    const previousRequirement = process.env.REQUIRE_TWILIO_SIGNATURE;
    process.env.VERCEL_ENV = 'production';
    process.env.REQUIRE_TWILIO_SIGNATURE = 'false';
    try {
        const db = new MockFirestore();
        const connected = await connectManualTwilio(db);
        const payload = {
            AccountSid: 'ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            From: 'whatsapp:+15551234567',
            To: 'whatsapp:+15557654321',
            ProfileName: 'Ada',
            Body: 'menu',
            MessageSid: 'SMsignedexact',
        };

        const valid = await callTwilioWebhook(connected.webhookUrl, payload);
        assert.equal(valid.statusCode, 200);

        const changedUrl = new URL(connected.webhookUrl);
        changedUrl.searchParams.set('unexpected', '1');
        const wrongUrl = await callTwilioWebhook(
            changedUrl.toString(),
            payload,
            { signedUrl: connected.webhookUrl }
        );
        assert.equal(wrongUrl.statusCode, 403);

        const changedBody = { ...payload, Body: 'confirmar' };
        const wrongBody = await callTwilioWebhook(
            connected.webhookUrl,
            changedBody,
            { signedBody: payload }
        );
        assert.equal(wrongBody.statusCode, 403);

        const integrationRow = db.collectionRows('channelIntegrations')[0];
        const tokenlessData = { ...integrationRow.data };
        delete tokenlessData.encryptedAuthToken;
        db.write(integrationRow.path, tokenlessData, { merge: false });
        const tokenless = await callTwilioWebhook(
            connected.webhookUrl,
            { ...payload, MessageSid: 'SMtokenless' },
            { omitSignature: true }
        );
        assert.equal(tokenless.statusCode, 503);
        assert.equal(db.collectionRows('orders').length, 0);
    } finally {
        if (previousVercelEnv === undefined) {
            delete process.env.VERCEL_ENV;
        } else {
            process.env.VERCEL_ENV = previousVercelEnv;
        }
        if (previousRequirement === undefined) {
            delete process.env.REQUIRE_TWILIO_SIGNATURE;
        } else {
            process.env.REQUIRE_TWILIO_SIGNATURE = previousRequirement;
        }
    }
});

test('Twilio webhook rejects wrong secret, wrong sender, disabled integration, and empty text without orders', async () => {
    const wrongSecretDb = new MockFirestore();
    const wrongSecret = await connectManualTwilio(wrongSecretDb);
    const wrongSecretUrl = new URL(wrongSecret.webhookUrl);
    wrongSecretUrl.searchParams.set('secret', 'wrong-secret');
    const wrongSecretRes = await callTwilioWebhook(wrongSecretUrl.toString(), {
        From: 'whatsapp:+15551234567',
        To: 'whatsapp:+15557654321',
        Body: 'quiero tacos',
        MessageSid: 'SMwrongsecret',
    });
    assert.equal(wrongSecretRes.statusCode, 403);
    assert.equal(wrongSecretDb.collectionRows('orders').length, 0);

    const wrongSenderDb = new MockFirestore();
    const wrongSender = await connectManualTwilio(wrongSenderDb);
    await callTwilioWebhook(wrongSender.webhookUrl, {
        From: 'whatsapp:+15551234567',
        To: 'whatsapp:+10000000000',
        Body: 'quiero tacos',
        MessageSid: 'SMwrongsender',
    });
    assert.equal(wrongSenderDb.collectionRows('orders').length, 0);
    assert.equal(wrongSenderDb.collectionRows('channelIntegrations')[0].data.status, 'webhook_manual_required');

    const emptyTextDb = new MockFirestore();
    const emptyText = await connectManualTwilio(emptyTextDb);
    await callTwilioWebhook(emptyText.webhookUrl, {
        From: 'whatsapp:+15551234567',
        To: 'whatsapp:+15557654321',
        Body: ' ',
        MessageSid: 'SMempty',
    });
    assert.equal(emptyTextDb.collectionRows('orders').length, 0);
    assert.equal(emptyTextDb.collectionRows('channelIntegrations')[0].data.status, 'webhook_manual_required');

    const disabledDb = new MockFirestore();
    const disabled = await connectManualTwilio(disabledDb);
    const disabledIntegrationId = new URL(disabled.webhookUrl).searchParams.get('integrationId');
    disabledDb.write(`channelIntegrations/${disabledIntegrationId}`, { status: 'disabled' }, { merge: true });
    await callTwilioWebhook(disabled.webhookUrl, {
        From: 'whatsapp:+15551234567',
        To: 'whatsapp:+15557654321',
        Body: 'quiero tacos',
        MessageSid: 'SMdisabled',
    });
    assert.equal(disabledDb.collectionRows('orders').length, 0);
});

test('Twilio connect fetches the sender before saving and does not require senderId in the request body', async (t) => {
    const db = new MockFirestore();
    __setTestAdminDb(db);
    seedRestaurant(db);
    makeEnterpriseIntegration(db, 'whatsapp');

    const sender = {
        sid: 'XEaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        sender_id: 'whatsapp:+15557654321',
        status: 'ONLINE',
        account_sid: 'ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        profile: { name: 'OrdenAI Test' },
    };
    const fetchCalls = [];
    const originalFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = originalFetch;
    });
    globalThis.fetch = async (url, options = {}) => {
        fetchCalls.push({ url: String(url), options });
        return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ senders: [sender], ...sender }),
        };
    };

    const result = await twilioIntegrationTest.connectIntegration(
        { headers: { host: 'localhost:5173' }, url: '/api/integrations/twilio' },
        {
            restaurantId: 'restaurant-a',
            accountSid: 'ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            apiKeySid: 'SKaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            apiKeySecret: 'secret',
            authToken: TEST_TWILIO_AUTH_TOKEN,
            senderSid: sender.sid,
        },
        await resolveEnterpriseChannelScope(db, 'restaurant-a')
    );

    assert.equal(result.integration.status, 'active');
    assert.equal(result.integration.senderId, 'whatsapp:+15557654321');
    assert.equal(result.webhookUrl.startsWith('https://ordenai.cloud/api/channels/twilio-whatsapp'), true);
    assert.equal(fetchCalls.some((call) => call.url.includes(`/Senders/${sender.sid}`)), true);
    assert.equal(fetchCalls.some((call) => new URL(call.url).searchParams.get('Channel') === 'whatsapp'), true);
    assert.equal(db.collectionRows('channelIntegrations').length, 1);
});

test('Twilio webhook setup failures cannot persist or return an echoed callback secret', async (t) => {
    const db = new MockFirestore();
    __setTestAdminDb(db);
    seedRestaurant(db);
    makeEnterpriseIntegration(db, 'whatsapp');

    const sender = {
        sid: 'XEbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        sender_id: 'whatsapp:+15557654321',
        status: 'ONLINE',
        account_sid: 'ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        profile: { name: 'OrdenAI Test' },
    };
    let echoedCallbackUrl = '';
    const originalFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = originalFetch;
    });
    globalThis.fetch = async (_url, options = {}) => {
        if (options.method === 'POST') {
            echoedCallbackUrl = JSON.parse(options.body)
                .configuration.webhook.callbackUrl;
            return {
                ok: false,
                status: 400,
                text: async () => JSON.stringify({
                    message: `Rejected callback ${echoedCallbackUrl}`,
                }),
            };
        }
        return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ senders: [sender], ...sender }),
        };
    };

    const result = await twilioIntegrationTest.connectIntegration(
        { headers: { host: 'localhost:5173' }, url: '/api/integrations/twilio' },
        {
            restaurantId: 'restaurant-a',
            accountSid: 'ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            apiKeySid: 'SKaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            apiKeySecret: 'secret',
            authToken: TEST_TWILIO_AUTH_TOKEN,
            senderSid: sender.sid,
        },
        await resolveEnterpriseChannelScope(db, 'restaurant-a')
    );

    const rawSecret = new URL(echoedCallbackUrl).searchParams.get('secret');
    const integrationRow = db.collectionRows('channelIntegrations')[0].data;
    assert.equal(result.integration.status, 'webhook_manual_required');
    assert.equal(result.webhookSetup.ok, false);
    assert.match(result.webhookSetup.message, /configure it manually/i);
    assert.equal(JSON.stringify(result.webhookSetup).includes(rawSecret), false);
    assert.equal(JSON.stringify(integrationRow).includes(rawSecret), false);
    assert.equal(
        integrationRow.lastVerificationResult.message,
        result.webhookSetup.message
    );
});

test('legacy Twilio sender listing filters to the WhatsApp channel', async (t) => {
    const sender = {
        sid: 'XEaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        sender_id: 'whatsapp:+15557654321',
        status: 'ONLINE',
        account_sid: 'ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    };
    const fetchCalls = [];
    const originalFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = originalFetch;
    });
    globalThis.fetch = async (url, options = {}) => {
        fetchCalls.push({ url: String(url), options });
        return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ senders: [sender] }),
        };
    };

    const senders = await twilioIntegrationTest.listSenders({
        accountSid: 'ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        apiKeySid: 'SKaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        apiKeySecret: 'secret',
    });
    const senderListUrls = fetchCalls
        .map((call) => new URL(call.url))
        .filter((url) => url.pathname.endsWith('/Channels/Senders'));

    assert.equal(senders.length, 1);
    assert.equal(senderListUrls.length, 2);
    assert.equal(senderListUrls.every((url) => url.searchParams.get('Channel') === 'whatsapp'), true);
});

test('Telegram connect configures webhook with ordenai.cloud and a secret token', async (t) => {
    const db = new MockFirestore();
    __setTestAdminDb(db);
    seedRestaurant(db);
    makeEnterpriseIntegration(db, 'telegram');
    const fetchCalls = [];
    const originalFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = originalFetch;
    });
    globalThis.fetch = async (url, options = {}) => {
        fetchCalls.push({ url: String(url), options });
        if (String(url).includes('/getMe')) {
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    ok: true,
                    result: {
                        id: 123,
                        is_bot: true,
                        first_name: 'OrdenAI Orders',
                        username: 'ordenai_orders_bot',
                    },
                }),
            };
        }
        return {
            ok: true,
            status: 200,
            json: async () => ({ ok: true, result: true }),
        };
    };

    const result = await telegramIntegrationTest.connectIntegration(
        { headers: { host: 'localhost:5173' }, url: '/api/integrations/telegram' },
        {
            restaurantId: 'restaurant-a',
            botToken: '123:ABC',
        },
        await resolveEnterpriseChannelScope(db, 'restaurant-a')
    );
    const setWebhookCall = fetchCalls.find((call) => call.url.includes('/setWebhook'));
    const payload = JSON.parse(setWebhookCall.options.body);

    assert.equal(result.webhookUrl.startsWith('https://ordenai.cloud/api/channels/telegram/'), true);
    assert.equal(payload.url, result.webhookUrl);
    assert.equal(typeof payload.secret_token, 'string');
    assert.ok(payload.secret_token.length > 20);
    assert.equal(result.integration.routingMode, 'enterprise');
    assert.deepEqual(result.integration.enterpriseRouting, {
        orgId: 'organization-a',
        locationId: 'restaurant-a',
        catalogSlug: 'restaurant-a-menu',
        catalogRevision: 'menu-v1',
    });
});
