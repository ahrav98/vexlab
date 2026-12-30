/** Plain words on the recovery screen. Keep in step with the static copy in index.html. */
export const RECOVERY_HEADING = 'VEX Lab could not load';
export const RECOVERY_MESSAGE = 'Your work is saved in this browser.';
export const RECOVERY_HINT = 'Press Reload to try again.';
export const RECOVERY_RELOAD_LABEL = 'Reload';

/** The part of window.location that reloadPage uses. */
export interface ReloadTarget {
  reload: () => void;
  href?: string;
}

/**
 * Reload the page. If reload is blocked, open the same link again.
 * It does nothing when there is no browser window.
 */
export function reloadPage(target?: ReloadTarget): void {
  const loc = target ?? (typeof window !== 'undefined' ? window.location : null);
  if (!loc) return;
  try {
    loc.reload();
    return;
  } catch {
    // Some sandboxes block reload. Try the same link another way.
  }
  try {
    if (loc.href) loc.href = loc.href;
  } catch {
    // Nothing else to try.
  }
}
