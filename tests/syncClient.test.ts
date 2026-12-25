import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultPathPlan } from '../src/pathPlan.ts';
import type { PathRouteBook } from '../src/pathStore.ts';
import { createRobot } from '../src/storage.ts';
import {
  buildSyncWorkspace,
  isPristineWorkspace,
  mergeLocalIntoRemote,
  sanitizeSyncedWorkspace,
} from '../src/sync.ts';
import { mkPart, mkRobot, v5Drive } from './helpers.ts';

function defaultBook(): PathRouteBook {
  return { activeId: 'route-1', routes: [{ id: 'route-1', name: 'Route 1', plan: defaultPathPlan() }] };
}

function bookWithExtraWaypoint(): PathRouteBook {
  const book = defaultBook();
  const first = book.routes[0].plan.waypoints[0];
  book.routes[0].plan.waypoints.push({ ...first, id: 'wp-2', x: 20, y: 20 });
  return book;
}

test('a new device with only the starter robot counts as pristine', () => {
  const robot = createRobot('My First Robot');
  assert.equal(isPristineWorkspace({ robots: [robot], currentId: robot.id }), true);
  assert.equal(isPristineWorkspace({ robots: [robot], currentId: robot.id }, { [robot.id]: defaultBook() }), true);
  assert.equal(isPristineWorkspace({ robots: [robot], currentId: robot.id }, { [robot.id]: bookWithExtraWaypoint() }), false);
  assert.equal(isPristineWorkspace({ robots: [mkRobot('V5 Drive', [mkPart('v5-brain')])], currentId: 'robot-V5 Drive' }), false);
});

test('sanitizeSyncedWorkspace rejects bad data and repairs ids and current robot', () => {
  assert.equal(sanitizeSyncedWorkspace(null), null);
  assert.equal(sanitizeSyncedWorkspace({ robots: [] }), null);
  assert.equal(sanitizeSyncedWorkspace({ robots: 'nope' }), null);
  assert.equal(sanitizeSyncedWorkspace({ robots: [{ name: 'No parts' }] }), null);

  const robot = v5Drive();
  const raw = {
    robots: [robot, { ...robot }],
    currentId: 'missing-id',
    paths: { 'missing-id': defaultBook(), [robot.id]: bookWithExtraWaypoint(), other: 'bad' },
  };
  const clean = sanitizeSyncedWorkspace(raw);
  assert.ok(clean);
  assert.equal(clean.robots.length, 2);
  assert.notEqual(clean.robots[0].id, clean.robots[1].id);
  assert.equal(clean.currentId, clean.robots[0].id);
  assert.ok(clean.paths[robot.id]);
  assert.deepEqual(Object.keys(clean.paths), [robot.id]);
});

test('mergeLocalIntoRemote keeps the account robots and adds local-only robots with unique names', () => {
  const accountRobot = v5Drive();
  const localExtra = mkRobot('My Arm Bot', [mkPart('v5-motor', { id: 'arm', x: 2, y: 2, port: '1', label: 'Arm' })]);
  const starter = createRobot('My First Robot');
  const remote = { robots: [accountRobot], currentId: accountRobot.id, paths: {} as Record<string, PathRouteBook> };
  const local = {
    robots: [starter, localExtra, { ...accountRobot, name: 'Old account copy' }],
    currentId: localExtra.id,
    paths: { [localExtra.id]: bookWithExtraWaypoint(), [starter.id]: defaultBook() },
  };

  const merged = mergeLocalIntoRemote(remote, local);
  assert.equal(merged.changed, true);
  assert.deepEqual(
    merged.state.robots.map((robot) => robot.name),
    ['V5 Drive', 'My Arm Bot'],
  );
  assert.equal(merged.state.robots[0].name, 'V5 Drive');
  assert.equal(merged.state.currentId, localExtra.id);
  assert.ok(merged.state.paths[localExtra.id]);
  assert.equal(Object.keys(merged.state.paths).length, 1);
});

