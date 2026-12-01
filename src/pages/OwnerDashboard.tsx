import React, { Suspense, lazy } from 'react';
import { Routes, Route, Navigate } from 'react-router';
import DashboardLayout from '../components/DashboardLayout';
import OrganizationRoleGuard from '../components/OrganizationRoleGuard';
import OrganizationWorkspaceGate from '../components/OrganizationWorkspaceGate';
import { OrganizationProvider } from '../context/OrganizationContext';
import type { OrganizationRole } from '../types/enterprise';
import BusinessCapabilityGuard from '../components/BusinessCapabilityGuard';

const ProductsPage = lazy(() => import('./ProductsPage'));
const CategoriesPage = lazy(() => import('./CategoriesPage'));
const AIGeneratePage = lazy(() => import('./AIGeneratePage'));
const OrdersPage = lazy(() => import('./OrdersPage'));
const CreateOrderPage = lazy(() => import('./CreateOrderPage'));
const InventoryPage = lazy(() => import('./InventoryPage'));
const ChatbotPage = lazy(() => import('./ChatbotPage'));
const UploadPage = lazy(() => import('./UploadPage'));
const SettingsPage = lazy(() => import('./SettingsPage'));
const HelpCenterPage = lazy(() => import('./HelpCenterPage'));
const DashboardHome = lazy(() => import('./DashboardHome'));
const ReportsPage = lazy(() => import('./ReportsPage'));
const TablesPage = lazy(() => import('./TablesPage'));
const KitchenDisplayPage = lazy(() => import('./KitchenDisplayPage'));
const ReservationsPage = lazy(() => import('./ReservationsPage'));
const CustomersPage = lazy(() => import('./CustomersPage'));
const ExpensesPage = lazy(() => import('./ExpensesPage'));
const ChainBenchmarkingPage = lazy(() => import('./ChainBenchmarkingPage'));
const TeamPage = lazy(() => import('./TeamPage'));
const LocationsPage = lazy(() => import('./LocationsPage'));
const ActivationPage = lazy(() => import('./ActivationPage'));
const RetailOperationsPage = lazy(() => import('./RetailOperationsPage'));

const MANAGEMENT: OrganizationRole[] = ['org_owner', 'org_admin'];
const OPERATIONS: OrganizationRole[] = [
    'org_owner',
    'org_admin',
    'location_manager',
    'cashier',
    'server',
];
const MENU_MANAGERS: OrganizationRole[] = [
    'org_owner',
    'org_admin',
    'location_manager',
];
const KITCHEN: OrganizationRole[] = [
    'org_owner',
    'org_admin',
    'location_manager',
    'kitchen',
];
const ANALYTICS: OrganizationRole[] = [
    'org_owner',
    'org_admin',
    'location_manager',
    'analyst',
];

const gated = (allowed: OrganizationRole[], element: React.ReactNode) => (
    <OrganizationRoleGuard allowed={allowed}>{element}</OrganizationRoleGuard>
);

const DashboardRouteLoader = () => (
    <div className="dashboard-route-loader" role="status" aria-live="polite">
        <div className="dashboard-route-loader__spinner" />
    </div>
);

const OwnerDashboard: React.FC = () => {
    return (
        <OrganizationProvider>
            <OrganizationWorkspaceGate>
                <DashboardLayout>
                    <Suspense fallback={<DashboardRouteLoader />}>
                        <Routes>
                            <Route index element={<DashboardHome />} />
                            <Route path="products" element={gated(MENU_MANAGERS, <ProductsPage />)} />
                            <Route path="categories" element={gated(MENU_MANAGERS, <CategoriesPage />)} />
                            <Route path="ai-generate" element={gated(MENU_MANAGERS, <AIGeneratePage />)} />
                            <Route path="orders" element={gated(OPERATIONS, <BusinessCapabilityGuard capability="orders"><OrdersPage /></BusinessCapabilityGuard>)} />
                            <Route path="reports" element={gated(ANALYTICS, <ReportsPage />)} />
                            <Route path="create-order" element={gated(OPERATIONS, <BusinessCapabilityGuard capability="orders"><CreateOrderPage /></BusinessCapabilityGuard>)} />
                            <Route path="inventory" element={gated([...MENU_MANAGERS, 'kitchen'], <BusinessCapabilityGuard capability="inventory"><InventoryPage /></BusinessCapabilityGuard>)} />
                            <Route path="retail" element={gated(['org_owner', 'org_admin', 'location_manager', 'cashier'], <BusinessCapabilityGuard capability="retailPayments"><RetailOperationsPage /></BusinessCapabilityGuard>)} />
                            <Route path="services" element={gated(['org_owner', 'org_admin', 'location_manager', 'cashier'], <BusinessCapabilityGuard capability="serviceRequests"><RetailOperationsPage /></BusinessCapabilityGuard>)} />
                            <Route path="tables" element={gated(OPERATIONS, <BusinessCapabilityGuard capability="tables"><TablesPage /></BusinessCapabilityGuard>)} />
                            <Route path="kitchen" element={gated(KITCHEN, <BusinessCapabilityGuard capability="kitchen"><KitchenDisplayPage /></BusinessCapabilityGuard>)} />
                            <Route path="reservations" element={gated(OPERATIONS, <BusinessCapabilityGuard capability="reservations"><ReservationsPage /></BusinessCapabilityGuard>)} />
                            <Route path="customers" element={gated(MENU_MANAGERS, <CustomersPage />)} />
                            <Route path="expenses" element={gated(ANALYTICS, <ExpensesPage />)} />
                            <Route path="chain" element={gated(ANALYTICS, <ChainBenchmarkingPage />)} />
                            <Route path="agent" element={gated(MENU_MANAGERS, <ChatbotPage />)} />
                            <Route path="locations" element={gated(MANAGEMENT, <LocationsPage />)} />
                            <Route path="team" element={gated(MANAGEMENT, <TeamPage />)} />
                            <Route path="activation" element={gated(MANAGEMENT, <ActivationPage />)} />
                            {/* Backwards-compatible redirect */}
                            <Route path="chatbot" element={<Navigate to="/owner/agent" replace />} />
                            <Route path="upload" element={gated(MENU_MANAGERS, <UploadPage />)} />
                            <Route path="settings" element={gated(MANAGEMENT, <SettingsPage />)} />
                            <Route path="help" element={<HelpCenterPage />} />
                            <Route path="*" element={<Navigate to="/owner" replace />} />
                        </Routes>
                    </Suspense>
                </DashboardLayout>
            </OrganizationWorkspaceGate>
        </OrganizationProvider>
    );
};

export default OwnerDashboard;
