import test from 'node:test';
import assert from 'node:assert/strict';
import { IQ_FIELD } from '../src/pathPlan.ts';
import { MAX_NAMED_ROUTES } from '../src/pathStore.ts';
import type { NamedPathRoute } from '../src/pathStore.ts';
import {
  ROUTE_TRASH_KEY,
  ROUTE_TRASH_MAX_PER_ROBOT,
  ROUTE_TRASH_MAX_TOTAL,
  ROUTE_TRASH_RETENTION_MS,
  addRouteTrashEntry,
  clearRouteTrash,
  loadRouteTrash,
  planRouteRestore,
  removeRouteFromTrash,
  routeTrashDaysLeft,
  takeRouteFromTrash,
} from '../src/routeTrash.ts';
import type { RouteTrashStorage } from '../src/routeTrash.ts';

const NOW = 1_700_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;

function memoryStorage(): RouteTrashStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

function routePlan(waypointCount = 1): {
  start: { x: number; y: number; heading: number };
  waypoints: { id: string; x: number; y: number }[];
  finalHeading: null;
  marks: never[];
} {
  return {
    start: { x: 72, y: 120, heading: 0 },
    waypoints: Array.from({ length: waypointCount }, (_, i) => ({ id: `wp-${i + 1}`, x: 60 + i * 12, y: 84 })),
    finalHeading: null,
    marks: [],
  };
}

function routesWith(...names: string[]): NamedPathRoute[] {
  return names.map((name, i) => ({ id: `id-${i + 1}`, name, plan: routePlan() }));
}

test('addRouteTrashEntry keeps deleted routes per robot, newest first, with a safe stored shape', () => {
  const store = memoryStorage();
  const first = addRouteTrashEntry({ robotId: 'robot-a', name: ' Left auto ', plan: routePlan(2), routeId: 'r1' }, NOW, store);
  const second = addRouteTrashEntry({ robotId: 'robot-a', name: 'Right auto', plan: routePlan(1) }, NOW + 1000, store);
  const other = addRouteTrashEntry({ robotId: 'robot-b', name: 'Other bot route', plan: routePlan(1) }, NOW + 2000, store);
  assert.ok(first && second && other);

  assert.equal(first.name, 'Left auto');
  assert.equal(first.routeId, 'r1');
  assert.equal(first.deletedAt, NOW);

  const listA = loadRouteTrash('robot-a', NOW + 3000, store);
  assert.deepEqual(
    listA.map((entry) => entry.name),
    ['Right auto', 'Left auto'],
  );
  assert.equal(listA[1].plan.waypoints.length, 2);
  assert.deepEqual(
    loadRouteTrash('robot-b', NOW + 3000, store).map((entry) => entry.name),
    ['Other bot route'],
  );
  assert.deepEqual(loadRouteTrash('robot-c', NOW + 3000, store), []);

  const raw = JSON.parse(store.map.get(ROUTE_TRASH_KEY) || '{}');
  assert.equal(raw.version, 1);
  assert.equal(raw.entries.length, 3);
  assert.equal(raw.entries[0].plan.waypoints.length, 1);
});

test('loadRouteTrash drops expired and broken entries and repairs bad storage', () => {
  const store = memoryStorage();
  addRouteTrashEntry({ robotId: 'robot-a', name: 'Old', plan: routePlan() }, NOW, store);
  addRouteTrashEntry({ robotId: 'robot-a', name: 'Fresh', plan: routePlan() }, NOW + ROUTE_TRASH_RETENTION_MS - 1000, store);

  const raw = JSON.parse(store.map.get(ROUTE_TRASH_KEY) || '{}');
  raw.entries.push({ id: 'bad', robotId: 'robot-a', name: 'No plan', deletedAt: NOW });
  raw.entries.push({ id: 'bad2', robotId: 'robot-a', name: 'Bad plan', plan: ['nope'], deletedAt: NOW });
  raw.entries.push({ id: 'bad3', name: 'No robot', plan: routePlan(), deletedAt: NOW });
  raw.entries.push('junk');
  store.setItem(ROUTE_TRASH_KEY, JSON.stringify(raw));

  const list = loadRouteTrash('robot-a', NOW + ROUTE_TRASH_RETENTION_MS, store);
  assert.deepEqual(
    list.map((entry) => entry.name),
    ['Fresh'],
  );
  const saved = JSON.parse(store.map.get(ROUTE_TRASH_KEY) || '{}');
  assert.equal(saved.entries.length, 1);
  assert.equal(saved.entries[0].name, 'Fresh');

  store.setItem(ROUTE_TRASH_KEY, '{broken');
  assert.deepEqual(loadRouteTrash('robot-a', NOW, store), []);
  assert.equal(JSON.parse(store.map.get(ROUTE_TRASH_KEY) || '{}').entries.length, 0);

  store.setItem(ROUTE_TRASH_KEY, JSON.stringify({ version: 1, entries: 'nope' }));
  assert.deepEqual(loadRouteTrash('robot-a', NOW, store), []);
});

