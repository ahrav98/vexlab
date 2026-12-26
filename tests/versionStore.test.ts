import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_VERSIONS_PER_ROBOT,
  VERSIONS_KEY,
  addAutoVersion,
  addVersion,
  cleanVersionMap,
  forgetVersions,
  importVersions,
  listVersions,
  loadVersionMap,
  mergeVersionMap,
  removeVersion,
  replaceVersionMap,
  restoreFromVersion,
  subscribeVersionChanges,
  versionSummary,
} from '../src/versionStore.ts';
import type { VersionStorage } from '../src/versionStore.ts';
import { setTabWritesAllowed } from '../src/tabSync.ts';
import { mkPart, mkRobot } from './helpers.ts';

function memoryStorage(initial: Record<string, string> = {}): VersionStorage & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

function sampleRobot() {
  const robot = mkRobot('Photo Bot', [mkPart('v5-motor', { id: 'left', x: 1, y: 4, port: '1', role: 'left', label: 'Left motor' })]);
  robot.layoutApproximate = true;
  robot.hardware = { wheelSize: 100, gearRatio: 2 };
  robot.programs = [
    {
      id: 'p1',
      name: 'Drive',
      code: 'from vex import *\nbrain = Brain()',
      platform: 'v5',
      request: 'drive',
      createdAt: 50,
    },
  ];
  return robot;
}

test('addVersion saves a deep copy, cleans the name, and lists newest first', () => {
  const storage = memoryStorage();
  const robot = sampleRobot();
  robot.id = 'robot-1';
  const manual = addVersion('robot-1', '  Before   arm  ', robot, false, 1000, storage);
  assert.ok(manual);
  assert.equal(manual.name, 'Before arm');
  assert.equal(manual.auto, false);
  assert.equal(manual.robotId, 'robot-1');
  assert.equal(manual.robot.id, 'robot-1');

  // Changes to the live robot after the snapshot must not touch the saved copy.
  robot.parts[0].label = 'Changed motor';
  robot.parts.push(mkPart('wheel', { id: 'w1', x: 3, y: 4 }));
  robot.programs[0].code = 'print("changed")';

  const auto = addAutoVersion(robot, 'Before photo build', 2000, storage);
  assert.ok(auto);
  assert.equal(auto.auto, true);
  assert.equal(auto.name, 'Before photo build');

  const list = listVersions('robot-1', storage);
  assert.deepEqual(
    list.map((v) => [v.id, v.name, v.auto, v.createdAt]),
    [
      [auto!.id, 'Before photo build', true, 2000],
      [manual!.id, 'Before arm', false, 1000],
    ],
  );
  assert.equal(list[1].robot.parts.length, 1);
  assert.equal(list[1].robot.parts[0].label, 'Left motor');
  assert.equal(list[1].robot.programs[0].code, 'from vex import *\nbrain = Brain()');
  assert.equal(list[1].robot.layoutApproximate, true);
  assert.equal(list[1].robot.hardware?.wheelSize, 100);
  // Lists returned to the caller are copies too.
  list[1].robot.parts[0].label = 'Mutated copy';
  assert.equal(listVersions('robot-1', storage)[1].robot.parts[0].label, 'Left motor');
});

test('version names fall back and are limited to 60 characters', () => {
  const storage = memoryStorage();
  const robot = mkRobot('Bot', []);
  const manual = addVersion(robot.id, '   ', robot, false, 10, storage);
  assert.ok(manual);
  assert.equal(manual.name, 'Restore point');
  const auto = addAutoVersion(robot, '   ', 20, storage);
  assert.ok(auto);
  assert.equal(auto.name, 'Auto restore point');
  const long = addVersion(robot.id, 'x'.repeat(100), robot, false, 30, storage);
  assert.ok(long);
  assert.equal(long.name.length, 60);
  assert.deepEqual(JSON.parse(storage.data.get(VERSIONS_KEY)!)[robot.id].length, 3);
});

test('each robot keeps at most 20 restore points and drops the oldest', () => {
  const storage = memoryStorage();
  const robot = mkRobot('Busy Bot', []);
  for (let i = 0; i < MAX_VERSIONS_PER_ROBOT + 5; i += 1) {
    assert.ok(addVersion(robot.id, `Point ${i}`, robot, false, 100 + i, storage));
  }
  const list = listVersions(robot.id, storage);
  assert.equal(list.length, MAX_VERSIONS_PER_ROBOT);
  assert.equal(list[0].name, `Point ${MAX_VERSIONS_PER_ROBOT + 4}`);
  assert.equal(list[list.length - 1].name, 'Point 5');
  // Another robot's list stays separate.
  const other = mkRobot('Other Bot', []);
  assert.ok(addVersion(other.id, 'Other point', other, false, 1, storage));
  assert.equal(listVersions(robot.id, storage).length, MAX_VERSIONS_PER_ROBOT);
  assert.equal(listVersions(other.id, storage).length, 1);
});

