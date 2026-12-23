import { useEffect } from 'react';
import { nearestFree } from '../parts';
import type { Robot } from '../types';

interface Options {
  enabled: boolean;
  robotRef: { current: Robot };
  selectedId: string | null;
  selectPart: (id: string | null) => void;
  undo: () => void;
  redo: () => void;
  deletePlaced: (id: string) => void;
  rotatePlaced: (id: string) => void;
  movePlaced: (id: string, x: number, y: number) => void;
  showToast: (text: string) => void;
}

/** Keyboard shortcuts for the builder. */
export function useBuilderShortcuts({
  enabled,
  robotRef,
  selectedId,
  selectPart,
  undo,
  redo,
  deletePlaced,
  rotatePlaced,
  movePlaced,
  showToast,
}: Options) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable),
      );
      if (typing || !enabled) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && !e.altKey && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && !e.altKey && key === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (mod || e.altKey) return;
      if (e.key === 'Escape') {
        selectPart(null);
        return;
      }
      if (!selectedId) return;
      const current = robotRef.current;
      const sel = current.parts.find((p) => p.id === selectedId);
      if (!sel) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deletePlaced(selectedId);
        return;
      }
      if (key === 'r') {
        e.preventDefault();
        rotatePlaced(selectedId);
        return;
      }
      const arrows: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const step = arrows[e.key];
      if (step) {
        e.preventDefault();
        const wantX = sel.x + step[0];
        const wantY = sel.y + step[1];
        const pos = nearestFree(current.parts, sel.partId, sel.rotation, wantX, wantY, sel.id);
        if (pos && pos.x === wantX && pos.y === wantY) {
          movePlaced(sel.id, wantX, wantY);
        } else {
          showToast('No free space that way.');
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, selectedId]);
}
