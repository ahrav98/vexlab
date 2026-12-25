import { useEffect, useRef, useState } from 'react';
import { cloneRobot, loadState, saveState } from './storage';
import type { AppState } from './storage';
import { createHistory, recordHistory, redoHistory, undoHistory } from './history';
import type { ChangeOptions, RobotHistory } from './history';
import type { Robot } from './types';

/** Owns the saved robot list, the open robot, browser save status, and Undo/Redo history. */
export function useRobotEditor({ allowSave = true }: { allowSave?: boolean } = {}) {
  const [state, setState] = useState<AppState>(() => loadState());
  const [savedAt, setSavedAt] = useState<number>(() => Date.now());
  const [saveOk, setSaveOk] = useState(true);
  const firstSave = useRef(true);
  const historiesRef = useRef<Map<string, RobotHistory>>(new Map());

  const robot = state.robots.find((r) => r.id === state.currentId) ?? state.robots[0];
  const robotRef = useRef(robot);
  robotRef.current = robot;

  // Save every change to this browser. Another open tab can pause saving.
  useEffect(() => {
    if (!allowSave) return;
    const ok = saveState(state);
    setSaveOk(ok);
    if (firstSave.current) {
      firstSave.current = false;
      if (ok) return;
    } else if (ok) {
      setSavedAt(Date.now());
    }
  }, [state, allowSave]);

  function historyFor(robotId: string): RobotHistory {
    let h = historiesRef.current.get(robotId);
    if (!h) {
      h = createHistory();
      historiesRef.current.set(robotId, h);
    }
    return h;
  }

  function changeCurrent(fn: (r: Robot) => Robot, opts?: ChangeOptions) {
    const before = robotRef.current;
    if (opts?.history !== false) recordHistory(historyFor(before.id), before, { mergeKey: opts?.mergeKey });
    const next = { ...fn(cloneRobot(before)), updatedAt: Date.now() };
    robotRef.current = next;
    setState((s) => ({
      ...s,
      robots: s.robots.map((r) => (r.id === before.id ? next : r)),
    }));
  }

  function stepHistory(step: (history: RobotHistory, current: Robot) => Robot | null): Robot | null {
    const current = robotRef.current;
    const h = historiesRef.current.get(current.id);
    const restored = h ? step(h, current) : null;
    if (!h || !restored) return null;
    robotRef.current = restored;
    setState((s) => ({ ...s, currentId: current.id, robots: s.robots.map((r) => (r.id === current.id ? restored : r)) }));
    return restored;
  }

  function undoStep() {
    return stepHistory(undoHistory);
  }

  function redoStep() {
    return stepHistory(redoHistory);
  }

  function forgetHistory(robotId: string) {
    historiesRef.current.delete(robotId);
  }

  /** Replace the whole workspace, for example with a newer copy from the account. Clears Undo history. */
  function replaceState(next: AppState) {
    historiesRef.current.clear();
    setState(next);
  }

  const currentHistory = historiesRef.current.get(robot.id);
  const canUndo = Boolean(currentHistory && currentHistory.past.length > 0);
  const canRedo = Boolean(currentHistory && currentHistory.future.length > 0);

  return {
    state,
    setState,
    robot,
    robotRef,
    savedAt,
    saveOk,
    changeCurrent,
    undoStep,
    redoStep,
    forgetHistory,
    replaceState,
    canUndo,
    canRedo,
  };
}
