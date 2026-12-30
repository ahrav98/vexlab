import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BACKUP_VERSION,
  LAST_BACKUP_KEY,
  ROBOT_FILE_MAX_BYTES,
  ROBOT_FILE_VERSION,
  buildBackup,
  buildRobotFile,
  SHARE_TOKEN_MAX,
  buildShareLink,
  canSharePrograms,
  encodeShareRobot,
  loadLastBackupAt,
  parseBackup,
  parseRobotFile,
  parseShareHash,
  prepareBackupRestore,
  recordBackupSaved,
  safeFilename,
} from '../src/backup.ts';
import { cleanChatList, cleanChatMsg } from '../src/clipboard.ts';
import type { ChatMsg } from '../src/clipboard.ts';
import { COLS, ROWS, dims, getPart } from '../src/parts.ts';
import { cleanPathPlan, defaultPathPlan } from '../src/pathPlan.ts';
import { buildRouteFile, loadPathBook, savePathBook } from '../src/pathStore.ts';
import { loadTrash } from '../src/trash.ts';
import type { PathRouteBook } from '../src/pathStore.ts';
import { cloneRobot, createRobot, normalizeRobot, uniqueRobotName } from '../src/storage.ts';
import type { AppState } from '../src/storage.ts';
import { addVersion, listVersions, loadVersionMap } from '../src/versionStore.ts';
import { useRobotCommands } from '../src/useRobotCommands.ts';
import type { UseBuilderResult } from '../src/builder/types.ts';
import type { Robot, SavedProgram } from '../src/types.ts';
import { iqRobot, iqRobotParts, mkRobot, v5ArmRobot, v5BumperRobot, v5DriveParts } from './helpers.ts';

const program: SavedProgram = {
  id: 'p1',
  name: 'Auto 1',
  code: 'from vex import *\n\nbrain = Brain()\n',
  platform: 'v5',
  request: 'drive forward',
  createdAt: 1700000000000,
};

function noOverlaps(robot: Robot): boolean {
  const rects = robot.parts.map((p) => {
    const part = getPart(p.partId)!;
    return { x: p.x, y: p.y, ...dims(part, p.rotation) };
  });
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i];
      const b = rects[j];
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) return false;
    }
  }
  return true;
}

test('buildBackup and parseBackup round-trip robots, programs, and chats', () => {
  const robot = mkRobot('Backup Bot', v5DriveParts(), [program]);
  const chats: Record<string, ChatMsg[]> = {
    [robot.id]: [
      { id: 'm1', role: 'user', mode: 'code', content: 'Make it drive', ts: 1 },
      {
        id: 'm2',
        role: 'assistant',
        mode: 'code',
        content: 'Here you go',
        ts: 2,
        provider: 'groq',
        sources: [{ title: 'VEX', url: 'https://www.vexrobotics.com/' }],
      },
    ],
  };
  const state = { robots: [robot], currentId: robot.id };
  const text = buildBackup(state, chats);
  const parsed = JSON.parse(text) as { app: string; version: number; exportedAt: string };
  assert.equal(parsed.app, 'VEX Lab');
  assert.equal(parsed.version, BACKUP_VERSION);
  assert.ok(!Number.isNaN(Date.parse(parsed.exportedAt)));

  const res = parseBackup(text);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.robots.length, 1);
  assert.equal(res.robots[0].name, 'Backup Bot');
  assert.equal(res.robots[0].id, robot.id);
  assert.equal(res.robots[0].parts.length, robot.parts.length);
  assert.deepEqual(res.robots[0].programs, [program]);
  assert.equal(res.chats[robot.id].length, 2);
  assert.equal(res.chats[robot.id][1].provider, 'groq');
  assert.deepEqual(res.chats[robot.id][1].sources, [{ title: 'VEX', url: 'https://www.vexrobotics.com/' }]);
});

test('the last backup file time is saved on this device and bad values are ignored', () => {
  const store = new Map<string, string>();
  const fakeStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };

  assert.equal(loadLastBackupAt(fakeStorage), null);
  const saved = recordBackupSaved(1_767_000_000_000, fakeStorage);
  assert.equal(saved, 1_767_000_000_000);
  assert.equal(store.get(LAST_BACKUP_KEY), '1767000000000');
  assert.equal(loadLastBackupAt(fakeStorage), 1_767_000_000_000);

  // Bad values never break the page.
  for (const bad of ['', 'abc', '0', '-5', 'NaN', 'Infinity', '{}']) {
    store.set(LAST_BACKUP_KEY, bad);
    assert.equal(loadLastBackupAt(fakeStorage), null, `value: ${bad}`);
  }

  // Full or blocked storage still returns the time so the page can show it for this session.
  const blocked = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
  };
  assert.equal(loadLastBackupAt(blocked), null);
  assert.equal(recordBackupSaved(1234, blocked), 1234);

  // The app reads and writes the browser store when no storage is passed.
  const g = globalThis as unknown as { localStorage?: unknown };
  const hadStorage = Object.prototype.hasOwnProperty.call(g, 'localStorage');
  const originalStorage = g.localStorage;
  g.localStorage = fakeStorage;
  try {
    store.clear();
    recordBackupSaved(5000);
    assert.equal(loadLastBackupAt(), 5000);
  } finally {
    if (hadStorage) g.localStorage = originalStorage;
    else delete g.localStorage;
  }

  // A bad clock value falls back to the current time.
  assert.ok(recordBackupSaved(Number.NaN, fakeStorage) > 0);
});

test('buildBackup and parseBackup round-trip saved routes and field marks', () => {
  const robot = mkRobot('Route Bot', v5DriveParts());
  const markedPlan = {
    start: { x: 72, y: 120, heading: 0 },
    waypoints: [{ id: 'wp-1', x: 100, y: 72, speed: 30, reverse: true, rollingTurn: true }],
    finalHeading: 90,
    marks: [
      { id: 'o1', kind: 'obstacle' as const, x: 90, y: 90, w: 24, h: 24 },
      { id: 'g1', kind: 'piece' as const, x: 36, y: 60, w: 12, h: 12 },
    ],
  };
  const book: PathRouteBook = {
    activeId: 'right',
    routes: [
      { id: 'left', name: 'Left auto', plan: markedPlan },
      { id: 'right', name: 'Right auto', plan: defaultPathPlan() },
    ],
  };
  const text = buildBackup({ robots: [robot], currentId: robot.id }, {}, { [robot.id]: book });
  const raw = JSON.parse(text) as { paths?: Record<string, unknown> };
  assert.ok(raw.paths && raw.paths[robot.id]);

  const res = parseBackup(text);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  const saved = res.paths[robot.id];
  assert.equal(saved.activeId, 'right');
  assert.deepEqual(
    saved.routes.map((route) => route.name),
    ['Left auto', 'Right auto'],
  );
  assert.deepEqual(saved.routes[0].plan, cleanPathPlan(markedPlan));
  assert.deepEqual(saved.routes[0].plan.marks, markedPlan.marks);
  assert.equal(saved.routes[0].plan.waypoints[0].speed, 30);
  assert.equal(saved.routes[0].plan.waypoints[0].reverse, true);
  assert.equal(saved.routes[0].plan.waypoints[0].rollingTurn, true);

  const pending = prepareBackupRestore(res);
  assert.equal(pending.length, 1);
  assert.notEqual(pending[0].id, robot.id);
  assert.deepEqual(pending[0].pathBook, saved);
});

