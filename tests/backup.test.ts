import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BACKUP_VERSION,
  buildBackup,
  buildShareLink,
  encodeShareRobot,
  parseBackup,
  parseShareHash,
  prepareBackupRestore,
  safeFilename,
} from '../src/backup.ts';
import { cleanChatList, cleanChatMsg } from '../src/clipboard.ts';
import type { ChatMsg } from '../src/clipboard.ts';
import { COLS, ROWS, dims, getPart } from '../src/parts.ts';
import { cleanPathPlan, defaultPathPlan } from '../src/pathPlan.ts';
import { loadPathBook } from '../src/pathStore.ts';
import type { PathRouteBook } from '../src/pathStore.ts';
import { cloneRobot, createRobot, normalizeRobot, uniqueRobotName } from '../src/storage.ts';
import type { AppState } from '../src/storage.ts';
import { useRobotCommands } from '../src/useRobotCommands.ts';
import type { UseBuilderResult } from '../src/builder/types.ts';
import type { Robot, SavedProgram } from '../src/types.ts';
import { iqRobotParts, mkRobot, v5ArmRobot, v5DriveParts } from './helpers.ts';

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
  const backupText = buildBackup({ robots: [backupRobot], currentId: backupRobot.id }, {}, { [backupRobot.id]: book });
  const file = { size: backupText.length, text: async () => backupText } as unknown as File;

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
    assert.deepEqual(toasts, ['Added 1 robot from the backup.']);

    // A full storage space still adds the robot, but warns that routes were not saved.
    g.localStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    await commands.restoreBackup(file);
    assert.equal(state.robots.length, 3);
    assert.match(toasts[1], /^Added 1 robot from the backup\. Some routes could not be saved/);
  } finally {
    if (hadStorage) g.localStorage = originalStorage;
    else delete g.localStorage;
    if (hadWindow) g.window = originalWindow;
    else delete g.window;
  }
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
    assert.deepEqual(toasts, ['Added 2 robots from the backup.']);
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
  const link = buildShareLink(robot, 'https://example.com/app?x=1#old-hash');
  assert.ok(link.startsWith('https://example.com/app?x=1#share='));
  assert.ok(!link.includes('#old-hash'));
  const hash = link.slice(link.indexOf('#'));
  const back = parseShareHash(hash);
  assert.ok(back);
  assert.equal(back!.name, '机器人 🤖');
  assert.deepEqual(back!.programs, [], 'saved programs stay private');
  assert.equal(back!.parts.length, robot.parts.length);
  const summary = (r: Robot) =>
    r.parts.map((p) => ({ partId: p.partId, x: p.x, y: p.y, rotation: p.rotation, label: p.label, port: p.port, role: p.role }));
  assert.deepEqual(summary(back!), summary(robot));
  assert.ok(!JSON.stringify(back).includes('from vex import'));

  const defaultLink = buildShareLink(robot);
  assert.ok(defaultLink.startsWith('https://vexlab.local/#share='));
  assert.ok(encodeShareRobot(robot).length > 20);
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
