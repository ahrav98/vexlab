const FILES = import.meta.glob('../../assets/parts/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

/**
 * Real product photo URL for each part, keyed by part id.
 * File names must match part ids, for example src/assets/parts/v5-brain.webp.
 */
export const PART_PHOTOS: Record<string, string> = Object.fromEntries(
  Object.entries(FILES).flatMap(([path, url]) => {
    const match = /\/([^/]+)\.webp$/.exec(path);
    return match ? [[match[1], url] as const] : [];
  }),
);
