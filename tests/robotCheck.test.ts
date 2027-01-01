import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRobotFromTemplate, TEMPLATES } from '../src/templates.ts';
import { checkRobot, motorRoleLabel, portNumber, resolveMotorRoles, roleMotor } from '../src/robotCheck.ts';
import { mkPart, mkRobot, v5ArmParts, v5ArmRobot, v5BumperRobot, v5DriveParts, iqRobot, iqRobotParts } from './helpers.ts';

test('portNumber and motorRoleLabel helpers', () => {
  assert.equal(portNumber('1'), 1);
  assert.equal(portNumber('12'), 12);
  assert.equal(portNumber('21'), 21);
  assert.equal(portNumber('22'), 0);
  assert.equal(portNumber('0'), 0);
  assert.equal(portNumber(''), 0);
  assert.equal(portNumber('abc'), 0);
  assert.equal(motorRoleLabel('left'), 'Left drive');
  assert.equal(motorRoleLabel('right'), 'Right drive');
  assert.equal(motorRoleLabel('arm'), 'Arm / lift');
  assert.equal(motorRoleLabel('intake'), 'Intake / roller');
  assert.equal(motorRoleLabel('unused'), 'Unused');
});

test('resolveMotorRoles fills left, right, arm, intake by port order', () => {
  const robot = mkRobot('Auto', [
    mkPart('v5-motor', { id: 'm4', port: '4', label: 'Four' }),
    mkPart('v5-motor', { id: 'm1', port: '1', label: 'One' }),
    mkPart('v5-motor', { id: 'm3', port: '3', label: 'Three' }),
    mkPart('v5-motor', { id: 'm2', port: '2', label: 'Two' }),
  ]);
  const roles = resolveMotorRoles(robot);
  assert.deepEqual(
    roles.map((r) => [r.placed.id, r.role, r.auto]),
    [
      ['m1', 'left', true],
      ['m2', 'right', true],
      ['m3', 'arm', true],
      ['m4', 'intake', true],
    ],
  );
  assert.equal(roleMotor(roles, 'right')?.placed.id, 'm2');
  assert.equal(roleMotor(roles, 'unused'), undefined);
});

test('resolveMotorRoles marks extra motors as unused', () => {
  const parts = [1, 2, 3, 4, 5].map((n) => mkPart('v5-motor', { id: `m${n}`, port: String(n), label: `Motor ${n}` }));
  const roles = resolveMotorRoles(mkRobot('Five motors', parts));
  assert.deepEqual(
    roles.map((r) => r.role),
    ['left', 'right', 'arm', 'intake', 'unused'],
  );
  assert.equal(roles[4].auto, true);
});

test('explicit roles win and auto motors fill the free slots', () => {
  const robot = mkRobot('Explicit', [
    mkPart('v5-motor', { id: 'm1', port: '1', label: 'One', role: 'arm' }),
    mkPart('v5-motor', { id: 'm2', port: '2', label: 'Two' }),
    mkPart('v5-motor', { id: 'm3', port: '3', label: 'Three' }),
  ]);
  const roles = resolveMotorRoles(robot);
  assert.deepEqual(
    roles.map((r) => [r.placed.id, r.role, r.auto]),
    [
      ['m1', 'arm', false],
      ['m2', 'left', true],
      ['m3', 'right', true],
    ],
  );
  assert.equal(roleMotor(roles, 'arm')?.auto, false);
  assert.equal(roleMotor(roles, 'intake'), undefined);
});

test('explicit unused motors take no auto slot', () => {
  const robot = mkRobot('Unused', [
    mkPart('v5-motor', { id: 'm1', port: '1', label: 'One', role: 'unused' }),
    mkPart('v5-motor', { id: 'm2', port: '2', label: 'Two' }),
    mkPart('v5-motor', { id: 'm3', port: '3', label: 'Three' }),
  ]);
  const roles = resolveMotorRoles(robot);
  assert.deepEqual(
    roles.map((r) => [r.placed.id, r.role, r.auto]),
    [
      ['m1', 'unused', false],
      ['m2', 'left', true],
      ['m3', 'right', true],
    ],
  );
});

