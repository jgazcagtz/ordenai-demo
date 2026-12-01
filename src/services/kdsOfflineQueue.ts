import type { KdsMutationCommand } from '../types/enterprise';
import { EnterpriseApiError } from './enterpriseApi';

interface QueueStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

export interface QueuedKdsMutation {
    idempotencyKey: string;
    command: KdsMutationCommand;
    queuedAt: string;
}

function queueKey(orgId: string, locationId: string) {
    return `ordenai:kds-queue:v1:${orgId}:${locationId}`;
}

function browserStorage(storage?: QueueStorage): QueueStorage | null {
    if (storage) return storage;
    return typeof window === 'undefined' ? null : window.localStorage;
}

export function createKdsIdempotencyKey() {
    const suffix = globalThis.crypto?.randomUUID?.() ||
        `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return `kds-${suffix}`;
}

export function loadKdsMutationQueue(
    orgId: string,
    locationId: string,
    storage?: QueueStorage
): QueuedKdsMutation[] {
    const target = browserStorage(storage);
    if (!target) return [];
    try {
        const value = JSON.parse(target.getItem(queueKey(orgId, locationId)) || '[]');
        return Array.isArray(value)
            ? value.filter(
                (entry) =>
                    entry?.idempotencyKey &&
                    entry?.command?.orgId === orgId &&
                    entry?.command?.locationId === locationId
            ).slice(-200)
            : [];
    } catch {
        return [];
    }
}

export function enqueueKdsMutation(
    queued: QueuedKdsMutation,
    storage?: QueueStorage
) {
    const { orgId, locationId } = queued.command;
    const target = browserStorage(storage);
    if (!target) return 0;
    const queue = loadKdsMutationQueue(orgId, locationId, target);
    if (!queue.some((entry) => entry.idempotencyKey === queued.idempotencyKey)) {
        queue.push(queued);
    }
    target.setItem(queueKey(orgId, locationId), JSON.stringify(queue.slice(-200)));
    return queue.length;
}

export function isRetryableKdsError(error: unknown) {
    return !(error instanceof EnterpriseApiError) ||
        error.status === 429 ||
        error.status >= 500;
}

export async function flushKdsMutationQueue(
    orgId: string,
    locationId: string,
    send: (queued: QueuedKdsMutation) => Promise<unknown>,
    storage?: QueueStorage
) {
    const target = browserStorage(storage);
    if (!target) return { sent: 0, remaining: 0 };
    const pending = loadKdsMutationQueue(orgId, locationId, target);
    let sent = 0;
    let remaining = [...pending];
    for (const queued of pending) {
        try {
            await send(queued);
            sent += 1;
            remaining = remaining.filter(
                (entry) => entry.idempotencyKey !== queued.idempotencyKey
            );
            target.setItem(queueKey(orgId, locationId), JSON.stringify(remaining));
        } catch (error) {
            if (isRetryableKdsError(error)) break;
            remaining = remaining.filter(
                (entry) => entry.idempotencyKey !== queued.idempotencyKey
            );
            target.setItem(queueKey(orgId, locationId), JSON.stringify(remaining));
        }
    }
    return { sent, remaining: remaining.length };
}