test('automatic restore points never push out named restore points', () => {
  const storage = memoryStorage();
  const robot = mkRobot('Named Bot', []);

  // A full list of named points keeps every name and skips a new auto point.
  for (let i = 0; i < MAX_VERSIONS_PER_ROBOT; i += 1) {
    assert.ok(addVersion(robot.id, `Named ${i}`, robot, false, 100 + i, storage));
  }
  assert.equal(addAutoVersion(robot, 'Before risky action', 500, storage), null);
  assert.deepEqual(
    listVersions(robot.id, storage).map((v) => v.name),
    Array.from({ length: MAX_VERSIONS_PER_ROBOT }, (_, i) => `Named ${MAX_VERSIONS_PER_ROBOT - 1 - i}`),
  );

  // With one auto point in the list, a new auto point replaces the oldest auto, not a named point.
  const mixed = memoryStorage();
  const other = mkRobot('Mixed Bot', []);
  for (let i = 0; i < MAX_VERSIONS_PER_ROBOT - 1; i += 1) {
    assert.ok(addVersion(other.id, `Keep ${i}`, other, false, 100 + i, mixed));
  }
  const firstAuto = addAutoVersion(other, 'Old auto', 300, mixed);
  assert.ok(firstAuto);
  const secondAuto = addAutoVersion(other, 'New auto', 400, mixed);
  assert.ok(secondAuto);
  let list = listVersions(other.id, mixed);
  assert.equal(list.length, MAX_VERSIONS_PER_ROBOT);
  assert.equal(list.some((v) => v.id === firstAuto!.id), false, 'the oldest auto point is dropped');
  assert.equal(list.filter((v) => !v.auto).length, MAX_VERSIONS_PER_ROBOT - 1, 'all named points stay');

  // A new named point drops the oldest auto point first and keeps the other named points.
  const manual = addVersion(other.id, 'Named again', other, false, 500, mixed);
  assert.ok(manual);
  list = listVersions(other.id, mixed);
  assert.equal(list.length, MAX_VERSIONS_PER_ROBOT);
  assert.equal(list.some((v) => v.id === secondAuto!.id), false);
  assert.equal(list.filter((v) => !v.auto).length, MAX_VERSIONS_PER_ROBOT);
  assert.ok(list.some((v) => v.id === manual!.id));
});

test('restoreFromVersion keeps the current id and gives back a full, independent copy', () => {
  const storage = memoryStorage();
  const current = sampleRobot();
  current.id = 'live-id';
  current.createdAt = 1;
  const version = addVersion('live-id', 'Good build', current, false, 5000, storage)!;
  const edited = { ...current, name: 'Edited name', parts: [], programs: [] };

  const restored = restoreFromVersion(edited, version, 9000);
  assert.equal(restored.id, 'live-id');
  assert.equal(restored.createdAt, 1);
  assert.equal(restored.updatedAt, 9000);
  assert.equal(restored.name, 'Photo Bot');
  assert.equal(restored.parts.length, 1);
  assert.equal(restored.parts[0].label, 'Left motor');
  assert.equal(restored.programs.length, 1);
  assert.equal(restored.programs[0].name, 'Drive');
  assert.equal(restored.layoutApproximate, true);
  assert.equal(restored.hardware?.gearRatio, 2);

  // Restoring must not change the saved version or share arrays with it.
  restored.parts[0].label = 'Changed';
  restored.programs[0].name = 'Changed program';
  restored.hardware!.gearRatio = 99;
  const again = listVersions('live-id', storage)[0];
  assert.equal(again.robot.parts[0].label, 'Left motor');
  assert.equal(again.robot.programs[0].name, 'Drive');
  assert.equal(again.robot.hardware?.gearRatio, 2);
});

