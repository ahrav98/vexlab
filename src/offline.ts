/** Plain words about offline use. Kept in one place so the banner, the AI view, and the install window agree. */

/** Short note that tells the user why AI stops working without a connection. */
export const OFFLINE_NOTE = 'Offline — AI needs internet';

/** What still works without a connection after the first visit. */
export const OFFLINE_WORKS_TEXT =
  'Builder, Path planner, Programs checks, and dry runs work without internet after the first visit.';

/** What needs a connection. */
export const OFFLINE_NEEDS_TEXT = 'AI chat, Photo scan, AI design, Sync, and web search need a connection.';

/** Note Code Mode adds when it makes code with the built-in generator because the device is offline. */
export const OFFLINE_AI_CODE_NOTE = 'You are offline, so AI needs internet.';

/** Banner under the top bar: what still works while the device is offline. */
export const OFFLINE_BANNER_WORKS = 'Builder, Path planner, Programs checks, and dry runs still work.';
/** Banner end when this tab saves work in the browser. */
export const OFFLINE_BANNER_SAVED = 'Your work saves in this browser.';
/** Banner end when another tab is the editor or a team viewer is signed in. */
export const OFFLINE_BANNER_READ_ONLY = 'This tab is read-only, so changes here do not save.';
/** Banner end when browser storage is full or blocked. */
export const OFFLINE_BANNER_NO_STORAGE = 'Browser storage is full or blocked. Save all robots to a file in My robots.';

/** True unless the browser says the device is offline. */
export function browserOnline(nav?: { onLine?: boolean } | null): boolean {
  const source = nav === undefined ? (typeof navigator === 'undefined' ? null : navigator) : nav;
  if (!source) return true;
  return source.onLine !== false;
}
