import { V5_FIELD, cleanPathPlan } from './pathPlan';
import type { FieldSize, PathPlan } from './pathPlan';
import { MAX_NAMED_ROUTES, ROUTE_NAME_MAX, uniqueRouteName } from './pathStore';
import type { NamedPathRoute } from './pathStore';

/**
 * Local trash for deleted Path planner routes.
 * Deleted routes stay in this browser for 7 days (up to 20 for each robot), so a route
 * can be restored or removed for good. Saved route books sync between devices; this
 * trash stays on this device, like the robot and program Trash.
 */

export const ROUTE_TRASH_KEY = 'vexlab.routeTrash.v1';
/** How long a deleted route stays in the trash. */
export const ROUTE_TRASH_RETENTION_DAYS = 7;
export const ROUTE_TRASH_RETENTION_MS = ROUTE_TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;
/** Largest number of deleted routes kept for one robot. */
export const ROUTE_TRASH_MAX_PER_ROBOT = 20;
/** Largest number of deleted routes kept across all robots. */
export const ROUTE_TRASH_MAX_TOTAL = 100;

/** Minimal storage API used by the route trash. localStorage fits this shape. */
export interface RouteTrashStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface RouteTrashEntry {
  id: string;
  robotId: string;
  name: string;
  plan: PathPlan;
  deletedAt: number;
  /** The route id the route had when it was deleted. Only for reference. */
  routeId?: string;
}

export interface AddRouteTrashInput {
  robotId: string;
  name: string;
  plan: unknown;
  /** Field to fit the plan to. Defaults to the V5 field. */
  field?: FieldSize;
  routeId?: string;
}

interface StoredRouteTrash {
  version: 1;
  entries: RouteTrashEntry[];
}

function resolveStorage(storage?: RouteTrashStorage | null): RouteTrashStorage | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
  } catch {
    // Storage is blocked. The trash works for this session only.
  }
  return null;
}

