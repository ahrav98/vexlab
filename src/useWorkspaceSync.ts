import { useEffect, useRef, useState } from 'react';
import { loadPathBooksForBackup, replaceAllPathBooks, subscribePathChanges } from './pathStore';
import type { AppState } from './storage';
import {
  buildSyncWorkspace,
  deviceMemoryFor,
  isPristineWorkspace,
  mergeLiveChanges,
  planSignIn,
  pushedWorkMark,
  pushedWorkReplaced,
  readDeviceMemory,
  sanitizeSyncedWorkspace,
  syncGetState,
  syncLogin,
  syncLogout,
  syncMe,
  syncPutState,
  syncRegister,
  writeDeviceMemory,
} from './sync';
import type { PushedWorkMark, SyncStatus, SyncUser, SyncWorkspace } from './sync';

interface Options {
  state: AppState;
  /** Replace the whole workspace with the version from the account. Must clear Undo history. */
  applyRemoteState: (next: AppState) => void;
  /** True when this tab is the editor that may save. */
  isOwner: boolean;
  showToast: (text: string) => void;
}

export interface WorkspaceSync {
  status: SyncStatus;
  user: SyncUser | null;
  /** Number of open app connections for this account, including this one. */
  devices: number;
  /** Changes whenever a remote update replaces the saved routes. Used to refresh the route planner. */
  pathsVersion: number;
  /** Returns null on success, or a message to show in the form. */
  signIn: (name: string, password: string) => Promise<string | null>;
  register: (name: string, password: string) => Promise<string | null>;
  /** True when the server signed this device out. False when it could not be reached. */
  signOut: () => Promise<boolean>;
}

const PUSH_DELAY_MS = 600;
const RETRY_DELAY_MS = 3000;
const CONNECT_TIMEOUT_MS = 8000;
/** EventSource readyState values, so checks also work where EventSource is not defined. */
const READY_OPEN = 1;
const READY_CLOSED = 2;

