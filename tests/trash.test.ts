import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMsg } from '../src/clipboard.ts';
import type { SavedProgram } from '../src/types.ts';
import {
  TRASH_KEY,
  TRASH_MAX_PROGRAMS,
  TRASH_MAX_ROBOTS,
  TRASH_RETENTION_MS,
  addProgramTrash,
  addRobotTrash,
  clearTrash,
  loadTrash,
  removeTrashEntry,
  takeProgramFromTrash,
  takeRobotFromTrash,
  trashDaysLeft,
} from '../src/trash.ts';
import type { TrashStorage } from '../src/trash.ts';
import type { PathRouteBook } from '../src/pathStore.ts';
import { mkRobot, v5DriveParts } from './helpers.ts';

const DAY = 24 * 60 * 60 * 1000;
const BASE = 1_700_000_000_000;

function memStorage(): TrashStorage & { map: Map<string, string> } {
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

const program: SavedProgram = {
  id: 'p1',
  name: 'Auto 1',
  code: 'from vex import *\n\nbrain = Brain()\n',
  platform: 'v5',
  request: 'drive forward',
  createdAt: BASE - 5000,
};

const chat: ChatMsg = {
  id: 'm1',
  role: 'user',
  mode: 'code',
  content: 'Make the robot drive forward.',
  ts: BASE - 4000,
};

test('deleted robots go to the trash with a deep copy and can be restored', () => {
  const store = memStorage();
  const robot = mkRobot('Trash Bot', v5DriveParts(), [{ ...program }]);
  const entry = addRobotTrash(robot, [chat], BASE, store);
  assert.equal(entry.kind, 'robot');
  assert.equal(entry.deletedAt, BASE);
  assert.equal(entry.robot.id, robot.id);
  // Changes after Delete must not change the trashed copy.
  robot.name = 'Changed after delete';
  robot.parts[0].label = 'Changed part';
  robot.programs[0].name = 'Changed program';

  const list = loadTrash(BASE + 1000, store);
  assert.equal(list.length, 1);
  assert.equal(list[0].kind, 'robot');
  if (list[0].kind !== 'robot') return;
  assert.equal(list[0].robot.name, 'Trash Bot');
  assert.equal(list[0].robot.parts[0].label, 'Brain');
  assert.equal(list[0].robot.programs[0].name, 'Auto 1');
  assert.deepEqual(list[0].chats, [chat]);

  // Changing the loaded copy must not change the stored copy.
  list[0].robot.parts[0].label = 'Changed loaded part';
  const fresh = loadTrash(BASE + 2000, store);
  assert.equal(fresh[0].kind === 'robot' && fresh[0].robot.parts[0].label, 'Brain');

  const taken = takeRobotFromTrash(entry.id, BASE + 3000, store);
  assert.ok(taken);
  assert.equal(taken!.robot.name, 'Trash Bot');
  assert.equal(taken!.robot.parts.length, robot.parts.length);
  assert.deepEqual(taken!.chats, [chat]);
  // Restore removed the entry from the trash.
  assert.deepEqual(loadTrash(BASE + 4000, store), []);
  assert.equal(takeRobotFromTrash(entry.id, BASE + 4000, store), null);
});

test('robot trash keeps Path planner routes for Restore and cleans bad route data', () => {
  const store = memStorage();
  const robot = mkRobot('Route Bot', v5DriveParts());
  const plan = {
    start: { x: 72, y: 120, heading: 0 },
    waypoints: [{ id: 'wp-1', x: 100, y: 72, speed: 35 }],
    finalHeading: 90,
    marks: [{ id: 'o1', kind: 'obstacle' as const, x: 90, y: 90, w: 24, h: 24 }],
  };
  const book: PathRouteBook = {
    activeId: 'left',
    routes: [
      { id: 'left', name: 'Left auto', plan },
      { id: 'right', name: 'Right auto', plan },
    ],
  };
  const entry = addRobotTrash(robot, [chat], BASE, store, book);
  assert.equal(entry.pathBook?.activeId, 'left');
  assert.deepEqual(entry.pathBook?.routes.map((route) => route.name), ['Left auto', 'Right auto']);

  // Changing the live book after Delete must not change the trashed copy.
  book.routes[0].name = 'Changed route';
  book.routes[0].plan.waypoints[0].x = 999;
  const loaded = loadTrash(BASE + 1000, store);
  assert.equal(loaded[0].kind, 'robot');
  if (loaded[0].kind !== 'robot') return;
  assert.equal(loaded[0].pathBook?.routes[0].name, 'Left auto');
  assert.equal(loaded[0].pathBook?.routes[0].plan.waypoints[0].x, 100);
  assert.equal(loaded[0].pathBook?.routes[0].plan.marks[0].kind, 'obstacle');

  // Restore returns an independent copy of the book; changing it must not change storage.
  loaded[0].pathBook!.routes[0].name = 'Changed loaded route';
  const taken = takeRobotFromTrash(entry.id, BASE + 2000, store);
  assert.ok(taken);
  assert.equal(taken!.pathBook?.activeId, 'left');
  assert.equal(taken!.pathBook?.routes[0].name, 'Left auto');
  taken!.pathBook!.routes[0].name = 'Changed taken route';
  // A second robot with bad route data drops the book but keeps the robot.
  const badStore = memStorage();
  badStore.map.set(
    TRASH_KEY,
    JSON.stringify({
      version: 1,
      entries: [
        {
          kind: 'robot',
          id: 'bad-routes',
          deletedAt: BASE,
          robot: { name: 'Robot with bad routes', parts: [] },
          pathBook: { routes: 'not a list' },
        },
        {
          kind: 'robot',
          id: 'good-routes',
          deletedAt: BASE,
          robot: { name: 'Robot with routes', parts: [] },
          pathBook: { activeId: 'r1', routes: [{ id: 'r1', name: 'Route', plan }] },
        },
      ],
    }),
  );
  const cleaned = loadTrash(BASE + 1000, badStore);
  assert.equal(cleaned.length, 2);
  const badRoutes = cleaned.find((item) => item.id === 'bad-routes');
  const goodRoutes = cleaned.find((item) => item.id === 'good-routes');
  assert.ok(badRoutes && badRoutes.kind === 'robot');
  assert.ok(goodRoutes && goodRoutes.kind === 'robot');
  assert.equal(badRoutes.pathBook, undefined);
  assert.equal(goodRoutes.pathBook?.routes[0].name, 'Route');
});

test('deleted programs go to the trash, show the robot, and can be restored', () => {
  const store = memStorage();
  const entry = addProgramTrash('robot-7', 'Class Bot', program, BASE, store);
  assert.ok(entry);
  assert.equal(entry!.kind, 'program');
  assert.equal(entry!.robotId, 'robot-7');
  assert.equal(entry!.robotName, 'Class Bot');
  assert.equal(entry!.program.id, 'p1');
  assert.equal(entry!.program.name, 'Auto 1');
  assert.equal(entry!.program.code, program.code);

  const list = loadTrash(BASE + 1000, store);
  assert.equal(list.length, 1);
  assert.equal(list[0].kind, 'program');

  const taken = takeProgramFromTrash(entry!.id, BASE + 2000, store);
  assert.ok(taken);
  assert.equal(taken!.program.name, 'Auto 1');
  assert.equal(taken!.program.code, program.code);
  assert.equal(taken!.program.request, 'drive forward');
  assert.deepEqual(loadTrash(BASE + 3000, store), []);

  // A program with no code is not usable and is refused.
  assert.equal(addProgramTrash('robot-7', 'Class Bot', { ...program, id: 'p2', code: '   ' }, BASE, store), null);
  assert.equal(addProgramTrash('', 'Class Bot', program, BASE, store), null);
});

test('trash entries are listed newest first and expire after 7 days', () => {
  const store = memStorage();
  addRobotTrash(mkRobot('Older', []), [], BASE, store);
  addRobotTrash(mkRobot('Newer', []), [], BASE + 1000, store);
  addProgramTrash('r1', 'Robot', program, BASE + 500, store);

  const list = loadTrash(BASE + 2000, store);
  assert.deepEqual(
    list.map((entry) => `${entry.kind}:${entry.deletedAt}`),
    [`robot:${BASE + 1000}`, `program:${BASE + 500}`, `robot:${BASE}`],
  );

  const robotEntry = list[0];
  assert.equal(trashDaysLeft(robotEntry, BASE + 1000), 7);
  assert.equal(trashDaysLeft(robotEntry, BASE + 1000 + 3 * DAY + 1), 4);
  assert.equal(trashDaysLeft(robotEntry, BASE + 1000 + TRASH_RETENTION_MS - 1), 1);
  assert.equal(trashDaysLeft(robotEntry, BASE + 1000 + TRASH_RETENTION_MS), 0);

  // One millisecond before the oldest entry reaches 7 days, all three are still there.
  const before = loadTrash(BASE + TRASH_RETENTION_MS - 1, store);
  assert.equal(before.length, 3);
  // At 7 days the oldest robot expires; the newer entries stay until their own time.
  const after = loadTrash(BASE + TRASH_RETENTION_MS, store);
  assert.deepEqual(
    after.map((entry) => entry.deletedAt),
    [BASE + 1000, BASE + 500],
  );
  // The expired entry was also removed from storage.
  const saved = JSON.parse(store.map.get(TRASH_KEY)!) as { entries: { deletedAt: number }[] };
  assert.deepEqual(
    saved.entries.map((entry) => entry.deletedAt),
    [BASE + 1000, BASE + 500],
  );
  // Later the program expires, and at the end the newest robot expires too.
  assert.deepEqual(
    loadTrash(BASE + TRASH_RETENTION_MS + 500, store).map((entry) => entry.deletedAt),
    [BASE + 1000],
  );
  assert.deepEqual(loadTrash(BASE + 8 * DAY, store), []);
});

test('the trash keeps only the newest robots and programs under the caps', () => {
  const store = memStorage();
  for (let i = 0; i < TRASH_MAX_ROBOTS + 3; i += 1) {
    addRobotTrash(mkRobot(`Robot ${i}`, []), [], BASE + i * 10, store);
  }
  const robots = loadTrash(BASE + 1000, store);
  assert.equal(robots.length, TRASH_MAX_ROBOTS);
  const newestRobot = robots[0];
  const oldestRobot = robots[robots.length - 1];
  assert.equal(newestRobot.kind === 'robot' ? newestRobot.robot.name : '', `Robot ${TRASH_MAX_ROBOTS + 2}`);
  assert.equal(oldestRobot.kind === 'robot' ? oldestRobot.robot.name : '', 'Robot 3');

  const pstore = memStorage();
  for (let i = 0; i < TRASH_MAX_PROGRAMS + 4; i += 1) {
    addProgramTrash('r1', 'Robot', { ...program, id: `p-${i}`, name: `Program ${i}` }, BASE + i * 10, pstore);
  }
  const programs = loadTrash(BASE + 1000, pstore);
  assert.equal(programs.length, TRASH_MAX_PROGRAMS);
  const newestProgram = programs[0];
  const oldestProgram = programs[programs.length - 1];
  assert.equal(newestProgram.kind === 'program' ? newestProgram.program.name : '', `Program ${TRASH_MAX_PROGRAMS + 3}`);
  assert.equal(oldestProgram.kind === 'program' ? oldestProgram.program.name : '', 'Program 4');
});

test('the trash ignores broken data, removes bad entries, and survives blocked storage', () => {
  const store = memStorage();
  store.map.set(TRASH_KEY, '{not json');
  assert.deepEqual(loadTrash(BASE, store), []);

  store.map.set(
    TRASH_KEY,
    JSON.stringify({
      version: 1,
      entries: [
        { kind: 'robot', id: 'bad-robot', deletedAt: BASE, robot: { parts: 'nope' }, chats: [] },
        { kind: 'program', id: 'bad-program', deletedAt: BASE, robotId: 'r1', program: { name: 'No code' } },
        { kind: 'robot', id: '', deletedAt: BASE, robot: { parts: [] } },
        { kind: 'program', id: 'bad-time', deletedAt: 'yesterday', robotId: 'r1', program },
        { kind: 'unknown', id: 'x', deletedAt: BASE },
        { kind: 'robot', id: 'good', deletedAt: BASE, robot: { parts: [] }, chats: 'nope' },
      ],
    }),
  );
  const cleaned = loadTrash(BASE + 1000, store);
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].id, 'good');
  assert.equal(cleaned[0].kind === 'robot' && cleaned[0].chats.length, 0);
  const rewritten = JSON.parse(store.map.get(TRASH_KEY)!) as { entries: { id: string }[] };
  assert.deepEqual(
    rewritten.entries.map((entry) => entry.id),
    ['good'],
  );

  const broken: TrashStorage = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('full');
    },
  };
  assert.deepEqual(loadTrash(BASE, broken), []);
  const entry = addRobotTrash(mkRobot('No Storage', []), [], BASE, broken);
  assert.ok(entry.id);
  assert.equal(takeRobotFromTrash(entry.id, BASE, broken), null);
  assert.equal(removeTrashEntry('missing', BASE, broken), false);
  assert.doesNotThrow(() => clearTrash(broken));
  assert.deepEqual(loadTrash(BASE, null), []);
});

test('removeTrashEntry and clearTrash delete only what was asked', () => {
  const store = memStorage();
  const robotEntry = addRobotTrash(mkRobot('Keep Me', []), [], BASE, store);
  const programEntry = addProgramTrash('r1', 'Robot', program, BASE + 1, store)!;
  assert.equal(removeTrashEntry('missing', BASE + 2, store), false);
  assert.equal(removeTrashEntry(programEntry.id, BASE + 2, store), true);
  assert.deepEqual(
    loadTrash(BASE + 2, store).map((entry) => entry.id),
    [robotEntry.id],
  );
  clearTrash(store);
  assert.deepEqual(loadTrash(BASE + 2, store), []);
  assert.equal(store.map.has(TRASH_KEY), false);

  // A storage without removeItem can still be cleared.
  const noRemove: TrashStorage = {
    getItem: (key) => store.map.get(key) ?? null,
    setItem: (key, value) => {
      store.map.set(key, value);
    },
  };
  addProgramTrash('r1', 'Robot', program, BASE, noRemove);
  clearTrash(noRemove);
  assert.deepEqual(loadTrash(BASE + 1000, noRemove), []);
});
