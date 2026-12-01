export interface FulfillmentWindowDefinition { id: string; label: string; daysOfWeek: number[]; startTime: string; endTime: string }
export interface FulfillmentMethodWindows { allowAsap: boolean; windows: FulfillmentWindowDefinition[] }
export interface FulfillmentWindows { pickup: FulfillmentMethodWindows; delivery: FulfillmentMethodWindows }
export interface FulfillmentWindowSnapshot { id: string; label: string; date: string; startTime: string; endTime: string; timezone: string; startsAt: string; endsAt: string }
export function normalizeFulfillmentWindows(input?: Partial<FulfillmentWindows>): FulfillmentWindows;
export function localDateAt(instant: Date | string | number, timezone: string): string;
export function fulfillmentWindowFitsHours(window: {startTime: string; endTime: string}, weekday: number, hours: Record<string, Array<{start:string;end:string}>>): boolean;
export function availableFulfillmentWindows(policy: { maxAdvanceDays?: number; fulfillmentWindows?: Partial<FulfillmentWindows> } | undefined, type: string, date: string, timezone: string, now?: Date, businessHours?: Record<string, Array<{start:string;end:string}>>): FulfillmentWindowSnapshot[];
export function resolveFulfillmentWindow(policy: { maxAdvanceDays?: number; fulfillmentWindows?: Partial<FulfillmentWindows> }, fulfillment: { type: string; requestedDate?: string; windowId?: string; requestedAt?: string }, timezone: string, now?: Date): FulfillmentWindowSnapshot | null;
