import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCode } from '../src/codeCheck.ts';
import { localFixCode } from '../src/localFix.ts';
import { iqRobot, mkPart, mkRobot, v5BumperRobot, v5Drive } from './helpers.ts';

function counts(robot: ReturnType<typeof v5Drive>, code: string): { errors: number; total: number } {
  const result = checkCode(robot, code);
  return {
    errors: result.warnings.filter((w) => w.level === 'error').length,
    total: result.warnings.length,
  };
}

test('local fix adds a missing import and Brain line', () => {
  const robot = v5Drive();
  const code = 'left = Motor(Ports.PORT1)\nright = Motor(Ports.PORT2)\n';
  const res = localFixCode(robot, code);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.code, /^from vex import \*/m);
  assert.match(res.code, /^brain = Brain\(\)$/m);
  assert.deepEqual(checkCode(robot, res.code).warnings, []);
  assert.ok(res.changes.some((c) => c.includes('from vex import')));
  assert.ok(res.changes.some((c) => c.includes('brain = Brain()')));
});

test('local fix renames GPS to Gps and leaves comments and strings alone', () => {
  const robot = mkRobot('GPS Bot', [mkPart('v5-brain', { id: 'brain' }), mkPart('v5-gps', { port: '5' })]);
  const code = [
    'from vex import *',
    'brain = Brain()',
    '# GPS( in a comment stays the same',
    'msg = "GPS(Ports.PORT1)"',
    'gps = GPS(Ports.PORT5)',
  ].join('\n');
  assert.equal(counts(robot, code).errors, 1);
  const res = localFixCode(robot, code);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.code, /^gps = Gps\(Ports\.PORT5\)$/m);
  assert.match(res.code, /# GPS\( in a comment stays the same/);
  assert.match(res.code, /msg = "GPS\(Ports\.PORT1\)"/);
  assert.deepEqual(checkCode(robot, res.code).warnings, []);
});

test('local fix renames TouchLED to Touchled', () => {
  const robot = mkRobot('Touch Bot', [mkPart('iq-brain', { id: 'brain' }), mkPart('iq-touch', { port: '5' })]);
  const code = ['from vex import *', 'brain = Brain()', 'touch = TouchLED(Ports.PORT5)'].join('\n');
  assert.equal(counts(robot, code).errors, 1);
  const res = localFixCode(robot, code);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.code, /^touch = Touchled\(Ports\.PORT5\)$/m);
  assert.deepEqual(checkCode(robot, res.code).warnings, []);
});

test('local fix changes Gyro to Inertial on V5', () => {
  const robot = v5Drive();
  const code = ['from vex import *', 'brain = Brain()', 'gyro = Gyro(Ports.PORT3)', 'gyro.calibrate()'].join('\n');
  assert.equal(counts(robot, code).errors, 1);
  const res = localFixCode(robot, code);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.code, /^gyro = Inertial\(Ports\.PORT3\)$/m);
  assert.deepEqual(checkCode(robot, res.code).warnings, []);
});

test('local fix replaces GearSetting with a ratio number on IQ', () => {
  const robot = iqRobot();
  const code = [
    'from vex import *',
    'brain = Brain()',
    'left = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)',
    'right = Motor(Ports.PORT2, GearSetting.RATIO_18_1, True)',
  ].join('\n');
  assert.equal(counts(robot, code).errors, 2);
  const res = localFixCode(robot, code);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.code, /^left = Motor\(Ports\.PORT1, 1\.0, False\)$/m);
  assert.match(res.code, /^right = Motor\(Ports\.PORT2, 1\.0, True\)$/m);
  assert.deepEqual(checkCode(robot, res.code).warnings, []);
});

test('local fix removes the Controller argument on IQ', () => {
  const robot = iqRobot();
  const code = [
    'from vex import *',
    'brain = Brain()',
    'controller = Controller(PRIMARY)',
    'if controller.buttonEUp.pressing():',
    '    wait(20, MSEC)',
  ].join('\n');
  assert.equal(counts(robot, code).errors, 1);
  const res = localFixCode(robot, code);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.code, /^controller = Controller\(\)$/m);
  assert.deepEqual(checkCode(robot, res.code).warnings, []);
});

test('local fix adds a missing controller line for the robot platform', () => {
  const v5 = v5Drive();
  const v5Code = [
    'from vex import *',
    'brain = Brain()',
    'def driver():',
    '    if controller.buttonA.pressing():',
    '        wait(10, MSEC)',
  ].join('\n');
  const res = localFixCode(v5, v5Code);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.code, /^controller = Controller\(PRIMARY\)$/m);
  assert.deepEqual(checkCode(v5, res.code).warnings, []);

  const iq = iqRobot();
  const iqCode = [
    'from vex import *',
    'brain = Brain()',
    'def driver():',
    '    if controller.buttonEUp.pressing():',
    '        wait(10, MSEC)',
  ].join('\n');
  const iqRes = localFixCode(iq, iqCode);
  assert.equal(iqRes.ok, true);
  if (!iqRes.ok) return;
  assert.match(iqRes.code, /^controller = Controller\(\)$/m);
  assert.deepEqual(checkCode(iq, iqRes.code).warnings, []);
});

