import test from 'node:test';
import assert from 'node:assert/strict';
import { IQ_FIELD, cleanPathPlan, defaultPathPlan } from '../src/pathPlan.ts';
import {
  MAX_NAMED_ROUTES,
  ROUTE_FILE_APP,
  ROUTE_FILE_KIND,
  ROUTE_FILE_VERSION,
  ROUTE_NAME_MAX,
  buildRouteFile,
  cleanPathBook,
  deletePathPlan,
  loadPathBook,
  loadPathBookReport,
  loadPathBooksForBackup,
  nextDuplicateRouteName,
  nextRouteName,
  parseRouteFile,
  replaceAllPathBooks,
  savePathBook,
  subscribePathChanges,
  uniqueRouteName,
} from '../src/pathStore.ts';
import type { NamedPathRoute, PathRouteBook } from '../src/pathStore.ts';
import { setTabWritesAllowed } from '../src/tabSync.ts';
import { iqRobot, mkRobot, v5DriveParts } from './helpers.ts';

function withMemoryStorage(run: (store: Map<string, string>) => void): void {
  const g = globalThis as unknown as { localStorage?: unknown };
  const had = Object.prototype.hasOwnProperty.call(g, 'localStorage');
  const original = g.localStorage;
  const store = new Map<string, string>();
  g.localStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  try {
    run(store);
  } finally {
    if (had) g.localStorage = original;
    else delete g.localStorage;
  }
}

const planA = {
  start: { x: 72, y: 120, heading: 0 },
  waypoints: [{ id: 'wp-1', x: 100, y: 80 }],
  finalHeading: null,
  marks: [],
};

const planB = {
  start: { x: 36, y: 120, heading: 90 },
  waypoints: [],
  finalHeading: null,
  marks: [{ id: 'o1', kind: 'obstacle' as const, x: 72, y: 72, w: 24, h: 24 }],
};

function mkRoute(id: string, name: string): NamedPathRoute {
  return { id, name, plan: defaultPathPlan() };
}

test('loadPathBook starts with one route and migrates an old single plan per robot', () => {
  withMemoryStorage((store) => {
    const fresh = loadPathBook('robot-fresh');
    assert.equal(fresh.routes.length, 1);
    assert.equal(fresh.routes[0].name, 'Route 1');
    assert.equal(fresh.activeId, fresh.routes[0].id);
    assert.deepEqual(fresh.routes[0].plan, defaultPathPlan());

    const legacyPlan = {
      start: { x: 72, y: 120, heading: 0 },
      waypoints: [{ id: 'wp-1', x: 100, y: 80 }],
      finalHeading: null,
      marks: [{ id: 'o1', kind: 'obstacle', x: 72, y: 100, w: 24, h: 24 }],
    };
    store.set(
      'vexlab.paths.v1',
      JSON.stringify({
        'robot-a': legacyPlan,
        'robot-b': { ...legacyPlan, start: { x: 24, y: 24, heading: 90 } },
        'robot-empty': {},
      }),
    );

    const migrated = loadPathBook('robot-a');
    assert.equal(migrated.routes.length, 1);
    assert.equal(migrated.routes[0].name, 'Route 1');
    assert.equal(migrated.activeId, migrated.routes[0].id);
    assert.equal(migrated.routes[0].plan.waypoints[0].x, 100);
    assert.deepEqual(migrated.routes[0].plan.marks, legacyPlan.marks);

    const other = loadPathBook('robot-b');
    assert.equal(other.routes[0].plan.start.x, 24);
    assert.equal(other.routes[0].name, 'Route 1');

    const empty = loadPathBook('robot-empty');
    assert.equal(empty.routes.length, 1);
    assert.deepEqual(empty.routes[0].plan, defaultPathPlan());
  });
});