test('mergeLocalIntoRemote keeps the account current robot when only the account robots exist locally', () => {
  const accountRobot = v5Drive();
  const remote = { robots: [accountRobot], currentId: accountRobot.id, paths: {} as Record<string, PathRouteBook> };
  const local = { robots: [{ ...accountRobot, name: 'Renamed only locally' }], currentId: 'some-other-id', paths: {} };
  const merged = mergeLocalIntoRemote(remote, local);
  assert.equal(merged.changed, false);
  assert.equal(merged.state.currentId, accountRobot.id);
  assert.equal(merged.state.robots[0].name, 'V5 Drive');
});

test('mergeLocalIntoRemote does not add an untouched starter robot from a new phone', () => {
  const accountRobot = v5Drive();
  const starter = createRobot('My First Robot');
  const remote = { robots: [accountRobot], currentId: accountRobot.id, paths: {} as Record<string, PathRouteBook> };
  const local = { robots: [starter], currentId: starter.id, paths: {} };
  const merged = mergeLocalIntoRemote(remote, local);
  assert.equal(merged.changed, false);
  assert.equal(merged.state.robots.length, 1);
  assert.equal(merged.state.currentId, accountRobot.id);
});

test('buildSyncWorkspace keeps the robots, current robot, and routes', () => {
  const robot = v5Drive();
  const state = { robots: [robot], currentId: robot.id };
  const paths = { [robot.id]: defaultBook() };
  const built = buildSyncWorkspace(state, paths);
  assert.equal(built.robots, state.robots);
  assert.equal(built.currentId, robot.id);
  assert.equal(built.paths, paths);
});

/* ---------- Device sync record and sign-in plan ---------- */

import {
  SYNC_DEVICE_KEY,
  deviceMemoryFor,
  planSignIn,
  readDeviceMemory,
  writeDeviceMemory,
} from '../src/sync.ts';
import type { DeviceSyncMemory, SyncWorkspace } from '../src/sync.ts';
import type { Robot } from '../src/types.ts';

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

const T0 = 1700000000000;

function robot(name: string, parts: number, updatedAt: number): Robot {
  const r = mkRobot(name, Array.from({ length: parts }, (_, i) => mkPart('v5-motor', { id: `${name}-m${i}`, x: 0, y: 0, port: String((i % 20) + 1), label: 'Motor' })));
  return { ...r, updatedAt };
}

function workspaceOf(robots: Robot[], paths: Record<string, PathRouteBook> = {}, currentId?: string): SyncWorkspace {
  return { robots, currentId: currentId ?? robots[0].id, paths };
}

test('device memory records robot updatedAt values and route books, and survives a storage round trip', () => {
  const a = robot('Drive', 2, T0 + 100);
  const book = defaultBook();
  const memory = deviceMemoryFor('Ana', workspaceOf([a], { [a.id]: book }));
  assert.equal(memory.user, 'Ana');
  assert.equal(memory.robots[a.id], T0 + 100);
  assert.equal(memory.paths[a.id], JSON.stringify(book));
  assert.equal(memory.currentId, a.id);

  withMemoryStorage((store) => {
    writeDeviceMemory(memory);
    assert.deepEqual(readDeviceMemory(), memory);
    store.set(SYNC_DEVICE_KEY, '{not json');
    assert.equal(readDeviceMemory(), null);
    store.set(SYNC_DEVICE_KEY, JSON.stringify({ user: '', robots: {}, paths: {} }));
    assert.equal(readDeviceMemory(), null);
    store.delete(SYNC_DEVICE_KEY);
    assert.equal(readDeviceMemory(), null);
  });
});

