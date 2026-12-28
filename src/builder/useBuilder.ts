import { useState } from 'react';
import { getPart, maxPorts, nearestFree, nextFreePort, nextRotation } from '../parts';
import { newId } from '../storage';
import { compactHardware, resolveHardware } from '../hardware';
import { robotPlatform } from '../codegen';
import type { PlacedPart, Robot, RobotHardware, RobotRef, Rotation } from '../types';
import type { ChangeOptions } from '../history';
import type { BuilderView, UseBuilderResult } from './types';
import { useDryRun } from './useDryRun';
import { usePartDrag } from './usePartDrag';
import { useBuilderShortcuts } from './useBuilderShortcuts';

interface Options {
  robotRef: RobotRef;
  changeCurrent: (fn: (r: Robot) => Robot, opts?: ChangeOptions) => void;
  undoStep: () => Robot | null;
  redoStep: () => Robot | null;
  canUndo: boolean;
  canRedo: boolean;
  showToast: (text: string) => void;
  shortcutsEnabled: boolean;
}

/** Owns builder view, selection, part actions, drag and drop, shortcuts, and dry-run playback. */
export function useBuilder({
  robotRef,
  changeCurrent,
  undoStep,
  redoStep,
  canUndo,
  canRedo,
  showToast,
  shortcutsEnabled,
}: Options): UseBuilderResult {
  const [view, setView] = useState<BuilderView>('2d');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** Spoken text for the last keyboard action. Shown in a live region for screen readers. */
  const [announcement, setAnnouncement] = useState('');
  const dryRun = useDryRun();

  function selectPart(id: string | null) {
    setSelectedId(id);
  }

  // ----- Builder actions -----

  function addPlaced(partId: string, x: number, y: number, rotation: Rotation): string | null {
    const part = getPart(partId);
    if (!part) return null;
    const current = robotRef.current;
    if (!nearestFree(current.parts, partId, rotation, x, y)) {
      showToast('No free space there. Try a nearby spot.');
      return null;
    }
    const id = newId();
    changeCurrent((r) => {
      const sameCount = r.parts.filter((p) => p.partId === partId).length;
      const placed: PlacedPart = {
        id,
        partId,
        x,
        y,
        rotation,
        label: sameCount === 0 ? part.name : `${part.name} ${sameCount + 1}`,
        port: part.port ? nextFreePort(r.parts, undefined, maxPorts(part)) : '',
      };
      return { ...r, parts: [...r.parts, placed] };
    });
    setSelectedId(id);
    return id;
  }

  function movePlaced(instanceId: string, x: number, y: number) {
    changeCurrent((r) => ({
      ...r,
      parts: r.parts.map((p) => (p.id === instanceId ? { ...p, x, y } : p)),
    }));
  }

  function updatePlaced(instanceId: string, patch: Partial<PlacedPart>, opts?: ChangeOptions) {
    changeCurrent(
      (r) => ({
        ...r,
        parts: r.parts.map((p) => (p.id === instanceId ? { ...p, ...patch } : p)),
      }),
      opts,
    );
  }

  function rotatePlaced(instanceId: string) {
    const current = robotRef.current;
    const p = current.parts.find((q) => q.id === instanceId);
    if (!p) return;
    const next = nextRotation(p.rotation);
    const pos = nearestFree(current.parts, p.partId, next, p.x, p.y, p.id);
    if (!pos) {
      showToast('No free space to turn this part.');
      return;
    }
    changeCurrent((r) => ({
      ...r,
      parts: r.parts.map((q) => (q.id === instanceId ? { ...q, rotation: next, x: pos.x, y: pos.y } : q)),
    }));
  }

  function deletePlaced(instanceId: string) {
    changeCurrent((r) => ({ ...r, parts: r.parts.filter((p) => p.id !== instanceId) }));
    setSelectedId((cur) => (cur === instanceId ? null : cur));
  }

  function updateHardware(patch: Partial<RobotHardware>, mergeKey?: string) {
    changeCurrent(
      (r) => {
        const platform = robotPlatform(r);
        const merged = { ...resolveHardware(r.hardware, platform), ...patch };
        return { ...r, hardware: compactHardware(merged, platform) };
      },
      { mergeKey: mergeKey ?? 'hardware' },
    );
  }

  const drag = usePartDrag({ robotRef, addPlaced, movePlaced, selectPart, showToast });

  function applyHistoryStep(step: () => Robot | null) {
    const restored = step();
    if (!restored) return;
    setSelectedId((cur) => (cur && restored.parts.some((p) => p.id === cur) ? cur : null));
    dryRun.close();
  }

  function undo() {
    applyHistoryStep(undoStep);
  }

  function redo() {
    applyHistoryStep(redoStep);
  }

  useBuilderShortcuts({
    enabled: shortcutsEnabled,
    robotRef,
    selectedId,
    selectPart,
    undo,
    redo,
    deletePlaced,
    rotatePlaced,
    movePlaced,
    showToast,
    announce: setAnnouncement,
    dryRunActive: Boolean(dryRun.bar),
  });

  return {
    selectedId,
    selectPart,
    announcement,
    gridRef: drag.gridRef,
    view,
    setView,
    canUndo,
    canRedo,
    undo,
    redo,
    ghost: drag.ghost,
    dryRunBar: dryRun.bar,
    marker: dryRun.marker,
    toggleDryRunPlay: dryRun.togglePlay,
    restartDryRun: dryRun.restart,
    closeDryRun: dryRun.close,
    driveMove: dryRun.driveMove,
    pressDriverAction: dryRun.pressDriverAction,
    triggerDriverSensor: dryRun.triggerDriverSensor,
    endDriverLoop: dryRun.endDriverLoop,
    startNewDrag: drag.startNewDrag,
    placeFromLibrary: drag.placeFromLibrary,
    startMoveDrag: drag.startMoveDrag,
    movePlaced,
    updatePlaced,
    rotatePlaced,
    deletePlaced,
    updateHardware,
    startDryRun: dryRun.start,
  };
}
