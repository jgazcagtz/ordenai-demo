import React from 'react';
import { Navigate } from 'react-router';
import { useAuth } from '../hooks/useAuth';

interface ProtectedRouteProps {
    children: React.ReactNode;
    allowedRoles?: ('superadmin' | 'owner' | 'client')[];
}

const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children, allowedRoles }) => {
    const { user, role, loading } = useAuth();

    if (loading) {
        return (
            <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: 'var(--bg-primary)' }}>
                <div className="text-center">
                    <div className="loading-spinner mx-auto mb-4" style={{ width: 48, height: 48 }}></div>
                    <p style={{ color: 'var(--text-secondary)' }}>Verifying your session...</p>
                </div>
            </div>
        );
    }

    if (!user) {
        return <Navigate to="/login" replace />;
    }

    if (!role) {
        return (
            <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: 'var(--bg-primary)' }}>
                <div className="text-center">
                    <div className="loading-spinner mx-auto mb-4" style={{ width: 48, height: 48 }}></div>
                    <p style={{ color: 'var(--text-secondary)' }}>Loading your dashboard...</p>
                </div>
            </div>
        );
    }

    if (allowedRoles && !allowedRoles.includes(role)) {
        if (role === 'superadmin') return <Navigate to="/super-admin" replace />;
        if (role === 'owner') return <Navigate to="/owner" replace />;
        return <Navigate to="/" replace />;
    }

    return <>{children}</>;
};

export default ProtectedRoute;