test('route trash keeps at most 20 routes per robot and 100 in total', () => {
  const store = memoryStorage();
  for (let i = 0; i < 25; i += 1) {
    assert.ok(addRouteTrashEntry({ robotId: 'robot-a', name: `A${i}`, plan: routePlan() }, NOW + i * 1000, store));
  }
  const listA = loadRouteTrash('robot-a', NOW + 100_000, store);
  assert.equal(listA.length, ROUTE_TRASH_MAX_PER_ROBOT);
  assert.deepEqual(
    listA.map((entry) => entry.name),
    Array.from({ length: ROUTE_TRASH_MAX_PER_ROBOT }, (_, i) => `A${24 - i}`),
  );

  for (let r = 0; r < 6; r += 1) {
    for (let i = 0; i < 20; i += 1) {
      addRouteTrashEntry(
        { robotId: `robot-${r}`, name: `R${r}-${i}`, plan: routePlan() },
        NOW + 200_000 + r * 20_000 + i * 1000,
        store,
      );
    }
  }
  const raw = JSON.parse(store.map.get(ROUTE_TRASH_KEY) || '{}');
  assert.equal(raw.entries.length, ROUTE_TRASH_MAX_TOTAL);
  const times = raw.entries.map((entry: { deletedAt: number }) => entry.deletedAt);
  assert.deepEqual(times, [...times].sort((a: number, b: number) => b - a), 'newest entries come first');
  assert.deepEqual(loadRouteTrash('robot-a', NOW + 500_000, store), [], 'older entries are trimmed first');
});

test('take, remove, and clear work on the right robot only', () => {
  const store = memoryStorage();
  const a = addRouteTrashEntry({ robotId: 'robot-a', name: 'A1', plan: routePlan() }, NOW, store);
  const b = addRouteTrashEntry({ robotId: 'robot-b', name: 'B1', plan: routePlan() }, NOW + 1, store);
  const a2 = addRouteTrashEntry({ robotId: 'robot-a', name: 'A2', plan: routePlan() }, NOW + 2, store);
  assert.ok(a && b && a2);

  assert.equal(takeRouteFromTrash('robot-b', a.id, NOW + 10, store), null, 'another robot trash keeps its entries');
  const taken = takeRouteFromTrash('robot-a', a.id, NOW + 10, store);
  assert.equal(taken?.name, 'A1');
  assert.equal(taken?.plan.waypoints.length, 1);
  assert.equal(takeRouteFromTrash('robot-a', a.id, NOW + 10, store), null, 'an entry is taken only once');
  assert.deepEqual(
    loadRouteTrash('robot-a', NOW + 10, store).map((entry) => entry.name),
    ['A2'],
  );

  assert.equal(removeRouteFromTrash('robot-a', 'missing', NOW + 10, store), false);
  assert.equal(removeRouteFromTrash('robot-a', a2.id, NOW + 10, store), true);
  assert.equal(removeRouteFromTrash('robot-a', a2.id, NOW + 10, store), false);
  assert.deepEqual(
    loadRouteTrash('robot-b', NOW + 10, store).map((entry) => entry.name),
    ['B1'],
  );

  addRouteTrashEntry({ robotId: 'robot-a', name: 'A3', plan: routePlan() }, NOW + 20, store);
  addRouteTrashEntry({ robotId: 'robot-a', name: 'A4', plan: routePlan() }, NOW + 21, store);
  assert.equal(clearRouteTrash('robot-a', NOW + 30, store), 2);
  assert.equal(clearRouteTrash('robot-a', NOW + 30, store), 0);
  assert.deepEqual(loadRouteTrash('robot-a', NOW + 30, store), []);
  assert.deepEqual(
    loadRouteTrash('robot-b', NOW + 30, store).map((entry) => entry.name),
    ['B1'],
  );
});

test('route trash handles missing, blocked, or full storage and bad input safely', () => {
  const blocked: RouteTrashStorage = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
  };
  assert.equal(addRouteTrashEntry({ robotId: 'robot-a', name: 'A', plan: routePlan() }, NOW, blocked), null);
  assert.deepEqual(loadRouteTrash('robot-a', NOW, blocked), []);
  assert.equal(takeRouteFromTrash('robot-a', 'x', NOW, blocked), null);
  assert.equal(removeRouteFromTrash('robot-a', 'x', NOW, blocked), false);
  assert.equal(clearRouteTrash('robot-a', NOW, blocked), 0);

  const full: RouteTrashStorage = {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  assert.equal(addRouteTrashEntry({ robotId: 'robot-a', name: 'A', plan: routePlan() }, NOW, full), null);

  const store = memoryStorage();
  assert.equal(addRouteTrashEntry({ robotId: '', name: 'A', plan: routePlan() }, NOW, store), null);
  assert.equal(addRouteTrashEntry({ robotId: 'robot-a', name: 'A', plan: 'nope' }, NOW, store), null);
  assert.equal(addRouteTrashEntry({ robotId: 'robot-a', name: 'A', plan: [] }, NOW, store), null);
  assert.equal(addRouteTrashEntry({ robotId: 'robot-a', name: 'A', plan: routePlan() }, NOW, null), null);
  assert.equal(addRouteTrashEntry({ robotId: 'robot-a', name: '   ', plan: routePlan() }, NOW, store)?.name, 'Deleted route');
});