test('parseBackup cleans saved routes, fits each robot field, and drops unknown robot routes', () => {
  const plan = {
    start: { x: 72, y: 120, heading: 0 },
    waypoints: [{ id: 'wp-1', x: 100, y: 72 }],
    finalHeading: null,
    marks: [],
  };
  const text = JSON.stringify({
    robots: [
      { id: 'v5', name: 'V5', parts: [] },
      { id: 'iq1', name: 'IQ', parts: iqRobotParts() },
    ],
    paths: {
      v5: {
        activeId: 'gone',
        routes: [
          { id: 'a', name: '  Left  ', plan },
          { id: 'a', name: '', plan: plan },
          'junk',
        ],
      },
      iq1: {
        start: { x: 120, y: 130, heading: 0 },
        waypoints: [{ id: 'w1', x: 130, y: 120 }],
        finalHeading: 90,
        marks: [{ id: 'o1', kind: 'obstacle', x: 120, y: 120, w: 48, h: 48 }],
      },
      missing: { routes: [{ id: 'x', name: 'X', plan }] },
      empty: { routes: [] },
      badRoutes: { routes: [null, 'junk', { id: 'x', name: 'X', plan: {} }] },
      junk: 'nope',
    },
  });
  const res = parseBackup(text);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.deepEqual(Object.keys(res.paths).sort(), ['iq1', 'v5']);
  assert.equal(res.paths.v5.activeId, 'a');
  assert.deepEqual(
    res.paths.v5.routes.map((route) => route.name),
    ['Left', 'Route 2'],
  );
  assert.equal(new Set(res.paths.v5.routes.map((route) => route.id)).size, 2);
  assert.deepEqual(res.paths.iq1.routes[0].plan.start, { x: 60, y: 84, heading: 0 });
  assert.deepEqual(
    res.paths.iq1.routes[0].plan.marks.map((mark) => [mark.x, mark.y, mark.w, mark.h]),
    [[48, 72, 48, 48]],
  );
});

test('restoreBackup saves Path planner routes for an added robot under its new id', async () => {
  const original = mkRobot('My First Robot', [], []);
  const backupRobot = mkRobot('Route Bot', v5DriveParts(), []);
  const markedPlan = {
    start: { x: 72, y: 120, heading: 0 },
    waypoints: [{ id: 'wp-1', x: 100, y: 72, speed: 35, reverse: true, rollingTurn: false }],
    finalHeading: null,
    marks: [{ id: 'o1', kind: 'obstacle' as const, x: 90, y: 90, w: 24, h: 24 }],
  };
  const book: PathRouteBook = {
    activeId: 'r1',
    routes: [{ id: 'r1', name: 'Left auto', plan: markedPlan }],
  };
  const store = new Map<string, string>();
  const g = globalThis as unknown as { localStorage?: unknown; window?: unknown };
  const hadStorage = Object.prototype.hasOwnProperty.call(g, 'localStorage');
  const originalStorage = g.localStorage;
  const hadWindow = Object.prototype.hasOwnProperty.call(g, 'window');
  const originalWindow = g.window;
  g.localStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  g.window = { scrollTo: () => {} };

  assert.ok(addVersion(backupRobot.id, 'Before route change', backupRobot, false, 500));
  const backupText = buildBackup(
    { robots: [backupRobot], currentId: backupRobot.id },
    {},
    { [backupRobot.id]: book },
    loadVersionMap([backupRobot.id]),
  );
  const file = { size: backupText.length, text: async () => backupText } as unknown as File;

  let state: AppState = { robots: [original], currentId: original.id };
  const toasts: string[] = [];
  const setState: Dispatch<SetStateAction<AppState>> = (action) => {
    state = typeof action === 'function' ? (action as (prev: AppState) => AppState)(state) : action;
  };
  let rendered: ReturnType<typeof useRobotCommands> | undefined;
  function Harness() {
    rendered = useRobotCommands({
      state,
      setState,
      robotRef: { current: original },
      changeCurrent: () => {},
      forgetHistory: () => {},
      builder: { selectPart: () => {}, closeDryRun: () => {}, setView: () => {} } as unknown as UseBuilderResult,
      setView: () => {},
      shareUrl: null,
      setShareUrl: () => {},
      chats: {},
      setChats: () => {},
      showToast: (text) => toasts.push(text),
    });
    return null;
  }
  try {
    renderToStaticMarkup(createElement(Harness));
    const commands = rendered;
    assert.ok(commands);
    await commands.restoreBackup(file);

    const restored = state.robots.find((robot) => robot.name === 'Route Bot');
    assert.ok(restored);
    assert.notEqual(restored!.id, backupRobot.id);
    const loaded = loadPathBook(restored!.id);
    assert.equal(loaded.activeId, 'r1');
    assert.equal(loaded.routes[0].name, 'Left auto');
    assert.deepEqual(loaded.routes[0].plan, cleanPathPlan(markedPlan));
    assert.deepEqual(loaded.routes[0].plan.marks, markedPlan.marks);
    const restoredPoints = listVersions(restored!.id);
    assert.equal(restoredPoints.length, 1);
    assert.equal(restoredPoints[0].name, 'Before route change');
    assert.equal(restoredPoints[0].robot.id, restored!.id);
    assert.deepEqual(toasts, ['Added 1 robot from the file.']);

    // A full storage space still adds the robot, but warns that routes and restore points were not saved.
    g.localStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    await commands.restoreBackup(file);
    assert.equal(state.robots.length, 3);
    assert.match(toasts[1], /^Added 1 robot from the file\. Some routes could not be saved/);
  } finally {
    if (hadStorage) g.localStorage = originalStorage;
    else delete g.localStorage;
    if (hadWindow) g.window = originalWindow;
    else delete g.window;
  }
});

