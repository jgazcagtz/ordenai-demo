import { createHash } from 'node:crypto';
import { FieldValue, getAdminDb } from '../../../../../_firebaseAdmin.js';
import {
    EnterpriseApiError,
    enforceRateLimit,
    handleEnterpriseError,
    prepareEnterpriseRequest,
    readJsonBody,
    requireEnterpriseActor,
    sendJson,
} from '../../../../../_enterpriseApi.js';
import { upsertOrganizationCatalogItem } from '../../../../../_catalogCore.js';
import { majorToMinorUnits } from '../../../../../_currency.js';
import { emitProductTelemetry } from '../../../../../_productTelemetry.js';

const IMPORT_ROLES = ['org_owner', 'org_admin'];

function cleanIdentifier(value, field) {
    const identifier = String(value || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(identifier)) {
        throw new EnterpriseApiError(400, 'demo_import_invalid', `${field} is invalid`);
    }
    return identifier;
}

function cleanText(value, maximum, field, { required = false } = {}) {
    const text = typeof value === 'string'
        ? value.normalize('NFC').trim()
        : '';
    if (
        text.length > maximum ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text) ||
        (required && !text)
    ) {
        throw new EnterpriseApiError(400, 'demo_import_invalid', `${field} is invalid`);
    }
    return text;
}

function routeParam(req, key) {
    if (typeof req.query?.[key] === 'string') return req.query[key];
    const parts = new URL(req.url || '/', 'https://ordenai.cloud')
        .pathname.split('/').filter(Boolean);
    const marker = key === 'orgId' ? 'organizations' : 'locations';
    const index = parts.indexOf(marker);
    return index >= 0 ? decodeURIComponent(parts[index + 1] || '') : '';
}

function digest(...values) {
    return createHash('sha256').update(values.join(':')).digest('hex');
}

function safeConfiguration(value, scope, actor, timestamp, existing = {}) {
    const source = value && typeof value === 'object' ? value : {};
    const orderTypes = source.orderTypes && typeof source.orderTypes === 'object'
        ? source.orderTypes
        : {};
    const defaultLanguage = cleanText(source.defaultLanguage || 'es', 20, 'defaultLanguage');
    return {
        id: scope.locationId,
        restaurantId: scope.locationId,
        orgId: scope.orgId,
        locationId: scope.locationId,
        userId: actor.uid,
        name: cleanText(source.name || 'Restaurant assistant', 160, 'name'),
        restaurantName: cleanText(source.restaurantName, 160, 'restaurantName'),
        restaurantAddress: cleanText(source.restaurantAddress, 500, 'restaurantAddress'),
        restaurantPhone: cleanText(source.restaurantPhone, 32, 'restaurantPhone'),
        restaurantEmail: cleanText(source.restaurantEmail, 254, 'restaurantEmail'),
        restaurantWebsite: cleanText(source.restaurantWebsite, 500, 'restaurantWebsite'),
        whatsappEnabled: false,
        whatsappNumber: '',
        paymentMethods: {
            cash: source.paymentMethods?.cash !== false,
            paypal: { enabled: false, link: '' },
            mercadoPago: { enabled: false, link: '' },
        },
        orderTypes: {
            dineIn: orderTypes.dineIn === true,
            pickup: orderTypes.pickup === true,
            delivery: orderTypes.delivery === true,
        },
        welcomeMessage: cleanText(source.welcomeMessage, 500, 'welcomeMessage'),
        primaryColor: /^#[a-f0-9]{6}$/i.test(String(source.primaryColor || ''))
            ? source.primaryColor
            : '#f97316',
        logoUrl: /^https:\/\//i.test(String(source.logoUrl || ''))
            ? cleanText(source.logoUrl, 2_000, 'logoUrl')
            : '',
        customInstructions: cleanText(source.customInstructions, 2_000, 'customInstructions'),
        trainingData: Array.isArray(source.trainingData)
            ? source.trainingData
                .map((entry) => cleanText(entry, 2_000, 'trainingData'))
                .filter(Boolean)
                .slice(0, 50)
            : [],
        defaultLanguage,
        supportedLanguages: Array.isArray(source.supportedLanguages)
            ? source.supportedLanguages
                .map((entry) => cleanText(entry, 20, 'supportedLanguages'))
                .filter(Boolean)
                .slice(0, 20)
            : [defaultLanguage],
        autoDetectLanguage: source.autoDetectLanguage !== false,
        currencyCode: cleanText(source.currencyCode, 3, 'currencyCode').toUpperCase(),
        kioskModeEnabled: source.kioskModeEnabled === true,
        isActive: false,
        publicSlug: '',
        publicUrl: '',
        deployedUrl: '',
        createdAt: existing.createdAt || timestamp,
        updatedAt: timestamp,
        importedFromDraft: true,
        schemaVersion: 1,
    };
}

