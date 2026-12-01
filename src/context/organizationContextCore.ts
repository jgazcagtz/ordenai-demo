import { createContext } from 'react';
import type {
    Location,
    Organization,
    OrganizationMembership,
    OrganizationRole,
} from '../types/enterprise';

export interface OrganizationAccess {
    organization: Organization;
    membership: OrganizationMembership;
    locations: Location[];
}

export interface OrganizationContextValue {
    organizations: OrganizationAccess[];
    activeOrganization: Organization | null;
    activeLocation: Location | null;
    activeMembership: OrganizationMembership | null;
    role: OrganizationRole | null;
    loading: boolean;
    error: string | null;
    requiresEmailVerification: boolean;
    selectOrganization: (orgId: string) => void;
    selectLocation: (locationId: string) => void;
    refresh: () => Promise<void>;
}

export const OrganizationContext = createContext<OrganizationContextValue | undefined>(undefined);