test('backups include restore points, and older backups without them still load', () => {
  const robot = mkRobot('Versioned Bot', v5DriveParts(), []);
  const store = new Map<string, string>();
  const fakeStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
  assert.ok(addVersion(robot.id, 'Before arm', robot, true, 1000, fakeStorage));
  const extra = mkRobot('Not in backup', []);
  addVersion(extra.id, 'Hidden', extra, false, 1200, fakeStorage);

  const text = buildBackup({ robots: [robot], currentId: robot.id }, {}, {}, loadVersionMap([robot.id, extra.id], fakeStorage));
  const parsed = parseBackup(text);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(BACKUP_VERSION, 2);
  assert.deepEqual(parsed.versions[robot.id]?.map((v) => [v.name, v.auto, v.createdAt]), [['Before arm', true, 1000]]);
  assert.equal(parsed.versions[extra.id], undefined);
  const pending = prepareBackupRestore(parsed);
  assert.equal(pending.length, 1);
  assert.deepEqual(pending[0].versions?.map((v) => v.name), ['Before arm']);

  // A version 1 backup has no restore points, and bad restore points are dropped.
  const old = parseBackup(JSON.stringify({ app: 'VEX Lab', version: 1, robots: [robot], chats: {} }));
  assert.equal(old.ok, true);
  if (old.ok) assert.deepEqual(old.versions, {});
  const junk = parseBackup(
    JSON.stringify({
      app: 'VEX Lab',
      version: 2,
      robots: [robot],
      chats: {},
      versions: { [robot.id]: [{ id: 'bad' }], nope: [] },
    }),
  );
  assert.equal(junk.ok, true);
  if (junk.ok) assert.deepEqual(junk.versions, {});
});

test('parseBackup rejects files that are not VEX Lab backups', () => {
  const bad = [
    ['', /not valid JSON/],
    ['{nope', /not valid JSON/],
    ['null', /not a VEX Lab backup/],
    ['[]', /not a VEX Lab backup/],
    ['{"robots":"x"}', /no robot list/],
    ['{"robots":[]}', /no usable robots/],
    ['{"robots":[{"name":"No parts"}]}', /no usable robots/],
    ['{"version":99,"robots":[{"name":"X","parts":[]}]}', /newer version/],
  ] as const;
  for (const [text, pattern] of bad) {
    const res = parseBackup(text);
    assert.equal(res.ok, false, `expected failure for ${text}`);
    if (!res.ok) assert.match(res.error, pattern);
  }
});

test('parseBackup accepts a minimal robot list and cleans bad chat items', () => {
  const text = JSON.stringify({
    robots: [{ name: 'Fresh Robot', parts: [] }],
    chats: {
      r1: [
        { id: 'ok', role: 'user', mode: 'vex', content: 'Hello', ts: 1 },
        { id: 'bad-role', role: 'system', mode: 'vex', content: 'No', ts: 2 },
        'junk',
      ],
      r2: 'not a list',
      '': [{ id: 'x', role: 'user', mode: 'vex', content: 'x', ts: 1 }],
    },
  });
  const res = parseBackup(text);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.robots.length, 1);
  assert.equal(res.robots[0].name, 'Fresh Robot');
  assert.deepEqual(res.robots[0].programs, []);
  assert.equal(res.chats.r1.length, 1);
  assert.equal(res.chats.r1[0].id, 'ok');
  assert.equal(res.chats.r2, undefined);
});

test('parseBackup drops unsafe chat sources and keeps http links', () => {
  const text = JSON.stringify({
    robots: [{ name: 'R', parts: [] }],
    chats: {
      r1: [
        {
          id: 'm1',
          role: 'assistant',
          mode: 'search',
          content: 'Answer',
          ts: 1,
          sources: [
            { title: 'Good', url: 'https://vex.com' },
            { title: 'Bad', url: 'javascript:alert(1)' },
            { title: 'Also good', url: 'http://example.com' },
          ],
        },
        {
          id: 'm2',
          role: 'assistant',
          mode: 'search',
          content: 'Answer 2',
          ts: 2,
          sources: [{ title: 'Bad', url: 'data:text/html,hi' }],
        },
      ],
    },
  });
  const res = parseBackup(text);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.deepEqual(res.chats.r1[0].sources, [
    { title: 'Good', url: 'https://vex.com' },
    { title: 'Also good', url: 'http://example.com' },
  ]);
  assert.equal('sources' in res.chats.r1[1], false);
});

test('restoreBackup keeps robots and chats changed during a slow file read', async () => {
  const backupRobot = mkRobot('Robot 2', [], []);
  const backupArm = mkRobot('Backup Arm', [], []);
  const backupChat: ChatMsg[] = [{ id: 'b1', role: 'assistant', mode: 'vex', content: 'From backup', ts: 2 }];
  const backupText = buildBackup(
    { robots: [backupRobot, backupArm], currentId: backupRobot.id },
    { [backupRobot.id]: backupChat },
  );

  let releaseRead!: () => void;
  const readGate = new Promise<void>((resolve) => {
    releaseRead = resolve;
  });
  const file = {
    size: backupText.length,
    text: async () => {
      await readGate;
      return backupText;
    },
  } as unknown as File;

  const original = mkRobot('My First Robot', [], []);
  const addedDuringRead = mkRobot('Robot 2', [], []);
  const duringReadMsg: ChatMsg = { id: 'c1', role: 'user', mode: 'vex', content: 'Sent during read', ts: 1 };
  let state: AppState = { robots: [original], currentId: original.id };
  let chats: Record<string, ChatMsg[]> = {};
  const toasts: string[] = [];
  const setState: Dispatch<SetStateAction<AppState>> = (action) => {
    state = typeof action === 'function' ? (action as (prev: AppState) => AppState)(state) : action;
  };
  const setChats: Dispatch<SetStateAction<Record<string, ChatMsg[]>>> = (action) => {
    chats =
      typeof action === 'function'
        ? (action as (prev: Record<string, ChatMsg[]>) => Record<string, ChatMsg[]>)(chats)
        : action;
  };

  let rendered: ReturnType<typeof useRobotCommands> | undefined;
  function Harness() {
    rendered = useRobotCommands({
      state,
      setState,
      robotRef: { current: original },
      changeCurrent: () => {},
      forgetHistory: () => {},
      builder: { selectPart: () => {}, closeDryRun: () => {}, setView: () => {} } as unknown as UseBuilderResult,
      setView: () => {},
      shareUrl: null,
      setShareUrl: () => {},
      chats,
      setChats,
      showToast: (text) => toasts.push(text),
    });
    return null;
  }

  const g = globalThis as unknown as { window?: unknown };
  const hadWindow = Object.prototype.hasOwnProperty.call(g, 'window');
  const originalWindow = g.window;
  g.window = { scrollTo: () => {} };
  try {
    renderToStaticMarkup(createElement(Harness));
    const commands = rendered;
    assert.ok(commands);

    const restorePromise = commands.restoreBackup(file);
    // Edits made while file.text() is still waiting:
    state = { robots: [...state.robots, addedDuringRead], currentId: addedDuringRead.id };
    chats = { ...chats, [original.id]: [duringReadMsg] };
    releaseRead();
    await restorePromise;

    assert.equal(state.robots.length, 4);
    assert.deepEqual(state.robots.slice(0, 2), [original, addedDuringRead]);
    const restoredRobot2 = state.robots[2];
    const restoredArm = state.robots[3];
    assert.equal(restoredRobot2.name, 'Robot 2 (2)');
    assert.equal(restoredArm.name, 'Backup Arm');
    assert.equal(state.currentId, restoredRobot2.id);
    assert.deepEqual(chats[original.id], [duringReadMsg]);
    assert.deepEqual(chats[restoredRobot2.id], backupChat);
    assert.equal(restoredArm.id in chats, false);
    assert.deepEqual(toasts, ['Added 2 robots from the file.']);
  } finally {
    if (hadWindow) g.window = originalWindow;
    else delete g.window;
  }
});

