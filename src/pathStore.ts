import { robotPlatform } from './codegen';
import { V5_FIELD, cleanPathPlan, defaultPathPlan, fieldForPlatform, planOutsideField } from './pathPlan';
import type { FieldSize, PathPlan } from './pathPlan';
import type { Robot } from './types';
import { tabWritesAllowed } from './tabSync';

const PATH_KEY = 'vexlab.paths.v1';
export const MAX_NAMED_ROUTES = 20;
export const ROUTE_NAME_MAX = 40;
export const ROUTE_FILE_APP = 'VEX Lab';
export const ROUTE_FILE_KIND = 'path-route';
export const ROUTE_FILE_VERSION = 1;

export interface NamedPathRoute {
  id: string;
  name: string;
  plan: PathPlan;
}

/** All named routes for one robot, plus the route that was active last. */
export interface PathRouteBook {
  activeId: string;
  routes: NamedPathRoute[];
  /** When this route book last changed on any device (ms since epoch). Used to pick the newer copy. */
  updatedAt?: number;
}

function readAll(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(PATH_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function defaultBook(field: FieldSize): PathRouteBook {
  return {
    activeId: 'route-1',
    routes: [{ id: 'route-1', name: 'Route 1', plan: defaultPathPlan(field) }],
  };
}

function cleanRouteName(value: unknown, fallback: string): string {
  const text = typeof value === 'string' ? value.trim().slice(0, ROUTE_NAME_MAX) : '';
  return text || fallback;
}

function uniqueRouteId(value: unknown, index: number, used: Set<string>): string {
  let id = typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : '';
  if (!id || used.has(id)) id = `route-${index + 1}`;
  let n = 2;
  while (used.has(id)) {
    id = `route-${index + 1}-${n}`;
    n += 1;
  }
  used.add(id);
  return id;
}

/** Make a stored route book safe to use. Old single plans become a book with one named route. */
function looksLikePlan(value: Record<string, unknown>): boolean {
  return Boolean(value.start) || Array.isArray(value.waypoints) || Array.isArray(value.marks);
}

function hasUsablePathBook(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.routes)) return looksLikePlan(raw);
  return raw.routes.slice(0, MAX_NAMED_ROUTES).some((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const plan = (item as Record<string, unknown>).plan;
    return Boolean(plan && typeof plan === 'object' && !Array.isArray(plan) && looksLikePlan(plan as Record<string, unknown>));
  });
}

/** Field size for a robot's kit. */
export function pathFieldForRobot(robot: Robot): FieldSize {
  return fieldForPlatform(robotPlatform(robot));
}

/** Clean a saved route book for a robot's field. Returns null when the value has no usable route. */
export function cleanRobotPathBook(robot: Robot, value: unknown): PathRouteBook | null {
  if (!hasUsablePathBook(value)) return null;
  return cleanPathBook(value, pathFieldForRobot(robot));
}

