import { Suspense, lazy, useEffect } from 'react';
import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
  useLocation,
} from 'react-router';
import { useTranslation } from 'react-i18next';
import { MotionConfig } from 'framer-motion';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import ProtectedRoute from './components/ProtectedRoute';
import ErrorBoundary from './components/common/ErrorBoundary';
import RouteEffects from './components/RouteEffects';
import { MARKETING_LOCALES } from './utils/localeRouting';
import type { OrderAgentLanguageCode } from './utils/languages';
import './App.css';
import { BUSINESS_ROUTES } from '../shared/businessRoutes.js';

// Lazy loaded pages for performance code-splitting
const SuperAdminDashboard = lazy(() => import('./pages/SuperAdminDashboard'));
const OwnerDashboard = lazy(() => import('./pages/OwnerDashboard'));
const LandingPage = lazy(() => import('./pages/LandingPage'));
const BusinessPage = lazy(() => import('./pages/BusinessPage'));
const Login = lazy(() => import('./pages/Login'));
const SignUp = lazy(() => import('./pages/SignUp'));
const BuildChatbotPage = lazy(() => import('./pages/BuildChatbotPage'));
const PublicMenu = lazy(() => import('./pages/PublicMenu'));
const PasswordReset = lazy(() => import('./pages/PasswordReset'));
const LegalPage = lazy(() => import('./pages/LegalPage'));
const NotFound = lazy(() => import('./pages/NotFound'));
const InvitationAcceptPage = lazy(() => import('./pages/InvitationAcceptPage'));
const AuthProvider = lazy(() =>
  import('./context/AuthContext').then((module) => ({
    default: module.AuthProvider,
  }))
);

// Global loading fallback component
const PageLoader = () => {
  const { t } = useTranslation();

  return (
    <div
      className="min-h-screen flex items-center justify-center"
      style={{ backgroundColor: 'var(--bg-primary)' }}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <div
        className="w-12 h-12 border-4 rounded-full animate-spin"
        style={{ borderColor: 'var(--border-color)', borderTopColor: 'var(--accent-color)' }}
        aria-hidden="true"
      />
      <span className="sr-only">{t('pages.common.loading')}</span>
    </div>
  );
};

function SkipLink() {
  const { t } = useTranslation();
  return (
    <a href="#main-content" className="skip-link">
      {t('a11y.skipToContent')}
    </a>
  );
}

function LocaleLanding({ language }: { language: OrderAgentLanguageCode }) {
  const { i18n } = useTranslation();

  useEffect(() => {
    if (i18n.language !== language) {
      void i18n.changeLanguage(language);
    }
  }, [i18n, language]);

  return <LandingPage />;
}

function requiresAuthProvider(pathname: string) {
  return [
    '/login',
    '/signup',
    '/forgot-password',
    '/build-agent',
    '/invite',
    '/super-admin',
    '/owner',
  ].some((prefix) =>
    pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function AppRoutes() {
  const location = useLocation();
  const routes = (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/" element={<LocaleLanding language="es" />} />
        <Route path="/es" element={<Navigate to="/" replace />} />
        {MARKETING_LOCALES.filter(({ language }) => language !== 'es').map(
          ({ language, path }) => (
            <Route
              key={language}
              path={path}
              element={<LocaleLanding language={language} />}
            />
          )
        )}
        {BUSINESS_ROUTES.map(route => <Route key={route.path} path={route.path} element={<BusinessPage />} />)}
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<SignUp />} />
        <Route path="/forgot-password" element={<PasswordReset />} />
        <Route path="/build-agent" element={<BuildChatbotPage />} />
        <Route path="/build-chatbot" element={<Navigate to="/build-agent" replace />} />
        <Route
          path="/invite"
          element={
            <ProtectedRoute>
              <InvitationAcceptPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/super-admin"
          element={
            <ProtectedRoute allowedRoles={['superadmin']}>
              <SuperAdminDashboard />
            </ProtectedRoute>
          }
        />
        <Route
          path="/owner/*"
          element={
            <ProtectedRoute allowedRoles={['owner']}>
              <OwnerDashboard />
            </ProtectedRoute>
          }
        />
        <Route path="/menu/:id" element={<PublicMenu />} />
        <Route path="/privacy" element={<LegalPage kind="privacy" />} />
        <Route path="/terms" element={<LegalPage kind="terms" />} />
        <Route path="/accessibility" element={<LegalPage kind="accessibility" />} />
        <Route path="/security" element={<LegalPage kind="security" />} />
        <Route path="/status" element={<LegalPage kind="status" />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );

  return (
    <>
      <SkipLink />
      <RouteEffects />
      {requiresAuthProvider(location.pathname) ? (
        <Suspense fallback={<PageLoader />}>
          <AuthProvider>{routes}</AuthProvider>
        </Suspense>
      ) : routes}
    </>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <ThemeProvider>
          <ToastProvider>
            <Router>
              <AppRoutes />
            </Router>
          </ToastProvider>
        </ThemeProvider>
      </MotionConfig>
    </ErrorBoundary>
  );
}

export default App;
