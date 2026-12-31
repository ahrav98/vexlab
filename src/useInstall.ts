import { useSyncExternalStore } from 'react';
import { installStore } from './install';
import type { InstallOutcome, InstallState } from './install';

export interface InstallController extends InstallState {
  /** Show the browser install prompt. */
  promptInstall: () => Promise<InstallOutcome>;
}

/** Read the install state and show the browser install prompt. */
export function useInstall(): InstallController {
  const state = useSyncExternalStore(installStore.subscribe, installStore.getState, installStore.getState);
  return {
    ...state,
    promptInstall: () => installStore.promptInstall(),
  };
}
