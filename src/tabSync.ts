/**
 * Guard against two open tabs that overwrite each other's saved work.
 * The editor that owns the lock saves. Other tabs stay read-only until the user takes over.
 */

export const TAB_LOCK_KEY = 'vexlab.tab.v1';

let writesAllowed = true;

/** Let the tab guard pause route and other shared writes while another tab is the editor. */
export function setTabWritesAllowed(allowed: boolean): void {
  writesAllowed = allowed;
}

/** True when this tab may write saved routes and chat data. */
export function tabWritesAllowed(): boolean {
  return writesAllowed;
}
/** How often the owner tab refreshes the lock. */
export const HEARTBEAT_MS = 2000;
/** A lock older than this is treated as gone (the owner tab closed or crashed). */
export const STALE_MS = 6500;

export const OTHER_TAB_BANNER =
  'VEX Lab is open in another tab. This tab does not save changes. Select Use this tab to make it the editor.';
export const LOST_TAB_BANNER =
  'Another tab is now the VEX Lab editor. This tab does not save changes. Select Use this tab to make it the editor.';

/** The part of localStorage used for the lock. */
export interface LockStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface TabLock {
  id: string;
  at: number;
}

export interface LockRead {
  lock: TabLock | null;
  live: boolean;
  /** True when browser storage could not be read. */
  unavailable: boolean;
}

export interface LockClaim {
  /** True when this tab may save. Also true when storage is unavailable (fail open). */
  acquired: boolean;
  unavailable: boolean;
}

export interface LockCheck {
  /** True when this tab may keep saving. Also true when storage is unavailable (fail open). */
  owner: boolean;
  unavailable: boolean;
}

/** Random id for this tab. Uses crypto when present. */
export function makeTabId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    // Fall through to the random id below.
  }
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Read a stored lock. Bad or old-format data counts as no lock. */
export function parseTabLock(raw: string | null): TabLock | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as unknown;
    if (!data || typeof data !== 'object') return null;
    const r = data as { id?: unknown; at?: unknown };
    if (typeof r.id !== 'string' || !r.id.trim()) return null;
    if (typeof r.at !== 'number' || !Number.isFinite(r.at)) return null;
    return { id: r.id, at: r.at };
  } catch {
    return null;
  }
}

/** A lock is live while its heartbeat is newer than the stale limit. Future times count as live. */
export function isLockLive(lock: TabLock | null, now: number, staleMs = STALE_MS): boolean {
  return Boolean(lock && lock.at > now - staleMs);
}

/** Read the lock and say whether it is live. Never throws. */
export function readTabLock(storage: LockStorage, now = Date.now(), staleMs = STALE_MS): LockRead {
  let raw: string | null;
  try {
    raw = storage.getItem(TAB_LOCK_KEY);
  } catch {
    return { lock: null, live: false, unavailable: true };
  }
  const lock = parseTabLock(raw);
  return { lock, live: isLockLive(lock, now, staleMs), unavailable: false };
}

function writeTabLock(storage: LockStorage, tabId: string, now: number): boolean {
  try {
    storage.setItem(TAB_LOCK_KEY, JSON.stringify({ id: tabId, at: now } satisfies TabLock));
    return true;
  } catch {
    return false;
  }
}

/**
 * Try to become the editor on startup. A free, stale, or own lock is taken.
 * When storage cannot be written, fail open so the app still works for this session.
 */
export function claimTabLock(storage: LockStorage, tabId: string, now = Date.now(), staleMs = STALE_MS): LockClaim {
  const read = readTabLock(storage, now, staleMs);
  if (read.unavailable) return { acquired: true, unavailable: true };
  if (read.live && read.lock && read.lock.id !== tabId) return { acquired: false, unavailable: false };
  if (!writeTabLock(storage, tabId, now)) return { acquired: true, unavailable: true };
  return { acquired: true, unavailable: false };
}

/**
 * Heartbeat for the owner tab. Refreshes the lock while this tab owns it.
 * Returns owner: false when another tab holds a live lock. A missing or stale lock is claimed again.
 */
export function refreshTabLock(storage: LockStorage, tabId: string, now = Date.now(), staleMs = STALE_MS): LockCheck {
  const read = readTabLock(storage, now, staleMs);
  if (read.unavailable) return { owner: true, unavailable: true };
  if (read.live && read.lock && read.lock.id !== tabId) return { owner: false, unavailable: false };
  if (!writeTabLock(storage, tabId, now)) return { owner: true, unavailable: true };
  return { owner: true, unavailable: false };
}

/**
 * Read-only check for the owner tab after a storage event. Says whether another tab now owns the lock.
 * It does not write; the next heartbeat refreshes a missing or stale lock.
 */
export function checkTabLock(storage: LockStorage, tabId: string, now = Date.now(), staleMs = STALE_MS): LockCheck {
  const read = readTabLock(storage, now, staleMs);
  if (read.unavailable) return { owner: true, unavailable: true };
  return { owner: !(read.live && read.lock && read.lock.id !== tabId), unavailable: false };
}

/**
 * Make this tab the editor, even when another tab still holds a live lock.
 * The caller must reload the page right after so this tab loads the latest saved data.
 */
export function takeOverTabLock(storage: LockStorage, tabId: string, now = Date.now()): LockCheck {
  if (readTabLock(storage, now).unavailable) return { owner: true, unavailable: true };
  if (!writeTabLock(storage, tabId, now)) return { owner: true, unavailable: true };
  return { owner: true, unavailable: false };
}

/** Remove the lock on close, but only when this tab still owns it. Never throws. */
export function releaseTabLock(storage: LockStorage, tabId: string): void {
  try {
    const current = parseTabLock(storage.getItem(TAB_LOCK_KEY));
    if (current && current.id === tabId) storage.removeItem(TAB_LOCK_KEY);
  } catch {
    // Storage is blocked. The lock goes stale on its own.
  }
}
