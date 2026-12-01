import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import ErrorBoundary from './components/common/ErrorBoundary';
import PublicMenu from './pages/PublicMenu';
import { initializeI18n } from './i18n';
import './index.css';

function mountPublicMenu() {
    const container = document.getElementById('root');
    if (!container) return;

    // Keep the server-rendered catalog visible while translations load, then
    // replace it atomically with the existing interactive ordering route.
    container.replaceChildren();
    createRoot(container).render(
        <StrictMode>
            <ErrorBoundary>
                <BrowserRouter>
                    <Routes>
                        <Route path="/menu/:id" element={<PublicMenu />} />
                    </Routes>
                </BrowserRouter>
            </ErrorBoundary>
        </StrictMode>
    );
}

// If a locale asset cannot load, preserve the useful server-rendered menu
// instead of replacing it with a broken client surface.
void initializeI18n().then(mountPublicMenu).catch(() => undefined);
