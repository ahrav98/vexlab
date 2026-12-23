import test from 'node:test';
import assert from 'node:assert/strict';
import { createHistory, recordHistory, redoHistory, snapshotRobot, undoHistory } from '../src/history.ts';
import type { Robot } from '../src/types.ts';
import { mkPart, mkRobot } from './helpers.ts';

const program = {
  id: 'p1',
  name: 'Program 1',
  code: 'from vex import *\n',
  platform: 'v5' as const,
  request: 'drive test',
  createdAt: 1,
};

test('undo and redo keep saved programs on the robot', () => {
  const robot = mkRobot('History Bot', [mkPart('gear', { id: 'g1', x: 2, y: 3 })], [program]);
  const h = createHistory();
  recordHistory(h, robot, { now: 1000 });
  const afterEdit: Robot = { ...robot, parts: [], programs: [...robot.programs], updatedAt: 2000 };

  const undone = undoHistory(h, afterEdit, 3000);
  assert.ok(undone);
  assert.equal(undone!.parts.length, 1);
  assert.equal(undone!.parts[0].id, 'g1');
  assert.equal(undone!.parts[0].x, 2);
  assert.equal(undone!.programs.length, 1);
  assert.equal(undone!.programs[0].name, 'Program 1');
  assert.equal(undone!.updatedAt, 3000);

  const redone = redoHistory(h, undone!, 4000);
  assert.ok(redone);
  assert.equal(redone!.parts.length, 0);
  assert.equal(redone!.programs.length, 1);
  assert.equal(redone!.programs[0].id, 'p1');
  assert.equal(redone!.updatedAt, 4000);
});

test('a program saved after an edit is still there after later undo and redo', () => {
  const robot = mkRobot('Step Bot', [mkPart('gear', { id: 'g1' })]);
  const h = createHistory();
  recordHistory(h, robot, { now: 1 });
  const edited: Robot = { ...robot, parts: [...robot.parts, mkPart('gear', { id: 'g2', x: 1 })], updatedAt: 2 };
  // The program did not exist when the history entry was recorded.
  const withProgram: Robot = { ...edited, programs: [program] };

  const undone = undoHistory(h, withProgram, 3);
  assert.ok(undone);
  assert.equal(undone!.parts.length, 1);
  assert.equal(undone!.programs.length, 1);

  const redone = redoHistory(h, undone!, 4);
  assert.ok(redone);
  assert.equal(redone!.parts.length, 2);
  assert.equal(redone!.programs.length, 1);
  assert.equal(redone!.programs[0].id, 'p1');
});

test('deleting every program is not undone or redone by builder history', () => {
  const robot = mkRobot('No Programs', [mkPart('gear', { id: 'g1' })], [program]);
  const h = createHistory();
  recordHistory(h, robot, { now: 1 });
  const edited: Robot = { ...robot, parts: [], programs: [] };
  const undone = undoHistory(h, edited, 2);
  assert.ok(undone);
  assert.equal(undone!.programs.length, 0, 'deleted programs stay deleted after undo');
  const redone = redoHistory(h, undone!, 3);
  assert.ok(redone);
  assert.equal(redone!.programs.length, 0);
});

test('history snapshots hold builder fields only and are copies', () => {
  const robot = mkRobot('Clone', [mkPart('gear', { id: 'g1', x: 2, y: 3 })], [program]);
  const snap = snapshotRobot(robot);
  assert.equal('programs' in snap, false);
  robot.parts[0].x = 9;
  robot.name = 'Changed';
  assert.equal(snap.parts[0].x, 2);
  assert.equal(snap.name, 'Clone');

  const current = mkRobot('Current', [], [program]);
  const applied = undoHistory(
    (() => {
      const h = createHistory();
      recordHistory(h, robot, { now: 1 });
      return h;
    })(),
    current,
    5,
  );
  assert.ok(applied);
  assert.equal(applied!.name, 'Changed');
  assert.equal(applied!.programs.length, 1);
  applied!.parts[0].x = 7;
  assert.notEqual(snap.parts[0].x, 7);
});

test('recordHistory merges fast typing, clears redo, and caps the list at 60', () => {
  const robot = mkRobot('M', []);
  const h = createHistory();
  recordHistory(h, robot, { mergeKey: 'robot-name', now: 1000 });
  recordHistory(h, robot, { mergeKey: 'robot-name', now: 2000 });
  assert.equal(h.past.length, 1);
  assert.equal(h.past[0].at, 2000);
  recordHistory(h, robot, { mergeKey: 'robot-name', now: 4000 });
  assert.equal(h.past.length, 2);

  const edited: Robot = { ...robot, parts: [mkPart('gear')] };
  const undone = undoHistory(h, edited, 5000);
  assert.ok(undone);
  assert.equal(h.future.length, 1);
  recordHistory(h, undone!, { now: 6000 });
  assert.equal(h.future.length, 0);

  for (let i = 0; i < 70; i += 1) recordHistory(h, robot, { now: 10000 + i * 2000 });
  assert.equal(h.past.length, 60);

  assert.equal(undoHistory(createHistory(), robot), null);
  assert.equal(redoHistory(createHistory(), robot), null);
  assert.equal(recordHistory(h, robot), undefined);
});
