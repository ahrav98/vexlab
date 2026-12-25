import { COLS, ROWS, dims, firstFree, getPart, maxPorts, nearestFree, nextFreePort } from './parts';
import { newId } from './storage';
import type { PlacedPart, Rotation } from './types';

/** Rough box around a part in a photo: [x, y, width, height] on a 0 to 1000 scale. */
export type PhotoRegion = [number, number, number, number];

export interface ScannedPart {
  partId: string;
  count: number;
  /** Rough box around the part in the photo, on a 0 to 1000 scale. */
  region?: PhotoRegion;
}

export interface PhotoBuildResult {
  parts: PlacedPart[];
  added: number;
  skipped: number;
  /** True when at least one placed part used its photo box to pick a spot. */
  approximate: boolean;
}

/** True when a region has four finite numbers and covers some part of the photo. */
export function isPhotoRegion(value: unknown): value is PhotoRegion {
  if (!Array.isArray(value) || value.length < 4) return false;
  const [x, y, w, h] = value;
  if (![x, y, w, h].every((n) => typeof n === 'number' && Number.isFinite(n))) return false;
  return w > 0 && h > 0 && x < 1000 && y < 1000 && x + w > 0 && y + h > 0;
}

/**
 * Map a photo box to the grid cell where the part should start.
 * The center of the box is matched to the center of the part. The result is
 * clamped to the grid, so a part never starts outside the build area.
 */
export function regionGridSpot(
  region: unknown,
  partId: string,
  rotation: Rotation = 0,
): { x: number; y: number } | null {
  if (!isPhotoRegion(region)) return null;
  const part = getPart(partId);
  if (!part) return null;
  const { w, h } = dims(part, rotation);
  const [rx, ry, rw, rh] = region;
  const centerX = ((rx + rw / 2) / 1000) * COLS;
  const centerY = ((ry + rh / 2) / 1000) * ROWS;
  const wantX = Math.round(centerX - w / 2);
  const wantY = Math.round(centerY - h / 2);
  return {
    x: Math.max(0, Math.min(COLS - w, wantX)),
    y: Math.max(0, Math.min(ROWS - h, wantY)),
  };
}

/**
 * Place scanned parts on the grid. With replace, the old parts are removed first.
 * Each part starts near the center of its photo box (when one is given). If that
 * spot is taken, the part moves to the closest free spot. Parts without a valid
 * box fill from the top-left corner.
 */
export function placeScannedParts(currentParts: PlacedPart[], items: ScannedPart[], replace: boolean): PhotoBuildResult {
  const working: PlacedPart[] = replace ? [] : currentParts.map((p) => ({ ...p }));
  let added = 0;
  let skipped = 0;
  let approximate = false;
  for (const item of items) {
    const part = getPart(item.partId);
    if (!part) {
      skipped += item.count;
      continue;
    }
    const wanted = regionGridSpot(item.region, item.partId, 0);
    const n = Math.max(1, Math.min(20, Math.floor(item.count)));
    for (let i = 0; i < n; i += 1) {
      let pos: { x: number; y: number } | null;
      if (wanted) {
        // nearestFree moves the part to the closest open cell when the box spot overlaps another part.
        pos = nearestFree(working, item.partId, 0, wanted.x, wanted.y);
      } else {
        pos = firstFree(working, item.partId, 0);
      }
      if (!pos) {
        skipped += 1;
        continue;
      }
      const sameCount = working.filter((p) => p.partId === item.partId).length;
      working.push({
        id: newId(),
        partId: item.partId,
        x: pos.x,
        y: pos.y,
        rotation: 0,
        label: sameCount === 0 ? part.name : `${part.name} ${sameCount + 1}`,
        port: part.port ? nextFreePort(working, undefined, maxPorts(part)) : '',
      });
      added += 1;
      if (wanted) approximate = true;
    }
  }
  return { parts: working, added, skipped, approximate };
}
