import test from 'node:test';
import assert from 'node:assert/strict';
import { autoSetupDriveRobot } from '../src/guide.ts';
import { applySnapshot, createHistory, recordHistory, snapshotRobot, undoHistory } from '../src/history.ts';
import { normalizeRobot } from '../src/storage.ts';
import { localDesignLayout } from '../src/design.ts';
import { getPart } from '../src/parts.ts';
import type { Robot } from '../src/types.ts';
import { mkPart, mkRobot } from './helpers.ts';

test('autoSetupDriveRobot sets Ports 1 and 2 and clear left/right drive roles', () => {
  const robot = mkRobot('Guide bot', [
    mkPart('v5-motor', { id: 'a', port: '7', x: 0, y: 0 }),
    mkPart('v5-motor', { id: 'b', port: '', x: 2, y: 0 }),
    mkPart('v5-motor', { id: 'c', port: '1', x: 4, y: 0, role: 'arm' }),
  ]);
  const result = autoSetupDriveRobot(robot, 1234);
  assert.equal(result.changed, true);
  assert.equal(result.robot.updatedAt, 1234);
  const a = result.robot.parts.find((p) => p.id === 'a')!;
  const b = result.robot.parts.find((p) => p.id === 'b')!;
  const c = result.robot.parts.find((p) => p.id === 'c')!;
  assert.equal(a.role, 'left');
  assert.equal(b.role, 'right');
  assert.notEqual(a.port, b.port);
  assert.ok(a.port && b.port);
  // Port 1 belongs to another motor, so the drive pair skips it.
  assert.equal(c.port, '1');
  assert.equal(c.role, 'arm');
  assert.equal(a.port, '2');
  assert.equal(b.port, '3');

  // A second run changes nothing.
  const again = autoSetupDriveRobot(result.robot, 5678);
  assert.equal(again.changed, false);
});

test('autoSetupDriveRobot keeps explicit left/right motors when they are different', () => {
  const robot = mkRobot('Explicit bot', [
    mkPart('iq-motor', { id: 'left', port: '6', x: 0, y: 0, role: 'left' }),
    mkPart('iq-motor', { id: 'right', port: '9', x: 2, y: 0, role: 'right' }),
  ]);
  const result = autoSetupDriveRobot(robot);
  assert.equal(result.changed, true);
  const left = result.robot.parts.find((p) => p.id === 'left')!;
  const right = result.robot.parts.find((p) => p.id === 'right')!;
  assert.equal(left.role, 'left');
  assert.equal(right.role, 'right');
  assert.equal(left.port, '1');
  assert.equal(right.port, '2');
});

test('autoSetupDriveRobot asks for two motors when there is only one', () => {
  const robot = mkRobot('One motor', [mkPart('v5-motor', { id: 'only', port: '1', x: 0, y: 0 })]);
  const result = autoSetupDriveRobot(robot);
  assert.equal(result.changed, false);
  assert.match(result.message || '', /two motors/i);
  assert.equal(result.robot, robot);
});

test('layoutApproximate survives storage cleaning and Undo snapshots', () => {
  const cleaned = normalizeRobot({
    name: 'Photo bot',
    parts: [{ id: 'b', partId: 'v5-brain', x: 0, y: 0 }],
    layoutApproximate: true,
  });
  assert.ok(cleaned);
  assert.equal(cleaned!.layoutApproximate, true);

  const notApprox = normalizeRobot({ name: 'Plain bot', parts: [], layoutApproximate: 'yes' });
  assert.ok(notApprox);
  assert.equal('layoutApproximate' in notApprox!, false);

  const robot = { ...mkRobot('Photo bot', [mkPart('v5-brain', { id: 'b', x: 0, y: 0 })]), layoutApproximate: true };
  const snap = snapshotRobot(robot);
  assert.equal(snap.layoutApproximate, true);

  const history = createHistory();
  recordHistory(history, robot, { now: 100 });
  const changed: Robot = { ...robot, parts: [] };
  delete changed.layoutApproximate;
  const back = undoHistory(history, changed, 200);
  assert.ok(back);
  assert.equal(back!.layoutApproximate, true);
  assert.equal(back!.parts.length, 1);

  const applied = applySnapshot(changed, snap, 300);
  assert.equal(applied.layoutApproximate, true);
});

test('the built-in IQ design uses the IQ Bumper Switch part', () => {
  const layout = localDesignLayout('An IQ robot with two drive motors and a bumper');
  const bumper = layout.parts.find((p) => p.partId === 'iq-bumper');
  assert.ok(bumper, 'IQ layout should include iq-bumper');
  assert.equal(bumper!.port.length > 0, true);
  assert.ok(!layout.parts.some((p) => p.partId === 'bumper'), 'do not use the V5 3-wire bumper on IQ');
  assert.equal(getPart('iq-bumper')?.kit, 'IQ 2nd gen');
});
