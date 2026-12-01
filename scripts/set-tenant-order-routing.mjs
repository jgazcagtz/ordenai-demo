import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FieldValue, getAdminDb } from '../api/_firebaseAdmin.js';
import {
    ORDER_ROUTING_MODES,
    ORDER_ROUTING_MODE_VALUES,
    resolveTenantOrderRouting,
} from '../api/_tenantOrderRouting.js';

const IDENTIFIER = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const REASON_CODE = /^[a-z0-9][a-z0-9._:-]{2,79}$/;
const MAX_LEGACY_COMPATIBILITY_MS = 24 * 60 * 60 * 1_000;

function requiredIdentifier(value, name) {
    const normalized = String(value || '').trim();
    if (!IDENTIFIER.test(normalized)) {
        throw new Error(`--${name} must be a valid identifier`);
    }
    return normalized;
}

export function parseTenantOrderRoutingArguments(argv) {
    const values = new Map();
    let json = false;
    for (const argument of argv) {
        if (argument === '--json') {
            json = true;
            continue;
        }
        const match = argument.match(
            /^--(org|mode|expected-mode|reason|change-id|actor|expires-at|confirm)=(.+)$/
        );
        if (!match) throw new Error('Unsupported command-line argument');
        values.set(match[1], match[2]);
    }

    const orgId = requiredIdentifier(values.get('org'), 'org');
    const mode = String(values.get('mode') || '');
    const expectedMode = String(values.get('expected-mode') || '');
    if (!ORDER_ROUTING_MODE_VALUES.has(mode)) {
        throw new Error('--mode is invalid');
    }
    if (!ORDER_ROUTING_MODE_VALUES.has(expectedMode)) {
        throw new Error('--expected-mode is required and must be valid');
    }
    const reason = String(values.get('reason') || '').trim().toLowerCase();
    if (!REASON_CODE.test(reason)) {
        throw new Error('--reason must be a stable reason code');
    }
    const changeId = requiredIdentifier(values.get('change-id'), 'change-id');
    const actorUid = requiredIdentifier(values.get('actor'), 'actor');
    const confirmation = `SET_ORDER_ROUTING:${orgId}:${mode}`;
    if (values.get('confirm') !== confirmation) {
        throw new Error(`Explicit confirmation is required: --confirm=${confirmation}`);
    }

    let expiresAt = null;
    if (mode === ORDER_ROUTING_MODES.LEGACY_CHANNEL_COMPATIBILITY) {
        expiresAt = new Date(String(values.get('expires-at') || ''));
        const duration = expiresAt.getTime() - Date.now();
        if (
            !Number.isFinite(expiresAt.getTime()) ||
            duration <= 0 ||
            duration > MAX_LEGACY_COMPATIBILITY_MS
        ) {
            throw new Error(
                '--expires-at must be in the future and no more than 24 hours away'
            );
        }
    } else if (values.has('expires-at')) {
        throw new Error('--expires-at is only valid for legacy channel compatibility');
    }

    return {
        orgId,
        mode,
        expectedMode,
        reason,
        changeId,
        actorUid,
        expiresAt,
        json,
    };
}

function auditDocumentId(orgId, changeId) {
    return `order-routing-${createHash('sha256')
        .update(`${orgId}:${changeId}`)
        .digest('hex')
        .slice(0, 40)}`;
}