/** Short text for a list of robot names: "A", "A and B", or "A, B and 2 more". */
function robotList(names: string[]): string {
  const unique = [...new Set(names.filter(Boolean))];
  if (unique.length <= 1) return unique[0] ?? 'a robot';
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`;
  return `${unique[0]}, ${unique[1]} and ${unique.length - 2} more`;
}

/**
 * Keep this workspace in step with the signed-in account.
 * The owner tab uploads local changes after a short pause and applies updates from other devices.
 * When a remote update or a save conflict arrives while local edits are still waiting to upload,
 * the two copies are combined instead of one copy overwriting the other.
 */
export function useWorkspaceSync({ state, applyRemoteState, isOwner, showToast }: Options): WorkspaceSync {
  const [status, setStatus] = useState<SyncStatus>('checking');
  const [user, setUser] = useState<SyncUser | null>(null);
  const [devices, setDevices] = useState(0);
  const [pathsVersion, setPathsVersion] = useState(0);
  const statusRef = useRef<SyncStatus>('checking');
  statusRef.current = status;

  const stateRef = useRef(state);
  stateRef.current = state;
  const isOwnerRef = useRef(isOwner);
  isOwnerRef.current = isOwner;
  const applyRef = useRef(applyRemoteState);
  applyRef.current = applyRemoteState;
  const toastRef = useRef(showToast);
  toastRef.current = showToast;
  const userRef = useRef<SyncUser | null>(user);
  userRef.current = user;

  const signedInRef = useRef(false);
  const hydratedRef = useRef(false);
  /** The last state object that came from the account, so its re-render does not start an upload. */
  const lastRemoteStateRef = useRef<AppState | null>(null);
  const lastRemotePathsRef = useRef('');
  const revisionRef = useRef(0);
  const sourceRef = useRef<EventSource | null>(null);
  /** Id of the live stream for this tab, so the server can end it as soon as the tab closes. */
  const sourceClientIdRef = useRef<string | null>(null);
  const pushTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const watchdogRef = useRef<number | null>(null);
  const pushingRef = useRef(false);
  const pushAgainRef = useRef(false);
  const dirtyRef = useRef(false);
  /** Parts and programs from this device's last upload, checked against the next account copy. */
  const recentPushedRef = useRef<Map<string, PushedWorkMark>>(new Map());
  const changeSeqRef = useRef(0);
  /** Incremented on sign-in, sign-out, and unmount to ignore late server answers. */
  const generationRef = useRef(0);

  function clearTimer(ref: { current: number | null }) {
    if (ref.current !== null) {
      window.clearTimeout(ref.current);
      ref.current = null;
    }
  }

  function newClientId(): string {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    } catch {
      // Fall through to the random id below.
    }
    return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  /** Best effort: tell the server this stream is finished, without waiting for the network to close it. */
  function sendLeaveBeacon(clientId: string | null) {
    if (!clientId) return;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        navigator.sendBeacon(`/api/sync/leave?client=${encodeURIComponent(clientId)}`, '');
      }
    } catch {
      // The server also ends streams when the connection closes.
    }
  }

  function closeSource() {
    clearTimer(watchdogRef);
    if (sourceRef.current) {
      sendLeaveBeacon(sourceClientIdRef.current);
      sourceRef.current.close();
      sourceRef.current = null;
    }
    sourceClientIdRef.current = null;
  }

  function markSignedOut(message?: string) {
    generationRef.current += 1;
    signedInRef.current = false;
    hydratedRef.current = false;
    dirtyRef.current = false;
    pushAgainRef.current = false;
    userRef.current = null;
    recentPushedRef.current.clear();
    clearTimer(pushTimerRef);
    clearTimer(retryTimerRef);
    clearTimer(reconnectTimerRef);
    closeSource();
    setUser(null);
    setDevices(0);
    setStatus('signed-out');
    if (message) toastRef.current(message);
  }

  function applyRemote(workspace: SyncWorkspace, revision: number, record = true) {
    const next: AppState = { robots: workspace.robots, currentId: workspace.currentId };
    lastRemoteStateRef.current = next;
    // A push can start before React renders the new state, so point the snapshot at it now.
    stateRef.current = next;
    revisionRef.current = revision;
    applyRef.current(next);
    const pathsJson = JSON.stringify(workspace.paths);
    if (pathsJson !== lastRemotePathsRef.current) {
      lastRemotePathsRef.current = pathsJson;
      setPathsVersion((n) => n + 1);
    }
    replaceAllPathBooks(workspace.paths);
    const who = userRef.current;
    if (record && isOwnerRef.current && who) writeDeviceMemory(deviceMemoryFor(who.name, workspace));
  }

  /** Names of robots whose last uploaded parts or programs are missing in a newer account copy. */
  function takeReplacedByRemote(workspace: SyncWorkspace): string[] {
    const marks = recentPushedRef.current;
    if (marks.size === 0) return [];
    const replaced: string[] = [];
    for (const robot of workspace.robots) {
      const mark = marks.get(robot.id);
      if (!mark) continue;
      // Each mark is checked once: against the first account copy that arrives after the upload.
      marks.delete(robot.id);
      if (pushedWorkReplaced(mark, robot)) replaced.push(robot.name);
    }
    return replaced;
  }

  function schedulePush(delay = PUSH_DELAY_MS) {
    if (!signedInRef.current || !isOwnerRef.current || !hydratedRef.current) return;
    dirtyRef.current = true;
    changeSeqRef.current += 1;
    clearTimer(pushTimerRef);
    pushTimerRef.current = window.setTimeout(() => {
      pushTimerRef.current = null;
      void pushNow();
    }, delay);
  }

  /**
   * Take a newer account copy. When local edits are still waiting to upload, combine both
   * copies with the last synced record. If that keeps local work, upload the combined copy.
   */
  function applyRemoteOrCombine(remote: SyncWorkspace, local: SyncWorkspace, revision: number) {
    const merged = mergeLiveChanges(remote, local, readDeviceMemory());
    pushAgainRef.current = false;
    if (merged.changed) {
      // Keep the combined copy locally, then upload it. The sync record is written after the upload works.
      applyRemote(merged.state, revision, false);
      if (merged.dropped.length) {
        toastRef.current(
          `Another device saved newer changes to ${robotList(merged.dropped)}. Your other local edits were kept and will upload now.`,
        );
      }
      schedulePush(0);
      return;
    }
    clearTimer(pushTimerRef);
    clearTimer(retryTimerRef);
    dirtyRef.current = false;
    applyRemote(remote, revision);
    const replaced = isOwnerRef.current ? takeReplacedByRemote(remote) : [];
    const lost = [...merged.dropped];
    for (const name of replaced) if (!lost.includes(name)) lost.push(name);
    if (lost.length) {
      toastRef.current(`Another device saved newer changes to ${robotList(lost)}. This device now shows the newest copy.`);
    }
  }

  async function pushNow(): Promise<void> {
    if (!signedInRef.current || !isOwnerRef.current || !hydratedRef.current) return;
    // A remote merge can settle local edits before a retry fires. Nothing is left to upload then.
    if (!dirtyRef.current) return;
    if (pushingRef.current) {
      pushAgainRef.current = true;
      return;
    }
    pushingRef.current = true;
    clearTimer(pushTimerRef);
    clearTimer(retryTimerRef);
    const gen = generationRef.current;
    const seq = changeSeqRef.current;
    const current = stateRef.current;
    const workspace = buildSyncWorkspace(current, loadPathBooksForBackup(current.robots));
    let result;
    try {
      result = await syncPutState(revisionRef.current, workspace);
    } finally {
      pushingRef.current = false;
    }
    if (gen !== generationRef.current) {
      // A sign-in or sign-out happened while this save was in flight. Upload the new session's edit if one waited.
      if (pushAgainRef.current && signedInRef.current && hydratedRef.current && isOwnerRef.current) {
        pushAgainRef.current = false;
        schedulePush(0);
      }
      return;
    }

    if (result.ok) {
      revisionRef.current = result.revision;
      // This copy is now the account's copy. Later edits on this device stand out against it.
      const who = userRef.current;
      if (who) writeDeviceMemory(deviceMemoryFor(who.name, workspace));
      // Remember our work so a newer account copy that replaces it can tell this device.
      const marks = new Map<string, PushedWorkMark>();
      for (const robot of workspace.robots) marks.set(robot.id, pushedWorkMark(robot));
      recentPushedRef.current = marks;
      if (seq === changeSeqRef.current) dirtyRef.current = false;
      const source = sourceRef.current;
      if (source && source.readyState === READY_OPEN) {
        // The server answered, so the live link works even if an earlier request failed.
        setStatus((s) => (s === 'offline' || s === 'connecting' ? 'live' : s));
      } else if (!source || source.readyState === READY_CLOSED) {
        // An HTTP save works, so reopen the live stream now instead of waiting for a timer.
        openEvents(gen);
      }
      if (pushAgainRef.current) {
        pushAgainRef.current = false;
        schedulePush(0);
      }
      return;
    }

    if (result.conflict) {
      if (result.revision < revisionRef.current) {
        // The live stream already brought a newer copy here. Upload from that revision.
        pushAgainRef.current = false;
        if (dirtyRef.current) schedulePush(0);
        return;
      }
      const remote = sanitizeSyncedWorkspace(result.state);
      if (remote) {
        const latest = stateRef.current;
        applyRemoteOrCombine(
          remote,
          buildSyncWorkspace(latest, loadPathBooksForBackup(latest.robots)),
          result.revision,
        );
      } else {
        pushAgainRef.current = false;
        dirtyRef.current = false;
        toastRef.current('Another device saved newer changes. Reload to see the latest robots.');
      }
      return;
    }

    if (result.status === 401) {
      markSignedOut('You were signed out. Sign in again to sync.');
      return;
    }

    if (result.status === 0 || result.status >= 500) {
      setStatus((s) => (s === 'signed-out' ? s : 'offline'));
      // Keep checking even when no local edit is waiting, so the status and stream recover on their own.
      scheduleReconnect(gen);
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        void pushNow();
      }, RETRY_DELAY_MS);
      return;
    }

    // Bad data, too large, or rate limited: tell the user once and stop retrying.
    dirtyRef.current = false;
    pushAgainRef.current = false;
    toastRef.current(result.error || 'The robots could not be saved to your account.');
  }

  function scheduleReconnect(gen: number, delay = RETRY_DELAY_MS) {
    if (gen !== generationRef.current || !signedInRef.current) return;
    clearTimer(reconnectTimerRef);
    reconnectTimerRef.current = window.setTimeout(() => {
      reconnectTimerRef.current = null;
      if (gen !== generationRef.current || !signedInRef.current) return;
      const source = sourceRef.current;
      if (statusRef.current === 'live' && source && source.readyState === READY_OPEN) return;
      void syncMe().then((me) => {
        if (gen !== generationRef.current || !signedInRef.current) return;
        const current = sourceRef.current;
        if (statusRef.current === 'live' && current && current.readyState === READY_OPEN) return;
        if (!me.ok) {
          // Still no connection. Try again soon.
          scheduleReconnect(gen);
          return;
        }
        if (!me.user) {
          markSignedOut('You were signed out. Sign in again to sync.');
          return;
        }
        // The server answers again. Start a fresh stream, because the old one may be half-open.
        closeSource();
        openEvents(gen);
      });
    }, delay);
  }

  function openEvents(gen: number) {
    closeSource();
    clearTimer(reconnectTimerRef);
    if (typeof EventSource === 'undefined') {
      setStatus('offline');
      return;
    }
    const clientId = newClientId();
    const source = new EventSource(`/api/sync/events?client=${encodeURIComponent(clientId)}`);
    sourceRef.current = source;
    sourceClientIdRef.current = clientId;
    setStatus('connecting');
    // A stream stuck in "connecting" must not leave the app offline forever.
    clearTimer(watchdogRef);
    watchdogRef.current = window.setTimeout(() => {
      watchdogRef.current = null;
      if (gen !== generationRef.current || sourceRef.current !== source) return;
      if (source.readyState === READY_OPEN) return;
      closeSource();
      setStatus('offline');
      scheduleReconnect(gen);
    }, CONNECT_TIMEOUT_MS);

    source.onopen = () => {
      if (gen !== generationRef.current) return;
      clearTimer(watchdogRef);
      setStatus('live');
      if (dirtyRef.current) schedulePush(0);
    };

    source.addEventListener('state', (event) => {
      if (gen !== generationRef.current) return;
      // A live event proves the stream is back, even if an earlier upload had failed.
      setStatus((s) => (s === 'offline' || s === 'connecting' ? 'live' : s));
      let data: any;
      try {
        data = JSON.parse((event as MessageEvent).data);
      } catch {
        return;
      }
      const revision = typeof data?.revision === 'number' && Number.isFinite(data.revision) ? data.revision : -1;
      if (revision <= revisionRef.current) return;
      // While this device is uploading, the next revision is probably its own echo.
      // The upload answer will confirm it or return the newer state on a conflict.
      if (pushingRef.current && revision === revisionRef.current + 1) return;
      const workspace = sanitizeSyncedWorkspace(data.state);
      if (!workspace) return;
      if (isOwnerRef.current && dirtyRef.current) {
        // Local edits are waiting to upload. Combine them with the newer account copy.
        const current = stateRef.current;
        applyRemoteOrCombine(
          workspace,
          buildSyncWorkspace(current, loadPathBooksForBackup(current.robots)),
          revision,
        );
                return;
      }
      // A normal live update can still replace a part or program this device just uploaded
      // (two devices saved the same robot at almost the same time). Tell the user.
      const replaced = isOwnerRef.current ? takeReplacedByRemote(workspace) : [];
      applyRemote(workspace, revision);
      if (replaced.length) {
        toastRef.current(
          `Another device saved a newer copy of ${robotList(replaced)}. Your last change there was replaced.`,
        );
      }
    });

    source.addEventListener('ping', () => {
      if (gen !== generationRef.current || sourceRef.current !== source) return;
      setStatus((s) => (s === 'offline' || s === 'connecting' ? 'live' : s));
      const id = sourceClientIdRef.current;
      if (!id) return;
      // Answer the server ping so it keeps this stream in the device count.
      void fetch(`/api/sync/alive?client=${encodeURIComponent(id)}`, {
        method: 'POST',
        credentials: 'same-origin',
        keepalive: true,
      }).catch(() => {});
    });

    source.addEventListener('presence', (event) => {
      if (gen !== generationRef.current) return;
      setStatus((s) => (s === 'offline' || s === 'connecting' ? 'live' : s));
      let data: any;
      try {
        data = JSON.parse((event as MessageEvent).data);
      } catch {
        return;
      }
      const n = Number(data?.devices);
      if (Number.isFinite(n)) setDevices(Math.max(0, Math.min(99, Math.round(n))));
    });

    source.onerror = () => {
      if (gen !== generationRef.current || sourceRef.current !== source) return;
      // Close the failed stream and open a fresh one after a short pause instead of relying on
      // the browser's own retry, which can stop after a network switch or sleep.
      closeSource();
      if (!signedInRef.current) return;
      setStatus('offline');
      scheduleReconnect(gen);
    };
  }

  /** Load the account copy and open the live stream. Returns an extra message for the user, if any. */
  async function hydrate(): Promise<string | null> {
    const gen = generationRef.current;
    hydratedRef.current = false;
    setStatus('connecting');
    const res = await syncGetState();
    if (gen !== generationRef.current || !signedInRef.current) return null;
    if (!res.ok) {
      if (res.status === 401) {
        markSignedOut();
        return 'Your session ended. Sign in again to sync.';
      }
      setStatus('offline');
      // Try again when the network or server comes back.
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        if (gen === generationRef.current && signedInRef.current) void hydrate();
      }, RETRY_DELAY_MS);
      return null;
    }

    const remote = res.data.state == null ? null : sanitizeSyncedWorkspace(res.data.state);
    const current = stateRef.current;
    const localPaths = loadPathBooksForBackup(current.robots);
    const plan = planSignIn({
      userName: userRef.current?.name ?? '',
      local: buildSyncWorkspace(current, localPaths),
      remote,
      pristine: isPristineWorkspace(current, localPaths),
      memory: readDeviceMemory(),
    });

    revisionRef.current = res.data.revision;
    hydratedRef.current = true;

    if (plan.action === 'upload-local') {
      // A new account takes this device's workspace.
      if (isOwnerRef.current) schedulePush(0);
    } else if (plan.action === 'apply-remote') {
      // A new device, or another account, takes the account's workspace.
      applyRemote(plan.state, res.data.revision);
    } else {
      // Keep the merged copy here, then upload it. The sync record is written after the upload works.
      applyRemote(plan.state, res.data.revision, false);
      schedulePush(0);
    }
    openEvents(gen);
    return plan.action === 'apply-remote' && plan.notice ? plan.notice : null;
  }

  async function startSession(result: { ok: true; user: SyncUser } | { ok: false; error: string }): Promise<string | null> {
    if (!result.ok) return result.error;
    generationRef.current += 1;
    const gen = generationRef.current;
    clearTimer(pushTimerRef);
    clearTimer(retryTimerRef);
    clearTimer(reconnectTimerRef);
    closeSource();
    pushAgainRef.current = false;
    dirtyRef.current = false;
    signedInRef.current = true;
    hydratedRef.current = false;
    revisionRef.current = 0;
    recentPushedRef.current.clear();
    userRef.current = result.user;
    setUser(result.user);
    setDevices(0);
    setStatus('connecting');
    const notice = await hydrate();
    if (gen === generationRef.current) toastRef.current(notice ?? `Signed in as ${result.user.name}. Live sync is on.`);
    return null;
  }

  async function signIn(name: string, password: string): Promise<string | null> {
    return startSession(await syncLogin(name, password));
  }

  async function register(name: string, password: string): Promise<string | null> {
    return startSession(await syncRegister(name, password));
  }

  async function signOut(): Promise<boolean> {
    if (!signedInRef.current) {
      userRef.current = null;
      setUser(null);
      setStatus('signed-out');
      return true;
    }
    const result = await syncLogout();
    if (!result.ok) {
      // The session cookie is still valid. Stay signed in and say so instead of faking a sign-out.
      toastRef.current('Could not sign out. Check your connection and try again.');
      return false;
    }
    markSignedOut('Signed out. Your robots stay on this device.');
    return true;
  }

  /** Check for an existing session. Tries again while the network is down, so a valid session resumes. */
  function checkSession(gen: number): void {
    void syncMe().then((me) => {
      if (gen !== generationRef.current) return;
      if (me.ok && me.user) {
        signedInRef.current = true;
        userRef.current = me.user;
        setUser(me.user);
        void hydrate().then((notice) => {
          if (gen === generationRef.current && notice) toastRef.current(notice);
        });
        return;
      }
      if (me.ok) {
        setStatus('signed-out');
        return;
      }
      setStatus('offline');
      clearTimer(retryTimerRef);
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        if (gen === generationRef.current) checkSession(gen);
      }, RETRY_DELAY_MS);
    });
  }

  // Upload local robot changes after a short pause. Remote updates do not start an upload.
  useEffect(() => {
    if (!signedInRef.current || !hydratedRef.current || !isOwnerRef.current) return;
    if (state === lastRemoteStateRef.current) return;
    schedulePush();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  // Route saves live in their own store, so listen for them too.
  useEffect(() => {
    return subscribePathChanges(() => {
      if (!signedInRef.current || !hydratedRef.current || !isOwnerRef.current) return;
      schedulePush();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Check for an existing session on load, reopen the stream after network or sleep gaps, and clean up on unmount.
  useEffect(() => {
    const gen = generationRef.current;
    checkSession(gen);

    // The browser says the network is back. Drop any dead stream and connect at once.
    const onOnline = () => {
      if (!signedInRef.current) return;
      const source = sourceRef.current;
      if (statusRef.current === 'live' && source && source.readyState === READY_OPEN) return;
      clearTimer(reconnectTimerRef);
      closeSource();
      scheduleReconnect(generationRef.current, 0);
    };
    // A phone that wakes from sleep can have a silent dead stream. Check it when the page shows again.
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || !signedInRef.current) return;
      const source = sourceRef.current;
      if (statusRef.current === 'live' && source && source.readyState === READY_OPEN) return;
      clearTimer(reconnectTimerRef);
      closeSource();
      scheduleReconnect(generationRef.current, 0);
    };
    // A closing tab or phone says goodbye right away, so the other device's count drops at once.
    const onPageHide = () => {
      sendLeaveBeacon(sourceClientIdRef.current);
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pagehide', onPageHide);
      generationRef.current += 1;
      signedInRef.current = false;
      hydratedRef.current = false;
      clearTimer(pushTimerRef);
      clearTimer(retryTimerRef);
      clearTimer(reconnectTimerRef);
      closeSource();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { status, user, devices, pathsVersion, signIn, register, signOut };
}
