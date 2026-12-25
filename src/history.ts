import type { Robot } from './types';

export const HISTORY_LIMIT = 60;
const MERGE_MS = 1500;

/**
 * History keeps builder fields only. Saved programs are not part of Undo,
 * so an undo or redo must never delete a program the user saved.
 */
export type RobotSnapshot = Omit<Robot, 'programs'>;

export interface HistoryEntry {
  robot: RobotSnapshot;
  mergeKey?: string;
  at: number;
}

export interface RobotHistory {
  past: HistoryEntry[];
  future: HistoryEntry[];
}

export interface ChangeOptions {
  /** Typing changes with the same key in a short time undo as one step. */
  mergeKey?: string;
  /** Set false for changes that should not be in Undo (saved programs, chats). */
  history?: boolean;
}

export function createHistory(): RobotHistory {
  return { past: [], future: [] };
}

/** Copy the builder fields of a robot, without its saved programs. */
export function snapshotRobot(robot: Robot): RobotSnapshot {
  return {
    id: robot.id,
    name: robot.name,
    parts: robot.parts.map((p) => ({ ...p })),
    ...(robot.hardware ? { hardware: { ...robot.hardware } } : {}),
    ...(robot.layoutApproximate ? { layoutApproximate: true } : {}),
    createdAt: robot.createdAt,
    updatedAt: robot.updatedAt,
  };
}

/** Put a history snapshot back on the current robot and keep its saved programs. */
export function applySnapshot(current: Robot, snapshot: RobotSnapshot, now = Date.now()): Robot {
  return {
    ...snapshot,
    parts: snapshot.parts.map((p) => ({ ...p })),
    ...(snapshot.hardware ? { hardware: { ...snapshot.hardware } } : {}),
    ...(snapshot.layoutApproximate ? { layoutApproximate: true } : {}),
    programs: (current.programs || []).map((p) => ({ ...p })),
    updatedAt: now,
  };
}

/** Record the robot as it was before a builder change. */
export function recordHistory(history: RobotHistory, before: Robot, opts?: { mergeKey?: string; now?: number }): void {
  const now = opts?.now ?? Date.now();
  const top = history.past[history.past.length - 1];
  if (opts?.mergeKey && top && top.mergeKey === opts.mergeKey && now - top.at < MERGE_MS) {
    top.at = now;
  } else {
    history.past.push({ robot: snapshotRobot(before), mergeKey: opts?.mergeKey, at: now });
    if (history.past.length > HISTORY_LIMIT) history.past.shift();
  }
  history.future = [];
}

/** Undo one builder change. Returns the new robot, or null when there is nothing to undo. */
export function undoHistory(history: RobotHistory, current: Robot, now = Date.now()): Robot | null {
  const entry = history.past.pop();
  if (!entry) return null;
  history.future.push({ robot: snapshotRobot(current), at: now });
  if (history.future.length > HISTORY_LIMIT) history.future.shift();
  return applySnapshot(current, entry.robot, now);
}

/** Redo one builder change. Returns the new robot, or null when there is nothing to redo. */
export function redoHistory(history: RobotHistory, current: Robot, now = Date.now()): Robot | null {
  const entry = history.future.pop();
  if (!entry) return null;
  history.past.push({ robot: snapshotRobot(current), at: now });
  if (history.past.length > HISTORY_LIMIT) history.past.shift();
  return applySnapshot(current, entry.robot, now);
}
