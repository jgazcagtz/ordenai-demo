import { randomUUID } from 'node:crypto';
import { getAdminDb, FieldValue } from './_firebaseAdmin.js';
import { clampText, getSourceLabel } from './_channelUtils.js';
import { shortHash } from './_channelSecurity.js';
import { createCanonicalOrderFromChannel, createCanonicalQuote } from './_orderCore.js';
import { loadPublishedCatalogItems, normalizeSaleQuantity } from './_commercePrimitives.js';
import { normalizeBusinessProfile } from '../shared/businessProfiles.js';
import { PUBLIC_ORIGIN } from '../shared/marketing-content.js';
import {
    resolveEnterpriseChannelRouting,
    resolveEnterpriseChannelScope,
} from './_channelEnterpriseRouting.js';
import { formatMajorCurrency, formatMinorCurrency, minorToMajorUnits, normalizeCurrencyCode } from './_currency.js';
import {
    getTenantOrderRouting,
    ORDER_ROUTING_MODES,
} from './_tenantOrderRouting.js';

const CONVERSATION_COLLECTION = 'channelConversations';
const WEBHOOK_EVENT_COLLECTION = 'channelWebhookEvents';
const MAX_MENU_ITEMS = 10;
const WEBHOOK_PROCESSING_LEASE_MS = 60_000;
const CONVERSATION_PROCESSING_LEASE_MS = 60_000;
const CONVERSATION_PROCESSING_WAIT_MS = 20_000;

function legacyChannelOrdersEnabled() {
    return process.env.ORDENAI_ALLOW_LEGACY_CHANNEL_ORDERS === 'true';
}

function channelRoutingError() {
    const error = new Error(
        'This channel integration must be reconnected before it can receive orders'
    );
    error.code = 'channel_enterprise_routing_required';
    error.statusCode = 409;
    return error;
}

function hasEnterpriseRoutingMarker(integration) {
    const routing = integration?.enterpriseRouting || integration || {};
    return integration?.enterpriseRouting !== undefined ||
        integration?.routingMode === 'enterprise' ||
        [
            routing.orgId,
            routing.locationId,
            routing.catalogSlug,
            routing.catalogRevision,
        ].some(Boolean);
}

function getEnterpriseScope(integration) {
    const routing = integration?.enterpriseRouting || integration || {};
    const values = [
        routing.orgId,
        routing.locationId,
        routing.catalogSlug,
        routing.catalogRevision,
    ];
    const hasRoutingMarker = hasEnterpriseRoutingMarker(integration);
    if (!hasRoutingMarker) return {};
    if (values.some((value) => !value)) {
        throw new Error('Channel enterprise routing must be configured atomically');
    }
    return {
        orgId: routing.orgId,
        locationId: routing.locationId,
        catalogSlug: routing.catalogSlug,
        catalogRevision: routing.catalogRevision,
        schemaVersion: 1,
    };
}

async function resolveTenantChannelRollback(db, integration) {
    let scope;
    if (hasEnterpriseRoutingMarker(integration)) {
        const configured = getEnterpriseScope(integration);
        scope = await resolveEnterpriseChannelScope(db, configured.locationId);
        if (
            scope.orgId !== configured.orgId ||
            scope.locationId !== configured.locationId
        ) {
            throw new Error(
                'Channel integration tenant scope does not match its location'
            );
        }
    } else {
        try {
            scope = await resolveEnterpriseChannelScope(
                db,
                integration.restaurantId
            );
        } catch (error) {
            if (
                error?.code === 'channel_enterprise_location_required' ||
                error?.code === 'channel_location_ambiguous'
            ) {
                return null;
            }
            throw error;
        }
    }

    const policy = await getTenantOrderRouting(db, scope.orgId);
    if (
        policy.mode !==
        ORDER_ROUTING_MODES.LEGACY_CHANNEL_COMPATIBILITY
    ) {
        return null;
    }
    return Object.freeze({
        orgId: scope.orgId,
        locationId: scope.locationId,
        schemaVersion: 1,
    });
}

async function refreshEnterpriseRouting(db, integration) {
    if (!hasEnterpriseRoutingMarker(integration)) return integration;
    const previous = integration.enterpriseRouting || integration;
    const locationSelector =
        previous.locationId ||
        integration.locationId ||
        integration.restaurantId;
    const current = await resolveEnterpriseChannelRouting(db, locationSelector);
    if (
        (previous.orgId && previous.orgId !== current.orgId) ||
        (previous.locationId && previous.locationId !== current.locationId)
    ) {
        throw new Error(
            'Channel integration tenant scope does not match its location'
        );
    }

    const changed = ['orgId', 'locationId', 'catalogSlug', 'catalogRevision']
        .some((field) => previous[field] !== current[field]);
    if (changed && integration.id) {
        const integrationRef = integration.ref ||
            db.collection('channelIntegrations').doc(integration.id);
        const snapshot = await integrationRef.get();
        if (snapshot.exists) {
            await integrationRef.update({
                routingMode: 'enterprise',
                orgId: current.orgId,
                locationId: current.locationId,
                enterpriseRouting: current,
                updatedAt: FieldValue.serverTimestamp(),
            });
        }
    }
    return {
        ...integration,
        routingMode: 'enterprise',
        orgId: current.orgId,
        locationId: current.locationId,
        enterpriseRouting: current,
    };
}

const quantityWords = new Map([
    ['un', 1],
    ['una', 1],
    ['uno', 1],
    ['dos', 2],
    ['tres', 3],
    ['cuatro', 4],
    ['cinco', 5],
    ['seis', 6],
    ['siete', 7],
    ['ocho', 8],
    ['nueve', 9],
    ['diez', 10],
]);

