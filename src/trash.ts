import { cleanChatList } from './clipboard';
import type { ChatMsg } from './clipboard';
import { newId, normalizeRobot } from './storage';
import { cloneRobot } from './storage';
import { cleanRobotPathBook } from './pathStore';
import type { PathRouteBook } from './pathStore';
import type { Robot, SavedProgram } from './types';

/** Local storage key for deleted robots and programs. */
export const TRASH_KEY = 'vexlab.trash.v1';
/** How long a deleted robot or program stays in the trash. */
export const TRASH_RETENTION_DAYS = 7;
export const TRASH_RETENTION_MS = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;
/** Largest number of robot entries kept in the trash. */
export const TRASH_MAX_ROBOTS = 30;
/** Largest number of program entries kept in the trash. */
export const TRASH_MAX_PROGRAMS = 50;

/** Minimal storage API used by the trash. localStorage fits this shape. */
export interface TrashStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface RobotTrashEntry {
  kind: 'robot';
  id: string;
  deletedAt: number;
  robot: Robot;
  /** Chat messages that belonged to this robot, kept so Restore brings them back too. */
  chats: ChatMsg[];
  /** Saved Path planner routes, kept so Restore brings them back too. */
  pathBook?: PathRouteBook;
}

export interface ProgramTrashEntry {
  kind: 'program';
  id: string;
  deletedAt: number;
  robotId: string;
  robotName: string;
  program: SavedProgram;
}

export type TrashEntry = RobotTrashEntry | ProgramTrashEntry;

interface StoredTrash {
  version: 1;
  entries: TrashEntry[];
}

function resolveStorage(storage: TrashStorage | null | undefined): TrashStorage | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
  } catch {
    // Storage is blocked. The trash works for this session only.
  }
  return null;
}

function readRaw(storage: TrashStorage): { items: unknown[]; bad: boolean; raw: string | null } {
  try {
    const raw = storage.getItem(TRASH_KEY);
    if (!raw) return { items: [], bad: false, raw: null };
    const data = JSON.parse(raw) as unknown;
    if (Array.isArray(data)) return { items: data, bad: false, raw };
    if (data && typeof data === 'object' && Array.isArray((data as { entries?: unknown }).entries)) {
      return { items: (data as { entries: unknown[] }).entries, bad: false, raw };
    }
    return { items: [], bad: true, raw };
  } catch {
    return { items: [], bad: true, raw: null };
  }
}

function cleanProgram(value: unknown): SavedProgram | null {
  // normalizeRobot uses the same limits as saved programs (30,000 code characters, safe undo records).
  const holder = normalizeRobot({ parts: [], programs: [value] });
  return holder?.programs[0] ?? null;
}

function cleanEntry(value: unknown): TrashEntry | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const kind = raw.kind;
  if (kind !== 'robot' && kind !== 'program') return null;
  const id = typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 80) : '';
  const deletedAt = typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt) ? raw.deletedAt : NaN;
  if (!id || !Number.isFinite(deletedAt)) return null;

  if (kind === 'robot') {
    const robot = normalizeRobot(raw.robot);
    if (!robot) return null;
    const pathBook = raw.pathBook ? cleanRobotPathBook(robot, raw.pathBook) : null;
    return {
      kind: 'robot',
      id,
      deletedAt,
      robot,
      chats: Array.isArray(raw.chats) ? cleanChatList(raw.chats) : [],
      ...(pathBook ? { pathBook } : {}),
    };
  }

  const robotId = typeof raw.robotId === 'string' && raw.robotId ? raw.robotId.slice(0, 80) : '';
  if (!robotId) return null;
  const program = cleanProgram(raw.program);
  if (!program) return null;
  const robotName = typeof raw.robotName === 'string' && raw.robotName.trim() ? raw.robotName.trim().slice(0, 40) : 'Untitled Robot';
  return { kind: 'program', id, deletedAt, robotId, robotName, program };
}

/** Keep the newest entries that fit under the robot and program caps. */
function trimEntries(entries: TrashEntry[]): TrashEntry[] {
  const sorted = [...entries].sort((a, b) => b.deletedAt - a.deletedAt);
  let robots = 0;
  let programs = 0;
  const kept: TrashEntry[] = [];
  for (const entry of sorted) {
    if (entry.kind === 'robot') {
      if (robots >= TRASH_MAX_ROBOTS) continue;
      robots += 1;
    } else {
      if (programs >= TRASH_MAX_PROGRAMS) continue;
      programs += 1;
    }
    kept.push(entry);
  }
  return kept;
}

function saveEntries(storage: TrashStorage | null, entries: TrashEntry[]): void {
  if (!storage) return;
  try {
    const data: StoredTrash = { version: 1, entries };
    storage.setItem(TRASH_KEY, JSON.stringify(data));
  } catch {
    // Storage is full or blocked. The action still works for this session.
  }
}

/**
 * Read the trash, drop expired or broken entries, and keep it under the caps.
 * Expired entries are removed from storage too. Newest entries come first.
 */