export default async function handler(req, res) {
    const prepared = prepareEnterpriseRequest(req, res, { methods: ['POST'] });
    if (!prepared.ok) return;
    try {
        const db = getAdminDb();
        const orgId = cleanIdentifier(routeParam(req, 'orgId'), 'orgId');
        const locationId = cleanIdentifier(routeParam(req, 'locationId'), 'locationId');
        const body = await readJsonBody(req, { maxBytes: 256 * 1024 });
        if (Number(body.schemaVersion) !== 1) {
            throw new EnterpriseApiError(
                400,
                'demo_import_schema_unsupported',
                'The draft schema is not supported'
            );
        }
        const draftId = cleanIdentifier(body.draftId, 'draftId');
        const idempotencyKey = cleanIdentifier(body.idempotencyKey, 'idempotencyKey');
        const actor = await requireEnterpriseActor(req, {
            db,
            orgId,
            locationId,
            roles: IMPORT_ROLES,
        });
        await enforceRateLimit({
            db,
            scope: 'demo_draft_import',
            subject: `${actor.uid}:${orgId}:${locationId}`,
            limit: 20,
        });
        const receiptId = digest(orgId, locationId, draftId, idempotencyKey);
        const receiptRef = db.collection('demoImportReceipts').doc(receiptId);
        const existingReceipt = await receiptRef.get();
        if (existingReceipt.exists) {
            const receipt = existingReceipt.data() || {};
            if (
                receipt.orgId !== orgId ||
                receipt.locationId !== locationId ||
                receipt.actorUid !== actor.uid
            ) {
                throw new EnterpriseApiError(409, 'demo_import_conflict', 'Draft receipt conflict');
            }
            emitProductTelemetry('demo_draft_imported', { orgId, locationId }, {
                success: true,
                replayed: true,
                productCount: Number(receipt.imported?.products || 0),
                categoryCount: Number(receipt.imported?.categories || 0),
                warningCount: Array.isArray(receipt.warnings)
                    ? receipt.warnings.length
                    : 0,
            });
            return sendJson(res, 200, {
                ok: true,
                replayed: true,
                receiptId,
                imported: receipt.imported,
                warnings: receipt.warnings || [],
                requestId: prepared.requestId,
            });
        }

        const products = Array.isArray(body.products) ? body.products : [];
        if (products.length > 100) {
            throw new EnterpriseApiError(413, 'demo_import_too_large', 'Too many products');
        }
        const locationSnapshot = await db.collection('locations').doc(locationId).get();
        if (!locationSnapshot.exists || locationSnapshot.data()?.orgId !== orgId) {
            throw new EnterpriseApiError(404, 'location_not_found', 'Location not found');
        }
        const currency = String(locationSnapshot.data()?.currency || '').toUpperCase();
        let importedProducts = 0;
        const categoryIds = new Set();
        for (const [index, product] of products.entries()) {
            const name = cleanText(product?.name, 160, 'product.name', { required: true });
            const categoryId = cleanText(product?.category || 'menu', 128, 'product.category') || 'menu';
            const itemId = `demo-${digest(draftId, String(product?.id || index), name).slice(0, 40)}`;
            let priceMinor;
            try {
                priceMinor = majorToMinorUnits(product?.price, currency, {
                    maximum: 100_000_000_000,
                });
            } catch {
                throw new EnterpriseApiError(400, 'demo_import_invalid', 'product.price is invalid');
            }
            await upsertOrganizationCatalogItem({
                orgId,
                locationId,
                itemId,
                name,
                description: cleanText(product?.description, 2_000, 'product.description'),
                imageUrl: /^https:\/\//i.test(String(product?.imageUrl || ''))
                    ? cleanText(product.imageUrl, 2_000, 'product.imageUrl')
                    : '',
                categoryId,
                priceMinor,
                available: product?.available !== false,
                modifiers: [],
            }, actor, { db });
            importedProducts += 1;
            categoryIds.add(categoryId);
        }

        const configRef = db.collection('chatbotConfigs').doc(locationId);
        const configSnapshot = await configRef.get();
        const timestamp = FieldValue.serverTimestamp();
        await configRef.set(safeConfiguration(
            body.configuration,
            { orgId, locationId },
            actor,
            timestamp,
            configSnapshot.exists ? configSnapshot.data() : {}
        ), { merge: true });
        const imported = {
            configuration: 1,
            categories: categoryIds.size,
            products: importedProducts,
        };
        const warnings = products.length
            ? []
            : ['The draft did not contain menu products.'];
        await receiptRef.set({
            receiptId,
            orgId,
            locationId,
            actorUid: actor.uid,
            draftId,
            idempotencyKey,
            imported,
            warnings,
            createdAt: timestamp,
            schemaVersion: 1,
        });
        await db.collection('auditEvents').doc().set({
            type: 'demo_draft.imported',
            orgId,
            locationId,
            actorUid: actor.uid,
            receiptId,
            imported,
            createdAt: timestamp,
            schemaVersion: 1,
        });
        emitProductTelemetry('demo_draft_imported', { orgId, locationId }, {
            success: true,
            replayed: false,
            productCount: imported.products,
            categoryCount: imported.categories,
            warningCount: warnings.length,
        });
        sendJson(res, 201, {
            ok: true,
            replayed: false,
            receiptId,
            imported,
            warnings,
            requestId: prepared.requestId,
        });
    } catch (error) {
        handleEnterpriseError(res, error, prepared.requestId);
    }
}