function normalizeText(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function moneyContext(config = {}) {
    let currency = 'MXN';
    try {
        currency = normalizeCurrencyCode(
            config.currencyCode || config.currency || currency
        );
    } catch {
        // Legacy configurations without a valid currency retain the pilot default.
    }
    return {
        currency,
        locale: String(config.defaultLanguage || config.locale || 'es'),
    };
}

function price(value, money = moneyContext()) {
    return formatMajorCurrency(value || 0, money.currency, money.locale);
}

function parseOrderType(text) {
    const normalized = normalizeText(text);
    if (/(domicilio|delivery|direccion|enviar|envio)/.test(normalized)) return 'delivery';
    if (/(recoger|pickup|pick up|para llevar|llevar|take away)/.test(normalized)) return 'pickup';
    if (/(comer aqui|mesa|dine in|restaurante|local)/.test(normalized)) return 'dine-in';
    return null;
}

function parsePaymentMethod(text) {
    const normalized = normalizeText(text);
    if (/(efectivo|cash)/.test(normalized)) return 'cash';
    if (/paypal/.test(normalized)) return 'paypal';
    if (/(mercado|mp|mercado pago|tarjeta|card)/.test(normalized)) return 'mercado_pago';
    return null;
}

function isYes(text) {
    return /^(si|sí|yes|confirmo|confirmar|ok|dale|listo|finalizar|hacer pedido|pedido)$/i.test(String(text || '').trim());
}

function isNo(text) {
    return /^(no|cancelar|cancela|stop)$/i.test(String(text || '').trim());
}

function wantsMenu(text) {
    const normalized = normalizeText(text);
    return !normalized || /(menu|men[uú]|carta|productos|ordenar|pedido|start|hola|buenas)/.test(normalized);
}

function wantsReset(text) {
    const normalized = normalizeText(text);
    return /^\/?start$/.test(normalized) || /(nuevo pedido|reiniciar|reset|empezar de nuevo)/.test(normalized);
}

function wantsCheckout(text) {
    const normalized = normalizeText(text);
    return /(confirmar|confirmo|finalizar|checkout|listo|hacer pedido|terminar|pedir ya)/.test(normalized);
}

function cleanProduct(product, id) {
    return {
        id,
        name: String(product.name || 'Producto'),
        price: Number(product.price || 0),
        category: String(product.category || 'Menu'),
        description: product.description ? String(product.description) : '',
        imageUrl: product.imageUrl ? String(product.imageUrl) : undefined,
        available: product.available !== false,
    };
}

async function loadRestaurantData(db, restaurantId) {
    const [configSnap, productsSnap, categoriesSnap] = await Promise.all([
        db.collection('chatbotConfigs').doc(restaurantId).get(),
        db.collection('products').where('restaurantId', '==', restaurantId).get(),
        db.collection('categories').where('restaurantId', '==', restaurantId).get(),
    ]);

    const products = productsSnap.docs
        .map((doc) => cleanProduct(doc.data(), doc.id))
        .filter((product) => product.available);

    const categories = categoriesSnap.docs.map((doc) => ({
        id: doc.id,
        name: String(doc.data().name || 'Menu'),
        order: Number(doc.data().order || 0),
    }));

    return {
        config: configSnap.exists ? configSnap.data() : {},
        products,
        categories,
    };
}

async function loadChannelCatalog(db, integration) {
    const routing = getEnterpriseScope(integration);
    if (!routing.orgId || integration.tenantRollbackScope) return loadRestaurantData(db, integration.restaurantId);
    const scope = await resolveEnterpriseChannelScope(db, routing.locationId);
    const { capabilities } = normalizeBusinessProfile(scope.location);
    const snapshot = await db.collection('publicCatalogs').doc(routing.catalogSlug).get();
    const data = snapshot.data() || {};
    if (!snapshot.exists || data.published !== true || data.orgId !== routing.orgId || data.locationId !== routing.locationId || data.revision !== routing.catalogRevision) throw channelRoutingError();
    const catalog = await loadPublishedCatalogItems({ ...data, slug: routing.catalogSlug }, { db });
    const currency = normalizeCurrencyCode(catalog.currency || scope.location.currency);
    const products = (catalog.items || []).filter((item) => item.available !== false).map((item) => ({
        ...item,
        name: item.packLabel && !String(item.name).includes(item.packLabel) ? `${item.name} ${item.packLabel}` : item.name,
        price: minorToMajorUnits(item.priceMinor, currency),
        category: item.categoryId || 'Catalog',
    }));
    return {
        products,
        categories: catalog.categories || [],
        config: {
            currencyCode: currency,
            defaultLanguage: scope.location.locale || 'es',
            welcomeMessage: catalog.welcomeMessage || 'Hola. ¿Qué deseas pedir?',
            fulfillmentMethods: catalog.fulfillmentMethods || scope.location.fulfillmentMethods || ['pickup'],
            deliveryPolicy: scope.location.deliveryPolicy || {},
            serviceRequests: capabilities.serviceRequests,
            publicSlug: routing.catalogSlug,
        },
    };
}

function getMenuSummary(products, categories, money) {
    if (!products.length) {
        return 'Todavia no hay productos disponibles en el menu. Por favor contacta al restaurante.';
    }

    const categoryOrder = new Map(categories.map((category) => [category.name, category.order]));
    const sortedProducts = [...products].sort((a, b) => {
        const byCategory = (categoryOrder.get(a.category) || 0) - (categoryOrder.get(b.category) || 0);
        if (byCategory !== 0) return byCategory;
        return a.name.localeCompare(b.name);
    });

    const lines = sortedProducts.slice(0, MAX_MENU_ITEMS).map((product) => {
        const description = product.description ? ` - ${product.description}` : '';
        return `- ${product.name}: ${price(product.price, money)}${description}`;
    });

    const more = sortedProducts.length > MAX_MENU_ITEMS
        ? `\n\nHay ${sortedProducts.length - MAX_MENU_ITEMS} productos mas disponibles. Dime que se te antoja y te ayudo.`
        : '';

    return `Este es el menu disponible:\n${lines.join('\n')}${more}`;
}

function parseQuantityForProduct(text, productName) {
    const normalized = String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const productTokens = normalizeText(productName).split(' ').filter(Boolean);
    const firstToken = productTokens[0] || '';
    const index = firstToken ? normalized.indexOf(firstToken) : -1;
    const beforeProduct = index >= 0 ? normalized.slice(0, index).trim() : '';
    const numericMatch = beforeProduct.match(/(?:^|\s)([+-]?\d+(?:[.,]\d+)?)\s*(kg|g|l|ml|kilos?|litros?)?\s*(?:de\s*)?$/);
    if (numericMatch) {
        return { amount: numericMatch[1].replace(',', '.'), unit: numericMatch[2] || '' };
    }

    const word = beforeProduct.split(/\s+/).pop() || '';
    return { amount: String(quantityWords.get(word) || 1), unit: '' };
}

function channelSaleQuantity(text, productName, product) {
    const { amount, unit } = parseQuantityForProduct(text, productName);
    const saleUnit = product.saleUnit || 'each';
    const quantityScale = saleUnit === 'each' ? 1 : 1000;
    const sourceUnit = unit.startsWith('kilo') ? 'kg' : unit.startsWith('litro') ? 'l' : unit || saleUnit;
    const units = { each: ['count', 1], kg: ['weight', 1000], g: ['weight', 1], l: ['volume', 1000], ml: ['volume', 1] };
    const invalid = () => {
        const error = new Error(`Indica una cantidad válida en ${saleUnit} para ${product.name}. Tu carrito no cambió.`);
        error.code = 'channel_quantity_invalid';
        throw error;
    };
    if (!/^\d{1,9}(?:\.\d{1,6})?$/.test(amount) || !units[sourceUnit] || !units[saleUnit] || units[sourceUnit][0] !== units[saleUnit][0]) invalid();
    const [whole, fraction = ''] = amount.split('.');
    const numerator = BigInt(`${whole}${fraction}`) * BigInt(quantityScale * units[sourceUnit][1]);
    const denominator = (10n ** BigInt(fraction.length)) * BigInt(units[saleUnit][1]);
    if (numerator % denominator !== 0n || numerator / denominator > BigInt(Number.MAX_SAFE_INTEGER)) invalid();
    return normalizeSaleQuantity({ quantityScaled: Number(numerator / denominator), saleUnit }, product);
}

function productMatchesText(product, text) {
    const normalizedText = normalizeText(text);
    const normalizedName = normalizeText(product.name);
    if (!normalizedText || !normalizedName) return false;
    if ([product.sku, product.barcode].filter(Boolean).some((code) => normalizedText.split(' ').includes(normalizeText(code)))) return true;
    if (normalizedText.includes(normalizedName)) return true;

    const words = new Set(normalizedText.split(' '));
    const tokens = normalizedName.split(' ').filter((token) => !['con', 'para', 'del', 'los', 'las'].includes(token));
    return tokens.length > 0 && tokens.every((token) => words.has(token) || words.has(`${token}s`));
}

function parseRequestedItems(text, products) {
    const matches = products.filter((product) => productMatchesText(product, text));
    const ambiguous = matches.some((item, index) => matches.some((other, otherIndex) => index !== otherIndex && normalizeText(item.name) === normalizeText(other.name)));
    const candidates = matches.length ? matches : products.filter((product) => normalizeText(product.name).split(' ').filter((word) => word.length > 2).some((word) => normalizeText(text).split(' ').includes(word)));
    if (ambiguous || (!matches.length && candidates.length)) {
        const error = new Error(`Elige el producto y tamaño exactos: ${candidates.slice(0, 5).map((item) => `${item.name}${item.sku ? ` (SKU ${item.sku})` : ''}`).join('; ')}. Tu carrito no cambió.`);
        error.code = 'channel_product_ambiguous';
        throw error;
    }
    return matches
        .slice(0, 8)
        .map((product) => {
            const selectedCode = [product.sku, product.barcode].filter(Boolean).find((code) => normalizeText(text).split(' ').includes(normalizeText(code)));
            const typed = channelSaleQuantity(text, selectedCode || product.name, product);
            const modifierIds = (product.modifiers || []).filter((modifier) => modifier.available !== false && normalizeText(text).includes(normalizeText(modifier.name)) && !normalizeText(text).includes(`sin ${normalizeText(modifier.name)}`)).map((modifier) => modifier.id);
            return {
            productId: product.id,
            name: product.name,
            price: product.price,
            imageUrl: product.imageUrl,
            modifierIds,
            ...typed,
        };
        });
}

function channelQuoteCommand(integration, channel, cart, details, customer) {
    const routing = getEnterpriseScope(integration);
    return {
        orgId: routing.orgId, locationId: routing.locationId,
        catalogSlug: routing.catalogSlug, catalogRevision: routing.catalogRevision,
        source: channel, locale: integration.enterpriseRouting?.locale || 'es',
        idempotencyKey: details.orderIdempotencyKey,
        items: cart.map((item) => ({
            productId: item.productId, quantity: item.quantity,
            quantityScaled: item.quantityScaled, saleUnit: item.saleUnit,
            modifierIds: item.modifierIds || [], notes: item.notes || '',
        })),
        customer: {
            name: details.customerName || customer?.name || '', phone: details.customerPhone || customer?.phone || '',
            email: details.customerEmail || customer?.email || '', marketingConsent: details.marketingConsent === true,
        },
        fulfillment: {
            type: details.orderType === 'dine-in' ? 'dine_in' : details.orderType || 'pickup',
            tableId: details.tableId || '', reservationId: details.reservationId || '',
            address: details.deliveryAddress || '', notes: details.notes || '',
            deliveryZoneId: details.deliveryZoneId || '',
        },
        payment: {
            method: details.paymentMethod === 'cash' || !details.paymentMethod ? 'cash' : 'payment_link',
            handoffProvider: ['mercado_pago', 'paypal'].includes(details.paymentMethod) ? details.paymentMethod : '',
        },
    };
}

function quoteSummary(quote) {
    const money = (value) => formatMinorCurrency(value || 0, quote.currency, 'es-MX');
    return `${quote.items.map((item) => `${item.quantity} ${item.saleUnit === 'each' || !item.saleUnit ? 'x' : item.saleUnit} ${item.name}: ${money(item.lineTotalMinor)}`).join('\n')}\nSubtotal: ${money(quote.subtotalMinor)}\nImpuestos: ${money(quote.taxMinor)}\nEntrega: ${money(quote.deliveryFeeMinor)}\nTOTAL: ${money(quote.totalMinor)}\n\nResponde "confirmo" para registrar el pedido o "cancelar". El pago se registra por separado.`;
}

function schedulingNeedsCatalog(error) {
    return ['fulfillment_window_required', 'fulfillment_window_unavailable', 'fulfillment_window_changed', 'fulfillment_time_unavailable'].includes(error?.code);
}

function schedulingCatalogReply(config) {
    const slug = String(config.publicSlug || '');
    if (!/^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/.test(slug)) throw channelRoutingError();
    return `Para elegir un horario, abre el catálogo: ${PUBLIC_ORIGIN}/menu/${encodeURIComponent(slug)}\nSelecciona allí los productos, la fecha y la franja horaria y revisa el total antes de confirmar. Tu carrito sigue guardado en este chat; no se transfiere al catálogo. No se ha registrado ningún pedido. Puedes escribir "cancelar" para vaciar el carrito del chat.`;
}

function mergeCart(cart, requestedItems) {
    const key = (item) => `${item.productId}:${[...(item.modifierIds || [])].sort().join(',')}`;
    const byProduct = new Map((cart || []).map((item) => [key(item), { ...item }]));
    for (const item of requestedItems) {
        const existing = byProduct.get(key(item));
        if (existing) {
            existing.quantity += item.quantity;
            existing.quantityScaled = (existing.quantityScaled ?? existing.quantity - item.quantity) + item.quantityScaled;
            byProduct.set(key(item), existing);
        } else {
            byProduct.set(key(item), item);
        }
    }
    return Array.from(byProduct.values());
}

function cartSummary(cart, money) {
    if (!cart?.length) return 'Tu carrito esta vacio.';
    const lines = cart.map((item) =>
        `${item.quantity}x ${item.name} - ${price(item.price * item.quantity, money)}`
    );
    const total = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
    return `${lines.join('\n')}\nSubtotal de productos: ${price(total, money)}`;
}

function getNextMissingStep(details) {
    if (!details.customerName) return 'customer_name';
    if (!details.customerPhone) return 'customer_phone';
    if (!details.orderType) return 'order_type';
    if (details.orderType === 'delivery' && !details.deliveryAddress) return 'delivery_address';
    if (!details.paymentMethod) return 'payment';
    return 'final_confirm';
}

function askForStep(step, cart, money) {
    switch (step) {
        case 'customer_name':
            return `Perfecto. Tengo esto en tu carrito:\n${cartSummary(cart, money)}\n\nA nombre de quien registramos el pedido?`;
        case 'customer_phone':
            return 'Cual es tu numero de telefono?';
        case 'order_type':
            return 'El pedido es para comer aqui, recoger o domicilio?';
        case 'delivery_address':
            return 'Compartenos la direccion de entrega, por favor.';
        case 'payment':
            return 'Como deseas pagar? Aceptamos efectivo, PayPal o Mercado Pago si el restaurante los tiene activos.';
        case 'final_confirm':
            return `Listo. Revisa tu pedido:\n${cartSummary(cart, money)}\n\nResponde "confirmo" para enviarlo al negocio o "cancelar" para detenerlo.`;
        default:
            return 'Listo. Dime que quieres ordenar.';
    }
}

function messageDocumentId(eventKey, role) {
    return `${eventKey}_${role === 'assistant' ? 'assistant' : 'customer'}`;
}

async function appendMessage(
    db,
    conversationRef,
    eventKey,
    role,
    content,
    metadata,
    processingClaimToken,
    processingGeneration
) {
    const messageRef = conversationRef.collection('messages')
        .doc(messageDocumentId(eventKey, role));
    const message = {
        eventKey,
        role,
        content: clampText(content, 4000),
        metadata: metadata || {},
        createdAt: FieldValue.serverTimestamp(),
    };
    return db.runTransaction(async (transaction) => {
        const conversationSnapshot = await transaction.get(conversationRef);
        const existingMessage = await transaction.get(messageRef);
        if (
            !conversationSnapshot.exists ||
            !ownsConversationLease(
                conversationSnapshot.data(),
                processingClaimToken,
                processingGeneration
            )
        ) {
            throw conversationLeaseLostError();
        }
        if (existingMessage.exists) return false;
        transaction.set(messageRef, message);
        return true;
    });
}

async function getTranscript(conversationRef) {
    const snapshot = await conversationRef.collection('messages')
        .orderBy('createdAt', 'asc')
        .limit(100)
        .get();
    return snapshot.docs.map((doc) => {
        const data = doc.data();
        return {
            role: data.role,
            content: data.content,
            createdAt: data.createdAt || null,
            metadata: data.metadata || {},
        };
    });
}

async function upsertCustomer(
    db,
    restaurantId,
    details,
    total,
    itemNames,
    tenantScope = {}
) {
    const phone = String(details.customerPhone || '').trim();
    const name = String(details.customerName || 'Cliente').trim();
    if (!phone) return;

    const snapshot = await db.collection('customers')
        .where('restaurantId', '==', restaurantId)
        .where('phone', '==', phone)
        .limit(1)
        .get();

    if (snapshot.empty) {
        await db.collection('customers').add({
            restaurantId,
            ...tenantScope,
            name,
            phone,
            totalOrders: 1,
            totalSpent: total,
            favoriteItems: itemNames.slice(0, 20),
            firstOrderDate: FieldValue.serverTimestamp(),
            lastOrderDate: FieldValue.serverTimestamp(),
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
        });
        return;
    }

    await snapshot.docs[0].ref.update({
        ...tenantScope,
        name,
        totalOrders: FieldValue.increment(1),
        totalSpent: FieldValue.increment(total),
        favoriteItems: FieldValue.arrayUnion(...itemNames.slice(0, 20)),
        lastOrderDate: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
    });
}

async function createOrderFromConversation(
    db,
    integration,
    channel,
    conversationRef,
    conversation,
    providerMetadata,
    idempotencyKey,
    money
) {
    const cart = conversation.cart || [];
    const details = conversation.orderDetails || {};
    const total = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const itemNames = cart.map((item) => item.name);
    const transcript = await getTranscript(conversationRef);
    const enterprise = await createCanonicalOrderFromChannel({
        integration,
        channel,
        cart,
        details,
        customer: conversation.customer,
        conversationId: conversationRef.id,
        externalConversationId: conversation.externalConversationId,
        providerMetadata,
        transcript,
        idempotencyKey: details.orderIdempotencyKey || idempotencyKey,
        catalogRevision: conversation.catalogRevision,
    }, { db });
    if (enterprise.handled) return enterprise.orderId;
    const rollbackScope = integration.tenantRollbackScope || {};
    const tenantRollbackEnabled = Boolean(
        rollbackScope.orgId &&
        rollbackScope.locationId &&
        (
            enterprise.rollbackMode ===
                ORDER_ROUTING_MODES.LEGACY_CHANNEL_COMPATIBILITY ||
            !hasEnterpriseRoutingMarker(integration)
        )
    );
    if (!tenantRollbackEnabled && !legacyChannelOrdersEnabled()) {
        throw channelRoutingError();
    }

    const orderData = {
        userId: 'guest',
        restaurantId: integration.restaurantId,
        ...rollbackScope,
        items: cart.map((item) => ({
            productId: item.productId,
            name: item.name,
            quantity: item.quantity,
            price: item.price,
            ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
        })),
        total,
        status: 'pending',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        paymentMethod: details.paymentMethod || 'cash',
        orderType: details.orderType || 'pickup',
        ...(details.deliveryAddress ? { deliveryAddress: details.deliveryAddress } : {}),
        customerName: details.customerName || 'Cliente',
        customerPhone: details.customerPhone || '',
        notes: details.notes || '',
        whatsappConfirmationSent: channel === 'whatsapp',
        sourceChannel: channel,
        sourceLabel: getSourceLabel(channel),
        channelIntegrationId: integration.id,
        channelConversationId: conversationRef.id,
        channelCustomerId: conversation.externalConversationId,
        providerMetadata,
        conversationTranscript: transcript,
    };

    const orderRef = await db.collection('orders').add(orderData);
    await upsertCustomer(
        db,
        integration.restaurantId,
        details,
        total,
        itemNames,
        rollbackScope
    );
    await db.collection('notifications').add({
        restaurantId: integration.restaurantId,
        ...rollbackScope,
        type: 'new_order',
        title: `New ${getSourceLabel(channel)} order`,
        message: `${details.customerName || 'Cliente'} placed an order for ${price(total, money)}`,
        read: false,
        metadata: {
            orderId: orderRef.id,
            sourceChannel: channel,
            sourceLabel: getSourceLabel(channel),
        },
        createdAt: FieldValue.serverTimestamp(),
    });
    return orderRef.id;
}

async function loadConversation(db, integration, channel, externalConversationId, customer) {
    const conversationId = `${integration.id}_${shortHash(externalConversationId, 32)}`;
    const conversationRef = db.collection(CONVERSATION_COLLECTION).doc(conversationId);
    const snapshot = await conversationRef.get();
    const enterpriseScope = getEnterpriseScope(integration);

    let conversation;
    if (!snapshot.exists) {
        const seed = {
            restaurantId: integration.restaurantId,
            ...enterpriseScope,
            integrationId: integration.id,
            channel,
            sourceLabel: getSourceLabel(channel),
            externalConversationId,
            customer,
            cart: [],
            orderDetails: {},
            status: 'active',
            step: 'welcome',
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
        };
        conversation = await db.runTransaction(async (transaction) => {
            const current = await transaction.get(conversationRef);
            if (current.exists) return current.data() || {};
            transaction.set(conversationRef, seed);
            return seed;
        });
    } else {
        conversation = snapshot.data() || {};
    }

    if (
        enterpriseScope.orgId &&
        (
            (conversation.orgId && conversation.orgId !== enterpriseScope.orgId) ||
            (
                conversation.locationId &&
                conversation.locationId !== enterpriseScope.locationId
            )
        )
    ) {
        throw new Error('Channel conversation tenant scope does not match its integration');
    }
    if (
        enterpriseScope.orgId &&
        (
            !conversation.orgId ||
            !conversation.locationId ||
            conversation.catalogSlug !== enterpriseScope.catalogSlug ||
            conversation.catalogRevision !== enterpriseScope.catalogRevision
        )
    ) {
        Object.assign(conversation, enterpriseScope);
    }

    return { conversationRef, conversation };
}

function timestampMillis(value) {
    if (value instanceof Date) return value.getTime();
    if (typeof value?.toMillis === 'function') return value.toMillis();
    if (typeof value?.toDate === 'function') return value.toDate().getTime();
    const parsed = new Date(value || 0).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeProcessingGeneration(value) {
    const generation = value === undefined || value === null
        ? 0
        : Number(value);
    if (
        !Number.isSafeInteger(generation) ||
        generation < 0 ||
        generation >= Number.MAX_SAFE_INTEGER
    ) {
        const error = new Error(
            'Channel conversation has an invalid processing generation'
        );
        error.code = 'channel_conversation_state_invalid';
        error.statusCode = 409;
        throw error;
    }
    return generation;
}

function conversationLeaseLostError() {
    const error = new Error(
        'This channel conversation is now owned by a newer processor'
    );
    error.code = 'channel_conversation_lease_lost';
    error.statusCode = 409;
    return error;
}

function webhookClaimLostError() {
    const error = new Error(
        'This channel webhook event is now owned by a newer processor'
    );
    error.code = 'channel_webhook_claim_lost';
    error.statusCode = 409;
    return error;
}

function ownsConversationLease(
    conversation,
    processingClaimToken,
    processingGeneration
) {
    return conversation?.processingClaimToken === processingClaimToken &&
        normalizeProcessingGeneration(conversation?.processingGeneration) ===
            processingGeneration;
}

async function acquireConversationProcessingLease(
    db,
    conversationRef,
    processingClaimToken
) {
    const waitUntil = Date.now() + CONVERSATION_PROCESSING_WAIT_MS;
    let waitMs = 20;
    while (true) {
        const now = Date.now();
        const result = await db.runTransaction(async (transaction) => {
            const snapshot = await transaction.get(conversationRef);
            if (!snapshot.exists) {
                throw new Error('Channel conversation no longer exists');
            }
            const conversation = snapshot.data() || {};
            const currentToken = String(
                conversation.processingClaimToken || ''
            );
            const leaseUntil = timestampMillis(
                conversation.processingLeaseUntil
            );
            if (
                currentToken &&
                currentToken !== processingClaimToken &&
                leaseUntil > now
            ) {
                return { acquired: false };
            }
            const processingGeneration =
                normalizeProcessingGeneration(
                    conversation.processingGeneration
                ) + 1;
            const processingLeaseUntil = new Date(
                now + CONVERSATION_PROCESSING_LEASE_MS
            );
            transaction.update(conversationRef, {
                processingClaimToken,
                processingGeneration,
                processingLeaseUntil,
                processingStartedAt: FieldValue.serverTimestamp(),
            });
            return {
                acquired: true,
                processingGeneration,
                conversation: {
                    ...conversation,
                    processingClaimToken,
                    processingGeneration,
                    processingLeaseUntil,
                },
            };
        });
        if (result.acquired) return result;
        if (Date.now() >= waitUntil) {
            const error = new Error(
                'This conversation is still processing another message'
            );
            error.code = 'channel_conversation_busy';
            error.statusCode = 409;
            throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        waitMs = Math.min(250, waitMs * 2);
    }
}

async function renewConversationProcessingLease(
    db,
    conversationRef,
    processingClaimToken,
    processingGeneration,
    eventRef = null
) {
    return db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(conversationRef);
        const eventSnapshot = eventRef
            ? await transaction.get(eventRef)
            : null;
        if (
            !snapshot.exists ||
            !ownsConversationLease(
                snapshot.data(),
                processingClaimToken,
                processingGeneration
            )
        ) {
            throw conversationLeaseLostError();
        }
        if (
            eventSnapshot &&
            (
                !eventSnapshot.exists ||
                eventSnapshot.data()?.processingClaimToken !==
                    processingClaimToken
            )
        ) {
            throw webhookClaimLostError();
        }
        const processingLeaseUntil = new Date(
            Date.now() + CONVERSATION_PROCESSING_LEASE_MS
        );
        transaction.update(conversationRef, {
            processingLeaseUntil,
            processingRenewedAt: FieldValue.serverTimestamp(),
        });
        if (eventRef) {
            transaction.update(eventRef, {
                processingLeaseUntil,
                processingRenewedAt: FieldValue.serverTimestamp(),
            });
        }
        return true;
    });
}

function startProcessingLeaseHeartbeat({
    db,
    conversationRef,
    eventRef,
    processingClaimToken,
    processingGeneration,
}) {
    let stopped = false;
    let failure = null;
    let inFlight = Promise.resolve();
    let timer = null;

    const scheduleRenewal = () => {
        inFlight = inFlight
            .then(async () => {
                if (stopped || failure) return;
                await renewConversationProcessingLease(
                    db,
                    conversationRef,
                    processingClaimToken,
                    processingGeneration,
                    eventRef
                );
            })
            .catch((error) => {
                failure = error;
                stopped = true;
                if (timer) clearInterval(timer);
            });
        return inFlight;
    };

    timer = setInterval(
        () => {
            void scheduleRenewal();
        },
        Math.max(1_000, Math.floor(CONVERSATION_PROCESSING_LEASE_MS / 3))
    );
    timer.unref?.();

    return {
        async checkpoint() {
            await scheduleRenewal();
            if (failure) throw failure;
        },
        async stop() {
            stopped = true;
            if (timer) clearInterval(timer);
            await inFlight;
            if (failure) throw failure;
        },
    };
}

async function releaseConversationProcessingLease(
    db,
    conversationRef,
    processingClaimToken,
    processingGeneration
) {
    return db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(conversationRef);
        if (
            !snapshot.exists ||
            !ownsConversationLease(
                snapshot.data(),
                processingClaimToken,
                processingGeneration
            )
        ) {
            return false;
        }
        transaction.update(conversationRef, {
            processingClaimToken: null,
            processingLeaseUntil: null,
            processingCompletedAt: FieldValue.serverTimestamp(),
        });
        return true;
    });
}

