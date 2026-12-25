/** How often an open tab checks for a newer app build, in milliseconds. */
export const UPDATE_POLL_MS = 60_000;

/** Meta tag name that carries the build id of the page. */
export const BUILD_ID_META = 'vexlab-build-id';

/** The build id baked into this page, or an empty string when it is not available. */
export function currentBuildId(): string {
  try {
    if (typeof document !== 'undefined') {
      const meta = document.querySelector(`meta[name="${BUILD_ID_META}"]`);
      const value = meta?.getAttribute('content')?.trim();
      if (value) return value.slice(0, 120);
    }
  } catch {
    // Fall through to the defined build id.
  }
  try {
    return typeof __APP_BUILD_ID__ === 'string' && __APP_BUILD_ID__.trim() ? __APP_BUILD_ID__.trim() : '';
  } catch {
    return '';
  }
}

/** Read a build id from the /api/version reply. Returns null for bad shapes. */
export function parseVersionReply(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = (value as { buildId?: unknown }).buildId;
  if (typeof raw !== 'string') return null;
  const clean = raw.trim();
  return clean ? clean.slice(0, 120) : null;
}

type FetchLike = typeof fetch;

/**
 * Ask the server for its current build id. Returns the new id only when it is
 * different from this page's id. Network errors and bad replies return null.
 */
export async function checkForUpdate(currentId: string, fetchImpl?: FetchLike): Promise<string | null> {
  const current = (currentId || '').trim();
  if (!current) return null;
  const doFetch = fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== 'function') return null;
  try {
    const res = await doFetch('/api/version', {
      cache: 'no-store',
      headers: { accept: 'application/json' },
    });
    if (!res || !res.ok) return null;
    const latest = parseVersionReply(await res.json());
    return latest && latest !== current ? latest : null;
  } catch {
    return null;
  }
}
