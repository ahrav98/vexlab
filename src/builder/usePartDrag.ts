import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { CELL, dims, firstFree, getPart, nearestFree } from '../parts';
import type { Robot, Rotation } from '../types';
import type { DragInfo, Ghost } from './types';

interface Options {
  robotRef: { current: Robot };
  addPlaced: (partId: string, x: number, y: number, rotation: Rotation) => string | null;
  movePlaced: (instanceId: string, x: number, y: number) => void;
  selectPart: (id: string | null) => void;
  showToast: (text: string) => void;
}

/** Handles library drags, placed-part moves, and the drag ghost. */
export function usePartDrag({ robotRef, addPlaced, movePlaced, selectPart, showToast }: Options) {
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const dragRef = useRef<DragInfo | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);

  function beginDrag(info: DragInfo) {
    dragRef.current = info;
    const part = getPart(info.partId);
    if (!part) {
      setGhost(null);
      return;
    }
    const { w, h } = dims(part, info.rotation);
    setGhost({
      partId: info.partId,
      rotation: info.rotation,
      x: info.x,
      y: info.y,
      offsetX: info.offsetX,
      offsetY: info.offsetY,
      w,
      h,
    });
  }

  function startNewDrag(partId: string, e: ReactPointerEvent<HTMLElement>) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const part = getPart(partId);
    if (!part) return;
    const { w, h } = dims(part, 0);
    selectPart(null);
    beginDrag({
      kind: 'new',
      partId,
      rotation: 0,
      offsetX: (w * CELL) / 2,
      offsetY: (h * CELL) / 2,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      moved: false,
    });
  }

  /** Keyboard or programmatic "tap to place". Also used in the 3D view. */
  function placeFromLibrary(partId: string) {
    const current = robotRef.current;
    const pos = firstFree(current.parts, partId, 0);
    if (!pos) {
      showToast('No free space. Remove a part first.');
      return;
    }
    addPlaced(partId, pos.x, pos.y, 0);
  }

  function startMoveDrag(instanceId: string, e: ReactPointerEvent<HTMLElement>) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const p = robotRef.current.parts.find((q) => q.id === instanceId);
    if (!p) return;
    selectPart(instanceId);
    const rect = e.currentTarget.getBoundingClientRect();
    beginDrag({
      kind: 'move',
      partId: p.partId,
      instanceId,
      rotation: p.rotation,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      moved: false,
    });
  }

  function finishDrag(d: DragInfo, e: PointerEvent) {
    // Tap (no movement) on a library part: place it at the first free spot.
    // This must work in the 3D view too, where there is no 2D grid element.
    if (d.kind === 'new' && !d.moved) {
      placeFromLibrary(d.partId);
      return;
    }
    // Tap on a placed part: it is only selected, not moved.
    if (!d.moved) return;
    const grid = gridRef.current?.getBoundingClientRect();
    if (!grid) {
      // 3D view: there is no 2D grid under the pointer, so a library drag adds the part at the first free spot.
      if (d.kind === 'new') placeFromLibrary(d.partId);
      return;
    }
    const current = robotRef.current;

    const pad = 28;
    if (
      e.clientX < grid.left - pad ||
      e.clientX > grid.right + pad ||
      e.clientY < grid.top - pad ||
      e.clientY > grid.bottom + pad
    ) {
      return;
    }

    const wantX = Math.round((e.clientX - d.offsetX - grid.left) / CELL);
    const wantY = Math.round((e.clientY - d.offsetY - grid.top) / CELL);
    const pos = nearestFree(current.parts, d.partId, d.rotation, wantX, wantY, d.instanceId);
    if (!pos) {
      showToast('No free space there. Try a nearby spot.');
      return;
    }
    if (d.kind === 'new') {
      addPlaced(d.partId, pos.x, pos.y, d.rotation);
    } else if (d.instanceId) {
      movePlaced(d.instanceId, pos.x, pos.y);
    }
  }

  const hasGhost = ghost !== null;
  useEffect(() => {
    if (!hasGhost) return;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      d.x = e.clientX;
      d.y = e.clientY;
      if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 6) d.moved = true;
      setGhost((g) => (g ? { ...g, x: d.x, y: d.y } : g));
    };
    const onUp = (e: PointerEvent) => {
      const d = dragRef.current;
      dragRef.current = null;
      setGhost(null);
      if (d) finishDrag(d, e);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasGhost]);

  const ghostPart = ghost ? getPart(ghost.partId) : undefined;
  return { ghost, ghostPart, gridRef, startNewDrag, placeFromLibrary, startMoveDrag };
}