test('cleanPathBook repairs junk, trims names, renames duplicate ids, caps routes, and checks the active id', () => {
  const blankPlan = {
    start: { x: 72, y: 120, heading: 0 },
    waypoints: [],
    finalHeading: null,
    marks: [],
  };
  const cleaned = cleanPathBook({
    activeId: 'missing',
    routes: [
      null,
      'junk',
      { id: 'a', name: '  Auto left  ', plan: planA },
      { id: 'a', name: '', plan: {} },
      { id: 'bad', name: 'No plan', plan: 'not a plan' },
      { id: 'arr', name: 'Array plan', plan: [] },
      { id: 'c', name: 'x'.repeat(80), plan: blankPlan },
      ...Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, name: `R${i}`, plan: blankPlan })),
    ],
  });
  assert.equal(cleaned.routes.length, MAX_NAMED_ROUTES);
  assert.equal(cleaned.routes[0].id, 'a');
  assert.equal(cleaned.routes[0].name, 'Auto left');
  assert.equal(cleaned.routes[0].plan.waypoints[0].x, 100);
  assert.equal(cleaned.routes[1].id, 'route-2');
  assert.equal(cleaned.routes[1].name, 'Route 2');
  assert.deepEqual(cleaned.routes[1].plan, defaultPathPlan());
  assert.equal(cleaned.routes[2].name.length, ROUTE_NAME_MAX);
  assert.equal(new Set(cleaned.routes.map((r) => r.id)).size, MAX_NAMED_ROUTES);
  assert.equal(cleaned.activeId, 'a');

  const chosen = cleanPathBook({
    activeId: 'route-2',
    routes: [mkRoute('a', 'A'), mkRoute('b', 'B')],
  });
  assert.equal(chosen.activeId, 'a', 'an active id must match one of the stored routes');
  const validActive = cleanPathBook({
    activeId: 'b',
    routes: [mkRoute('a', 'A'), mkRoute('b', 'B')],
  });
  assert.equal(validActive.activeId, 'b');

  for (const junk of [
    null,
    'bad',
    [],
    {},
    { routes: [] },
    { routes: [{ id: 'x', name: 'X', plan: null }] },
    { routes: [{ id: 'x', name: 'X', plan: [] }] },
  ]) {
    const book = cleanPathBook(junk);
    assert.equal(book.routes.length, 1);
    assert.equal(book.routes[0].name, 'Route 1');
    assert.deepEqual(book.routes[0].plan, defaultPathPlan());
  }
});