test('duplicate explicit roles are kept for the check to report', () => {
  const robot = mkRobot('Dupes', [
    mkPart('v5-motor', { id: 'm1', port: '1', label: 'One', role: 'left' }),
    mkPart('v5-motor', { id: 'm2', port: '2', label: 'Two', role: 'left' }),
    mkPart('v5-motor', { id: 'm3', port: '3', label: 'Three' }),
  ]);
  const roles = resolveMotorRoles(robot);
  assert.deepEqual(
    roles.map((r) => [r.placed.id, r.role, r.auto]),
    [
      ['m1', 'left', false],
      ['m2', 'left', false],
      ['m3', 'right', true],
    ],
  );
});

test('explicit arm and intake motors leave no drive pair', () => {
  const robot = mkRobot('No drive', [
    mkPart('v5-motor', { id: 'm1', port: '1', label: 'One', role: 'arm' }),
    mkPart('v5-motor', { id: 'm2', port: '2', label: 'Two', role: 'intake' }),
  ]);
  const roles = resolveMotorRoles(robot);
  assert.equal(roleMotor(roles, 'left'), undefined);
  assert.equal(roleMotor(roles, 'right'), undefined);
  assert.equal(roleMotor(roles, 'arm')?.placed.id, 'm1');
  assert.equal(roleMotor(roles, 'intake')?.placed.id, 'm2');
});

test('checkRobot returns no items for an empty robot', () => {
  assert.deepEqual(checkRobot(mkRobot('Empty', [])), []);
});

test('checkRobot returns no items for a complete V5 robot', () => {
  assert.deepEqual(checkRobot(v5ArmRobot()), []);
});

test('checkRobot finds a missing Robot Brain', () => {
  const robot = mkRobot('No brain', [
    mkPart('v5-battery', { id: 'battery', label: 'Battery' }),
    mkPart('v5-motor', { id: 'm1', port: '1', label: 'Left motor' }),
  ]);
  const items = checkRobot(robot);
  const item = items.find((i) => i.id === 'brain-none');
  assert.ok(item, 'brain-none item is expected');
  assert.equal(item.level, 'warn');
  assert.match(item.detail, /Add a V5 Robot Brain/);
  assert.ok(!items.some((i) => i.id === 'battery-v5'));
});

test('checkRobot finds more than one Robot Brain', () => {
  const parts = [...v5ArmParts(), mkPart('v5-brain', { id: 'brain2', x: 12, y: 8, label: 'Brain 2' })];
  const items = checkRobot(mkRobot('Two brains', parts));
  const item = items.find((i) => i.id === 'brain-many');
  assert.ok(item);
  assert.equal(item.level, 'error');
  assert.equal(item.partId, 'brain2');
  assert.ok(!items.some((i) => i.id === 'brain-none'));
});

