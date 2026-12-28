import { useEffect } from 'react';
import { nextRotation } from '../parts';
import type { RobotRef } from '../types';
import { keyboardMoveTarget, removedMessage, rotatedMessage } from './keyboardMove';

interface Options {
  enabled: boolean;
  robotRef: RobotRef;
  selectedId: string | null;
  selectPart: (id: string | null) => void;
  undo: () => void;
  redo: () => void;
  deletePlaced: (id: string) => void;
  rotatePlaced: (id: string) => void;
  movePlaced: (id: string, x: number, y: number) => void;
  showToast: (text: string) => void;
  /** Read a message for screen readers after a keyboard action. */
  announce?: (text: string) => void;
  /** True while a dry run is on screen. The dry-run controls use the arrow keys then. */
  dryRunActive?: boolean;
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
  announce,
  dryRunActive = false,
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
      // A dialog covers the builder: keys belong to the dialog, not to the robot behind it.
      if (target?.closest('.guide-panel') || document.querySelector('.modal-backdrop')) return;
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
      // A dry run takes the arrow keys for its driver controls; part edits wait until it closes.
      if (dryRunActive) return;
      if (!selectedId) return;
      const current = robotRef.current;
      const sel = current.parts.find((p) => p.id === selectedId);
      if (!sel) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        announce?.(removedMessage(sel));
        deletePlaced(selectedId);
        return;
      }
      if (key === 'r') {
        e.preventDefault();
        announce?.(rotatedMessage(sel, nextRotation(sel.rotation)));
        rotatePlaced(selectedId);
        return;
      }
      const move = keyboardMoveTarget(current.parts, selectedId, e.key);
      if (move) {
        e.preventDefault();
        if (move.ok) {
          movePlaced(sel.id, move.x, move.y);
          announce?.(move.message);
        } else {
          showToast(move.message);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, selectedId, dryRunActive]);
}
