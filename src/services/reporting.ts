import { auth } from './firebase';

export interface CommerceReportAmounts {
    grossSalesMinor: number;
    salesTaxMinor: number;
    netSalesMinor: number;
    costOfGoodsMinor: number;
    restoredCostMinor: number;
    netCostOfGoodsMinor: number;
    grossMarginMinor: number;
    operatingExpensesMinor: number;
    inventoryPurchasesMinor: number;
    operatingResultMinor: number;
    collectionMinor: number;
    refundMinor: number;
    creditNoteMinor: number;
    creditNoteTaxMinor: number;
    refundedTaxMinor: number;
    netCollectionsMinor: number;
    costUnknownOrderCount: number;
    legacyDateOrderCount: number;
}

export interface DailyReportDay extends CommerceReportAmounts {
    date: string;
    revenueMinor: number;
    expensesMinor: number;
    profitMinor: number;
    orderCount: number;
}

export interface DailyReportChannel {
    channel: string;
    revenueMinor: number;
    orderCount: number;
}

export interface DailyReportProduct {
    productId: string;
    name: string;
    quantity: number;
    revenueMinor: number;
    saleUnit?: string;
}

export interface DailyReportCurrency extends CommerceReportAmounts {
    schemaVersion: number;
    needsRebuild: boolean;
    outstandingMinor: number;
    creditOutstandingMinor: number;
    currency: string;
    revenueMinor: number;
    expensesMinor: number;
    profitMinor: number;
    orderCount: number;
    averageOrderMinor: number;
    days: DailyReportDay[];
    channels: DailyReportChannel[];
    products: DailyReportProduct[];
}

export interface DailyReport {
    orgId: string;
    locationId: string;
    timezone: string;
    startDate: string;
    endDate: string;
    currencies: DailyReportCurrency[];
    schemaVersion: number;
    salesDateBasis: string;
    financialDateBasis: string;
    outstandingAsOf: string;
}

interface DailyReportEnvelope {
    ok?: boolean;
    code?: string;
    error?: string;
    requestId?: string;
    report?: DailyReport;
}

export async function getDailyReports(input: {
    orgId: string;
    locationId: string;
    startDate: string;
    endDate: string;
    rebuild?: boolean;
}): Promise<DailyReport> {
    const user = auth.currentUser;
    if (!user) throw new Error('Authentication is required');
    const token = await user.getIdToken();
    const query = new URLSearchParams({
        orgId: input.orgId,
        locationId: input.locationId,
        startDate: input.startDate,
        endDate: input.endDate,
    });
    const response = await fetch(`/api/v1/reports/daily?${query.toString()}`, {
        method: input.rebuild ? 'POST' : 'GET',
        headers: {
            Authorization: `Bearer ${token}`,
        },
    });
    const payload = await response.json().catch(() => ({})) as DailyReportEnvelope;
    if (!response.ok || !payload.report) {
        throw new Error(payload.error || 'Reports could not be loaded');
    }
    return payload.report;
}
