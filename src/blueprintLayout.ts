import { COLS, ROWS, dims, getPart } from './parts';
import type { Rotation } from './types';

export interface BlueprintSource {
  partId: string;
  x: number;
  y: number;
  rotation?: number;
}

export interface BlueprintPlacement {
  partId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: Rotation;
  /** Percent of the 16 x 12 blueprint box. */
  left: number;
  top: number;
  width: number;
  height: number;
}

function normalizeRotation(value: number | undefined): Rotation {
  const snapped = Math.round((value ?? 0) / 90) * 90;
  return (((snapped % 360) + 360) % 360) as Rotation;
}

/** Place real parts on the 16 x 12 mini blueprint, clamped inside the grid. */
export function blueprintPlacements(parts: BlueprintSource[]): BlueprintPlacement[] {
  const out: BlueprintPlacement[] = [];
  for (const source of parts) {
    const part = getPart(source.partId);
    if (!part) continue;
    const rotation = normalizeRotation(source.rotation);
    const { w, h } = dims(part, rotation);
    const x = Math.max(0, Math.min(COLS - w, Math.round(source.x)));
    const y = Math.max(0, Math.min(ROWS - h, Math.round(source.y)));
    out.push({
      partId: part.id,
      x,
      y,
      w,
      h,
      rotation,
      left: (x / COLS) * 100,
      top: (y / ROWS) * 100,
      width: (w / COLS) * 100,
      height: (h / ROWS) * 100,
    });
  }
  return out;
}