export async function setTenantOrderRouting(input, options = {}) {
    const db = options.db || getAdminDb();
    const now = options.now || new Date();
    const orgId = requiredIdentifier(input?.orgId, 'org');
    const mode = String(input?.mode || '');
    const expectedMode = String(input?.expectedMode || '');
    if (
        !ORDER_ROUTING_MODE_VALUES.has(mode) ||
        !ORDER_ROUTING_MODE_VALUES.has(expectedMode)
    ) {
        throw new Error('Order-routing mode is invalid');
    }
    const reason = String(input?.reason || '').trim().toLowerCase();
    if (!REASON_CODE.test(reason)) throw new Error('Reason code is invalid');
    const changeId = requiredIdentifier(input?.changeId, 'change-id');
    const actorUid = requiredIdentifier(input?.actorUid, 'actor');
    let expiresAt = null;
    if (mode === ORDER_ROUTING_MODES.LEGACY_CHANNEL_COMPATIBILITY) {
        expiresAt = input?.expiresAt instanceof Date
            ? input.expiresAt
            : new Date(input?.expiresAt || '');
        const duration = expiresAt.getTime() - now.getTime();
        if (
            !Number.isFinite(expiresAt.getTime()) ||
            duration <= 0 ||
            duration > MAX_LEGACY_COMPATIBILITY_MS
        ) {
            throw new Error('Legacy channel compatibility must expire within 24 hours');
        }
    }

    const organizationRef = db.collection('organizations').doc(orgId);
    const auditRef = db.collection('auditEvents').doc(
        auditDocumentId(orgId, changeId)
    );
    return db.runTransaction(async (transaction) => {
        const [organizationSnapshot, auditSnapshot] = await Promise.all([
            transaction.get(organizationRef),
            transaction.get(auditRef),
        ]);
        if (!organizationSnapshot.exists) {
            throw new Error('Organization does not exist');
        }
        const organization = organizationSnapshot.data() || {};
        const current = resolveTenantOrderRouting(organization, now);
        if (auditSnapshot.exists) {
            const audit = auditSnapshot.data() || {};
            if (
                audit.orgId !== orgId ||
                audit.type !== 'order.routing_changed' ||
                audit.toMode !== mode ||
                audit.changeId !== changeId
            ) {
                throw new Error('Order-routing change ID is already in use');
            }
            return {
                changed: false,
                replayed: true,
                orgId,
                fromMode: audit.fromMode,
                toMode: audit.toMode,
                changeId,
                expiresAt: audit.expiresAt || null,
            };
        }
        if (current.mode !== expectedMode) {
            throw new Error(
                `Order-routing mode changed concurrently; expected ${expectedMode}`
            );
        }

        const timestamp = FieldValue.serverTimestamp();
        const orderRouting = {
            mode,
            changeId,
            reason,
            updatedBy: actorUid,
            updatedAt: timestamp,
            expiresAt,
            schemaVersion: 1,
        };
        transaction.set(organizationRef, {
            orderRouting,
            updatedAt: timestamp,
        }, { merge: true });
        transaction.set(auditRef, {
            orgId,
            locationId: null,
            type: 'order.routing_changed',
            fromMode: current.mode,
            toMode: mode,
            changeId,
            reason,
            actorUid,
            expiresAt,
            createdAt: timestamp,
            schemaVersion: 1,
        });

        return {
            changed: true,
            replayed: false,
            orgId,
            fromMode: current.mode,
            toMode: mode,
            changeId,
            expiresAt,
        };
    });
}

function formatResult(result, json) {
    if (json) return `${JSON.stringify(result, null, 2)}\n`;
    const expirationDate = result.expiresAt?.toDate instanceof Function
        ? result.expiresAt.toDate()
        : result.expiresAt
            ? new Date(result.expiresAt)
            : null;
    const expiration = expirationDate && Number.isFinite(expirationDate.getTime())
        ? ` Expires: ${expirationDate.toISOString()}.`
        : '';
    return [
        `Tenant order routing ${result.replayed ? 'replayed' : 'updated'}.`,
        `Scope: ${result.orgId}.`,
        `Mode: ${result.fromMode} -> ${result.toMode}.${expiration}`,
        `Change: ${result.changeId}.`,
    ].join('\n') + '\n';
}

async function main() {
    const args = parseTenantOrderRoutingArguments(process.argv.slice(2));
    const result = await setTenantOrderRouting(args);
    process.stdout.write(formatResult(result, args.json));
}

const isMain = process.argv[1] &&
    pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
    main().catch((error) => {
        process.stderr.write(
            `Tenant order-routing update failed [${error?.code || error?.name || 'Error'}].\n`
        );
        process.exitCode = 1;
    });
}

export const __test__ = {
    MAX_LEGACY_COMPATIBILITY_MS,
    auditDocumentId,
};