test('savePathBook stores several named routes for each robot and deletePathPlan removes only one robot', () => {
  withMemoryStorage((store) => {
    const bookA: PathRouteBook = {
      activeId: 'b',
      routes: [
        { id: 'a', name: 'Left auto', plan: planA },
        { id: 'b', name: 'Right auto', plan: planB },
      ],
    };
    const bookB: PathRouteBook = {
      activeId: 'x',
      routes: [{ id: 'x', name: 'IQ route', plan: planA }],
    };
    assert.equal(savePathBook('robot-a', bookA), true);
    assert.equal(savePathBook('robot-b', bookB), true);

    const loadedA = loadPathBook('robot-a');
    assert.equal(loadedA.activeId, 'b');
    assert.deepEqual(
      loadedA.routes.map((r) => r.name),
      ['Left auto', 'Right auto'],
    );
    assert.equal(loadedA.routes[1].plan.start.x, 36);
    assert.equal(loadedA.routes[1].plan.marks[0].kind, 'obstacle');

    const raw = JSON.parse(store.get('vexlab.paths.v1') || '{}');
    assert.equal(raw['robot-a'].activeId, 'b');
    assert.equal(raw['robot-a'].routes.length, 2);
    assert.equal(typeof raw['robot-a'].updatedAt, 'number', 'each route save carries a time for sync merge');
    assert.equal(raw['robot-b'].routes[0].name, 'IQ route');

    deletePathPlan('robot-a');
    const afterDelete = JSON.parse(store.get('vexlab.paths.v1') || '{}');
    assert.equal('robot-a' in afterDelete, false);
    assert.equal(loadPathBook('robot-b').routes[0].name, 'IQ route');

    const g = globalThis as unknown as { localStorage?: unknown };
    g.localStorage = {
      getItem: () => store.get('vexlab.paths.v1') ?? null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    assert.equal(savePathBook('robot-a', bookA), false);
  });
});

test('nextRouteName picks the first free default name', () => {
  assert.equal(nextRouteName([]), 'Route 1');
  assert.equal(nextRouteName([mkRoute('a', 'Route 1'), mkRoute('b', 'Route 3')]), 'Route 2');
  assert.equal(nextRouteName([mkRoute('a', 'route 1'), mkRoute('b', 'route 2')]), 'Route 3');
  assert.equal(nextRouteName([mkRoute('a', 'Auto left')]), 'Route 1');
});

test('nextDuplicateRouteName picks a free copy name and numbers extra copies', () => {
  assert.equal(nextDuplicateRouteName([mkRoute('a', 'Route 1')], 'Route 1'), 'Route 1 copy');
  assert.equal(
    nextDuplicateRouteName([mkRoute('a', 'Route 1'), mkRoute('b', 'Route 1 copy')], 'Route 1'),
    'Route 1 copy 2',
  );
  assert.equal(
    nextDuplicateRouteName([mkRoute('a', 'Route 1'), mkRoute('b', 'Route 1 copy 2')], 'Route 1'),
    'Route 1 copy',
  );
  assert.equal(
    nextDuplicateRouteName([mkRoute('a', 'Route 1 copy')], 'Route 1 copy'),
    'Route 1 copy 2',
  );
  assert.equal(nextDuplicateRouteName([mkRoute('a', 'Left copy')], 'Left copy'), 'Left copy 2');
  assert.equal(nextDuplicateRouteName([mkRoute('a', 'Route 1')], '  '), 'Route copy');

  const long = 'x'.repeat(ROUTE_NAME_MAX);
  const longCopy = nextDuplicateRouteName([mkRoute('a', long)], long);
  assert.equal(longCopy.length, ROUTE_NAME_MAX);
  assert.match(longCopy, / copy$/);
  assert.equal(nextDuplicateRouteName([mkRoute('a', longCopy)], longCopy).length, ROUTE_NAME_MAX);
  assert.equal(nextDuplicateRouteName([mkRoute('a', longCopy)], longCopy).endsWith(' copy 2'), true);
});

test('loadPathBooksForBackup reads saved routes for current robots and fits each field', () => {
  withMemoryStorage((store) => {
    const v5 = mkRobot('V5 Bot', v5DriveParts());
    const iq = iqRobot();
    const fresh = mkRobot('Fresh Bot', []);
    const book: PathRouteBook = {
      activeId: 'right',
      routes: [
        { id: 'left', name: 'Left auto', plan: planA },
        { id: 'right', name: 'Right auto', plan: planB },
      ],
    };
    store.set(
      'vexlab.paths.v1',
      JSON.stringify({
        [v5.id]: book,
        [iq.id]: {
          start: { x: 120, y: 130, heading: 0 },
          waypoints: [{ id: 'w1', x: 130, y: 120 }],
          finalHeading: 90,
          marks: [{ id: 'o1', kind: 'obstacle', x: 120, y: 120, w: 48, h: 48 }],
        },
        'deleted-robot': book,
      }),
    );

    const books = loadPathBooksForBackup([v5, iq, fresh]);
    assert.deepEqual(Object.keys(books).sort(), [iq.id, v5.id].sort());
    assert.equal(books[v5.id].activeId, 'right');
    assert.deepEqual(
      books[v5.id].routes.map((route) => route.name),
      ['Left auto', 'Right auto'],
    );
    assert.equal(books[v5.id].routes[1].plan.marks[0].kind, 'obstacle');
    assert.deepEqual(books[iq.id].routes[0].plan.start, { x: 60, y: 84, heading: 0 });
    assert.deepEqual(
      books[iq.id].routes[0].plan.marks.map((mark) => [mark.x, mark.y, mark.w, mark.h]),
      [[48, 72, 48, 48]],
    );
  });
});

test('buildRouteFile and parseRouteFile round-trip a route with field marks and fit the field', () => {
  const plan = {
    start: { x: 72, y: 120, heading: 0 },
    waypoints: [{ id: 'wp-1', x: 100, y: 72, speed: 35, reverse: true, rollingTurn: true }],
    finalHeading: 90,
    marks: [
      { id: 'o1', kind: 'obstacle' as const, x: 90, y: 90, w: 24, h: 24 },
      { id: 'g1', kind: 'piece' as const, x: 36, y: 60, w: 12, h: 12 },
    ],
  };
  const text = buildRouteFile('  Left auto  ', plan);
  const raw = JSON.parse(text) as { app: string; kind: string; version: number; field: { width: number }; route: { name: string } };
  assert.equal(raw.app, ROUTE_FILE_APP);
  assert.equal(raw.kind, ROUTE_FILE_KIND);
  assert.equal(raw.version, ROUTE_FILE_VERSION);
  assert.equal(raw.field.width, 144);
  assert.equal(raw.route.name, 'Left auto');

  const res = parseRouteFile(text);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.name, 'Left auto');
  assert.equal(res.adjusted, false);
  assert.deepEqual(res.plan, cleanPathPlan(plan));
  assert.equal(res.plan.waypoints[0].speed, 35);
  assert.equal(res.plan.waypoints[0].reverse, true);
  assert.equal(res.plan.waypoints[0].rollingTurn, true);
  assert.deepEqual(res.plan.marks, plan.marks);

  const iq = parseRouteFile(text, IQ_FIELD);
  assert.equal(iq.ok, true);
  if (!iq.ok) return;
  assert.equal(iq.adjusted, true, 'a V5 route imported on an IQ field reports moved points');
  assert.equal(iq.plan.start.x, 60);
  assert.equal(iq.plan.waypoints[0].x, 60);
  assert.deepEqual(
    iq.plan.marks.map((mark) => [mark.x, mark.y]),
    [[60, 84], [36, 60]],
  );
});