test('normalizeRobot drops unknown parts, fixes bad values, and moves overlapping parts', () => {
  const raw = {
    name: '  Cleanish  ',
    parts: [
      { id: 'a', partId: 'v5-brain', x: -5, y: 50, rotation: 270, label: '', port: '9', role: 'left' },
      { id: 'b', partId: 'v5-motor', x: 0, y: 8, rotation: 45, label: '  Motor A  ', port: '99', role: 'left' },
      { id: 'c', partId: 'unknown-part', x: 0, y: 0 },
      { id: 'd', partId: 'wheel', x: 0, y: 0, rotation: 0, label: 'Wheel', port: '3' },
      { id: 'd', partId: 'wheel', x: 3, y: 0, rotation: 0, label: 'Wheel 2', port: '4' },
    ],
  };
  const robot = normalizeRobot(raw);
  assert.ok(robot);
  assert.equal(robot!.name, 'Cleanish');
  assert.equal(robot!.parts.length, 4);
  assert.deepEqual(robot!.programs, []);

  const brain = robot!.parts.find((p) => p.partId === 'v5-brain')!;
  assert.equal(brain.x, 0);
  assert.equal(brain.y, 8);
  assert.equal(brain.rotation, 270);
  assert.equal(brain.label, 'V5 Robot Brain');
  assert.equal(brain.port, '');
  assert.equal('role' in brain, false, 'brain must not keep a motor role');

  const motor = robot!.parts.find((p) => p.partId === 'v5-motor')!;
  assert.equal(motor.rotation, 0);
  assert.equal(motor.label, 'Motor A');
  assert.equal(motor.port, '');
  assert.equal(motor.role, 'left');
  assert.ok(motor.x >= 0 && motor.y >= 0 && motor.x + 2 <= COLS && motor.y + 2 <= ROWS);

  const wheels = robot!.parts.filter((p) => p.partId === 'wheel');
  assert.equal(wheels.length, 2);
  assert.equal(wheels[0].label, 'Wheel');
  assert.equal(wheels[1].label, 'Wheel 2');
  assert.notEqual(wheels[0].id, wheels[1].id, 'duplicate part ids are replaced');
  assert.equal(wheels[0].port, '');
  assert.ok(noOverlaps(robot!), 'normalized parts must not overlap');
});

test('normalizeRobot rejects junk and fills required robot fields', () => {
  assert.equal(normalizeRobot(null), null);
  assert.equal(normalizeRobot('robot'), null);
  assert.equal(normalizeRobot({}), null);
  assert.equal(normalizeRobot({ parts: 'nope' }), null);
  const empty = normalizeRobot({ parts: [] });
  assert.ok(empty);
  assert.equal(empty!.name, 'Untitled Robot');
  assert.deepEqual(empty!.parts, []);
  assert.deepEqual(empty!.programs, []);
  assert.ok(empty!.id.length > 0);
  assert.equal(empty!.createdAt, empty!.updatedAt);
  assert.ok(empty!.createdAt > 0);
});

test('normalizeRobot keeps only valid programs and fills their platform', () => {
  const raw = {
    name: 'Programs',
    parts: iqRobotParts(true),
    programs: [
      { id: 'p1', name: 'IQ Auto', code: 'from vex import *\n' },
      { id: 'p2', name: 'Explicit', code: 'brain = Brain()\n', platform: 'iq', request: 'test', createdAt: 5 },
      { id: 'p3', name: 'Empty code', code: '   ' },
      'junk',
    ],
  };
  const robot = normalizeRobot(raw);
  assert.ok(robot);
  assert.equal(robot!.programs.length, 2);
  assert.equal(robot!.programs[0].name, 'IQ Auto');
  assert.equal(robot!.programs[0].platform, 'iq', 'an IQ robot with shared wheels is still IQ');
  assert.equal(robot!.programs[1].platform, 'iq');
  assert.equal(robot!.programs[1].request, 'test');
  assert.equal(robot!.programs[1].createdAt, 5);
});

test('createRobot and cloneRobot keep programs and deep-copy parts', () => {
  const fresh = createRobot('New Bot');
  assert.equal(fresh.name, 'New Bot');
  assert.deepEqual(fresh.parts, []);
  assert.deepEqual(fresh.programs, []);
  assert.ok(fresh.id.length > 0);

  const robot = mkRobot('Clone Me', v5DriveParts(), [program]);
  const copy = cloneRobot(robot);
  copy.parts[0].label = 'Changed';
  copy.programs[0].name = 'Changed program';
  assert.equal(robot.parts[0].label, 'Brain');
  assert.equal(robot.programs[0].name, 'Auto 1');
});

test('uniqueRobotName adds a number only when the name is taken', () => {
  assert.equal(uniqueRobotName('Fresh', ['Other']), 'Fresh');
  assert.equal(uniqueRobotName('Robot', []), 'Robot');
  assert.equal(uniqueRobotName('Robot', ['robot']), 'Robot (2)');
  assert.equal(uniqueRobotName('Robot', ['Robot', 'Robot (2)']), 'Robot (3)');
  assert.equal(uniqueRobotName('  Robot  ', ['ROBOT']), 'Robot (2)');
  assert.equal(uniqueRobotName('', []), 'Untitled Robot');
  assert.equal(uniqueRobotName('   ', ['x']), 'Untitled Robot');
  const long = 'A'.repeat(80);
  const name = uniqueRobotName(long, [long.slice(0, 40)]);
  assert.ok(name.length <= 40);
  assert.match(name, / \(2\)$/);
});

