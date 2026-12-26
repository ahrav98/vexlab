import type { AppView } from './types';

/** Every app view, in tab order. */
export const APP_VIEWS: AppView[] = ['builder', 'plan', 'photo', 'design', 'ai', 'programs', 'robots'];

/** True when a URL hash holds a share link such as "#share=...". */
export function isShareHash(hash: string): boolean {
  const clean = hash.startsWith('#') ? hash.slice(1) : hash;
  return clean.startsWith('share=');
}

/**
 * Read the open view from a URL hash such as "#view=plan".
 * A missing or unknown view is Builder. A share link also opens Builder,
 * because opening a share link adds a copy of the shared robot to Builder.
 */
export function viewFromHash(hash: string): AppView {
  const clean = (hash.startsWith('#') ? hash.slice(1) : hash).trim();
  if (!clean || clean.startsWith('share=')) return 'builder';
  const params = new URLSearchParams(clean);
  const value = params.get('view');
  return APP_VIEWS.includes(value as AppView) ? (value as AppView) : 'builder';
}

/** Hash for one view. Builder uses an empty hash so the plain link stays clean. */
export function hashForView(view: AppView): string {
  return view === 'builder' ? '' : `#view=${view}`;
}

/**
 * Full URL to show for a view. The path and query stay as they are.
 * A #share= link is left alone, so the share handler can open it first.
 */
export function viewUrlFor(view: AppView, currentHref: string): string {
  const url = new URL(currentHref);
  if (isShareHash(url.hash)) return url.toString();
  url.hash = hashForView(view);
  return url.toString();
}