test('checkRobot warns about mixed kits and the missing other Brain', () => {
  const robot = mkRobot('Mixed', [
    mkPart('v5-brain', { id: 'brain', label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', label: 'Battery' }),
    mkPart('iq-motor', { id: 'iqm', port: '1', label: 'IQ motor' }),
  ]);
  const items = checkRobot(robot);
  assert.ok(items.some((i) => i.id === 'mixed-kits' && i.level === 'warn'));
  assert.ok(items.some((i) => i.id === 'brain-iq'));
});

test('checkRobot warns about a missing V5 Robot Battery', () => {
  const parts = v5DriveParts().filter((p) => p.id !== 'battery');
  const items = checkRobot(mkRobot('No battery', parts));
  assert.ok(items.some((i) => i.id === 'battery-v5' && i.level === 'warn'));
});

test('checkRobot reports a part with no Brain port', () => {
  const robot = mkRobot('No port', [
    mkPart('v5-brain', { id: 'brain', label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', label: 'Battery' }),
    mkPart('v5-motor', { id: 'm1', port: '', label: 'Drive motor' }),
    mkPart('v5-motor', { id: 'm2', port: '2', label: 'Other motor' }),
  ]);
  const items = checkRobot(robot);
  const item = items.find((i) => i.id === 'port-empty-m1');
  assert.ok(item);
  assert.equal(item.level, 'warn');
  assert.match(item.title, /Drive motor has no Brain port/);
  assert.equal(item.partId, 'm1');
});

test('checkRobot reports two parts on the same port', () => {
  const robot = mkRobot('Shared port', [
    mkPart('v5-brain', { id: 'brain', label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', label: 'Battery' }),
    mkPart('v5-motor', { id: 'm1', port: '2', label: 'Left motor' }),
    mkPart('v5-inertial', { id: 'gyro', port: '2', label: 'Gyro' }),
  ]);
  const items = checkRobot(robot);
  const item = items.find((i) => i.id === 'port-dupe-2');
  assert.ok(item);
  assert.equal(item.level, 'error');
  assert.match(item.title, /Port 2 is used by 2 parts/);
  assert.match(item.detail, /Left motor, Gyro share Port 2/);
  assert.equal(item.partId, 'gyro');
});

test('checkRobot reports two motors set to the same role', () => {
  const robot = mkRobot('Dupe role', [
    mkPart('v5-brain', { id: 'brain', label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', label: 'Battery' }),
    mkPart('v5-motor', { id: 'm1', port: '1', label: 'First', role: 'left' }),
    mkPart('v5-motor', { id: 'm2', port: '2', label: 'Second', role: 'left' }),
    mkPart('v5-motor', { id: 'm3', port: '3', label: 'Third' }),
  ]);
  const items = checkRobot(robot);
  const item = items.find((i) => i.id === 'role-dupe-left');
  assert.ok(item);
  assert.equal(item.level, 'error');
  assert.match(item.title, /2 motors are set to left drive/);
  assert.equal(item.partId, 'm2');
  assert.ok(!items.some((i) => i.id === 'drive-roles'), 'a right motor exists via auto fill');
});

test('checkRobot accepts a four-motor drive with two motors on each side', () => {
  const robot = mkRobot('Four motor drive', [
    mkPart('v5-brain', { id: 'b', label: 'Brain' }),
    mkPart('v5-battery', { id: 'bat', label: 'Battery' }),
    mkPart('v5-motor', { id: 'm1', port: '1', label: 'L1', role: 'left' }),
    mkPart('v5-motor', { id: 'm2', port: '2', label: 'L2', role: 'left' }),
    mkPart('v5-motor', { id: 'm3', port: '3', label: 'R1', role: 'right' }),
    mkPart('v5-motor', { id: 'm4', port: '4', label: 'R2', role: 'right' }),
  ]);
  const items = checkRobot(robot);
  assert.equal(items.some((i) => i.id.startsWith('role-dupe')), false);
  assert.equal(items.some((i) => i.id === 'drive-roles'), false);
  assert.deepEqual(items, []);
});

test('checkRobot reports an incomplete drive pair', () => {
  const robot = mkRobot('No drive pair', [
    mkPart('v5-brain', { id: 'brain', label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', label: 'Battery' }),
    mkPart('v5-motor', { id: 'm1', port: '1', label: 'Arm motor', role: 'arm' }),
    mkPart('v5-motor', { id: 'm2', port: '2', label: 'Intake motor', role: 'intake' }),
  ]);
  const items = checkRobot(robot);
  const item = items.find((i) => i.id === 'drive-roles');
  assert.ok(item);
  assert.equal(item.level, 'warn');
  assert.match(item.detail, /left drive or right drive/);
  assert.equal(item.partId, 'm1');
});

test('checkRobot puts errors before warnings', () => {
  const robot = mkRobot('Sort', [
    mkPart('v5-brain', { id: 'brain', label: 'Brain' }),
    mkPart('v5-motor', { id: 'm1', port: '2', label: 'A' }),
    mkPart('v5-motor', { id: 'm2', port: '2', label: 'B' }),
  ]);
  const items = checkRobot(robot);
  assert.ok(items.length >= 2);
  assert.equal(items[0].level, 'error');
  assert.equal(items[0].id, 'port-dupe-2');
  assert.ok(items.some((i) => i.level === 'warn' && i.id === 'battery-v5'));
});

test('a V5 robot with shared wheels still passes the robot check', () => {
  const parts = [...v5DriveParts(), mkPart('wheel', { id: 'wheel1', x: 3, y: 4, label: 'Wheel' })];
  assert.deepEqual(checkRobot(mkRobot('V5 with wheels', parts)), []);
});

test('a V5 robot with a Bumper Switch still passes the robot check', () => {
  assert.deepEqual(checkRobot(v5BumperRobot()), []);
  assert.deepEqual(checkRobot(v5BumperRobot('b')), []);
});

test('checkRobot reports two Bumper Switches on the same 3-wire port', () => {
  const parts = v5DriveParts();
  parts.push(mkPart('bumper', { id: 'bumper1', x: 10, y: 3, label: 'Front bumper', wire: 'a' }));
  parts.push(mkPart('bumper', { id: 'bumper2', x: 12, y: 3, label: 'Rear bumper', wire: 'a' }));
  const items = checkRobot(mkRobot('Two bumpers', parts));
  const item = items.find((i) => i.id === 'wire-dupe-a');
  assert.ok(item, 'wire-dupe-a error is expected');
  assert.equal(item.level, 'error');
  assert.equal(item.partId, 'bumper2');
  assert.match(item.title, /3-wire port A is used by 2 Bumper Switches/);
  assert.match(item.detail, /Front bumper, Rear bumper share 3-wire port A/);

  const split = v5DriveParts();
  split.push(mkPart('bumper', { id: 'bumper1', x: 10, y: 3, label: 'Front bumper', wire: 'a' }));
  split.push(mkPart('bumper', { id: 'bumper2', x: 12, y: 3, label: 'Rear bumper', wire: 'b' }));
  assert.deepEqual(checkRobot(mkRobot('Split bumpers', split)), []);
});

test('an IQ robot with shared wheels still passes the robot check', () => {
  assert.deepEqual(checkRobot(iqRobot(true)), []);
});

test('checkRobot warns that the Bumper Switch is not wired on IQ only', () => {
  const robot = mkRobot('IQ bumper', [
    mkPart('iq-brain', { id: 'iqbrain', label: 'IQ Brain' }),
    mkPart('iq-motor', { id: 'iqm', port: '1', label: 'Motor' }),
    mkPart('bumper', { id: 'bumper', port: '2', label: 'Bumper' }),
  ]);
  const items = checkRobot(robot);
  const item = items.find((i) => i.id === 'iq-bumper');
  assert.ok(item, 'iq-bumper warning is expected');
  assert.equal(item.level, 'warn');
  assert.equal(item.partId, 'bumper');
  assert.ok(!items.some((i) => i.id === 'mixed-kits'), 'shared Bumper Switch must not count as V5');
  assert.ok(!items.some((i) => i.id === 'battery-v5'), 'IQ robots do not need a V5 battery');
});

test('an IQ robot with the IQ Bumper Switch passes the robot check', () => {
  const parts = [...iqRobotParts(), mkPart('iq-bumper', { id: 'iqb', x: 10, y: 3, port: '6', label: 'Bumper' })];
  assert.deepEqual(checkRobot(mkRobot('IQ smart bumper', parts)), []);
});

test('checkRobot still warns about a V5 Bumper Switch on an IQ robot', () => {
  const robot = mkRobot('IQ with V5 bumper', [
    mkPart('iq-brain', { id: 'iqbrain', label: 'IQ Brain' }),
    mkPart('iq-motor', { id: 'iqm', port: '1', label: 'Motor' }),
    mkPart('bumper', { id: 'bumper', port: '2', label: 'Bumper' }),
    mkPart('iq-bumper', { id: 'iqb', port: '3', label: 'IQ Bumper' }),
  ]);
  const item = checkRobot(robot).find((i) => i.id === 'iq-bumper');
  assert.ok(item, 'the V5 bumper warning is still expected');
  assert.match(item!.detail, /Add the IQ Bumper Switch/);
});

test('all starter templates pass the robot check', () => {
  for (const tpl of TEMPLATES) {
    const robot = buildRobotFromTemplate(tpl, tpl.name);
    assert.deepEqual(checkRobot(robot), [], `template ${tpl.id} should have no check items`);
  }
});
