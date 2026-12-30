/// <reference types="vite/client" />

/** Build id injected by Vite from vite.config.ts. */
declare const __APP_BUILD_ID__: string | undefined;

/** Load guard set by the inline script in index.html. */
interface VexLoadGuard {
  ready: () => void;
}

interface Window {
  __vexlabLoadGuard?: VexLoadGuard;
}