test('share links round-trip a robot (including unicode names) without programs', () => {
  const robot = mkRobot('机器人 🤖', v5ArmRobot().parts, [program]);
  robot.layoutApproximate = true;
  const link = buildShareLink(robot, 'https://example.com/app?x=1#old-hash');
  assert.ok(link.startsWith('https://example.com/app?x=1#share='));
  assert.ok(!link.includes('#old-hash'));
  const hash = link.slice(link.indexOf('#'));
  const back = parseShareHash(hash);
  assert.ok(back);
  assert.equal(back!.name, '机器人 🤖');
  assert.deepEqual(back!.programs, [], 'saved programs stay private');
  assert.equal(back!.layoutApproximate, true, 'the approximate photo layout flag stays with the robot');
  assert.equal(back!.parts.length, robot.parts.length);
  const summary = (r: Robot) =>
    r.parts.map((p) => ({ partId: p.partId, x: p.x, y: p.y, rotation: p.rotation, label: p.label, port: p.port, role: p.role }));
  assert.deepEqual(summary(back!), summary(robot));
  assert.ok(!JSON.stringify(back).includes('from vex import'));

  const defaultLink = buildShareLink(robot);
  assert.ok(defaultLink.startsWith('https://vexlab.local/#share='));
  assert.ok(encodeShareRobot(robot).length > 20);
});

test('share links keep the Bumper Switch 3-wire port', () => {
  const robot = v5BumperRobot('c');
  const back = parseShareHash('#share=' + encodeShareRobot(robot));
  assert.ok(back);
  const bumper = back!.parts.find((p) => p.partId === 'bumper');
  assert.equal(bumper?.threeWirePort, 'c');

  const plain = v5BumperRobot();
  const plainBack = parseShareHash('#share=' + encodeShareRobot(plain));
  assert.ok(plainBack);
  const plainBumper = plainBack!.parts.find((p) => p.partId === 'bumper');
  assert.equal(plainBumper?.threeWirePort, undefined, 'an unset port stays unset and uses the default port A');
});

test('parseShareHash returns null for bad input', () => {
  assert.equal(parseShareHash(''), null);
  assert.equal(parseShareHash('share='), null);
  assert.equal(parseShareHash('#foo=bar'), null);
  assert.equal(parseShareHash('#share=***'), null);
  assert.equal(parseShareHash('#share=' + btoa('hello')), null);
  assert.equal(parseShareHash('#share=' + btoa(JSON.stringify({ v: 1 }))), null);
  assert.equal(parseShareHash('#share=' + btoa(JSON.stringify({ v: 1, robot: { parts: 'no' } }))), null);
  assert.equal(parseShareHash('#share=' + 'A'.repeat(200001)), null);
});

function shareHash(url: string): string {
  return url.slice(url.indexOf('#'));
}

test('share links include saved programs only when the option is on', () => {
  const second: SavedProgram = {
    id: 'p2',
    name: 'Turn 90',
    code: 'from vex import *\n\nbrain = Brain()\nturn()\n',
    platform: 'v5',
    request: 'turn right 90',
    createdAt: 1700000001000,
  };
  const withFix: SavedProgram = {
    ...program,
    id: 'p3',
    name: 'Fixed',
    undoFix: { before: 'old code', fixed: program.code },
  };
  const robot = mkRobot('Shared Programs', v5DriveParts(), [program, second, withFix]);
  robot.layoutApproximate = true;

  // Default: the option is off, so programs stay private.
  const offLink = buildShareLink(robot, 'https://example.com/app?x=1#old-hash');
  assert.ok(offLink.startsWith('https://example.com/app?x=1#share='));
  const off = parseShareHash(shareHash(offLink));
  assert.ok(off);
  assert.deepEqual(off!.programs, []);
  assert.ok(!JSON.stringify(off).includes('Auto 1'));
  assert.equal(parseShareHash('#share=' + encodeShareRobot(robot))!.programs.length, 0);
  assert.equal(parseShareHash('#share=' + encodeShareRobot(robot, false))!.programs.length, 0);

  // With the option on, programs and their details open with the robot.
  const onLink = buildShareLink(robot, 'https://example.com/app', { includePrograms: true });
  assert.ok(onLink.startsWith('https://example.com/app#share='));
  const on = parseShareHash(shareHash(onLink));
  assert.ok(on);
  assert.equal(on!.name, 'Shared Programs');
  assert.equal(on!.layoutApproximate, true);
  assert.equal(on!.parts.length, robot.parts.length);
  assert.deepEqual(
    on!.programs.map((p) => [p.id, p.name, p.platform, p.request, p.createdAt]),
    [
      ['p1', 'Auto 1', 'v5', 'drive forward', program.createdAt],
      ['p2', 'Turn 90', 'v5', 'turn right 90', 1700000001000],
      ['p3', 'Fixed', 'v5', 'drive forward', program.createdAt],
    ],
  );
  assert.equal(on!.programs[0].code, program.code);
  assert.equal(on!.programs[1].code, second.code);
  assert.equal('undoFix' in on!.programs[2], false, 'undo records stay private');
  assert.equal(canSharePrograms(robot), true);
  // The older boolean shorthand works too.
  const boolBack = parseShareHash(shareHash(buildShareLink(robot, 'https://example.com/app', true)));
  assert.equal(boolBack!.programs.length, 3);
});

test('share links with programs refuse to build a link over the token limit', () => {
  const longCode = 'from vex import *\n' + '# pad\n'.repeat(5000);
  const programs: SavedProgram[] = Array.from({ length: 10 }, (_, i) => ({
    id: `big-${i}`,
    name: `Big ${i}`,
    code: longCode + `# ${i}\n`,
    platform: 'v5' as const,
    request: '',
    createdAt: 1700000000000 + i,
  }));
  const robot = mkRobot('Big Programs', v5DriveParts(), programs);
  assert.equal(canSharePrograms(robot), false);
  const token = encodeShareRobot(robot, true);
  assert.ok(token.length > SHARE_TOKEN_MAX, `token is ${token.length} characters`);
  const link = buildShareLink(robot, 'https://example.com/app', { includePrograms: true });
  assert.ok(link.length > SHARE_TOKEN_MAX);
  assert.equal(parseShareHash(shareHash(link)), null, 'a link over the limit cannot be opened');

  // The same robot still shares without its programs, and a short robot keeps the option.
  assert.equal(canSharePrograms(mkRobot('Big Programs', v5DriveParts(), [])), true);
  const off = parseShareHash(shareHash(buildShareLink(robot, 'https://example.com/app')));
  assert.ok(off);
  assert.deepEqual(off!.programs, []);
});