test('a new device loads the account copy, and a first sign-in adds local-only robots', () => {
  const accountRobot = robot('Drive', 4, T0 + 200);
  const remote = workspaceOf([accountRobot]);
  const starter = createRobot('My First Robot');
  const pristine = planSignIn({
    userName: 'Ana',
    local: workspaceOf([starter]),
    remote,
    pristine: true,
    memory: null,
  });
  assert.equal(pristine.action, 'apply-remote');
  assert.deepEqual(pristine.state.robots.map((r) => r.name), ['Drive']);

  const localExtra = robot('Arm', 1, T0 + 150);
  const local = workspaceOf([localExtra, { ...accountRobot, name: 'Old name', updatedAt: T0 + 50 }], {}, localExtra.id);
  const first = planSignIn({ userName: 'Ana', local, remote, pristine: false, memory: null });
  assert.equal(first.action, 'apply-merged');
  assert.deepEqual(first.state.robots.map((r) => r.name), ['Drive', 'Arm']);
  assert.equal(first.state.robots[0].parts.length, 4, 'the account copy wins for an existing robot on first sign-in');
  assert.equal(first.state.currentId, localExtra.id);
});

test('the same account signing in again keeps local robot edits made while signed out', () => {
  const base = robot('Drive', 4, T0 + 100);
  const remote = workspaceOf([base]);
  const memory: DeviceSyncMemory = { user: 'ana', robots: { [base.id]: T0 + 100 }, paths: {} };
  const localEdited = { ...robot('Drive', 5, T0 + 200) };
  localEdited.id = base.id;
  const plan = planSignIn({
    userName: 'Ana',
    local: workspaceOf([localEdited]),
    remote,
    pristine: false,
    memory,
  });
  assert.equal(plan.action, 'apply-merged');
  assert.equal(plan.state.robots[0].parts.length, 5, 'local edits made while signed out are kept');
  assert.equal(plan.state.robots[0].updatedAt, T0 + 200);
});

test('the same account signing in again loads a newer copy from another device', () => {
  const base = robot('Drive', 4, T0 + 100);
  const remoteRobot = robot('Drive', 6, T0 + 300);
  remoteRobot.id = base.id;
  const localOld = robot('Drive', 4, T0 + 100);
  localOld.id = base.id;
  const memory: DeviceSyncMemory = { user: 'Ana', robots: { [base.id]: T0 + 100 }, paths: {} };

  const localUnchanged = planSignIn({
    userName: 'Ana',
    local: workspaceOf([localOld]),
    remote: workspaceOf([remoteRobot]),
    pristine: false,
    memory,
  });
  assert.equal(localUnchanged.action, 'apply-remote');
  assert.equal(localUnchanged.state.robots[0].parts.length, 6);

  const localEdited = robot('Drive', 5, T0 + 200);
  localEdited.id = base.id;
  const remoteNewer = planSignIn({
    userName: 'Ana',
    local: workspaceOf([localEdited]),
    remote: workspaceOf([remoteRobot]),
    pristine: false,
    memory,
  });
  assert.equal(remoteNewer.action, 'apply-remote', 'the newer updatedAt wins when both sides changed');
  assert.equal(remoteNewer.state.robots[0].parts.length, 6);

  const localNewerRobot = robot('Drive', 7, T0 + 400);
  const remoteOlder = robot('Drive', 6, T0 + 300);
  remoteOlder.id = base.id;
  localNewerRobot.id = base.id;
  const localNewer = planSignIn({
    userName: 'Ana',
    local: workspaceOf([localNewerRobot]),
    remote: workspaceOf([remoteOlder]),
    pristine: false,
    memory,
  });
  assert.equal(localNewer.action, 'apply-merged');
  assert.equal(localNewer.state.robots[0].parts.length, 7);
});