async function commitConversationProcessingResult({
    db,
    conversationRef,
    eventRef,
    eventKey,
    processingClaimToken,
    processingGeneration,
    result,
}) {
    return db.runTransaction(async (transaction) => {
        const conversationSnapshot = await transaction.get(conversationRef);
        const eventSnapshot = await transaction.get(eventRef);
        if (
            !conversationSnapshot.exists ||
            !ownsConversationLease(
                conversationSnapshot.data(),
                processingClaimToken,
                processingGeneration
            )
        ) {
            throw conversationLeaseLostError();
        }
        if (
            !eventSnapshot.exists ||
            eventSnapshot.data()?.processingClaimToken !==
                processingClaimToken
        ) {
            throw webhookClaimLostError();
        }

        const currentConversation = conversationSnapshot.data() || {};
        if (
            currentConversation.step === 'complete' &&
            result.conversationUpdate?.step !== 'complete' &&
            result.allowCompleteReset !== true
        ) {
            const error = new Error(
                'A completed channel conversation cannot regress'
            );
            error.code = 'channel_conversation_terminal_regression';
            error.statusCode = 409;
            throw error;
        }

        transaction.update(conversationRef, {
            ...result.conversationUpdate,
            lastProcessedEventKey: eventKey,
            lastReplyText: result.replyText,
        });
        transaction.update(eventRef, {
            status: 'complete',
            replyText: result.replyText,
            orderId: result.orderId || null,
            conversationId: conversationRef.id,
            conversationProcessingGeneration: processingGeneration,
            processingLeaseUntil: null,
            processingClaimToken: null,
            completedAt: FieldValue.serverTimestamp(),
        });
        return true;
    });
}