function newEntryId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    // Fall through to the random id below.
  }
  return `route-trash-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function cleanId(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 80) : '';
}

function cleanName(value: unknown, fallback: string): string {
  const text = typeof value === 'string' ? value.trim().slice(0, ROUTE_NAME_MAX) : '';
  return text || fallback;
}

function looksLikePlan(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const raw = value as Record<string, unknown>;
  return Boolean(raw.start) || Array.isArray(raw.waypoints) || Array.isArray(raw.marks);
}

function readRaw(storage: RouteTrashStorage): { items: unknown[]; bad: boolean } {
  try {
    const raw = storage.getItem(ROUTE_TRASH_KEY);
    if (!raw) return { items: [], bad: false };
    const data = JSON.parse(raw) as unknown;
    if (Array.isArray(data)) return { items: data, bad: false };
    if (data && typeof data === 'object' && Array.isArray((data as { entries?: unknown }).entries)) {
      return { items: (data as { entries: unknown[] }).entries, bad: false };
    }
    return { items: [], bad: true };
  } catch {
    return { items: [], bad: true };
  }
}

function cleanEntry(value: unknown): RouteTrashEntry | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const id = cleanId(raw.id);
  const robotId = cleanId(raw.robotId);
  if (!id || !robotId) return null;
  if (!looksLikePlan(raw.plan)) return null;
  const deletedAt = typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt) ? raw.deletedAt : NaN;
  if (!Number.isFinite(deletedAt)) return null;
  // Fit stored points to the largest field here. Restore fits the route to the robot's own field.
  const plan = cleanPathPlan(raw.plan, V5_FIELD);
  const name = cleanName(raw.name, 'Deleted route');
  const routeId = cleanId(raw.routeId);
  return { id, robotId, name, plan, deletedAt, ...(routeId ? { routeId } : {}) };
}

/** Keep the newest entries that fit under the per-robot and total caps. */
function trimEntries(entries: RouteTrashEntry[]): RouteTrashEntry[] {
  const sorted = [...entries].sort((a, b) => b.deletedAt - a.deletedAt);
  const perRobot = new Map<string, number>();
  const kept: RouteTrashEntry[] = [];
  for (const entry of sorted) {
    if (kept.length >= ROUTE_TRASH_MAX_TOTAL) break;
    const count = perRobot.get(entry.robotId) ?? 0;
    if (count >= ROUTE_TRASH_MAX_PER_ROBOT) continue;
    perRobot.set(entry.robotId, count + 1);
    kept.push(entry);
  }
  return kept;
}

function saveEntries(storage: RouteTrashStorage | null, entries: RouteTrashEntry[]): boolean {
  if (!storage) return false;
  try {
    const data: StoredRouteTrash = { version: 1, entries };
    storage.setItem(ROUTE_TRASH_KEY, JSON.stringify(data));
    return true;
  } catch {
    // Storage is full or blocked. The action still works for this session.
    return false;
  }
}

/** Read all kept entries, drop expired or broken ones, and keep them under the caps. */
function loadAll(now: number, storage: RouteTrashStorage | null): { entries: RouteTrashEntry[]; dirty: boolean } {
  if (!storage) return { entries: [], dirty: false };
  const time = Number.isFinite(now) ? now : Date.now();
  const { items, bad } = readRaw(storage);
  const seen = new Set<string>();
  const cleaned: RouteTrashEntry[] = [];
  for (const item of items) {
    const entry = cleanEntry(item);
    if (!entry || seen.has(entry.id)) continue;
    if (time - entry.deletedAt >= ROUTE_TRASH_RETENTION_MS) continue;
    seen.add(entry.id);
    cleaned.push(entry);
  }
  const entries = trimEntries(cleaned);
  return { entries, dirty: bad || entries.length !== items.length };
}

/**
 * Read the deleted routes for one robot, newest first.
 * Expired and broken entries are removed from storage too.
 */
export function loadRouteTrash(
  robotId: string,
  now = Date.now(),
  storage?: RouteTrashStorage | null,
): RouteTrashEntry[] {
  const st = resolveStorage(storage);
  const cleanRobot = cleanId(robotId);
  if (!st || !cleanRobot) return [];
  const { entries, dirty } = loadAll(now, st);
  if (dirty) saveEntries(st, entries);
  return entries.filter((entry) => entry.robotId === cleanRobot);
}

/** Move one route to the trash. Returns the new entry, or null when it could not be saved. */
export function addRouteTrashEntry(
  input: AddRouteTrashInput,
  now = Date.now(),
  storage?: RouteTrashStorage | null,
): RouteTrashEntry | null {
  if (!input || typeof input !== 'object') return null;
  const robotId = cleanId(input.robotId);
  if (!robotId) return null;
  if (!looksLikePlan(input.plan)) return null;
  const time = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
  const plan = cleanPathPlan(input.plan, input.field ?? V5_FIELD);
  const routeId = cleanId(input.routeId);
  const entry: RouteTrashEntry = {
    id: newEntryId(),
    robotId,
    name: cleanName(input.name, 'Deleted route'),
    plan,
    deletedAt: time,
    ...(routeId ? { routeId } : {}),
  };
  const st = resolveStorage(storage);
  if (!st) return null;
  const { entries } = loadAll(time, st);
  if (!saveEntries(st, trimEntries([entry, ...entries]))) return null;
  return entry;
}

/** Take one deleted route out of the trash and return it. Returns null when it is not there. */
export function takeRouteFromTrash(
  robotId: string,
  entryId: string,
  now = Date.now(),
  storage?: RouteTrashStorage | null,
): RouteTrashEntry | null {
  const st = resolveStorage(storage);
  const cleanRobot = cleanId(robotId);
  const cleanEntryId = cleanId(entryId);
  if (!st || !cleanRobot || !cleanEntryId) return null;
  const { entries } = loadAll(now, st);
  const index = entries.findIndex((entry) => entry.robotId === cleanRobot && entry.id === cleanEntryId);
  if (index < 0) return null;
  const [entry] = entries.splice(index, 1);
  if (!saveEntries(st, entries)) return null;
  return { ...entry, plan: { ...entry.plan } };
}

/** Remove one entry from the trash without restoring it. */
export function removeRouteFromTrash(
  robotId: string,
  entryId: string,
  now = Date.now(),
  storage?: RouteTrashStorage | null,
): boolean {
  const st = resolveStorage(storage);
  const cleanRobot = cleanId(robotId);
  const cleanEntryId = cleanId(entryId);
  if (!st || !cleanRobot || !cleanEntryId) return false;
  const { entries } = loadAll(now, st);
  const next = entries.filter((entry) => !(entry.robotId === cleanRobot && entry.id === cleanEntryId));
  if (next.length === entries.length) return false;
  return saveEntries(st, next);
}

/** Empty the deleted routes for one robot. Returns how many entries were removed. */
export function clearRouteTrash(robotId: string, now = Date.now(), storage?: RouteTrashStorage | null): number {
  const st = resolveStorage(storage);
  const cleanRobot = cleanId(robotId);
  if (!st || !cleanRobot) return 0;
  const { entries } = loadAll(now, st);
  const next = entries.filter((entry) => entry.robotId !== cleanRobot);
  const removed = entries.length - next.length;
  if (removed === 0) return 0;
  return saveEntries(st, next) ? removed : 0;
}

export type RouteRestoreResult =
  | { ok: true; routes: NamedPathRoute[]; route: NamedPathRoute; renamed: boolean }
  | { ok: false; reason: string };

/**
 * Add a deleted route back to a route book. The restored route gets a new id and a free
 * name, and its points are fitted to the robot's field. The caller saves the new book.
 */
export function planRouteRestore(
  routes: NamedPathRoute[],
  entry: Pick<RouteTrashEntry, 'name' | 'plan'>,
  makeId: () => string,
  field: FieldSize = V5_FIELD,
  maxRoutes: number = MAX_NAMED_ROUTES,
): RouteRestoreResult {
  const list = Array.isArray(routes) ? routes : [];
  if (list.length >= maxRoutes) {
    return {
      ok: false,
      reason: `This robot has the most routes (${maxRoutes}). Delete a route before restoring one.`,
    };
  }
  const baseName = cleanName(entry?.name, 'Deleted route');
  const name = uniqueRouteName(
    baseName,
    list.map((route) => route.name),
  );
  const usedIds = new Set(list.map((route) => route.id));
  let id = '';
  for (let i = 0; i < 10; i += 1) {
    let candidate = '';
    try {
      candidate = String(makeId() || '')
        .trim()
        .slice(0, 80);
    } catch {
      candidate = '';
    }
    if (candidate && !usedIds.has(candidate)) {
      id = candidate;
      break;
    }
  }
  if (!id) return { ok: false, reason: 'The route could not be restored. Try again.' };
  const plan = cleanPathPlan(entry?.plan, field);
  const route: NamedPathRoute = { id, name, plan };
  return { ok: true, routes: [...list, route], route, renamed: name !== baseName };
}

/** Whole days left before an entry is removed for good (0 to 7). */
export function routeTrashDaysLeft(entry: Pick<RouteTrashEntry, 'deletedAt'>, now = Date.now()): number {
  if (!Number.isFinite(entry.deletedAt)) return 0;
  const left = ROUTE_TRASH_RETENTION_MS - (now - entry.deletedAt);
  if (left <= 0) return 0;
  return Math.min(ROUTE_TRASH_RETENTION_DAYS, Math.ceil(left / (24 * 60 * 60 * 1000)));
}