test('the same account keeps local route edits, added robots, and local deletions made while signed out', () => {
  const base = robot('Drive', 4, T0 + 100);
  const gone = robot('Old Bot', 2, T0 + 100);
  const bookBase = defaultBook();
  const bookEdited = bookWithExtraWaypoint();
  const memory: DeviceSyncMemory = {
    user: 'Ana',
    robots: { [base.id]: T0 + 100, [gone.id]: T0 + 100 },
    paths: { [base.id]: JSON.stringify(bookBase) },
  };

  const added = robot('Phone Bot', 1, T0 + 150);
  const local = workspaceOf([base, added], { [base.id]: bookEdited, [added.id]: bookWithExtraWaypoint() }, added.id);
  const remote = workspaceOf([base, gone], { [base.id]: bookBase });
  const plan = planSignIn({ userName: 'Ana', local, remote, pristine: false, memory });
  assert.equal(plan.action, 'apply-merged');
  assert.deepEqual(plan.state.robots.map((r) => r.name).sort(), ['Drive', 'Phone Bot']);
  assert.ok(plan.state.paths[base.id], 'local route edit is kept');
  assert.equal(plan.state.paths[base.id].routes[0].plan.waypoints.length, 2);
  assert.ok(plan.state.paths[added.id], 'route book of the added robot comes along');
  assert.equal(plan.state.currentId, added.id);

  // A robot deleted on this device while signed out is removed from the account copy too.
  const onlyBase = workspaceOf([base], { [base.id]: bookBase });
  const afterDelete = planSignIn({
    userName: 'Ana',
    local: onlyBase,
    remote: workspaceOf([base, gone], { [base.id]: bookBase, [gone.id]: bookBase }),
    pristine: false,
    memory,
  });
  assert.equal(afterDelete.action, 'apply-merged');
  assert.deepEqual(afterDelete.state.robots.map((r) => r.name), ['Drive']);

  // Deleting the only robot leaves a fresh starter robot instead of an empty account.
  const starter = createRobot('My First Robot');
  const deletedAll = planSignIn({
    userName: 'Ana',
    local: workspaceOf([starter], {}, starter.id),
    remote: workspaceOf([base], {}, base.id),
    pristine: false,
    memory: { user: 'Ana', robots: { [base.id]: T0 + 100 }, paths: {} },
  });
  assert.equal(deletedAll.action, 'apply-merged');
  assert.deepEqual(deletedAll.state.robots.map((r) => r.name), ['My First Robot']);
  assert.equal(deletedAll.state.robots[0].parts.length, 0);
});

test('a different account never receives robots left on this device by the previous account', () => {
  const oldRobot = robot('Ana Bot', 3, T0 + 100);
  const memory: DeviceSyncMemory = { user: 'Ana', robots: { [oldRobot.id]: T0 + 100 }, paths: {} };
  const newRobot = robot('Ben Bot', 2, T0 + 100);
  const remote = workspaceOf([newRobot]);

  const switched = planSignIn({
    userName: 'Ben',
    local: workspaceOf([oldRobot]),
    remote,
    pristine: false,
    memory,
  });
  assert.equal(switched.action, 'apply-remote');
  assert.deepEqual(switched.state.robots.map((r) => r.name), ['Ben Bot']);
  assert.match(switched.notice ?? '', /account Ana/);

  const emptyAccount = planSignIn({
    userName: 'Ben',
    local: workspaceOf([oldRobot]),
    remote: null,
    pristine: false,
    memory,
  });
  assert.equal(emptyAccount.action, 'apply-remote');
  assert.deepEqual(emptyAccount.state.robots.map((r) => r.name), ['My First Robot']);
  assert.equal(emptyAccount.state.robots[0].parts.length, 0);
  assert.match(emptyAccount.notice ?? '', /account Ana/);

  // An untouched device (only the starter robot) switches without a warning.
  const starter = createRobot('My First Robot');
  const fresh = planSignIn({
    userName: 'Ben',
    local: workspaceOf([starter]),
    remote,
    pristine: true,
    memory,
  });
  assert.equal(fresh.action, 'apply-remote');
  assert.equal(fresh.notice, undefined);
});

/* ---------- Live merge of pending local edits ---------- */

import { mergeLiveChanges, pushedWorkMark, pushedWorkReplaced } from '../src/sync.ts';

