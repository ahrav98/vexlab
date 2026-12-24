import { V5_FIELD, cleanPathPlan, defaultPathPlan, planOutsideField } from './pathPlan';
import type { FieldSize, PathPlan } from './pathPlan';

const PATH_KEY = 'vexlab.paths.v1';
export const MAX_NAMED_ROUTES = 20;
export const ROUTE_NAME_MAX = 40;

export interface NamedPathRoute {
  id: string;
  name: string;
  plan: PathPlan;
}

/** All named routes for one robot, plus the route that was active last. */
export interface PathRouteBook {
  activeId: string;
  routes: NamedPathRoute[];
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
export function cleanPathBook(value: unknown, field: FieldSize = V5_FIELD): PathRouteBook {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaultBook(field);
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.routes)) {
    const looksLikePlan = Boolean(raw.start || Array.isArray(raw.waypoints) || Array.isArray(raw.marks));
    if (!looksLikePlan) return defaultBook(field);
    return {
      activeId: 'route-1',
      routes: [{ id: 'route-1', name: 'Route 1', plan: cleanPathPlan(raw, field) }],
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
  return { activeId, routes };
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

export function savePathBook(robotId: string, book: PathRouteBook, field: FieldSize = V5_FIELD): boolean {
  try {
    const all = readAll();
    all[robotId] = cleanPathBook(book, field);
    localStorage.setItem(PATH_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

/** Remove every saved route for a deleted robot. */
export function deletePathPlan(robotId: string): void {
  try {
    const all = readAll();
    if (!(robotId in all)) return;
    delete all[robotId];
    localStorage.setItem(PATH_KEY, JSON.stringify(all));
  } catch {
    // Storage may be full or blocked; leftover routes are harmless.
  }
}
