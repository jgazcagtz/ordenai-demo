import type { ReactNode } from 'react';
import { Navigate } from 'react-router';
import { useOrganization } from '../hooks/useOrganization';
import type { OrganizationRole } from '../types/enterprise';

interface OrganizationRoleGuardProps {
    allowed: OrganizationRole[];
    children: ReactNode;
}

export default function OrganizationRoleGuard({
    allowed,
    children,
}: OrganizationRoleGuardProps) {
    const { role } = useOrganization();
    if (!role || !allowed.includes(role)) {
        return <Navigate to="/owner" replace />;
    }
    return <>{children}</>;
}