test('live merge keeps edits on different robots from both devices', () => {
  const a = robot('Drive', 4, T0 + 100);
  const b = robot('Arm', 2, T0 + 100);
  const memory: DeviceSyncMemory = { user: 'Ana', robots: { [a.id]: T0 + 100, [b.id]: T0 + 100 }, paths: {} };
  // Local edit while offline: Drive gets a 5th part.
  const localA = robot('Drive', 5, T0 + 200);
  localA.id = a.id;
  // Remote edit from the phone: Arm gets a 3rd part and a route book.
  const remoteB = robot('Arm', 3, T0 + 300);
  remoteB.id = b.id;
  const book = bookWithExtraWaypoint();
  const merged = mergeLiveChanges(workspaceOf([a, remoteB], { [b.id]: book }), workspaceOf([localA, b]), memory);
  assert.equal(merged.changed, true);
  assert.deepEqual(merged.dropped, []);
  assert.equal(merged.state.robots.find((r) => r.id === a.id)?.parts.length, 5, 'local edit is kept');
  assert.equal(merged.state.robots.find((r) => r.id === b.id)?.parts.length, 3, 'remote edit is kept');
  assert.ok(merged.state.paths[b.id], 'remote route is kept');
});

test('live merge picks the newer copy when both devices changed the same robot', () => {
  const base = robot('Drive', 4, T0 + 100);
  const memory: DeviceSyncMemory = { user: 'Ana', robots: { [base.id]: T0 + 100 }, paths: {} };
  const localNew = robot('Drive', 5, T0 + 300);
  localNew.id = base.id;
  const remoteOld = robot('Drive', 6, T0 + 200);
  remoteOld.id = base.id;
  const localWins = mergeLiveChanges(workspaceOf([remoteOld]), workspaceOf([localNew]), memory);
  assert.equal(localWins.changed, true);
  assert.equal(localWins.state.robots[0].parts.length, 5);
  assert.deepEqual(localWins.dropped, []);

  const localOld = robot('Drive', 5, T0 + 200);
  localOld.id = base.id;
  const remoteNew = robot('Drive', 6, T0 + 300);
  remoteNew.id = base.id;
  const remoteWins = mergeLiveChanges(workspaceOf([remoteNew]), workspaceOf([localOld]), memory);
  assert.equal(remoteWins.changed, false);
  assert.equal(remoteWins.state.robots[0].parts.length, 6);
  assert.deepEqual(remoteWins.dropped, ['Drive']);
});

test('live merge works without a device record and adds local-only robots', () => {
  const base = robot('Drive', 4, T0 + 100);
  const localEdited = robot('Drive', 5, T0 + 200);
  localEdited.id = base.id;
  const localExtra = robot('Arm', 1, T0 + 150);
  const merged = mergeLiveChanges(workspaceOf([base]), workspaceOf([localEdited, localExtra]), null);
  assert.equal(merged.changed, true);
  assert.deepEqual(merged.dropped, ['Drive'], 'a replaced local copy is reported even without a device record');
  assert.deepEqual(merged.state.robots.map((r) => r.name), ['Drive', 'Arm']);
  assert.equal(merged.state.robots[0].parts.length, 4, 'the account copy wins for the same robot');
});

test('live merge keeps the newer route book when both devices changed routes', () => {
  const base = robot('Drive', 4, T0 + 100);
  const bookBase = defaultBook();
  const bookLocal = { ...bookWithExtraWaypoint(), updatedAt: T0 + 200 };
  const bookRemote = { ...bookWithExtraWaypoint(), updatedAt: T0 + 300 };
  bookRemote.routes[0].name = 'Phone route';
  const memory: DeviceSyncMemory = {
    user: 'Ana',
    robots: { [base.id]: T0 + 100 },
    paths: { [base.id]: JSON.stringify(bookBase) },
  };

  // The phone saved routes later than the laptop, so the phone route wins and the laptop is told.
  const remoteNewer = mergeLiveChanges(
    workspaceOf([base], { [base.id]: bookRemote }),
    workspaceOf([base], { [base.id]: bookLocal }),
    memory,
  );
  assert.equal(remoteNewer.changed, false);
  assert.deepEqual(remoteNewer.dropped, ['Drive']);
  assert.equal(remoteNewer.state.paths[base.id].routes[0].name, 'Phone route');

  // The laptop saved routes later than the phone, so the laptop route is kept and uploaded.
  const localNewest: PathRouteBook = {
    ...bookRemote,
    updatedAt: T0 + 400,
    routes: bookRemote.routes.map((route) => ({ ...route, name: 'Laptop route' })),
  };
  const localNewer = mergeLiveChanges(
    workspaceOf([base], { [base.id]: bookRemote }),
    workspaceOf([base], { [base.id]: localNewest }),
    memory,
  );
  assert.equal(localNewer.changed, true);
  assert.deepEqual(localNewer.dropped, []);
  assert.equal(localNewer.state.paths[base.id].routes[0].name, 'Laptop route');
});