test('parseRouteFile rejects bad files and fills a missing name', () => {
  const good = { app: ROUTE_FILE_APP, kind: ROUTE_FILE_KIND, version: ROUTE_FILE_VERSION, route: { name: 'R', plan: planA } };
  const bad = [
    ['{nope', /not valid JSON/],
    ['null', /not a VEX Lab route file/],
    ['[]', /not a VEX Lab route file/],
    [JSON.stringify({ ...good, kind: 'backup' }), /not a VEX Lab route file/],
    [JSON.stringify({ ...good, version: ROUTE_FILE_VERSION + 1 }), /newer version/],
    [JSON.stringify({ ...good, route: null }), /no route in it/],
    [JSON.stringify({ ...good, route: { name: 'R', plan: null } }), /no route plan/],
    [JSON.stringify({ ...good, route: { name: 'R', plan: [] } }), /no route plan/],
    [JSON.stringify({ ...good, route: { name: 'R', plan: {} } }), /no usable route/],
  ] as const;
  for (const [text, pattern] of bad) {
    const res = parseRouteFile(text);
    assert.equal(res.ok, false, `expected failure for ${text}`);
    if (!res.ok) assert.match(res.error, pattern);
  }
  const unnamed = parseRouteFile(JSON.stringify({ ...good, route: { name: '   ', plan: planA } }));
  assert.equal(unnamed.ok, true);
  if (unnamed.ok) assert.equal(unnamed.name, 'Imported route');
});

test('uniqueRouteName keeps a free name and numbers a duplicate', () => {
  assert.equal(uniqueRouteName('Left auto', ['Right auto']), 'Left auto');
  assert.equal(uniqueRouteName('Left auto', ['left auto']), 'Left auto (2)');
  assert.equal(uniqueRouteName('Left auto', ['Left auto', 'Left auto (2)']), 'Left auto (3)');
  assert.equal(uniqueRouteName('   ', []), 'Imported route');
  const long = 'x'.repeat(ROUTE_NAME_MAX + 10);
  const name = uniqueRouteName(long, [long.slice(0, ROUTE_NAME_MAX)]);
  assert.equal(name.length, ROUTE_NAME_MAX);
  assert.match(name, / \(2\)$/);
});

