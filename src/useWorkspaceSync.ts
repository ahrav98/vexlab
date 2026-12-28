import { useEffect, useRef, useState } from 'react';
import type { ChatMsg } from './clipboard';
import { loadPathBooksForBackup, replaceAllPathBooks, subscribePathChanges } from './pathStore';
import { createRobot } from './storage';
import type { AppState } from './storage';
import {
  loadVersionMap,
  mergeVersionMap,
  replaceVersionMap,
  subscribeVersionChanges,
} from './versionStore';
import type { RobotVersion } from './versionStore';
import {
  SYNC_MAX_STATE_BYTES,
  buildSyncWorkspace,
  deviceMemoryFor,
  isPristineWorkspace,
  mergeChatMaps,
  mergeLiveChanges,
  planSignIn,
  pushedWorkMark,
  pushedWorkReplaced,
  readDeviceMemory,
  sanitizeSyncedWorkspace,
  syncChangePassword,
  syncCreateInvite,
  syncDeleteAccount,
  syncGetState,
  syncGetTeam,
  syncJoinTeam,
  syncLeaveTeam,
  syncLogin,
  syncLogout,
  syncLogoutOthers,
  syncMe,
  syncPutState,
  syncRegister,
  syncRemoveMember,
  syncRevokeInvite,
  syncSetMemberRole,
  syncWorkspaceBytes,
  trimChatMap,
  workspaceAccessFor,
  writeDeviceMemory,
} from './sync';
import type {
  InviteResult,
  PushedWorkMark,
  SyncStatus,
  SyncUser,
  SyncWorkspace,
  SyncWorkspaceAccess,
  TeamInfo,
  TeamRole,
  TeamInvite,
} from './sync';

interface Options {
  state: AppState;
  /** AI chats for each robot. Used only when the extra sync option is on. */
  chats: Record<string, ChatMsg[]>;
  /** Replace the whole workspace with the version from the account. Must clear Undo history. */
  applyRemoteState: (next: AppState) => void;
  /** Replace the AI chats with the copy from the account (only when extra sync is on). */
  applyRemoteChats: (chats: Record<string, ChatMsg[]>) => void;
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
  /** True when AI chats and restore points sync with this account on this device. */
  extrasEnabled: boolean;
  /** True when chats and restore points are too large for this account, so they stay on this device. */
  extrasBlocked: boolean;
  /** Turn the extra sync option on or off on this device. */
  setSyncExtras: (enabled: boolean) => void;
  /** Workspace this account is using: its own, or a team workspace it joined. */
  workspace: SyncWorkspaceAccess | null;
  /** False when the account is a viewer in a team workspace. Changes then stay on this device. */
  canEdit: boolean;
  /** When this device last saved to or loaded from the account (ms since epoch), or null. */
  lastSyncedAt: number | null;
  /** Size of the last workspace snapshot built for sync, in bytes. */
  uploadBytes: number;
  /** Largest workspace upload the server accepts, in bytes. */
  maxBytes: number;
  /** Try again to sync chats and restore points after a too-large block. */
  retryExtras: () => void;
  /** Drop the oldest chats and keep the newest messages for each robot. Returns how many messages were removed. */
  trimOldChats: (keepPerRobot?: number) => number;
  /** Returns null on success, or a message to show in the form. */
  changePassword: (currentPassword: string, newPassword: string) => Promise<string | null>;
  /** Sign out every other device on this account. Returns null on success, or an error message. */
  signOutOtherDevices: () => Promise<string | null>;
  /** Delete the account on the server and sign out here. Returns null on success, or an error message. */
  deleteAccount: (password: string) => Promise<string | null>;
  /** Team workspace details for the Sync window. */
  team: TeamInfo | null;
  teamLoading: boolean;
  /** Load the team workspace details again. Returns null on success, or an error message. */
  refreshTeam: () => Promise<string | null>;
  createInvite: (role: TeamRole) => Promise<InviteResult>;
  revokeInvite: (code: string) => Promise<string | null>;
  setMemberRole: (name: string, role: TeamRole) => Promise<string | null>;
  removeMember: (name: string) => Promise<string | null>;
  /** Join a team workspace with an invite code. Returns null on success, or an error message. */
  joinTeam: (code: string) => Promise<string | null>;
  /** Leave the team workspace and go back to your own workspace. */
  leaveTeam: () => Promise<string | null>;
}

