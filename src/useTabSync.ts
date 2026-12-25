import { useCallback, useEffect, useRef, useState } from 'react';
import {
  HEARTBEAT_MS,
  LOST_TAB_BANNER,
  OTHER_TAB_BANNER,
  TAB_LOCK_KEY,
  checkTabLock,
  claimTabLock,
  makeTabId,
  refreshTabLock,
  releaseTabLock,
  setTabWritesAllowed,
  takeOverTabLock,
} from './tabSync';
import { parseShareHash } from './backup';

/** State and actions from the two-tab lock. Gate saving on isOwner. */
export interface TabGuard {
  /** True when this tab may save. */
  isOwner: boolean;
  /** Short message for the banner, or null when this tab is the editor. */
  banner: string | null;
  canTakeOver: boolean;
  /** Make this tab the editor and reload the latest saved data. */
  takeOver: () => void;
}

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const TAB_HANDOFF_KEY = 'vexlab.tabHandoff.v1';

/**
 * A fresh id for each open document. A takeover stores the id for the reloaded page
 * in session storage once, so the reload keeps the lock. A duplicated tab copies
 * session storage, but the one-time handoff is already gone, so the copy gets a new id.
 */
function tabIdForDocument(): string {
  try {
    const handoff = window.sessionStorage.getItem(TAB_HANDOFF_KEY);
    if (handoff) {
      window.sessionStorage.removeItem(TAB_HANDOFF_KEY);
      if (handoff.trim()) return handoff;
    }
  } catch {
    // Session storage is blocked. Use a fresh id for this document.
  }
  return makeTabId();
}

/** True when the address holds a share link the app can open. */
function hasValidShareHash(): boolean {
  try {
    return parseShareHash(window.location.hash) !== null;
  } catch {
    return false;
  }
}

/**
 * Keep two open tabs from overwriting each other. The first tab owns the save lock.
 * Another tab stays read-only until the user selects "Use this tab", which takes the lock and reloads.
 * When storage is blocked, the guard does nothing and the app keeps its normal behavior.
 */
export function useTabGuard(): TabGuard {
  const tabIdRef = useRef('');
  if (!tabIdRef.current) tabIdRef.current = tabIdForDocument();
  // Read-only until the lock claim finishes, so a new tab never saves before it knows.
  const [isOwner, setIsOwner] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const ownerRef = useRef(false);
  /** True while taking over, so the reload does not release the lock just taken. */
  const keepLockRef = useRef(false);

  /** Take the editor lock and reload, so the page reads the latest saved data. */
  const reloadAsEditor = useCallback((storage: Storage | null) => {
    let nextId = '';
    try {
      nextId = makeTabId();
      window.sessionStorage.setItem(TAB_HANDOFF_KEY, nextId);
    } catch {
      nextId = '';
    }
    if (nextId && storage) {
      keepLockRef.current = true;
      takeOverTabLock(storage, nextId, Date.now());
    }
    // Reload loads the latest saved data. Do not switch owner state here: that could save stale data first.
    window.location.reload();
  }, []);

  useEffect(() => {
    const storage = browserStorage();
    if (!storage) {
      setTabWritesAllowed(true);
      ownerRef.current = true;
      setIsOwner(true);
      return;
    }

    const tabId = tabIdRef.current;
    const setOwnerState = (owner: boolean, message: string | null) => {
      ownerRef.current = owner;
      setTabWritesAllowed(owner);
      setIsOwner(owner);
      setBanner(owner ? null : message);
    };

    const claim = claimTabLock(storage, tabId, Date.now());
    if (!claim.acquired && hasValidShareHash()) {
      // A tab that opens a share link while another tab is the editor reloads as the editor.
      // That loads the latest saved data first, then the share handler adds the copy and saves it.
      setOwnerState(false, OTHER_TAB_BANNER);
      reloadAsEditor(storage);
      return;
    }
    setOwnerState(claim.acquired, claim.acquired ? null : OTHER_TAB_BANNER);

    // A share link pasted into a read-only tab reloads it as the editor too.
    const onHashChange = () => {
      if (ownerRef.current || !hasValidShareHash()) return;
      reloadAsEditor(storage);
    };

    const timer = window.setInterval(() => {
      if (!ownerRef.current) return;
      if (!refreshTabLock(storage, tabId, Date.now()).owner) setOwnerState(false, LOST_TAB_BANNER);
    }, HEARTBEAT_MS);

    const onStorage = (e: StorageEvent) => {
      if (e.key !== TAB_LOCK_KEY && e.key !== null) return;
      if (!ownerRef.current) return;
      if (!checkTabLock(storage, tabId, Date.now()).owner) setOwnerState(false, LOST_TAB_BANNER);
    };

    const onLeave = () => {
      if (ownerRef.current && !keepLockRef.current) releaseTabLock(storage, tabId);
    };

    window.addEventListener('storage', onStorage);
    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('beforeunload', onLeave);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('beforeunload', onLeave);
      setTabWritesAllowed(true);
      if (ownerRef.current && !keepLockRef.current) releaseTabLock(storage, tabId);
    };
  }, [reloadAsEditor]);

  const takeOver = useCallback(() => {
    reloadAsEditor(browserStorage());
  }, [reloadAsEditor]);

  return { isOwner, banner, canTakeOver: !isOwner && banner !== null, takeOver };
}