test('local fix changes SmartDrive to DriveTrain when the robot has no gyro', () => {
  const robot = mkRobot('No Gyro', [
    mkPart('v5-brain', { id: 'brain' }),
    mkPart('v5-battery', { id: 'battery' }),
    mkPart('v5-motor', { id: 'left', port: '1', label: 'Left motor' }),
    mkPart('v5-motor', { id: 'right', port: '2', label: 'Right motor' }),
  ]);
  const code = [
    'from vex import *',
    'brain = Brain()',
    'left = Motor(Ports.PORT1)',
    'right = Motor(Ports.PORT2)',
    'drivetrain = SmartDrive(left, right, left, 319.19, 295, 40, MM, 1)',
    'drivetrain.drive_for(FORWARD, 12, INCHES)',
  ].join('\n');
  assert.ok(counts(robot, code).total >= 1);
  const res = localFixCode(robot, code);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.code, /^drivetrain = DriveTrain\(left, right, 319\.19, 295, 40, MM, 1\)$/m);
  assert.deepEqual(checkCode(robot, res.code).warnings, []);
});

test('local fix matches a device class to the part on that port', () => {
  const robot = mkRobot('Gyro Bot', [
    mkPart('v5-brain', { id: 'brain' }),
    mkPart('v5-inertial', { id: 'gyro', port: '3', label: 'Gyro' }),
  ]);
  const code = ['from vex import *', 'brain = Brain()', 'gyro = Distance(Ports.PORT3)'].join('\n');
  assert.equal(counts(robot, code).errors, 1);
  const res = localFixCode(robot, code);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.code, /^gyro = Inertial\(Ports\.PORT3\)$/m);
  assert.deepEqual(checkCode(robot, res.code).warnings, []);
});

test('local fix moves a device line above its first use', () => {
  const robot = mkRobot('Distance Bot', [
    mkPart('v5-brain', { id: 'brain' }),
    mkPart('v5-distance', { id: 'distance', port: '4', label: 'Distance' }),
  ]);
  const code = [
    'from vex import *',
    'brain = Brain()',
    'distance_sensor.object_distance(MM)',
    'distance_sensor = Distance(Ports.PORT4)',
  ].join('\n');
  assert.ok(counts(robot, code).total >= 1);
  const res = localFixCode(robot, code);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.code, /distance_sensor = Distance\(Ports\.PORT4\)\ndistance_sensor\.object_distance\(MM\)/);
  assert.deepEqual(checkCode(robot, res.code).warnings, []);
});

test('local fix reports when no safe fix exists', () => {
  const robot = v5Drive();
  const code = ['from vex import *', 'brain = Brain()', 'left = Motor(Ports.PORT9)'].join('\n');
  assert.ok(counts(robot, code).total >= 1);
  const res = localFixCode(robot, code);
  assert.equal(res.ok, false);
  if (res.ok) return;
  assert.match(res.reason, /No simple automatic fix/i);
});

test('local fix rejects a change that would not reduce the problems', () => {
  const robot = v5Drive();
  const code = ['from vex import *', 'brain = Brain()', 'gyro = Gyro(Ports.PORT99)', 'gyro.calibrate()'].join('\n');
  assert.equal(counts(robot, code).errors, 1);
  const res = localFixCode(robot, code);
  assert.equal(res.ok, false);
  if (res.ok) return;
  assert.match(res.reason, /safely/i);
});

test('local fix does nothing for non-VEX code or clean code', () => {
  const robot = v5Drive();
  const plain = localFixCode(robot, 'print("hello")');
  assert.equal(plain.ok, false);
  if (!plain.ok) assert.match(plain.reason, /not VEXcode Python/i);

  const cleanCode = ['from vex import *', 'brain = Brain()'].join('\n');
  const clean = localFixCode(robot, cleanCode);
  assert.equal(clean.ok, false);
  if (!clean.ok) assert.match(clean.reason, /no problems/i);
});

test('local fix uses LF line endings and never adds errors or problems', () => {
  const cases: { robot: ReturnType<typeof v5Drive>; code: string }[] = [
    { robot: v5Drive(), code: 'left = Motor(Ports.PORT1)\r\nright = Motor(Ports.PORT2)\r\n' },
    {
      robot: v5Drive(),
      code: ['from vex import *', 'brain = Brain()', 'gyro = Gyro(Ports.PORT3)', 'gyro.calibrate()'].join('\r\n'),
    },
  ];
  for (const c of cases) {
    const before = counts(c.robot, c.code);
    const res = localFixCode(c.robot, c.code);
    assert.equal(res.ok, true);
    if (!res.ok) continue;
    assert.equal(res.code.includes('\r'), false);
    const after = counts(c.robot, res.code);
    assert.ok(after.total < before.total, `${before.total} -> ${after.total}`);
    assert.ok(after.errors <= before.errors, `${before.errors} -> ${after.errors}`);
  }
});

test('local fix matches the Bumper Switch line to the Builder 3-wire port', () => {
  const robot = v5BumperRobot('b');
  const code = ['from vex import *', 'brain = Brain()', 'bumper = Bumper(brain.three_wire_port.a)'].join('\n');
  assert.ok(counts(robot, code).errors >= 1);
  const res = localFixCode(robot, code);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.code, /brain\.three_wire_port\.b/);
  assert.deepEqual(checkCode(robot, res.code).warnings, []);
});
