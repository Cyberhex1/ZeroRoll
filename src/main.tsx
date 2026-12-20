import {StrictMode, lazy, Suspense} from 'react';
import {createRoot} from 'react-dom/client';
import { BrowserRouter, HashRouter } from 'react-router';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import { isTauri } from './lib/platform';
import { AI_PROVIDERS } from './lib/providersConfig';
import { capturePhoneLink, phoneLink } from './desktop/phoneClient';
import './index.css';

// The PC app loads from a custom protocol with no server to rewrite paths, so it uses #/ routes.
const Router = isTauri() ? HashRouter : BrowserRouter;

// In the PC app the Custom / Local provider runs the models pulled into Ollama on this PC.
if (isTauri()) {
  AI_PROVIDERS.custom.name = 'This PC (Ollama)';
  AI_PROVIDERS.custom.tagline = 'Models you downloaded with Ollama. Free, private, works offline.';
  // "Play on your phone": restart the home-network server if the player left it on.
  void import('./desktop/phoneHost').then((m) => m.resumePhoneHost());
} else {
  // Opened from the PC app's QR code: keep the pairing and ask the PC for its model.
  capturePhoneLink();
  if (phoneLink()) {
    AI_PROVIDERS.custom.name = 'Your PC';
    AI_PROVIDERS.custom.tagline = 'The model on the PC this phone is paired with.';
  }
}

// The website page the PC app opens in the player's browser for Google sign-in.
const DesktopSignIn = lazy(() => import('./components/DesktopSignIn'));
const desktopSignIn = !isTauri() && window.location.pathname.replace(/\/+$/, '') === '/desktop-signin';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      {desktopSignIn ? (
        <Suspense fallback={null}>
          <DesktopSignIn />
        </Suspense>
      ) : (
        <Router>
          <App />
        </Router>
      )}
    </ErrorBoundary>
  </StrictMode>,
);