/** Keep a route book's save time when it is a usable timestamp. */
function cleanBookTime(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

export function cleanPathBook(value: unknown, field: FieldSize = V5_FIELD): PathRouteBook {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaultBook(field);
  const raw = value as Record<string, unknown>;
  const updatedAt = cleanBookTime(raw.updatedAt);
  if (!Array.isArray(raw.routes)) {
    if (!looksLikePlan(raw)) return defaultBook(field);
    return {
      activeId: 'route-1',
      routes: [{ id: 'route-1', name: 'Route 1', plan: cleanPathPlan(raw, field) }],
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    };
  }
  const routes: NamedPathRoute[] = [];
  const usedIds = new Set<string>();
  for (let i = 0; i < raw.routes.length && routes.length < MAX_NAMED_ROUTES; i += 1) {
    const item = raw.routes[i];
    if (!item || typeof item !== 'object') continue;
    const route = item as Record<string, unknown>;
    if (!route.plan || typeof route.plan !== 'object' || Array.isArray(route.plan)) continue;
    const id = uniqueRouteId(route.id, routes.length, usedIds);
    const name = cleanRouteName(route.name, `Route ${routes.length + 1}`);
    routes.push({ id, name, plan: cleanPathPlan(route.plan, field) });
  }
  if (routes.length === 0) return defaultBook(field);
  const activeRaw = typeof raw.activeId === 'string' ? raw.activeId : '';
  const activeId = routes.some((route) => route.id === activeRaw) ? activeRaw : routes[0].id;
  return { activeId, routes, ...(updatedAt !== undefined ? { updatedAt } : {}) };
}

/** A unique name for an imported route: keep the name or add " (2)", " (3)", and so on. */
export function uniqueRouteName(base: string, existing: Iterable<string>): string {
  const clean = cleanRouteName(base, 'Imported route');
  const used = new Set(Array.from(existing, (name) => name.trim().toLowerCase()));
  if (!used.has(clean.toLowerCase())) return clean;
  for (let n = 2; n < 1000; n += 1) {
    const suffix = ` (${n})`;
    const candidate = clean.slice(0, ROUTE_NAME_MAX - suffix.length).trimEnd() + suffix;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return clean;
}

/** A portable route file with the route name, plan, and field marks. */
export function buildRouteFile(name: string, plan: PathPlan, field: FieldSize = V5_FIELD): string {
  return JSON.stringify(
    {
      app: ROUTE_FILE_APP,
      kind: ROUTE_FILE_KIND,
      version: ROUTE_FILE_VERSION,
      exportedAt: new Date().toISOString(),
      field: { width: field.width, height: field.height, label: field.label },
      route: {
        name: cleanRouteName(name, 'Route'),
        plan: cleanPathPlan(plan, field),
      },
    },
    null,
    2,
  );
}

export type RouteFileParseResult =
  | { ok: true; name: string; plan: PathPlan; adjusted: boolean }
  | { ok: false; error: string };

/** Read one exported route file and fit it to the current robot's field. */
export function parseRouteFile(text: string, field: FieldSize = V5_FIELD): RouteFileParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'That file is not a VEX Lab route. It is not valid JSON.' };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: 'That file is not a VEX Lab route file.' };
  }
  const raw = data as Record<string, unknown>;
  if (raw.app !== ROUTE_FILE_APP || raw.kind !== ROUTE_FILE_KIND) {
    return { ok: false, error: 'That file is not a VEX Lab route file.' };
  }
  if (typeof raw.version === 'number' && raw.version > ROUTE_FILE_VERSION) {
    return { ok: false, error: 'That route file came from a newer version of VEX Lab. Update the app and try again.' };
  }
  const routeRaw = raw.route;
  if (!routeRaw || typeof routeRaw !== 'object' || Array.isArray(routeRaw)) {
    return { ok: false, error: 'That route file has no route in it.' };
  }
  const route = routeRaw as Record<string, unknown>;
  const planRaw = route.plan;
  if (!planRaw || typeof planRaw !== 'object' || Array.isArray(planRaw)) {
    return { ok: false, error: 'That route file has no route plan in it.' };
  }
  const rawPlan = planRaw as Record<string, unknown>;
  if (!rawPlan.start && !Array.isArray(rawPlan.waypoints) && !Array.isArray(rawPlan.marks)) {
    return { ok: false, error: 'That route file has no usable route in it.' };
  }
  return {
    ok: true,
    name: cleanRouteName(route.name, 'Imported route'),
    plan: cleanPathPlan(rawPlan, field),
    adjusted: planOutsideField(rawPlan, field),
  };
}

/** The first free default name: Route 1, Route 2, and so on. */
export function nextRouteName(routes: NamedPathRoute[]): string {
  const names = new Set(routes.map((route) => route.name.trim().toLowerCase()));
  let n = 1;
  while (names.has(`route ${n}`)) n += 1;
  return `Route ${n}`;
}

