import { cleanPathPlan, defaultPathPlan } from './pathPlan';
import type { PathPlan } from './pathPlan';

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

function defaultBook(): PathRouteBook {
  return {
    activeId: 'route-1',
    routes: [{ id: 'route-1', name: 'Route 1', plan: defaultPathPlan() }],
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
export function cleanPathBook(value: unknown): PathRouteBook {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaultBook();
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.routes)) {
    const looksLikePlan = Boolean(raw.start || Array.isArray(raw.waypoints) || Array.isArray(raw.marks));
    if (!looksLikePlan) return defaultBook();
    return {
      activeId: 'route-1',
      routes: [{ id: 'route-1', name: 'Route 1', plan: cleanPathPlan(raw) }],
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
    routes.push({ id, name, plan: cleanPathPlan(route.plan) });
  }
  if (routes.length === 0) return defaultBook();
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

export function loadPathBook(robotId: string): PathRouteBook {
  const raw = readAll()[robotId];
  return raw ? cleanPathBook(raw) : defaultBook();
}

export function savePathBook(robotId: string, book: PathRouteBook): boolean {
  try {
    const all = readAll();
    all[robotId] = cleanPathBook(book);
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