/** Device-record name prefix for a team workspace. Keeps team memory apart from the account's own record. */
const TEAM_MEMORY_PREFIX = 'team:';

const PUSH_DELAY_MS = 600;
const RETRY_DELAY_MS = 3000;
const CONNECT_TIMEOUT_MS = 8000;
/** This browser syncs chats and restore points only after the user turns the option on. */
const SYNC_EXTRAS_KEY = 'vexlab.sync.extras.v1';

function readExtrasEnabled(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(SYNC_EXTRAS_KEY) === '1';
  } catch {
    return false;
  }
}

function writeExtrasEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(SYNC_EXTRAS_KEY, enabled ? '1' : '0');
  } catch {
    // Storage is blocked. The option still works for this session.
  }
}

/** True when a workspace snapshot carries at least one chat message or restore point. */
function workspaceHasExtras(workspace: SyncWorkspace): boolean {
  return (
    Object.values(workspace.chats ?? {}).some((list) => list.length > 0) ||
    Object.values(workspace.versions ?? {}).some((list) => list.length > 0)
  );
}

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
export function useWorkspaceSync({
  state,
  chats,
  applyRemoteState,
  applyRemoteChats,
  isOwner,
  showToast,
}: Options): WorkspaceSync {
  const [status, setStatus] = useState<SyncStatus>('checking');
  const [user, setUser] = useState<SyncUser | null>(null);
  const [devices, setDevices] = useState(0);
  const [pathsVersion, setPathsVersion] = useState(0);
  const [extrasEnabled, setExtrasEnabled] = useState(() => readExtrasEnabled());
  const [extrasBlocked, setExtrasBlocked] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [uploadBytes, setUploadBytes] = useState(0);
  const [team, setTeam] = useState<TeamInfo | null>(null);
  const [teamLoading, setTeamLoading] = useState(false);
  /** True when the signed-in account may change the workspace (false for team viewers). */
  const canEditRef = useRef(true);
  /** Identity of the workspace last loaded: "ownername|role". Empty until the first load. */
  const workspaceKeyRef = useRef('');
  const extrasEnabledRef = useRef(extrasEnabled);
  extrasEnabledRef.current = extrasEnabled;
  const chatsRef = useRef(chats);
  chatsRef.current = chats;
  const applyChatsRef = useRef(applyRemoteChats);
  applyChatsRef.current = applyRemoteChats;
  /** JSON of the chats that came from the account last, to skip echo uploads. */
  const lastRemoteChatsJsonRef = useRef<string | null>(null);
  /** True when chats and restore points were too large to upload. Robots and routes still sync. */
  const extrasBlockedRef = useRef(false);
  /** The latest chats and restore points seen from the account, for turning the option on. */
  const lastRemoteExtrasRef = useRef<{ chats?: Record<string, ChatMsg[]>; versions?: Record<string, RobotVersion[]> }>({});
  /** True while a remote copy is written to local stores, so the change listener stays quiet. */
  const applyingExtrasRef = useRef(false);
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

  /** Set the signed-in user and update whether this account may change the workspace. */
  function applySessionUser(next: SyncUser | null): void {
    userRef.current = next;
    canEditRef.current = workspaceAccessFor(next)?.role !== 'viewer';
    setUser(next);
  }

  /** Key that names the workspace and role of a user. */
  function accessKey(access: SyncWorkspaceAccess | null): string {
    return access ? `${access.ownerName.toLowerCase()}|${access.role}` : '';
  }

  /** Name used in this browser's sync record. Team workspaces keep their own record. */
  function memoryNameFor(): string {
    const access = workspaceAccessFor(userRef.current);
    if (!access) return '';
    const name = userRef.current?.name ?? '';
    if (access.role === 'owner') return name;
    return `${TEAM_MEMORY_PREFIX}${access.ownerName.toLowerCase()}`;
  }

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
  /** True while a save that includes chats or restore points is in flight. */
  const pushingExtrasRef = useRef(false);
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

  function markExtrasBlocked(blocked: boolean) {
    extrasBlockedRef.current = blocked;
    setExtrasBlocked(blocked);
  }

  function clearRemoteExtras() {
    lastRemoteChatsJsonRef.current = null;
    markExtrasBlocked(false);
    lastRemoteExtrasRef.current = {};
  }

  /** Remember the size of the workspace snapshot built for sync, for the Sync window. */
  function rememberBytes(workspace: SyncWorkspace): void {
    const bytes = syncWorkspaceBytes(workspace);
    setUploadBytes((prev) => (prev === bytes ? prev : bytes));
  }

  /** Build the snapshot to upload. Chats and restore points go in only when the option is on. */
  function workspaceFor(current: AppState): SyncWorkspace {
    const paths = loadPathBooksForBackup(current.robots);
    if (!extrasEnabledRef.current || extrasBlockedRef.current) {
      const plain = buildSyncWorkspace(current, paths);
      rememberBytes(plain);
      return plain;
    }
    const withExtras = buildSyncWorkspace(current, paths, {
      chats: chatsRef.current,
      versions: loadVersionMap(current.robots.map((robot) => robot.id)),
    });
    rememberBytes(withExtras);
    return withExtras;
  }

  function markSignedOut(message?: string) {
    generationRef.current += 1;
    signedInRef.current = false;
    hydratedRef.current = false;
    dirtyRef.current = false;
    pushAgainRef.current = false;
    recentPushedRef.current.clear();
    clearRemoteExtras();
    clearTimer(pushTimerRef);
    clearTimer(retryTimerRef);
    clearTimer(reconnectTimerRef);
    closeSource();
    applySessionUser(null);
    workspaceKeyRef.current = '';
    setLastSyncedAt(null);
    setUploadBytes(0);
    setTeam(null);
    setTeamLoading(false);
    setDevices(0);
    setStatus('signed-out');
    if (message) toastRef.current(message);
  }

  /** Remember the chats and restore points from the account, and apply them when the option is on. */
  function applyRemoteExtras(workspace: SyncWorkspace) {
    lastRemoteExtrasRef.current = {
      ...(workspace.chats !== undefined ? { chats: workspace.chats } : {}),
      ...(workspace.versions !== undefined ? { versions: workspace.versions } : {}),
    };
    if (!extrasEnabledRef.current) return;
    // A save with extras is on its way. Keep local extras until the server answers.
    if (pushingExtrasRef.current) return;
    // Local extras could not upload. Keep them; an older account copy must not erase them.
    if (extrasBlockedRef.current) return;
    if (workspace.chats !== undefined) {
      lastRemoteChatsJsonRef.current = JSON.stringify(workspace.chats);
      chatsRef.current = workspace.chats;
      applyChatsRef.current(workspace.chats);
    }
    if (workspace.versions !== undefined) {
      applyingExtrasRef.current = true;
      try {
        replaceVersionMap(workspace.versions);
      } finally {
        applyingExtrasRef.current = false;
      }
    }
  }

  function applyRemote(workspace: SyncWorkspace, revision: number, record = true, syncedAt: number | null = null) {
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
    applyRemoteExtras(workspace);
    const memoryName = memoryNameFor();
    if (record && isOwnerRef.current && memoryName) writeDeviceMemory(deviceMemoryFor(memoryName, workspace));
    if (typeof syncedAt === 'number' && Number.isFinite(syncedAt)) setLastSyncedAt(syncedAt);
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
    if (!signedInRef.current || !isOwnerRef.current || !hydratedRef.current || !canEditRef.current) return;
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
  function applyRemoteOrCombine(remote: SyncWorkspace, local: SyncWorkspace, revision: number, updatedAt: number | null = null) {
    const merged = mergeLiveChanges(remote, local, readDeviceMemory());
    pushAgainRef.current = false;
    if (merged.changed) {
      // Keep the combined copy locally, then upload it. The sync record is written after the upload works.
      applyRemote(merged.state, revision, false, updatedAt);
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
    applyRemote(remote, revision, true, updatedAt);
    const replaced = isOwnerRef.current ? takeReplacedByRemote(remote) : [];
    const lost = [...merged.dropped];
    for (const name of replaced) if (!lost.includes(name)) lost.push(name);
    if (lost.length) {
      toastRef.current(`Another device saved newer changes to ${robotList(lost)}. This device now shows the newest copy.`);
    }
  }

  async function pushNow(): Promise<void> {
    if (!signedInRef.current || !isOwnerRef.current || !hydratedRef.current || !canEditRef.current) return;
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
    const workspace = workspaceFor(current);
    let result;
    try {
      if (workspace.chats !== undefined) pushingExtrasRef.current = true;
      result = await syncPutState(revisionRef.current, workspace);
    } finally {
      pushingRef.current = false;
      pushingExtrasRef.current = false;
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
      setLastSyncedAt(typeof result.updatedAt === 'number' && Number.isFinite(result.updatedAt) ? result.updatedAt : Date.now());
      // This copy is now the account's copy. Later edits on this device stand out against it.
      const memoryName = memoryNameFor();
      if (memoryName) writeDeviceMemory(deviceMemoryFor(memoryName, workspace));
      if (workspace.chats !== undefined) lastRemoteChatsJsonRef.current = JSON.stringify(workspace.chats);
      if (workspace.chats !== undefined || workspace.versions !== undefined) {
        lastRemoteExtrasRef.current = {
          ...(workspace.chats !== undefined ? { chats: workspace.chats } : {}),
          ...(workspace.versions !== undefined ? { versions: workspace.versions } : {}),
        };
      }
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
        applyRemoteOrCombine(remote, workspaceFor(latest), result.revision, result.updatedAt);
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

    if (result.status === 403) {
      // The server says this account may not change the workspace, for example a team viewer.
      dirtyRef.current = false;
      pushAgainRef.current = false;
      toastRef.current(result.error || 'You do not have access to change this workspace.');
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

    if (result.status === 413 && workspace.chats !== undefined) {
      // Extras are optional. Keep robots and routes syncing when chats or restore points are too large.
      markExtrasBlocked(true);
      pushAgainRef.current = false;
      toastRef.current('Chats and restore points are too large to sync. Robots and routes will still sync.');
      schedulePush(0);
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
        const beforeKey = workspaceKeyRef.current;
        applySessionUser(me.user);
        const afterKey = accessKey(workspaceAccessFor(me.user));
        if (beforeKey !== '' && beforeKey !== afterKey) {
          // The team role or workspace changed on the server. Load the right copy and open a fresh stream.
          clearTimer(pushTimerRef);
          clearTimer(retryTimerRef);
          dirtyRef.current = false;
          pushAgainRef.current = false;
          void hydrate(true).then((notice) => {
            if (notice && gen === generationRef.current) toastRef.current(notice);
          });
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
      const updatedAt =
        typeof data?.updatedAt === 'number' && Number.isFinite(data.updatedAt) ? data.updatedAt : null;
      if (isOwnerRef.current && dirtyRef.current && canEditRef.current) {
        // Local edits are waiting to upload. Combine them with the newer account copy.
        const current = stateRef.current;
        applyRemoteOrCombine(workspace, workspaceFor(current), revision, updatedAt);
        return;
      }
      // A normal live update can still replace a part or program this device just uploaded
      // (two devices saved the same robot at almost the same time). Tell the user.
      const replaced = isOwnerRef.current ? takeReplacedByRemote(workspace) : [];
      applyRemote(workspace, revision, true, updatedAt);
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

  /** Put a workspace copy from the server on this device. Used for team workspaces and fresh loads. */
  function applyServerCopy(
    remote: SyncWorkspace | null,
    revision: number,
    updatedAt: number | null,
    record: boolean,
  ): void {
    let target: SyncWorkspace;
    if (remote) target = remote;
    else {
      const starter = createRobot('My First Robot');
      target = { robots: [starter], currentId: starter.id, paths: {} };
    }
    applyRemote(target, revision, record, updatedAt);
    rememberBytes(target);
  }

  /** Load the account copy and open the live stream. Returns an extra message for the user, if any. */
  async function hydrate(forceApply = false): Promise<string | null> {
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
        if (gen === generationRef.current && signedInRef.current) void hydrate(forceApply);
      }, RETRY_DELAY_MS);
      return null;
    }

    const remote = res.data.state == null ? null : sanitizeSyncedWorkspace(res.data.state);
    const current = stateRef.current;
    const localPaths = loadPathBooksForBackup(current.robots);
    const local = workspaceFor(current);
    const access = workspaceAccessFor(userRef.current);
    const key = accessKey(access);
    const member = Boolean(access && access.role !== 'owner');
    const identityChanged = workspaceKeyRef.current !== '' && workspaceKeyRef.current !== key;
    const updatedAt =
      typeof res.data.updatedAt === 'number' && Number.isFinite(res.data.updatedAt) ? res.data.updatedAt : null;

    revisionRef.current = res.data.revision;
    hydratedRef.current = true;
    workspaceKeyRef.current = key;

    if (member || forceApply || identityChanged) {
      // Team members show the workspace owner's copy. They do not merge their own robots into it.
      // A workspace change (join, leave, or a role change) also loads the server copy as it is.
      applyServerCopy(remote, res.data.revision, updatedAt, true);
      openEvents(gen);
      if (member && access?.role === 'viewer') {
        return `You are viewing ${access.ownerName}'s workspace as a viewer. Changes do not save.`;
      }
      return null;
    }

    // This device last synced a team workspace. Show the account's own copy instead of merging.
    const memory = readDeviceMemory();
    if (memory && memory.user.startsWith(TEAM_MEMORY_PREFIX)) {
      applyServerCopy(remote, res.data.revision, updatedAt, true);
      openEvents(gen);
      return null;
    }

    const plan = planSignIn({
      userName: userRef.current?.name ?? '',
      local,
      remote,
      // Local chats and restore points are real work too, even when the robot is still the starter.
      pristine: isPristineWorkspace(current, localPaths) && !workspaceHasExtras(local),
      memory,
    });

    if (plan.action === 'upload-local') {
      // A new account takes this device's workspace.
      if (isOwnerRef.current) schedulePush(0);
    } else if (plan.action === 'apply-remote') {
      // A new device, or another account, takes the account's workspace.
      applyRemote(plan.state, res.data.revision, true, updatedAt);
    } else {
      // Keep the merged copy here, then upload it. The sync record is written after the upload works.
      applyRemote(plan.state, res.data.revision, false, updatedAt);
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
    clearRemoteExtras();
    applySessionUser(result.user);
    workspaceKeyRef.current = '';
    setLastSyncedAt(null);
    setUploadBytes(0);
    setTeam(null);
    setTeamLoading(false);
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

  /** Turn the extra sync option on or off on this device. */
  function setSyncExtras(enabled: boolean) {
    extrasEnabledRef.current = enabled;
    markExtrasBlocked(false);
    setExtrasEnabled(enabled);
    writeExtrasEnabled(enabled);
    if (!signedInRef.current || !hydratedRef.current || !isOwnerRef.current) return;
    if (!enabled) {
      // Upload the workspace without extras at once. This also ends a retry after a too-large error.
      schedulePush(0);
      return;
    }
    // Bring in the chats and restore points the account already has, then upload the combined copy.
    const remote = lastRemoteExtrasRef.current;
    if (remote.chats !== undefined) {
      const merged = mergeChatMaps(remote.chats, chatsRef.current, stateRef.current.robots);
      chatsRef.current = merged;
      lastRemoteChatsJsonRef.current = null;
      applyChatsRef.current(merged);
    }
    if (remote.versions !== undefined) {
      applyingExtrasRef.current = true;
      try {
        mergeVersionMap(remote.versions);
      } finally {
        applyingExtrasRef.current = false;
      }
    }
    schedulePush(0);
  }

  async function signOut(): Promise<boolean> {
    if (!signedInRef.current) {
      applySessionUser(null);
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
        applySessionUser(me.user);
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

  // Upload chat changes when the extra sync option is on. Remote chats do not start an upload.
  useEffect(() => {
    if (!signedInRef.current || !hydratedRef.current || !isOwnerRef.current || !extrasEnabledRef.current) return;
    if (lastRemoteChatsJsonRef.current !== null && JSON.stringify(chats) === lastRemoteChatsJsonRef.current) return;
    schedulePush();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chats, extrasEnabled]);

  // Restore point saves live in their own store, so listen for them too.
  useEffect(() => {
    return subscribeVersionChanges(() => {
      if (applyingExtrasRef.current) return;
      if (!signedInRef.current || !hydratedRef.current || !isOwnerRef.current) return;
      if (!extrasEnabledRef.current) return;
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

  /** Try to sync chats and restore points again after a too-large block. */
  function retryExtras(): void {
    if (!signedInRef.current || !hydratedRef.current || !isOwnerRef.current || !canEditRef.current) return;
    extrasEnabledRef.current = true;
    setExtrasEnabled(true);
    writeExtrasEnabled(true);
    markExtrasBlocked(false);
    schedulePush(0);
    toastRef.current('Trying to sync chats and restore points again.');
  }

  /** Drop the oldest chat messages so chats and restore points fit under the size limit. */
  function trimOldChats(keepPerRobot = 10): number {
    const result = trimChatMap(chatsRef.current, keepPerRobot);
    if (result.removed === 0) return 0;
    chatsRef.current = result.chats;
    lastRemoteChatsJsonRef.current = null;
    applyChatsRef.current(result.chats);
    if (
      signedInRef.current &&
      hydratedRef.current &&
      isOwnerRef.current &&
      extrasEnabledRef.current &&
      canEditRef.current
    ) {
      markExtrasBlocked(false);
      schedulePush(0);
    }
    return result.removed;
  }

  async function changePassword(currentPassword: string, newPassword: string): Promise<string | null> {
    if (!signedInRef.current) return 'Sign in first.';
    if (!currentPassword) return 'Type your current password.';
    if (newPassword.length < 8 || newPassword.length > 128) return 'Use a new password with 8 to 128 characters.';
    const res = await syncChangePassword(currentPassword, newPassword);
    if (!res.ok) return res.error;
    toastRef.current(
      res.signedOutOthers > 0 ? 'Password changed. Other devices were signed out.' : 'Password changed.',
    );
    return null;
  }

  async function signOutOtherDevices(): Promise<string | null> {
    if (!signedInRef.current) return 'Sign in first.';
    const res = await syncLogoutOthers();
    if (!res.ok) return res.error;
    toastRef.current(
      res.signedOut > 0
        ? `Signed out ${res.signedOut} other ${res.signedOut === 1 ? 'device' : 'devices'}.`
        : 'No other devices were signed in.',
    );
    return null;
  }

  async function deleteAccount(password: string): Promise<string | null> {
    if (!signedInRef.current) return 'Sign in first.';
    if (!password) return 'Type your password.';
    const res = await syncDeleteAccount(password);
    if (!res.ok) return res.error ?? 'The account could not be deleted.';
    markSignedOut('Your account was deleted. Your robots stay on this device.');
    return null;
  }

  async function refreshTeam(): Promise<string | null> {
    if (!signedInRef.current) {
      setTeam(null);
      return null;
    }
    setTeamLoading(true);
    try {
      const res = await syncGetTeam();
      if (!signedInRef.current) return null;
      if (!res.ok) return res.error;
      setTeam(res.team);
      return null;
    } finally {
      if (signedInRef.current) setTeamLoading(false);
    }
  }

  async function createInvite(role: TeamRole): Promise<InviteResult> {
    const res = await syncCreateInvite(role);
    if (res.ok) {
      const loaded = await syncGetTeam();
      if (loaded.ok && signedInRef.current) setTeam(loaded.team);
    }
    return res;
  }

  async function revokeInvite(code: string): Promise<string | null> {
    const res = await syncRevokeInvite(code);
    if (!res.ok) return res.error ?? 'The invite code could not be revoked.';
    await refreshTeam();
    return null;
  }

  async function setMemberRole(name: string, role: TeamRole): Promise<string | null> {
    const res = await syncSetMemberRole(name, role);
    if (!res.ok) return res.error ?? 'The role could not be changed.';
    await refreshTeam();
    return null;
  }

  async function removeMember(name: string): Promise<string | null> {
    const res = await syncRemoveMember(name);
    if (!res.ok) return res.error ?? 'The member could not be removed.';
    await refreshTeam();
    return null;
  }

  /** Load the right workspace copy after join, leave, or a role change. */
  async function reloadWorkspace(): Promise<string | null> {
    const gen = generationRef.current;
    clearTimer(pushTimerRef);
    clearTimer(retryTimerRef);
    clearTimer(reconnectTimerRef);
    closeSource();
    dirtyRef.current = false;
    pushAgainRef.current = false;
    hydratedRef.current = false;
    setTeam(null);
    setTeamLoading(false);
    const notice = await hydrate(true);
    if (gen !== generationRef.current) return null;
    return notice;
  }

  async function joinTeam(code: string): Promise<string | null> {
    if (!signedInRef.current || !userRef.current) return 'Sign in first.';
    const clean = typeof code === 'string' ? code.trim() : '';
    if (!clean) return 'Type an invite code first.';
    const res = await syncJoinTeam(clean);
    if (!res.ok) return res.error;
    if (!userRef.current) return null;
    applySessionUser({ ...userRef.current, workspace: res.workspace });
    const notice = await reloadWorkspace();
    if (!signedInRef.current) return null;
    toastRef.current(
      notice ??
        (res.workspace.role === 'viewer'
          ? `Joined ${res.workspace.ownerName}'s workspace as a viewer. Changes do not save.`
          : `Joined ${res.workspace.ownerName}'s workspace as an editor.`),
    );
    return null;
  }

  async function leaveTeam(): Promise<string | null> {
    if (!signedInRef.current || !userRef.current) return 'Sign in first.';
    const res = await syncLeaveTeam();
    if (!res.ok) return res.error ?? 'The workspace could not be left.';
    if (!userRef.current) return null;
    applySessionUser({ ...userRef.current, workspace: { ownerName: userRef.current.name, role: 'owner' } });
    const notice = await reloadWorkspace();
    if (!signedInRef.current) return null;
    toastRef.current(notice ?? 'Left the team workspace. Your own workspace is back.');
    return null;
  }

  const workspace = workspaceAccessFor(user);

  return {
    status,
    user,
    devices,
    pathsVersion,
    extrasEnabled,
    extrasBlocked,
    setSyncExtras,
    signIn,
    register,
    signOut,
    workspace,
    canEdit: workspace ? workspace.role !== 'viewer' : true,
    lastSyncedAt,
    uploadBytes,
    maxBytes: SYNC_MAX_STATE_BYTES,
    retryExtras,
    trimOldChats,
    changePassword,
    signOutOtherDevices,
    deleteAccount,
    team,
    teamLoading,
    refreshTeam,
    createInvite,
    revokeInvite,
    setMemberRole,
    removeMember,
    joinTeam,
    leaveTeam,
  };
}