test('removeVersion, forgetVersions, and versionSummary work as expected', () => {
  const storage = memoryStorage();
  const robot = sampleRobot();
  const a = addVersion('robot-1', 'A', robot, false, 100, storage)!;
  const b = addVersion('robot-1', 'B', robot, false, 200, storage)!;
  assert.equal(removeVersion('robot-1', 'missing', storage), false);
  assert.equal(removeVersion('robot-1', a.id, storage), true);
  assert.deepEqual(listVersions('robot-1', storage).map((v) => v.id), [b.id]);
  assert.equal(removeVersion('robot-1', b.id, storage), true);
  assert.deepEqual(listVersions('robot-1', storage), []);
  assert.equal(removeVersion('robot-1', b.id, storage), false);

  addVersion('robot-1', 'Again', robot, false, 300, storage);
  forgetVersions('robot-1', storage);
  assert.equal(listVersions('robot-1', storage).length, 0);
  assert.equal(storage.data.get(VERSIONS_KEY), '{}');

  const summary = versionSummary(robot);
  assert.equal(summary.parts, 1);
  assert.equal(summary.motors, 1);
  assert.equal(summary.sensors, 0);
  assert.equal(summary.programs, 1);
});

test('the version store is safe with bad JSON, blocked storage, or missing storage', () => {
  const bad = memoryStorage({ [VERSIONS_KEY]: '{not json' });
  assert.deepEqual(listVersions('robot-1', bad), []);
  assert.ok(addVersion('robot-1', 'Fresh', mkRobot('Bot', []), false, 1, bad));
  assert.equal(listVersions('robot-1', bad).length, 1);

  const junk = memoryStorage({
    [VERSIONS_KEY]: JSON.stringify({
      'robot-1': [
        null,
        { id: 'x', robotId: 'robot-1', name: 'No robot', auto: false, createdAt: 1 },
        { id: 'y', robotId: 'other-robot', name: 'Wrong owner', auto: false, createdAt: 1, robot: mkRobot('Bot', []) },
        { id: 'z', robotId: 'robot-1', name: 'Good', auto: false, createdAt: 2, robot: mkRobot('Bot', []) },
      ],
      'robot-2': 'not a list',
    }),
  });
  assert.deepEqual(listVersions('robot-1', junk).map((v) => v.id), ['z']);

  const throwing: VersionStorage = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('full');
    },
  };
  assert.deepEqual(listVersions('robot-1', throwing), []);
  assert.equal(addVersion('robot-1', 'Nope', mkRobot('Bot', []), false, 1, throwing), null);
  assert.equal(removeVersion('robot-1', 'any', throwing), false);
  assert.doesNotThrow(() => forgetVersions('robot-1', throwing));

  assert.deepEqual(listVersions('robot-1', null), []);
  assert.equal(addVersion('robot-1', 'Nope', mkRobot('Bot', []), false, 1, null), null);
  assert.equal(addAutoVersion(mkRobot('Bot', []), 'Auto', 1, null), null);
  assert.equal(removeVersion('robot-1', 'any', null), false);
});

test('cleanVersionMap drops unknown robots and bad points, and loadVersionMap reads by robot id', () => {
  const storage = memoryStorage();
  const robot = mkRobot('Photo Bot', []);
  const other = mkRobot('Other Bot', []);
  assert.ok(addVersion(robot.id, 'One', robot, false, 100, storage));
  assert.ok(addVersion(robot.id, 'Two', robot, false, 300, storage));
  assert.ok(addVersion(other.id, 'Other', other, false, 200, storage));

  const loaded = loadVersionMap([robot.id, 'missing'], storage);
  assert.deepEqual(Object.keys(loaded), [robot.id]);
  assert.deepEqual(loaded[robot.id].map((v) => v.name), ['Two', 'One']);
  // Mutating the loaded copy must not change the store.
  loaded[robot.id][0].name = 'Changed';
  assert.equal(listVersions(robot.id, storage)[0].name, 'Two');

  const kept = listVersions(robot.id, storage)[1];
  const clean = cleanVersionMap(
    {
      [robot.id]: [null, { id: 'bad', robotId: robot.id, name: 'No robot', auto: false, createdAt: 1 }, kept, { ...kept }],
      'unknown-robot': [kept],
      [other.id]: 'nope',
    },
    [robot],
  );
  assert.deepEqual(Object.keys(clean), [robot.id]);
  assert.deepEqual(clean[robot.id].map((v) => v.id), [kept.id]);
  assert.deepEqual(cleanVersionMap('nope', [robot]), {});

  // Restore points can come from a backup file or the account, so their robot snapshots get cleaned too.
  const dirty = cleanVersionMap(
    {
      [robot.id]: [
        {
          id: 'dirty',
          robotId: robot.id,
          name: 'Dirty point',
          auto: false,
          createdAt: 5,
          robot: {
            id: 'wrong-id',
            name: 'Old bot',
            parts: [
              { partId: 'not-a-part', x: 0, y: 0 },
              { partId: 'v5-motor', x: 999, y: 999, port: '99' },
            ],
          },
        },
      ],
    },
    [robot],
  );
  const dirtyRobot = dirty[robot.id][0].robot;
  assert.equal(dirtyRobot.id, robot.id);
  assert.deepEqual(dirtyRobot.parts.map((p) => p.partId), ['v5-motor']);
  assert.equal(dirtyRobot.parts[0].port, '');
  assert.ok(dirtyRobot.parts[0].x >= 0 && dirtyRobot.parts[0].x < 16);

  // A list with more than the cap keeps the newest points, even when it is in old-first order.
  const many = Array.from({ length: MAX_VERSIONS_PER_ROBOT + 5 }, (_, i) => ({
    id: `m-${i}`,
    robotId: robot.id,
    name: `M${i}`,
    auto: false,
    createdAt: 10 + i,
    robot: mkRobot('Bot', []),
  }));
  const capped = cleanVersionMap({ [robot.id]: many }, [robot])[robot.id];
  assert.equal(capped.length, MAX_VERSIONS_PER_ROBOT);
  assert.equal(capped[0].name, `M${MAX_VERSIONS_PER_ROBOT + 4}`);
  assert.equal(capped[capped.length - 1].name, 'M5');
});

