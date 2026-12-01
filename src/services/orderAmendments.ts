import { auth, getAppCheckToken } from './firebase';
import type { FulfillmentWindowSnapshot } from '../types/enterprise';
export interface AmendmentLine { productId: string; name: string; quantity?: number; quantityScaled?: number; saleUnit?: string; lineTotalMinor: number; modifierIds?: string[]; modifiers?: { id: string; name?: string }[]; notes?: string }
export interface AmendmentBasket { items: AmendmentLine[]; subtotalMinor: number; taxMinor: number; deliveryFeeMinor: number; totalMinor: number; currency: string; fulfillmentWindow?: FulfillmentWindowSnapshot | null; }
export interface OrderAmendment { id: string; status: string; reason: string; expiresAt: string; before: AmendmentBasket; after: AmendmentBasket; orderVersion: number }
export interface AmendmentState { amendment: OrderAmendment | null; orderVersion: number; canPropose?: boolean }
export interface AmendmentInputLine { productId: string; quantityScaled: number; saleUnit: string; modifierIds: string[]; notes?: string }
async function request<T>(path: string, options: { body?: unknown; owner?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.owner) { const user = auth.currentUser; if (!user) throw new Error('unauthorized'); headers.Authorization = `Bearer ${await user.getIdToken()}`; }
  else { const token = await getAppCheckToken(); if (token) headers['X-Firebase-AppCheck'] = token; }
  if (options.body) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, { method: options.body ? 'POST' : 'GET', headers, ...(options.body ? { body: JSON.stringify(options.body) } : {}) });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.code || 'request_failed');
  return payload as T;
}
export function getOwnerAmendment(orderId: string, scope: { orgId: string; locationId: string }) { return request<AmendmentState>(`/api/v1/orders/${encodeURIComponent(orderId)}/amendments?${new URLSearchParams(scope)}`, { owner: true }); }
export function proposeOrderAmendment(orderId: string, body: { orgId: string; locationId: string; expectedVersion: number; idempotencyKey: string; reason: string; items: AmendmentInputLine[] }) { return request<AmendmentState>(`/api/v1/orders/${encodeURIComponent(orderId)}/amendments`, { owner: true, body }); }
export function getPublicAmendment(orderId: string, trackingToken: string) { return request<AmendmentState>(`/api/v1/public/orders/${encodeURIComponent(orderId)}/amendment?${new URLSearchParams({ token: trackingToken })}`); }
export function decideOrderAmendment(orderId: string, body: { trackingToken: string; amendmentId: string; decision: 'accept' | 'reject'; idempotencyKey: string }) { return request<AmendmentState>(`/api/v1/public/orders/${encodeURIComponent(orderId)}/amendment`, { body }); }
export function amendmentQuantity(value: string, saleUnit: string) {
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/.test(value.trim())) return null;
  const [whole, fraction = ''] = value.trim().split('.');
  const scale = saleUnit === 'each' ? 1 : 1000;
  if (scale === 1 && /[1-9]/.test(fraction)) return null;
  const result = Number(whole) * scale + (scale === 1 ? 0 : Number(fraction.padEnd(3, '0')));
  return Number.isSafeInteger(result) && result > 0 ? result : null;
}