/** The first free copy name for a route: "Left auto copy", "Left auto copy 2", and so on. */
export function nextDuplicateRouteName(routes: NamedPathRoute[], sourceName: string): string {
  const source = (typeof sourceName === 'string' ? sourceName.trim().slice(0, ROUTE_NAME_MAX) : '') || 'Route';
  const base = source.replace(/ copy(?: \d+)?$/i, '').trim() || 'Route';
  const names = new Set(routes.map((route) => route.name.trim().toLowerCase()));
  const nameFor = (n: number): string => {
    const suffix = n === 1 ? ' copy' : ` copy ${n}`;
    return `${base.slice(0, ROUTE_NAME_MAX - suffix.length).trimEnd()}${suffix}`;
  };
  let n = 1;
  let name = nameFor(n);
  while (names.has(name.toLowerCase())) {
    n += 1;
    name = nameFor(n);
  }
  return name;
}

/** Stored plans in a book, or the single plan from an old save. */
function rawPlans(raw: unknown): unknown[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const book = raw as Record<string, unknown>;
  if (Array.isArray(book.routes)) {
    return book.routes.map((item) => (item && typeof item === 'object' ? (item as Record<string, unknown>).plan : null));
  }
  return [raw];
}

export interface PathBookLoad {
  book: PathRouteBook;
  /** True when a stored plan had points or marks outside the field and had to be moved inside. */
  adjusted: boolean;
}

/** Load a route book and report whether any stored route needed clamping into the field. */
export function loadPathBookReport(robotId: string, field: FieldSize = V5_FIELD): PathBookLoad {
  const raw = readAll()[robotId];
  if (!raw) return { book: defaultBook(field), adjusted: false };
  const book = cleanPathBook(raw, field);
  const adjusted = rawPlans(raw).some((plan) => planOutsideField(plan, field));
  return { book, adjusted };
}

export function loadPathBook(robotId: string, field: FieldSize = V5_FIELD): PathRouteBook {
  return loadPathBookReport(robotId, field).book;
}

/** All saved route books for the current robots, cleaned for each robot's field. */
export function loadPathBooksForBackup(robots: Robot[]): Record<string, PathRouteBook> {
  const all = readAll();
  const books: Record<string, PathRouteBook> = {};
  for (const robot of robots) {
    if (!(robot.id in all)) continue;
    const cleaned = cleanRobotPathBook(robot, all[robot.id]);
    if (cleaned) books[robot.id] = cleaned;
  }
  return books;
}

type PathChangeListener = () => void;
const pathChangeListeners = new Set<PathChangeListener>();

/** Hear about route saves in this tab, so live sync can upload them. Returns an unsubscribe function. */
export function subscribePathChanges(listener: PathChangeListener): () => void {
  pathChangeListeners.add(listener);
  return () => {
    pathChangeListeners.delete(listener);
  };
}

function notifyPathChange(): void {
  for (const listener of [...pathChangeListeners]) {
    try {
      listener();
    } catch {
      // One bad listener must not stop the save or the other listeners.
    }
  }
}

/** Replace every saved route book, for example with the copy from the account. Does not notify listeners. */
export function replaceAllPathBooks(books: Record<string, PathRouteBook>): boolean {
  if (!tabWritesAllowed()) return false;
  try {
    localStorage.setItem(PATH_KEY, JSON.stringify(books));
    return true;
  } catch {
    return false;
  }
}

export function savePathBook(robotId: string, book: PathRouteBook, field: FieldSize = V5_FIELD): boolean {
  if (!tabWritesAllowed()) return false;
  try {
    const all = readAll();
    // Stamp each save so sync can tell the newer route book when two devices edit routes.
    all[robotId] = { ...cleanPathBook(book, field), updatedAt: Date.now() };
    localStorage.setItem(PATH_KEY, JSON.stringify(all));
    notifyPathChange();
    return true;
  } catch {
    return false;
  }
}

/** Remove every saved route for a deleted robot. */
export function deletePathPlan(robotId: string): void {
  if (!tabWritesAllowed()) return;
  try {
    const all = readAll();
    if (!(robotId in all)) return;
    delete all[robotId];
    localStorage.setItem(PATH_KEY, JSON.stringify(all));
    notifyPathChange();
  } catch {
    // Storage may be full or blocked; leftover routes are harmless.
  }
}
