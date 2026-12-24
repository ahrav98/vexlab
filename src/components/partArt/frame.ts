import type { Rotation } from '../../types';

/** SVG units per grid cell for the part drawings. */
export const CELL_UNITS = 32;

export interface ArtFrame {
  /** SVG viewBox for the part, already turned. */
  viewBox: string;
  /** Transform for the drawing inside the viewBox, or empty when not turned. */
  transform: string;
}

/** Frame an unturned drawing of w by h cells inside a viewBox for the given rotation. */
export function artFrame(w: number, h: number, rotation: Rotation = 0): ArtFrame {
  const W = w * CELL_UNITS;
  const H = h * CELL_UNITS;
  if (rotation === 90) return { viewBox: `0 0 ${H} ${W}`, transform: `translate(${H} 0) rotate(90)` };
  if (rotation === 180) return { viewBox: `0 0 ${W} ${H}`, transform: `translate(${W} ${H}) rotate(180)` };
  if (rotation === 270) return { viewBox: `0 0 ${H} ${W}`, transform: `translate(0 ${W}) rotate(270)` };
  return { viewBox: `0 0 ${W} ${H}`, transform: '' };
}