test('live merge keeps a robot switch made here when the other device did not switch', () => {
  const a = robot('Drive', 4, T0 + 100);
  const b = robot('Arm', 2, T0 + 100);
  const memory: DeviceSyncMemory = {
    user: 'Ana',
    robots: { [a.id]: T0 + 100, [b.id]: T0 + 100 },
    paths: {},
    currentId: a.id,
  };
  // The laptop switched to Arm; the phone only changed Drive.
  const aNew = robot('Drive', 5, T0 + 300);
  aNew.id = a.id;
  const merged = mergeLiveChanges(workspaceOf([aNew, b], {}, a.id), workspaceOf([a, b], {}, b.id), memory);
  assert.equal(merged.changed, true);
  assert.equal(merged.state.currentId, b.id, 'local robot switch is kept');
  assert.equal(merged.state.robots.find((r) => r.id === a.id)?.parts.length, 5, 'remote robot edit is kept');
  assert.deepEqual(merged.dropped, []);
});

test('pushed work marks flag a newer account copy that replaced uploaded parts or programs', () => {
  const base = robot('Drive', 2, T0 + 100);
  const program = {
    id: 'prog-1',
    name: 'Auto',
    code: 'while True:\n    pass',
    platform: 'v5' as const,
    request: '',
    createdAt: T0,
  };
  const uploaded: Robot = { ...base, programs: [program] };
  const mark = pushedWorkMark(uploaded);
  assert.equal(pushedWorkReplaced(mark, uploaded), false);

  // A follow-up edit from another device that still has our work is fine.
  const extended = robot('Drive', 3, T0 + 200);
  extended.id = base.id;
  extended.programs = [program];
  assert.equal(pushedWorkReplaced(mark, extended), false);

  // A newer copy without our extra part or program means our upload was replaced.
  assert.equal(pushedWorkReplaced(mark, robot('Drive', 1, T0 + 300)), true);
  const noProgram = robot('Drive', 2, T0 + 300);
  noProgram.programs = [];
  assert.equal(pushedWorkReplaced(mark, noProgram), true);
});

test('live merge keeps a local deletion unless the account copy of that robot changed', () => {
  const a = robot('Drive', 4, T0 + 100);
  const b = robot('Arm', 2, T0 + 100);
  const memory: DeviceSyncMemory = { user: 'Ana', robots: { [a.id]: T0 + 100, [b.id]: T0 + 100 }, paths: {} };
  const afterDelete = mergeLiveChanges(workspaceOf([a, b]), workspaceOf([a]), memory);
  assert.equal(afterDelete.changed, true);
  assert.deepEqual(afterDelete.state.robots.map((r) => r.name), ['Drive']);

  // The account copy of Arm changed since the last sync, so it stays and the local deletion is dropped.
  const bNew = robot('Arm', 3, T0 + 500);
  bNew.id = b.id;
  const kept = mergeLiveChanges(workspaceOf([a, bNew]), workspaceOf([a]), memory);
  assert.deepEqual(kept.state.robots.map((r) => r.name), ['Drive', 'Arm']);
  assert.deepEqual(kept.dropped, ['Arm']);
});