test('safeFilename makes file names safe', () => {
  assert.equal(safeFilename('My Robot: V5 / v1.2!', 'fallback'), 'My-Robot-V5-v1.2');
  assert.equal(safeFilename('program.py', 'fallback'), 'program.py');
  assert.equal(safeFilename('   ', 'fallback'), 'fallback');
  assert.equal(safeFilename('???', 'fallback'), 'fallback');
  assert.equal(safeFilename('', 'fallback'), 'fallback');
  assert.equal(safeFilename('a'.repeat(100), 'fallback').length, 60);
});

test('cleanChatMsg validates and cleans one message', () => {
  const msg = cleanChatMsg({
    id: 'm1',
    role: 'assistant',
    mode: 'search',
    content: 'Hi',
    ts: 123,
    provider: 'gemini',
    model: 'flash',
    local: true,
    error: true,
    sources: [
      { title: 'VEX', url: 'https://vex.com' },
      { title: 'Bad', url: 'javascript:alert(1)' },
      { title: 5, url: 'https://x.com' },
      'junk',
    ],
  });
  assert.ok(msg);
  assert.equal(msg!.provider, 'gemini');
  assert.equal(msg!.model, 'flash');
  assert.equal(msg!.local, true);
  assert.equal(msg!.error, true);
  assert.deepEqual(msg!.sources, [{ title: 'VEX', url: 'https://vex.com' }]);

  const bad = cleanChatMsg({ id: 'm2', role: 'assistant', mode: 'search', content: 'No sources', ts: 1, sources: [{ title: 'X', url: 'ftp://x' }] });
  assert.ok(bad);
  assert.equal('sources' in bad!, false);

  for (const invalid of [null, 'text', {}, { id: 'x', role: 'system', content: 'a' }, { id: 'x', role: 'user', content: 5 }, { id: '', role: 'user', content: 'a' }]) {
    assert.equal(cleanChatMsg(invalid), null);
  }
});

test('cleanChatMsg fills defaults for bad mode, time, and provider', () => {
  const msg = cleanChatMsg({ id: 'm1', role: 'user', content: 'Hello', mode: 'unknown-mode', ts: 'soon', provider: 42 });
  assert.ok(msg);
  assert.equal(msg!.mode, 'vex');
  assert.equal(typeof msg!.ts, 'number');
  assert.ok(Number.isFinite(msg!.ts));
  assert.equal('provider' in msg!, false);
});

test('cleanChatList keeps the last 80 valid messages', () => {
  const list = Array.from({ length: 100 }, (_, i) => ({
    id: `m${i + 1}`,
    role: i % 2 ? 'assistant' : 'user',
    mode: 'code',
    content: `msg ${i + 1}`,
    ts: i + 1,
  }));
  const clean = cleanChatList(list);
  assert.equal(clean.length, 80);
  assert.equal(clean[0].id, 'm21');
  assert.equal(clean[79].id, 'm100');

  const mixed = cleanChatList([null, { id: 'ok', role: 'user', content: 'Hi', ts: 1 }, 'junk', { id: 'no', role: 'bot', content: 'x' }]);
  assert.equal(mixed.length, 1);
  assert.equal(mixed[0].id, 'ok');
  assert.deepEqual(cleanChatList('not a list'), []);
  assert.deepEqual(cleanChatList({}), []);
});

test('normalizeRobot gives duplicate program ids new ids', () => {
  const robot = normalizeRobot({
    name: 'Dupes',
    parts: v5DriveParts(),
    programs: [
      { id: 'p1', name: 'One', code: 'x = 1\n' },
      { id: 'p1', name: 'Two', code: 'x = 2\n' },
    ],
  });
  assert.ok(robot);
  assert.equal(robot!.programs.length, 2);
  assert.equal(robot!.programs[0].id, 'p1');
  assert.notEqual(robot!.programs[1].id, 'p1');
  assert.notEqual(robot!.programs[0].id, robot!.programs[1].id);
});

test('buildRobotFile and parseRobotFile round-trip one robot with programs, hardware, and routes', () => {
  const base = mkRobot('Shared Bot', v5DriveParts(), [program]);
  const robot: Robot = { ...base, hardware: { wheelSize: 300, gearRatio: 1.5, cartridge: 'blue', reverseLeft: true } };
  const plan = {
    start: { x: 72, y: 120, heading: 0 },
    waypoints: [{ id: 'wp-1', x: 100, y: 72, speed: 35, reverse: true, rollingTurn: true }],
    finalHeading: 90,
    marks: [{ id: 'o1', kind: 'obstacle' as const, x: 90, y: 90, w: 24, h: 24 }],
  };
  const book: PathRouteBook = {
    activeId: 'r2',
    routes: [
      { id: 'r1', name: 'Left auto', plan },
      { id: 'r2', name: 'Right auto', plan: defaultPathPlan() },
    ],
  };
  const text = buildRobotFile(robot, book);
  const raw = JSON.parse(text) as { app: string; kind: string; version: number; exportedAt: string };
  assert.equal(raw.app, 'VEX Lab');
  assert.equal(raw.kind, 'robot');
  assert.equal(raw.version, ROBOT_FILE_VERSION);
  assert.ok(!Number.isNaN(Date.parse(raw.exportedAt)));

  const res = parseRobotFile(text);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.robot.name, 'Shared Bot');
  assert.equal(res.robot.parts.length, robot.parts.length);
  assert.deepEqual(res.robot.programs, [program]);
  assert.deepEqual(res.robot.hardware, robot.hardware);
  assert.ok(res.pathBook);
  assert.equal(res.pathBook!.activeId, 'r2');
  assert.deepEqual(
    res.pathBook!.routes.map((route) => route.name),
    ['Left auto', 'Right auto'],
  );
  assert.deepEqual(res.pathBook!.routes[0].plan, cleanPathPlan(plan));
  assert.deepEqual(res.pathBook!.routes[0].plan.marks, plan.marks);
  assert.equal(res.pathBook!.routes[0].plan.waypoints[0].speed, 35);
  assert.equal(res.pathBook!.routes[0].plan.waypoints[0].rollingTurn, true);

  const bare = parseRobotFile(buildRobotFile(robot));
  assert.equal(bare.ok, true);
  if (bare.ok) assert.equal(bare.pathBook, null);
});