function completedOrderReply(orderId) {
    if (!orderId) {
        return 'Tu pedido ya fue registrado. Escribe "nuevo pedido" para comenzar otro.';
    }
    return `Pedido registrado. Tu numero de orden es #${orderId.slice(0, 8).toUpperCase()}.\n\nEl restaurante ya puede verlo en OrdenAI.`;
}

async function buildReply({
    db,
    integration,
    channel,
    conversationRef,
    conversation,
    text,
    customer,
    providerMetadata,
    idempotencyKey,
}) {
    const { config, products, categories } = await loadChannelCatalog(db, integration);
    const money = moneyContext(config);
    const currentCart = Array.isArray(conversation.cart) ? conversation.cart : [];
    const details = { ...(conversation.orderDetails || {}) };
    let cart = currentCart.map((item) => {
        const current = products.find((product) => product.id === item.productId);
        return current ? { ...item, name: current.name, price: current.price } : item;
    });
    let step = conversation.step || 'welcome';
    let replyText = '';
    let orderId = null;
    const allowCompleteReset = wantsReset(text);

    if (config.serviceRequests) {
        step = 'welcome';
        cart = [];
        replyText = `Puedes enviar tu solicitud de servicio en https://ordenai.cloud/menu/${encodeURIComponent(config.publicSlug)}. El negocio revisará los detalles y te contactará. No se ha confirmado ninguna cita ni pago.`;
    } else if (allowCompleteReset) {
        cart = [];
        step = 'welcome';
        Object.keys(details).forEach((key) => delete details[key]);
        replyText = `${config?.welcomeMessage || 'Hola! Soy el agente de pedidos de OrdenAI.'}\n\n${getMenuSummary(products, categories, money)}`;
    } else if (step === 'complete') {
        orderId = String(conversation.lastOrderId || '').trim() || null;
        replyText = completedOrderReply(orderId);
    } else if (step === 'customer_name') {
        details.customerName = clampText(text, 120);
        step = getNextMissingStep(details);
        replyText = askForStep(step, cart, money);
    } else if (step === 'customer_phone') {
        details.customerPhone = clampText(text, 40);
        step = getNextMissingStep(details);
        replyText = askForStep(step, cart, money);
    } else if (step === 'order_type') {
        const orderType = parseOrderType(text);
        const normalizedType = orderType === 'dine-in' ? 'dine_in' : orderType;
        if (!orderType || (config.fulfillmentMethods && !config.fulfillmentMethods.includes(normalizedType))) {
            replyText = `Elige una opción disponible: ${(config.fulfillmentMethods || ['dine_in', 'pickup', 'delivery']).map((type) => ({ dine_in: 'comer aquí', pickup: 'recoger', delivery: 'domicilio' })[type]).join(', ')}.`;
        } else {
            details.orderType = orderType;
            step = getNextMissingStep(details);
            replyText = askForStep(step, cart, money);
        }
    } else if (step === 'delivery_address') {
        details.deliveryAddress = clampText(text, 500);
        step = getNextMissingStep(details);
        replyText = askForStep(step, cart, money);
    } else if (step === 'delivery_zone') {
        const zones = config.deliveryPolicy?.zones || [];
        const selected = zones.find((zone, index) => normalizeText(text) === normalizeText(zone.name) || String(text).trim() === zone.id || String(text).trim() === String(index + 1));
        if (selected) {
            details.deliveryZoneId = selected.id;
            step = getNextMissingStep(details);
            replyText = askForStep(step, cart, money);
        } else {
            replyText = `Elige tu zona: ${zones.map((zone, index) => `${index + 1}. ${zone.name}`).join('; ')}.`;
        }
    } else if (step === 'payment') {
        const paymentMethod = parsePaymentMethod(text);
        if (!paymentMethod) {
            replyText = 'No alcance a identificar el metodo de pago. Responde efectivo, PayPal o Mercado Pago.';
        } else {
            details.paymentMethod = paymentMethod;
            step = getNextMissingStep(details);
            replyText = askForStep(step, cart, money);
        }
    } else if (step === 'final_confirm') {
        if (isNo(text)) {
            step = 'welcome';
            cart = [];
            Object.keys(details).forEach((key) => delete details[key]);
            replyText = 'Pedido cancelado. Cuando quieras iniciar uno nuevo, escribe "menu".';
        } else if (isYes(text) || wantsCheckout(text)) {
            const canonical = Boolean(getEnterpriseScope(integration).orgId && !integration.tenantRollbackScope);
            const quoteCurrent = details.quote && details.quote.catalogRevision === getEnterpriseScope(integration).catalogRevision && new Date(details.quote.expiresAt).getTime() > Date.now();
            if (!canonical || quoteCurrent) {
                try {
                    orderId = await createOrderFromConversation(db, integration, channel, conversationRef, {
                        ...conversation,
                        catalogRevision: getEnterpriseScope(integration).catalogRevision || conversation.catalogRevision,
                        cart,
                        orderDetails: details,
                    }, providerMetadata, idempotencyKey, money);
                    step = 'complete';
                    replyText = completedOrderReply(orderId);
                } catch (error) {
                    if (!schedulingNeedsCatalog(error) && !['quote_expired', 'quote_changed', 'quote_invalid', 'catalog_revision_conflict', 'quote_mismatch'].includes(error?.code)) throw error;
                    delete details.quote;
                    if (schedulingNeedsCatalog(error)) {
                        step = 'collecting';
                        replyText = schedulingCatalogReply(config);
                    } else replyText = 'El total necesita actualizarse. Revisa la nueva cotización antes de confirmar.';
                }
            } else {
                delete details.quote;
                replyText = 'La cotización anterior venció o el catálogo cambió. Revisa el total actualizado.';
            }
        } else {
            replyText = askForStep('final_confirm', cart, money);
        }
    } else {
        let requestedItems = [];
        let selectionError = '';
        try {
            requestedItems = parseRequestedItems(text, products);
        } catch (error) {
            selectionError = error?.code === 'channel_product_ambiguous' ? error.message : 'La cantidad no es válida para ese producto. Indica unidades enteras, o una cantidad y unidad de venta compatibles. Tu carrito no cambió.';
        }
        if (selectionError) {
            replyText = selectionError;
        } else if (requestedItems.length > 0) {
            delete details.quote;
            delete details.orderIdempotencyKey;
            cart = mergeCart(cart, requestedItems);
            if (wantsCheckout(text)) {
                step = getNextMissingStep(details);
                replyText = `Agregado al carrito:\n${requestedItems.map((item) => `${item.quantity}x ${item.name}`).join('\n')}\n\n${askForStep(step, cart, money)}`;
            } else {
                replyText = `Agregado al carrito:\n${requestedItems.map((item) => `${item.quantity}x ${item.name}`).join('\n')}\n\n${cartSummary(cart, money)}\n\nPuedes agregar algo mas o escribir "confirmar".`;
                step = 'collecting';
            }
        } else if (wantsCheckout(text) && cart.length > 0) {
            step = getNextMissingStep(details);
            replyText = askForStep(step, cart, money);
        } else if (wantsMenu(text)) {
            replyText = `${config?.welcomeMessage || 'Hola! Soy el agente de pedidos de OrdenAI.'}\n\n${getMenuSummary(products, categories, money)}\n\nEscribe el producto que quieres agregar.`;
        } else if (cart.length > 0) {
            replyText = `No encontre ese producto, pero tu carrito sigue activo:\n${cartSummary(cart, money)}\n\nPuedes pedir otro producto o escribir "confirmar".`;
        } else {
            replyText = `No encontre ese producto. ${getMenuSummary(products, categories, money)}`;
        }
    }

    if (step === 'final_confirm' && details.orderType === 'delivery' && config.deliveryPolicy?.zones?.length && !details.deliveryZoneId) {
        step = 'delivery_zone';
        replyText = `Elige tu zona de entrega: ${config.deliveryPolicy.zones.map((zone, index) => `${index + 1}. ${zone.name}`).join('; ')}.`;
    }
    if (step === 'final_confirm' && !orderId && getEnterpriseScope(integration).orgId && !integration.tenantRollbackScope) {
        try {
            if (!details.quote || details.quote.catalogRevision !== getEnterpriseScope(integration).catalogRevision || new Date(details.quote.expiresAt).getTime() <= Date.now()) {
                details.orderIdempotencyKey ||= `channel-${randomUUID()}`;
                details.quote = await createCanonicalQuote(channelQuoteCommand(integration, channel, cart, details, customer), { db });
            }
            replyText = quoteSummary(details.quote);
        } catch (error) {
            delete details.quote;
            step = 'collecting';
            replyText = schedulingNeedsCatalog(error)
                ? schedulingCatalogReply(config)
                : `No se pudo cotizar el pedido: ${error?.statusCode && error.statusCode < 500 ? error.message : 'intenta de nuevo'}. Tu carrito sigue guardado. Puedes corregirlo o escribir "cancelar".`;
        }
    }

    const conversationUpdate = {
        ...getEnterpriseScope(integration),
        cart,
        orderDetails: details,
        step,
        customer,
        status: step === 'complete' ? 'complete' : 'active',
        lastMessageAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
    };
    if (orderId) conversationUpdate.lastOrderId = orderId;

    return {
        replyText: clampText(replyText, 4000),
        orderId,
        conversationUpdate,
        allowCompleteReset,
    };
}