test('replaceVersionMap and mergeVersionMap sync copies and keep points by id', () => {
  const local = memoryStorage();
  const account = memoryStorage();
  const robot = mkRobot('Photo Bot', []);
  const localPoint = addVersion(robot.id, 'Local point', robot, false, 100, local)!;
  const accountPoint = addVersion(robot.id, 'Account point', robot, false, 200, account)!;
  const shared = { ...accountPoint, id: 'shared', createdAt: 150 };

  assert.equal(replaceVersionMap({ [robot.id]: [shared, { ...shared }] }, account), true);
  assert.deepEqual(listVersions(robot.id, account).map((v) => v.id), ['shared']);

  const merged = mergeVersionMap({ [robot.id]: [accountPoint, shared] }, local);
  assert.deepEqual(merged[robot.id].map((v) => v.id), [accountPoint.id, 'shared', localPoint.id]);
  assert.deepEqual(listVersions(robot.id, local).map((v) => v.id), [accountPoint.id, 'shared', localPoint.id]);
});

test('importVersions adds backup points under a new robot id and keeps the newest under the cap', () => {
  const storage = memoryStorage();
  const robot = mkRobot('Photo Bot', []);
  const points = Array.from({ length: MAX_VERSIONS_PER_ROBOT + 2 }, (_, i) => ({
    id: `p-${i}`,
    robotId: robot.id,
    name: `Point ${i}`,
    auto: false,
    createdAt: 100 + i,
    robot: { ...robot, parts: [] },
  }));
  assert.equal(importVersions('new-robot', points, storage), points.length);
  const list = listVersions('new-robot', storage);
  assert.equal(list.length, MAX_VERSIONS_PER_ROBOT);
  assert.equal(list[0].name, `Point ${MAX_VERSIONS_PER_ROBOT + 1}`);
  assert.equal(list[0].robotId, 'new-robot');
  assert.equal(list[0].robot.id, 'new-robot');
  assert.equal(list[list.length - 1].name, 'Point 2');
  assert.equal(importVersions('new-robot', [], storage), 0);

  // A read-only tab must not save restore points.
  const savedBefore = listVersions('new-robot', storage).length;
  setTabWritesAllowed(false);
  try {
    assert.equal(importVersions('new-robot', points.slice(0, 2), storage), 0);
  } finally {
    setTabWritesAllowed(true);
  }
  assert.equal(listVersions('new-robot', storage).length, savedBefore);
});

test('subscribeVersionChanges hears local changes and stops after unsubscribe', () => {
  const storage = memoryStorage();
  const robot = mkRobot('Photo Bot', []);
  let calls = 0;
  const stop = subscribeVersionChanges(() => {
    calls += 1;
  });
  const first = addVersion(robot.id, 'One', robot, false, 1, storage)!;
  assert.equal(calls, 1);
  removeVersion(robot.id, first.id, storage);
  assert.equal(calls, 2);
  replaceVersionMap({ [robot.id]: [first] }, storage);
  assert.equal(calls, 3);
  forgetVersions(robot.id, storage);
  assert.equal(calls, 4);
  // Failed saves and missing points stay quiet.
  removeVersion(robot.id, 'missing', storage);
  assert.equal(calls, 4);
  stop();
  addVersion(robot.id, 'Two', robot, false, 2, storage);
  assert.equal(calls, 4);
});
