import { auth } from './firebase';

export interface PlatformOrganization {
    id: string;
    name: string;
    status: 'active' | 'suspended' | 'closed';
    statusReason: string;
    defaultLocale: string;
    defaultCurrency: string;
    updatedAt: string | null;
}

export interface PlatformAuditEvent {
    id: string;
    type: string;
    fromStatus: string;
    toStatus: string;
    reason: string;
    actorUid: string;
    createdAt: string | null;
}

async function platformFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
    const user = auth.currentUser;
    if (!user) throw new Error('Authentication is required');
    const response = await fetch(url, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${await user.getIdToken()}`,
            ...(options.headers || {}),
        },
    });
    const payload = await response.json().catch(() => ({})) as T & {
        error?: string;
    };
    if (!response.ok) {
        throw new Error(payload.error || 'The support request failed');
    }
    return payload;
}

export async function searchPlatformOrganizations(query = '', orgId = '') {
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (orgId) params.set('orgId', orgId);
    return platformFetch<{
        organizations: PlatformOrganization[];
        auditHistory: PlatformAuditEvent[];
        truncated: boolean;
    }>(`/api/v1/platform/organizations?${params.toString()}`);
}

export async function changePlatformOrganizationStatus(
    orgId: string,
    status: 'active' | 'suspended',
    reason = ''
) {
    return platformFetch<{
        changed: boolean;
        organization: { id: string; status: string; updatedAt: string | null };
    }>(`/api/v1/platform/organizations/${encodeURIComponent(orgId)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, reason }),
    });
}