test('route trash uses localStorage when no storage is passed', () => {
  const store = memoryStorage();
  const g = globalThis as unknown as { localStorage?: unknown };
  const had = Object.prototype.hasOwnProperty.call(g, 'localStorage');
  const original = g.localStorage;
  g.localStorage = store;
  try {
    const entry = addRouteTrashEntry({ robotId: 'robot-a', name: 'From default', plan: routePlan() }, NOW);
    assert.ok(entry);
    assert.deepEqual(
      loadRouteTrash('robot-a', NOW + 10).map((item) => item.name),
      ['From default'],
    );
    assert.equal(removeRouteFromTrash('robot-a', entry.id, NOW + 10), true);
    assert.deepEqual(loadRouteTrash('robot-a', NOW + 10), []);
  } finally {
    if (had) g.localStorage = original;
    else delete g.localStorage;
  }
});

test('planRouteRestore adds a route with a new id and free name, and fits the robot field', () => {
  const routes = routesWith('Left auto', 'Left auto (2)');
  let calls = 0;
  const plan = {
    start: { x: 120, y: 130, heading: 0 },
    waypoints: [{ id: 'w1', x: 130, y: 120 }],
    finalHeading: null,
    marks: [{ id: 'o1', kind: 'obstacle' as const, x: 120, y: 120, w: 48, h: 48 }],
  };
  const result = planRouteRestore(routes, { name: 'Left auto', plan }, () => `new-${(calls += 1)}`, IQ_FIELD);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.renamed, true);
  assert.equal(result.route.id, 'new-1');
  assert.equal(result.route.name, 'Left auto (3)');
  assert.equal(result.routes.length, 3);
  assert.deepEqual(result.routes[2], result.route);
  assert.deepEqual(result.route.plan.start, { x: 60, y: 84, heading: 0 });
  assert.equal(result.route.plan.waypoints[0].x, 60);
  assert.deepEqual(
    result.route.plan.marks.map((mark) => [mark.x, mark.y, mark.w, mark.h]),
    [[48, 72, 48, 48]],
  );
  assert.equal(routes.length, 2, 'the input route list is not changed');

  const free = planRouteRestore(routesWith('Left auto'), { name: 'Left auto ', plan: routePlan() }, () => 'new-2');
  assert.equal(free.ok, true);
  if (free.ok) {
    assert.equal(free.route.name, 'Left auto (2)');
    assert.equal(free.renamed, true);
  }

  const same = planRouteRestore(routesWith('Other'), { name: 'Left auto', plan: routePlan() }, () => 'new-3');
  assert.equal(same.ok, true);
  if (same.ok) {
    assert.equal(same.route.name, 'Left auto');
    assert.equal(same.renamed, false);
  }
});

test('planRouteRestore skips used ids, rejects a full book, and reports a missing id', () => {
  const routes = routesWith('Auto', 'Auto (2)');
  const made = ['id-1', 'id-2', 'fresh-id'];
  let i = 0;
  const result = planRouteRestore(routes, { name: 'Auto', plan: routePlan() }, () => made[i++] ?? '');
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.route.id, 'fresh-id');
    assert.equal(result.route.name, 'Auto (3)');
    assert.equal(result.routes.length, 3);
  }

  const full: NamedPathRoute[] = Array.from({ length: MAX_NAMED_ROUTES }, (_, idx) => ({
    id: `f-${idx}`,
    name: `Route ${idx + 1}`,
    plan: routePlan(),
  }));
  const blocked = planRouteRestore(full, { name: 'Auto', plan: routePlan() }, () => 'new-id');
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.match(blocked.reason, /most routes/);

  const noId = planRouteRestore([], { name: 'Auto', plan: routePlan() }, () => '   ');
  assert.equal(noId.ok, false);
  if (!noId.ok) assert.match(noId.reason, /could not be restored/);

  const kept = planRouteRestore([], { name: 'Auto', plan: routePlan() }, () => 'id-1', undefined, 5);
  assert.equal(kept.ok, true);
  if (kept.ok) assert.equal(kept.route.plan.waypoints.length, 1);
});

test('routeTrashDaysLeft counts the days left before an entry is removed', () => {
  const entry = { deletedAt: NOW };
  assert.equal(routeTrashDaysLeft(entry, NOW), 7);
  assert.equal(routeTrashDaysLeft(entry, NOW + DAY_MS), 6);
  assert.equal(routeTrashDaysLeft(entry, NOW + ROUTE_TRASH_RETENTION_MS - 1), 1);
  assert.equal(routeTrashDaysLeft(entry, NOW + ROUTE_TRASH_RETENTION_MS), 0);
  assert.equal(routeTrashDaysLeft({ deletedAt: NOW - ROUTE_TRASH_RETENTION_MS - DAY_MS }, NOW), 0);
  assert.equal(routeTrashDaysLeft({ deletedAt: NaN }, NOW), 0);
});
