import { useCallback, useEffect, useRef, useState } from 'react';
import { UPDATE_POLL_MS, checkForUpdate, currentBuildId } from './updateNotice';

export interface UpdateNoticeState {
  /** True when the server has a newer build and the user has not hidden the notice. */
  updateReady: boolean;
  /** Hide the notice for the current new build. It shows again if an even newer build appears. */
  dismiss: () => void;
  /** Load the new version. */
  reload: () => void;
}

/**
 * Watch for a newer app build while this tab stays open. Checks on mount, every
 * minute, and when the tab becomes focused or visible again.
 */
export function useUpdateNotice(): UpdateNoticeState {
  const [latestId, setLatestId] = useState<string | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const buildIdRef = useRef<string>(currentBuildId());

  useEffect(() => {
    let alive = true;
    let timer: number | undefined;

    async function poll() {
      const next = await checkForUpdate(buildIdRef.current);
      if (!alive) return;
      if (next) setLatestId(next);
    }

    function schedule() {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void poll().then(() => {
          if (alive) schedule();
        });
      }, UPDATE_POLL_MS);
    }

    void poll().then(() => {
      if (alive) schedule();
    });

    const onFocus = () => {
      void poll();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void poll();
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const updateReady = Boolean(latestId && latestId !== dismissedId);
  const dismiss = useCallback(() => setDismissedId(latestId), [latestId]);
  const reload = useCallback(() => window.location.reload(), []);

  return { updateReady, dismiss, reload };
}