test('parseRobotFile rejects bad files and never mistakes a backup or route file for a robot', () => {
  const robot = mkRobot('Bot', v5DriveParts());
  const robotText = buildRobotFile(robot);
  const backupText = buildBackup({ robots: [robot], currentId: robot.id }, {});
  const routeText = buildRouteFile('Left auto', defaultPathPlan());

  const fromBackup = parseRobotFile(backupText);
  assert.equal(fromBackup.ok, false);
  if (!fromBackup.ok) assert.match(fromBackup.error, /backup, not a robot file/);
  const fromRoute = parseRobotFile(routeText);
  assert.equal(fromRoute.ok, false);
  if (!fromRoute.ok) assert.match(fromRoute.error, /route file, not a robot file/);
  const backupOfRobotFile = parseBackup(robotText);
  assert.equal(backupOfRobotFile.ok, false);
  if (!backupOfRobotFile.ok) assert.match(backupOfRobotFile.error, /not a VEX Lab backup/);

  const bad: [string, RegExp][] = [
    ['', /not valid JSON/],
    ['{nope', /not valid JSON/],
    ['null', /not a VEX Lab robot file/],
    ['[]', /not a VEX Lab robot file/],
    ['{}', /not a VEX Lab robot file/],
    [JSON.stringify({ app: 'Other', kind: 'robot', robot: { parts: [] } }), /not a VEX Lab robot file/],
    [JSON.stringify({ app: 'VEX Lab', kind: 'robot', version: 99, robot: { parts: [] } }), /newer version/],
    [JSON.stringify({ app: 'VEX Lab', kind: 'robot', version: 1 }), /no robot in it/],
    [JSON.stringify({ app: 'VEX Lab', kind: 'robot', robot: [] }), /no robot in it/],
    [JSON.stringify({ app: 'VEX Lab', kind: 'robot', robot: { parts: 'nope' } }), /no usable robot/],
    [' '.repeat(ROBOT_FILE_MAX_BYTES + 1), /too large/],
  ];
  for (const [text, pattern] of bad) {
    const res = parseRobotFile(text);
    assert.equal(res.ok, false, `expected failure for ${text.slice(0, 60)}`);
    if (!res.ok) assert.match(res.error, pattern);
  }
});

test('parseRobotFile ignores routes for other robots and fits routes to the robot field', () => {
  const v5 = mkRobot('V5', v5DriveParts());
  const plan = {
    start: { x: 72, y: 120, heading: 0 },
    waypoints: [{ id: 'wp-1', x: 100, y: 72 }],
    finalHeading: 90,
    marks: [{ id: 'o1', kind: 'obstacle' as const, x: 90, y: 90, w: 24, h: 24 }],
  };
  const otherRobotRoutes = JSON.stringify({
    app: 'VEX Lab',
    kind: 'robot',
    version: 1,
    robot: v5,
    paths: { 'other-id': { routes: [{ id: 'x', name: 'X', plan }] } },
  });
  const wrong = parseRobotFile(otherRobotRoutes);
  assert.equal(wrong.ok, true);
  if (wrong.ok) assert.equal(wrong.pathBook, null);
  const junkRoutes = parseRobotFile(
    JSON.stringify({ app: 'VEX Lab', kind: 'robot', version: 1, robot: v5, paths: 'nope' }),
  );
  assert.equal(junkRoutes.ok, true);
  if (junkRoutes.ok) assert.equal(junkRoutes.pathBook, null);

  // A V5-sized route in an IQ robot file is fitted into the smaller IQ field.
  const iq = iqRobot();
  const text = JSON.stringify({
    app: 'VEX Lab',
    kind: 'robot',
    version: 1,
    robot: { name: iq.name, parts: iq.parts },
    paths: { activeId: 'a', routes: [{ id: 'a', name: 'Big route', plan }] },
  });
  const res = parseRobotFile(text);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.ok(res.pathBook);
  const fitted = res.pathBook!.routes[0].plan;
  assert.deepEqual(fitted.start, { x: 60, y: 84, heading: 0 });
  assert.equal(fitted.waypoints[0].x, 60);
  assert.equal(fitted.waypoints[0].y, 72);
  assert.deepEqual(
    fitted.marks.map((mark) => [mark.x, mark.y, mark.w, mark.h]),
    [[60, 84, 24, 24]],
  );
});

test('importRobotFile adds a new copy with its programs and routes and opens it in the Builder', async () => {
  const original = mkRobot('Shared Bot', [], []);
  const robot = mkRobot('Shared Bot', v5DriveParts(), [program]);
  const plan = {
    start: { x: 72, y: 120, heading: 0 },
    waypoints: [{ id: 'wp-1', x: 100, y: 72, speed: 30, reverse: true }],
    finalHeading: null,
    marks: [{ id: 'o1', kind: 'obstacle' as const, x: 90, y: 90, w: 24, h: 24 }],
  };
  const book: PathRouteBook = { activeId: 'r1', routes: [{ id: 'r1', name: 'Left auto', plan }] };
  const robotText = buildRobotFile(robot, book);
  const file = { size: robotText.length, text: async () => robotText } as unknown as File;

  const store = new Map<string, string>();
  const g = globalThis as unknown as { localStorage?: unknown; window?: unknown };
  const hadStorage = Object.prototype.hasOwnProperty.call(g, 'localStorage');
  const originalStorage = g.localStorage;
  const hadWindow = Object.prototype.hasOwnProperty.call(g, 'window');
  const originalWindow = g.window;
  g.localStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  g.window = { scrollTo: () => {} };

  let state: AppState = { robots: [original], currentId: original.id };
  const toasts: string[] = [];
  const views: string[] = [];
  const builderViews: string[] = [];
  const setState: Dispatch<SetStateAction<AppState>> = (action) => {
    state = typeof action === 'function' ? (action as (prev: AppState) => AppState)(state) : action;
  };
  let rendered: ReturnType<typeof useRobotCommands> | undefined;
  function Harness() {
    rendered = useRobotCommands({
      state,
      setState,
      robotRef: { current: original },
      changeCurrent: () => {},
      forgetHistory: () => {},
      builder: { selectPart: () => {}, closeDryRun: () => {}, setView: (v: string) => builderViews.push(v) } as unknown as UseBuilderResult,
      setView: (v) => {
        if (typeof v === 'string') views.push(v);
      },
      shareUrl: null,
      setShareUrl: () => {},
      chats: {},
      setChats: () => {},
      showToast: (text) => toasts.push(text),
    });
    return null;
  }
  try {
    renderToStaticMarkup(createElement(Harness));
    const commands = rendered;
    assert.ok(commands);
    await commands.importRobotFile(file);

    assert.equal(state.robots.length, 2);
    const added = state.robots[1];
    assert.equal(added.name, 'Shared Bot (2)');
    assert.notEqual(added.id, robot.id);
    assert.equal(state.currentId, added.id);
    assert.deepEqual(added.programs, [program]);
    assert.equal(added.parts.length, robot.parts.length);
    const loaded = loadPathBook(added.id);
    assert.equal(loaded.activeId, 'r1');
    assert.equal(loaded.routes[0].name, 'Left auto');
    assert.deepEqual(loaded.routes[0].plan, cleanPathPlan(plan));
    assert.deepEqual(loaded.routes[0].plan.marks, plan.marks);
    assert.equal(views[0], 'builder');
    assert.deepEqual(builderViews, ['2d']);
    assert.deepEqual(toasts, ['Added "Shared Bot (2)" from the robot file.']);

    // A full storage space still adds the robot, but warns that routes were not saved.
    g.localStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    // Render again with the latest state, like the app does after each change.
    renderToStaticMarkup(createElement(Harness));
    await rendered!.importRobotFile(file);
    assert.equal(state.robots.length, 3);
    assert.equal(state.robots[2].name, 'Shared Bot (3)');
    assert.match(toasts[1], /^Added "Shared Bot \(3\)" from the robot file\. Some routes could not be saved/);

    // Files that are too large or not robot files are rejected with a clear message.
    const huge = { size: ROBOT_FILE_MAX_BYTES + 1, text: async () => robotText } as unknown as File;
    await commands.importRobotFile(huge);
    assert.match(toasts[2], /too large/);
    const junk = { size: 4, text: async () => 'junk' } as unknown as File;
    await commands.importRobotFile(junk);
    assert.match(toasts[3], /not valid JSON/);
    assert.equal(state.robots.length, 3);
  } finally {
    if (hadStorage) g.localStorage = originalStorage;
    else delete g.localStorage;
    if (hadWindow) g.window = originalWindow;
    else delete g.window;
  }
});

