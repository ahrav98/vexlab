import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { RecoveryBoundary } from './components/RecoveryBoundary';
import './styles.css';

/** The app with its recovery screen. Tells the page load guard when the app has started. */
function Root() {
  useEffect(() => {
    // The static recovery screen in index.html stays hidden from now on.
    window.__vexlabLoadGuard?.ready();
  }, []);
  return (
    <RecoveryBoundary>
      <App />
    </RecoveryBoundary>
  );
}

createRoot(document.getElementById('root')!).render(<Root />);

// Register the offline service worker in production builds only. Dev keeps live reload.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Offline mode is optional. The app still works without it.
    });
  });
}
