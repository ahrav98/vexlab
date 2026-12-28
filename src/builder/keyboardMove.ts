import { COLS, ROWS, getPart, nearestFree } from '../parts';
import type { PlacedPart, Rotation } from '../types';

/** One-cell step for each arrow key, in grid cells. */
export interface ArrowStep {
  dx: number;
  dy: number;
  word: 'left' | 'right' | 'up' | 'down';
}

export const ARROW_STEPS: Record<string, ArrowStep> = {
  ArrowLeft: { dx: -1, dy: 0, word: 'left' },
  ArrowRight: { dx: 1, dy: 0, word: 'right' },
  ArrowUp: { dx: 0, dy: -1, word: 'up' },
  ArrowDown: { dx: 0, dy: 1, word: 'down' },
};

export type KeyboardMoveResult =
  | { ok: true; x: number; y: number; message: string }
  | { ok: false; message: string };

/** Name used for spoken messages: the part label, then the part type, then "Part". */
export function placedPartName(placed: Pick<PlacedPart, 'label' | 'partId'>): string {
  const label = (placed.label || '').trim();
  if (label) return label;
  return getPart(placed.partId)?.name ?? 'Part';
}

/** Where one arrow key moves a placed part: one free grid cell, or a clear reason it cannot move. */
export function keyboardMoveTarget(parts: PlacedPart[], partId: string, key: string): KeyboardMoveResult | null {
  const step = ARROW_STEPS[key];
  if (!step) return null;
  const sel = parts.find((p) => p.id === partId);
  if (!sel) return null;
  const wantX = sel.x + step.dx;
  const wantY = sel.y + step.dy;
  const name = placedPartName(sel);
  const pos = nearestFree(parts, sel.partId, sel.rotation, wantX, wantY, sel.id);
  if (pos && pos.x === wantX && pos.y === wantY) {
    return {
      ok: true,
      x: wantX,
      y: wantY,
      message: `Moved ${name} ${step.word} to column ${wantX + 1}, row ${wantY + 1}.`,
    };
  }
  return { ok: false, message: `No free space to the ${step.word} of ${name}.` };
}

/** Spoken words for a rotation. */
export function rotationWords(rotation: Rotation): string {
  return `${rotation} degrees`;
}

/** Spoken message after a part turns to its next rotation. */
export function rotatedMessage(placed: Pick<PlacedPart, 'label' | 'partId'>, next: Rotation): string {
  return `Turned ${placedPartName(placed)} to ${rotationWords(next)}.`;
}

/** Spoken message after a part is removed from the grid. */
export function removedMessage(placed: Pick<PlacedPart, 'label' | 'partId'>): string {
  return `Removed ${placedPartName(placed)} from the grid.`;
}

/** Accessible name for a placed part on the Builder grid. */
export function partAriaLabel(placed: PlacedPart): string {
  const part = getPart(placed.partId);
  const name = part?.name ?? placed.partId;
  const label = (placed.label || '').trim();
  const labelText = label && label !== name ? `${label}, ${name}` : name;
  const port = placed.port ? `, port ${placed.port}` : '';
  const column = Math.max(1, Math.min(COLS, placed.x + 1));
  const row = Math.max(1, Math.min(ROWS, placed.y + 1));
  return `${labelText}${port}, column ${column}, row ${row}, ${rotationWords(placed.rotation)}. Press Enter or Space to select. Arrow keys move it, R turns it, Delete removes it.`;
}