export function loadTrash(now = Date.now(), storage?: TrashStorage | null): TrashEntry[] {
  const st = resolveStorage(storage);
  if (!st) return [];
  const { items, bad } = readRaw(st);
  const time = Number.isFinite(now) ? now : Date.now();
  const entries: TrashEntry[] = [];
  for (const item of items) {
    const entry = cleanEntry(item);
    if (!entry) continue;
    if (time - entry.deletedAt >= TRASH_RETENTION_MS) continue;
    entries.push(entry);
  }
  const kept = trimEntries(entries);
  if (bad || kept.length !== items.length) saveEntries(st, kept);
  return kept;
}

/** Move a robot to the trash. Returns the new entry. */
export function addRobotTrash(
  robot: Robot,
  chats: ChatMsg[] = [],
  now = Date.now(),
  storage?: TrashStorage | null,
  pathBook?: PathRouteBook | null,
): RobotTrashEntry {
  const cleanBook = pathBook ? cleanRobotPathBook(robot, pathBook) : null;
  const entry: RobotTrashEntry = {
    kind: 'robot',
    id: newId(),
    deletedAt: now,
    robot: cloneRobot(robot),
    chats: cleanChatList(chats),
    ...(cleanBook ? { pathBook: cleanBook } : {}),
  };
  const st = resolveStorage(storage);
  const entries = loadTrash(now, storage);
  saveEntries(st, trimEntries([entry, ...entries]));
  return entry;
}

/** Move a saved program to the trash. Returns null when the program is not valid. */
export function addProgramTrash(
  robotId: string,
  robotName: string,
  program: SavedProgram,
  now = Date.now(),
  storage?: TrashStorage | null,
): ProgramTrashEntry | null {
  const clean = cleanProgram(program);
  if (!clean) return null;
  const entry: ProgramTrashEntry = {
    kind: 'program',
    id: newId(),
    deletedAt: now,
    robotId: String(robotId || '').slice(0, 80),
    robotName: (robotName || '').trim().slice(0, 40) || 'Untitled Robot',
    program: clean,
  };
  if (!entry.robotId) return null;
  const st = resolveStorage(storage);
  const entries = loadTrash(now, storage);
  saveEntries(st, trimEntries([entry, ...entries]));
  return entry;
}

/** Take one robot entry out of the trash and return a fresh copy for Restore. */
export function takeRobotFromTrash(
  entryId: string,
  now = Date.now(),
  storage?: TrashStorage | null,
): RobotTrashEntry | null {
  const st = resolveStorage(storage);
  const entries = loadTrash(now, storage);
  const index = entries.findIndex((entry) => entry.kind === 'robot' && entry.id === entryId);
  if (index < 0) return null;
  const [entry] = entries.splice(index, 1);
  saveEntries(st, entries);
  if (entry.kind !== 'robot') return null;
  const { pathBook: storedBook, ...rest } = entry;
  const cleanBook = storedBook ? cleanRobotPathBook(entry.robot, storedBook) : null;
  return {
    ...rest,
    robot: cloneRobot(entry.robot),
    chats: cleanChatList(entry.chats),
    ...(cleanBook ? { pathBook: cleanBook } : {}),
  };
}

/** Take one program entry out of the trash and return a fresh copy for Restore. */
export function takeProgramFromTrash(
  entryId: string,
  now = Date.now(),
  storage?: TrashStorage | null,
): ProgramTrashEntry | null {
  const st = resolveStorage(storage);
  const entries = loadTrash(now, storage);
  const index = entries.findIndex((entry) => entry.kind === 'program' && entry.id === entryId);
  if (index < 0) return null;
  const [entry] = entries.splice(index, 1);
  saveEntries(st, entries);
  if (entry.kind !== 'program') return null;
  const program = cleanProgram(entry.program);
  if (!program) return null;
  return { ...entry, program };
}

/** Remove one entry from the trash without restoring it. */
export function removeTrashEntry(entryId: string, now = Date.now(), storage?: TrashStorage | null): boolean {
  const st = resolveStorage(storage);
  const entries = loadTrash(now, storage);
  const next = entries.filter((entry) => entry.id !== entryId);
  if (next.length === entries.length) return false;
  saveEntries(st, next);
  return true;
}

/** Empty the trash now. */
export function clearTrash(storage?: TrashStorage | null): void {
  const st = resolveStorage(storage);
  if (!st) return;
  try {
    if (typeof st.removeItem === 'function') {
      st.removeItem(TRASH_KEY);
    } else {
      st.setItem(TRASH_KEY, JSON.stringify({ version: 1, entries: [] }));
    }
  } catch {
    // Storage is blocked. Nothing else to clear.
  }
}

/** Whole days left before an entry is removed for good (0 to 7). */
export function trashDaysLeft(entry: Pick<TrashEntry, 'deletedAt'>, now = Date.now()): number {
  if (!Number.isFinite(entry.deletedAt)) return 0;
  const left = TRASH_RETENTION_MS - (now - entry.deletedAt);
  if (left <= 0) return 0;
  return Math.min(TRASH_RETENTION_DAYS, Math.ceil(left / (24 * 60 * 60 * 1000)));
}
