import { firstFree, getPart, maxPorts, nextFreePort } from './parts';
import { newId } from './storage';
import type { PlacedPart } from './types';

export interface ScannedPart {
  partId: string;
  count: number;
}

export interface PhotoBuildResult {
  parts: PlacedPart[];
  added: number;
  skipped: number;
}

/** Place scanned parts on the grid. With replace, the old parts are removed first. */
export function placeScannedParts(currentParts: PlacedPart[], items: ScannedPart[], replace: boolean): PhotoBuildResult {
  const working: PlacedPart[] = replace ? [] : currentParts.map((p) => ({ ...p }));
  let added = 0;
  let skipped = 0;
  for (const item of items) {
    const part = getPart(item.partId);
    if (!part) {
      skipped += item.count;
      continue;
    }
    const n = Math.max(1, Math.min(20, Math.floor(item.count)));
    for (let i = 0; i < n; i += 1) {
      const pos = firstFree(working, item.partId, 0);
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
    }
  }
  return { parts: working, added, skipped };
}
