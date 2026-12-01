import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import type {
    Location,
    Organization,
    OrganizationMembership,
} from '../types/enterprise';
import {
    OrganizationContext,
    type OrganizationAccess,
} from './organizationContextCore';

interface ContextResponse {
    organizations?: Array<{
        organization: Organization;
        membership: OrganizationMembership;
        locations: Location[];
    }>;
    code?: string;
    error?: string;
}

function storageKey(uid: string) {
    return `ordenai:scope:${uid}`;
}

export const OrganizationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const { user } = useAuth();
    const [organizations, setOrganizations] = useState<OrganizationAccess[]>([]);
    const [activeOrgId, setActiveOrgId] = useState('');
    const [activeLocationId, setActiveLocationId] = useState('');
    const [loading, setLoading] = useState(Boolean(user));
    const [error, setError] = useState<string | null>(null);
    const [requiresEmailVerification, setRequiresEmailVerification] = useState(false);

    const refresh = useCallback(async () => {
        if (!user) {
            setOrganizations([]);
            setLoading(false);
            return;
        }
        setLoading(true);
        setError(null);
        try {
            const token = await user.getIdToken();
            const response = await fetch('/api/v1/me/context', {
                headers: { Authorization: `Bearer ${token}` },
            });
            const payload = await response.json() as ContextResponse;
            if (!response.ok) {
                if (payload.code === 'email_verification_required') {
                    setRequiresEmailVerification(true);
                    setOrganizations([]);
                    return;
                }
                throw new Error(payload.error || 'Organization context could not be loaded');
            }

            const nextOrganizations = Array.isArray(payload.organizations)
                ? payload.organizations
                : [];
            setRequiresEmailVerification(false);
            setOrganizations(nextOrganizations);

            let persisted: { orgId?: string; locationId?: string } = {};
            try {
                persisted = JSON.parse(localStorage.getItem(storageKey(user.uid)) || '{}');
            } catch {
                localStorage.removeItem(storageKey(user.uid));
            }
            const selectedOrg = nextOrganizations.find(
                (entry) => entry.organization.id === persisted.orgId
            ) || nextOrganizations[0];
            const selectedLocation = selectedOrg?.locations.find(
                (location) => location.id === persisted.locationId
            ) || selectedOrg?.locations[0];
            setActiveOrgId(selectedOrg?.organization.id || '');
            setActiveLocationId(selectedLocation?.id || '');
        } catch (contextError) {
            setError(contextError instanceof Error
                ? contextError.message
                : 'Organization context could not be loaded');
        } finally {
            setLoading(false);
        }
    }, [user]);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    const activeAccess = organizations.find(
        (entry) => entry.organization.id === activeOrgId
    ) || organizations[0] || null;
    const activeLocation = activeAccess?.locations.find(
        (location) => location.id === activeLocationId
    ) || activeAccess?.locations[0] || null;

    useEffect(() => {
        if (!user || !activeAccess) return;
        localStorage.setItem(storageKey(user.uid), JSON.stringify({
            orgId: activeAccess.organization.id,
            locationId: activeLocation?.id || '',
        }));
    }, [user, activeAccess, activeLocation]);

    const value = useMemo(() => ({
        organizations,
        activeOrganization: activeAccess?.organization || null,
        activeLocation,
        activeMembership: activeAccess?.membership || null,
        role: activeAccess?.membership.role || null,
        loading,
        error,
        requiresEmailVerification,
        selectOrganization: (orgId: string) => {
            const next = organizations.find((entry) => entry.organization.id === orgId);
            if (!next) return;
            setActiveOrgId(orgId);
            setActiveLocationId(next.locations[0]?.id || '');
        },
        selectLocation: (locationId: string) => {
            if (!activeAccess?.locations.some((location) => location.id === locationId)) return;
            setActiveLocationId(locationId);
        },
        refresh,
    }), [
        organizations,
        activeAccess,
        activeLocation,
        loading,
        error,
        requiresEmailVerification,
        refresh,
    ]);

    return (
        <OrganizationContext.Provider value={value}>
            {children}
        </OrganizationContext.Provider>
    );
};
