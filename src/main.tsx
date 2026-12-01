import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/dashboard.css'
import App from './App.tsx'
import { initializeI18n } from './i18n';
import { getMarketingLocaleFromPath } from './utils/localeRouting';

// Browser translation extensions wrap React's text nodes in <font>, which makes
// React's removeChild/insertBefore calls throw NotFoundError. See
// https://github.com/facebook/react/issues/11538.
if (typeof Node !== 'undefined' && Node.prototype) {
  const originalRemoveChild = Node.prototype.removeChild;
  Node.prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (child.parentNode !== this) {
      if (child.parentNode) {
        return originalRemoveChild.call(child.parentNode, child) as T;
      }
      return child;
    }
    return originalRemoveChild.call(this, child) as T;
  } as typeof Node.prototype.removeChild;

  const originalInsertBefore = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function <T extends Node>(this: Node, newNode: T, referenceNode: Node | null): T {
    if (referenceNode && referenceNode.parentNode !== this) {
      return originalInsertBefore.call(this, newNode, null) as T;
    }
    return originalInsertBefore.call(this, newNode, referenceNode) as T;
  } as typeof Node.prototype.insertBefore;
}

function renderApplication() {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
  if (import.meta.env.VITE_SENTRY_DSN) {
    void import('./services/observability').then(
      ({ initializeClientObservability }) => initializeClientObservability(),
    )
  }
}

// Start the anonymous landing-page chunk while the active locale is loading.
// React.lazy reuses this module request when the router renders the same page,
// removing a route-chunk waterfall without adding landing code to private routes.
if (getMarketingLocaleFromPath(window.location.pathname)) {
  void import('./pages/LandingPage');
}

void initializeI18n().then(renderApplication)