test('IQ route books use the 6 ft × 8 ft field for defaults and stored points', () => {
  withMemoryStorage((store) => {
    assert.equal(loadPathBookReport('iq-fresh', IQ_FIELD).adjusted, false);
    const fresh = loadPathBook('iq-fresh', IQ_FIELD);
    assert.deepEqual(fresh.routes[0].plan, defaultPathPlan(IQ_FIELD));
    assert.equal(fresh.routes[0].plan.start.x, 36);
    assert.equal(fresh.routes[0].plan.start.y, 76);
    assert.equal(fresh.routes[0].plan.waypoints[0].y, 28);

    store.set(
      'vexlab.paths.v1',
      JSON.stringify({
        'iq-old': {
          start: { x: 120, y: 130, heading: 0 },
          waypoints: [{ id: 'w1', x: 130, y: 120 }],
          finalHeading: 90,
          marks: [{ id: 'o1', kind: 'obstacle', x: 120, y: 120, w: 48, h: 48 }],
        },
      }),
    );
    const oldReport = loadPathBookReport('iq-old', IQ_FIELD);
    assert.equal(oldReport.adjusted, true, 'old V5-sized points in an IQ route are reported');
    assert.equal(oldReport.book.routes[0].plan.start.x, 60);
    const loaded = loadPathBook('iq-old', IQ_FIELD);
    assert.deepEqual(loaded.routes[0].plan.start, { x: 60, y: 84, heading: 0 });
    assert.equal(loaded.routes[0].plan.waypoints[0].x, 60);
    assert.equal(loaded.routes[0].plan.waypoints[0].y, 84);
    assert.deepEqual(
      loaded.routes[0].plan.marks.map((m) => [m.x, m.y, m.w, m.h]),
      [[48, 72, 48, 48]],
    );

    const book: PathRouteBook = {
      activeId: 'r',
      routes: [
        {
          id: 'r',
          name: 'IQ route',
          plan: {
            start: { x: 70, y: 90, heading: 0 },
            waypoints: [{ id: 'w', x: 80, y: 90 }],
            finalHeading: null,
            marks: [],
          },
        },
      ],
    };
    assert.equal(savePathBook('iq-save', book, IQ_FIELD), true);
    const raw = JSON.parse(store.get('vexlab.paths.v1') || '{}');
    assert.equal(raw['iq-save'].routes[0].plan.start.x, 60);
    assert.equal(raw['iq-save'].routes[0].plan.start.y, 84);
    assert.equal(raw['iq-save'].routes[0].plan.waypoints[0].x, 60);
    assert.deepEqual(raw['iq-save'].routes[0].plan.waypoints[0].speed, 50);

    const v5 = loadPathBook('iq-save');
    assert.equal(v5.routes[0].plan.start.x, 60);
    assert.equal(v5.routes[0].plan.start.y, 84);
    assert.equal(loadPathBookReport('iq-save', IQ_FIELD).adjusted, false, 'in-bounds IQ routes need no notice');
  });
});

test('replaceAllPathBooks swaps route books, and path listeners hear local saves but not remote swaps', () => {
  withMemoryStorage((store) => {
    let calls = 0;
    const off = subscribePathChanges(() => {
      calls += 1;
    });
    const bookA: PathRouteBook = {
      activeId: 'a',
      routes: [{ id: 'a', name: 'Left auto', plan: planA }],
    };
    const bookB: PathRouteBook = {
      activeId: 'b',
      routes: [{ id: 'b', name: 'Right auto', plan: planB }],
    };
    assert.equal(savePathBook('robot-a', bookA), true);
    assert.equal(calls, 1);
    assert.equal(replaceAllPathBooks({ 'robot-b': bookB }), true);
    assert.equal(calls, 1, 'a remote swap is not a local change');
    assert.equal(loadPathBook('robot-a').routes[0].name, 'Route 1');
    assert.equal(loadPathBook('robot-b').routes[0].name, 'Right auto');
    deletePathPlan('robot-b');
    assert.equal(calls, 2);
    off();
    assert.equal(savePathBook('robot-c', bookA), true);
    assert.equal(calls, 2, 'unsubscribed listeners are not called');
    setTabWritesAllowed(false);
    assert.equal(replaceAllPathBooks({}), false, 'a read-only tab does not replace routes');
    setTabWritesAllowed(true);
    assert.equal(loadPathBook('robot-c').routes[0].name, 'Left auto');
    assert.ok(store.get('vexlab.paths.v1'));
  });
});