test('deleting a robot keeps its Path routes in Trash and Restore brings them back', () => {
  const store = new Map<string, string>();
  const g = globalThis as unknown as { localStorage?: unknown; window?: unknown };
  const hadStorage = Object.prototype.hasOwnProperty.call(g, 'localStorage');
  const originalStorage = g.localStorage;
  const hadWindow = Object.prototype.hasOwnProperty.call(g, 'window');
  const originalWindow = g.window;
  g.localStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  g.window = { scrollTo: () => {} };
  try {
    const robot = mkRobot('Route Trash Bot', v5DriveParts(), [program]);
    const markedPlan = {
      start: { x: 72, y: 120, heading: 0 },
      waypoints: [{ id: 'wp-1', x: 100, y: 72, speed: 35 }],
      finalHeading: 90,
      marks: [{ id: 'o1', kind: 'obstacle' as const, x: 90, y: 90, w: 24, h: 24 }],
    };
    const book: PathRouteBook = {
      activeId: 'left',
      routes: [{ id: 'left', name: 'Left auto', plan: markedPlan }],
    };
    assert.equal(savePathBook(robot.id, book), true);
    const chat: ChatMsg = { id: 'c1', role: 'user', mode: 'code', content: 'Make it drive', ts: 1 };

    let state: AppState = { robots: [robot], currentId: robot.id };
    let chats: Record<string, ChatMsg[]> = { [robot.id]: [chat] };
    const toasts: string[] = [];
    const setState: Dispatch<SetStateAction<AppState>> = (action) => {
      state = typeof action === 'function' ? (action as (prev: AppState) => AppState)(state) : action;
    };
    const setChats: Dispatch<SetStateAction<Record<string, ChatMsg[]>>> = (action) => {
      chats =
        typeof action === 'function'
          ? (action as (prev: Record<string, ChatMsg[]>) => Record<string, ChatMsg[]>)(chats)
          : action;
    };
    const robotRef = { current: robot };
    let rendered: ReturnType<typeof useRobotCommands> | undefined;
    function Harness() {
      rendered = useRobotCommands({
        state,
        setState,
        robotRef,
        changeCurrent: () => {},
        forgetHistory: () => {},
        builder: { selectPart: () => {}, closeDryRun: () => {}, setView: () => {} } as unknown as UseBuilderResult,
        setView: () => {},
        shareUrl: null,
        setShareUrl: () => {},
        chats,
        setChats,
        showToast: (text) => toasts.push(text),
      });
      return null;
    }

    renderToStaticMarkup(createElement(Harness));
    assert.ok(rendered);
    rendered.deleteRobot(robot.id);
    assert.equal(state.robots.some((item) => item.id === robot.id), false);
    assert.equal(state.robots.length, 1, 'an empty workspace gets a fresh starter robot');
    const trash = loadTrash();
    const entry = trash.find((item) => item.kind === 'robot' && item.robot.id === robot.id);
    assert.ok(entry && entry.kind === 'robot');
    assert.equal(entry.pathBook?.activeId, 'left');
    assert.equal(loadPathBook(robot.id).routes[0].name, 'Route 1', 'old routes are removed while the robot is in Trash');

    renderToStaticMarkup(createElement(Harness));
    assert.ok(rendered);
    assert.equal(rendered.restoreTrashedRobot(entry.id), true);
    const restored = state.robots.find((item) => item.name === 'Route Trash Bot');
    assert.ok(restored);
    assert.equal(restored!.id, robot.id);
    assert.equal(state.currentId, restored!.id);
    assert.deepEqual(restored!.programs, [program]);
    assert.deepEqual(chats[restored!.id], [chat]);
    const loaded = loadPathBook(restored!.id);
    assert.equal(loaded.activeId, 'left');
    assert.equal(loaded.routes[0].name, 'Left auto');
    assert.deepEqual(loaded.routes[0].plan, cleanPathPlan(markedPlan));
    assert.deepEqual(loaded.routes[0].plan.marks, markedPlan.marks);
    assert.deepEqual(toasts, [
      'Moved "Route Trash Bot" to Trash. Restore it from Trash for 7 days.',
      'Restored "Route Trash Bot" from the Trash.',
    ]);
  } finally {
    if (hadStorage) g.localStorage = originalStorage;
    else delete g.localStorage;
    if (hadWindow) g.window = originalWindow;
    else delete g.window;
  }
});

test('normalizeRobot keeps V5 ports up to 21, IQ ports up to 12, and no bumper port', () => {
  const robot = normalizeRobot({
    name: 'Ports',
    parts: [
      { id: 'v5a', partId: 'v5-motor', x: 4, y: 0, port: '21' },
      { id: 'v5b', partId: 'v5-motor', x: 6, y: 0, port: '22' },
      { id: 'v5c', partId: 'v5-motor', x: 8, y: 0, port: '13' },
      { id: 'iq', partId: 'iq-motor', x: 10, y: 0, port: '13' },
      { id: 'bump', partId: 'bumper', x: 12, y: 0, port: '5' },
    ],
  });
  assert.ok(robot);
  const port = (id: string) => robot!.parts.find((p) => p.id === id)?.port;
  assert.equal(port('v5a'), '21');
  assert.equal(port('v5b'), '');
  assert.equal(port('v5c'), '13');
  assert.equal(port('iq'), '');
  assert.equal(port('bump'), '');
});
