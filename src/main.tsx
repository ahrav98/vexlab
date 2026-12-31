import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { RecoveryBoundary } from './components/RecoveryBoundary';
import { startInstallWatch } from './install';
import './styles.css';

/** Tells the page load guard when the app has started, so the static recovery screen stays hidden. */
function AppReady() {
  useEffect(() => {
    window.__vexlabLoadGuard?.ready();
  }, []);
  return null;
}

/** The app with its recovery screen. */
function Root() {
  return (
    <RecoveryBoundary>
      <AppReady />
      <App />
    </RecoveryBoundary>
  );
}

// Listen for the browser install events before the first render, so none are missed.
startInstallWatch();

createRoot(document.getElementById('root')!).render(<Root />);

// Register the offline service worker in production builds only. Dev keeps live reload.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Offline mode is optional. The app still works without it.
    });
  });
}