export async function processChannelMessage({
    integration,
    channel,
    externalConversationId,
    text,
    customer = {},
    providerMessageId,
    providerMetadata = {},
}) {
    if (!integration?.id || !integration?.restaurantId) {
        throw new Error('Integration is missing id or restaurantId');
    }

    const db = getAdminDb();
    const tenantRollbackScope = await resolveTenantChannelRollback(db, integration);
    integration = tenantRollbackScope
        ? { ...integration, tenantRollbackScope }
        : await refreshEnterpriseRouting(db, integration);
    const enterpriseScope = getEnterpriseScope(integration);
    const eventScope = enterpriseScope.orgId
        ? enterpriseScope
        : tenantRollbackScope || {};
    if (
        !enterpriseScope.orgId &&
        !tenantRollbackScope &&
        !legacyChannelOrdersEnabled()
    ) {
        throw channelRoutingError();
    }
    const eventKey = shortHash([
        integration.id,
        channel,
        providerMessageId || '',
        externalConversationId,
        text,
    ].join('|'), 48);
    const eventRef = db.collection(WEBHOOK_EVENT_COLLECTION).doc(eventKey);
    const processingClaimToken = randomUUID();
    const claim = await db.runTransaction(async (transaction) => {
        const existingEvent = await transaction.get(eventRef);
        if (existingEvent.exists) {
            const existing = existingEvent.data();
            if (existing.status === 'complete' || !eventScope.orgId) {
                return { claimed: false, existing };
            }
            const leaseUntil = existing.processingLeaseUntil?.toDate?.() ||
                (
                    existing.processingLeaseUntil instanceof Date
                        ? existing.processingLeaseUntil
                        : new Date(0)
                );
            if (
                existing.status === 'processing' &&
                leaseUntil.getTime() > Date.now()
            ) {
                return { claimed: false, existing };
            }
            transaction.update(eventRef, {
                status: 'processing',
                errorCode: null,
                processingLeaseUntil: new Date(
                    Date.now() + WEBHOOK_PROCESSING_LEASE_MS
                ),
                processingClaimToken,
                retryCount: Number(existing.retryCount || 0) + 1,
                retriedAt: FieldValue.serverTimestamp(),
            });
            return { claimed: true };
        }

        transaction.set(eventRef, {
            restaurantId: integration.restaurantId,
            ...eventScope,
            integrationId: integration.id,
            channel,
            providerMessageId: providerMessageId || null,
            externalConversationId,
            status: 'processing',
            processingLeaseUntil: new Date(Date.now() + WEBHOOK_PROCESSING_LEASE_MS),
            processingClaimToken,
            retryCount: 0,
            createdAt: FieldValue.serverTimestamp(),
        });
        return { claimed: true };
    });

    if (!claim.claimed) {
        return {
            replyText: claim.existing.replyText ||
                'Estamos procesando tu mensaje. Un momento, por favor.',
            orderId: claim.existing.orderId || null,
            duplicate: true,
        };
    }

    let conversationRef = null;
    let conversationLeaseAcquired = false;
    let processingGeneration = null;
    let processingLeaseHeartbeat = null;
    try {
        const loaded = await loadConversation(
            db,
            integration,
            channel,
            externalConversationId,
            customer
        );
        conversationRef = loaded.conversationRef;
        const lease = await acquireConversationProcessingLease(
            db,
            conversationRef,
            processingClaimToken
        );
        conversationLeaseAcquired = true;
        processingGeneration = lease.processingGeneration;
        const conversation = lease.conversation;

        processingLeaseHeartbeat = startProcessingLeaseHeartbeat({
            db,
            conversationRef,
            eventRef,
            processingClaimToken,
            processingGeneration,
        });
        await processingLeaseHeartbeat.checkpoint();
        await appendMessage(
            db,
            conversationRef,
            eventKey,
            'customer',
            text,
            providerMetadata,
            processingClaimToken,
            processingGeneration
        );
        const result = await buildReply({
            db,
            integration,
            channel,
            conversationRef,
            conversation,
            text,
            customer,
            providerMetadata,
            idempotencyKey: eventKey,
        });
        await processingLeaseHeartbeat.checkpoint();
        await processingLeaseHeartbeat.stop();
        processingLeaseHeartbeat = null;
        await commitConversationProcessingResult({
            db,
            conversationRef,
            eventRef,
            eventKey,
            processingClaimToken,
            processingGeneration,
            result,
        });

        try {
            await appendMessage(
                db,
                conversationRef,
                eventKey,
                'assistant',
                result.replyText,
                {
                    sourceChannel: channel,
                    orderId: result.orderId || null,
                },
                processingClaimToken,
                processingGeneration
            );
        } catch (error) {
            console.error(JSON.stringify({
                level: 'error',
                event: 'channel_assistant_message_write_failed',
                integrationId: integration.id,
                channel,
                eventKey,
                errorName: error?.name || 'Error',
            }));
        }

        if (result.orderId) {
            try {
                await db.collection('orders').doc(result.orderId).update({
                    conversationTranscript: await getTranscript(conversationRef),
                    updatedAt: FieldValue.serverTimestamp(),
                });
            } catch (error) {
                console.error(JSON.stringify({
                    level: 'error',
                    event: 'channel_order_transcript_write_failed',
                    integrationId: integration.id,
                    channel,
                    eventKey,
                    orderId: result.orderId,
                    errorName: error?.name || 'Error',
                }));
            }
        }

        return {
            replyText: result.replyText,
            orderId: result.orderId,
            duplicate: false,
        };
    } catch (error) {
        try {
            await db.runTransaction(async (transaction) => {
                const current = await transaction.get(eventRef);
                if (
                    !current.exists ||
                    current.data()?.processingClaimToken !==
                        processingClaimToken
                ) {
                    return false;
                }
                transaction.update(eventRef, {
                    status: 'failed',
                    errorCode: 'channel_processing_failed',
                    processingLeaseUntil: null,
                    processingClaimToken: null,
                    failedAt: FieldValue.serverTimestamp(),
                });
                return true;
            });
        } catch (markError) {
            console.error(JSON.stringify({
                level: 'error',
                event: 'channel_webhook_failure_mark_failed',
                integrationId: integration.id,
                channel,
                eventKey,
                errorName: markError?.name || 'Error',
            }));
        }
        throw error;
    } finally {
        if (processingLeaseHeartbeat) {
            try {
                await processingLeaseHeartbeat.stop();
            } catch (error) {
                console.error(JSON.stringify({
                    level: 'error',
                    event: 'channel_processing_lease_heartbeat_failed',
                    integrationId: integration.id,
                    channel,
                    eventKey,
                    errorName: error?.name || 'Error',
                }));
            }
        }
        if (conversationLeaseAcquired && conversationRef) {
            try {
                await releaseConversationProcessingLease(
                    db,
                    conversationRef,
                    processingClaimToken,
                    processingGeneration
                );
            } catch (error) {
                console.error(JSON.stringify({
                    level: 'error',
                    event: 'channel_conversation_lease_release_failed',
                    integrationId: integration.id,
                    channel,
                    errorName: error?.name || 'Error',
                }));
            }
        }
    }
}

export const __test__ = Object.freeze({
    loadChannelCatalog,
    parseRequestedItems,
    channelQuoteCommand,
    acquireConversationProcessingLease,
    renewConversationProcessingLease,
    releaseConversationProcessingLease,
    commitConversationProcessingResult,
});
