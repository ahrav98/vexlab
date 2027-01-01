import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCode } from '../src/codeCheck.ts';
import { localGenerateCode } from '../src/codegen.ts';
import {
  iqRobot,
  iqRobotParts,
  mkPart,
  mkRobot,
  noMotorRobot,
  oneMotorRobot,
  v5ArmRobot,
  v5BumperRobot,
  v5Drive,
} from './helpers.ts';

const HEAD = 'from vex import *\nbrain = Brain()\n';

function iqSmartBumperRobot() {
  const parts = iqRobotParts();
  parts.push(mkPart('iq-bumper', { id: 'iq-bumper', x: 10, y: 3, port: '6', label: 'Bumper' }));
  return mkRobot('IQ Smart Bumper', parts);
}

test('built-in generated code passes the code checker for V5, IQ, and match programs', () => {
  const cases: { robot: ReturnType<typeof v5Drive>; request: string; match?: boolean }[] = [
    { robot: v5Drive(), request: 'drive forward 24 inches' },
    { robot: v5Drive(), request: 'turn right 90 degrees' },
    { robot: v5Drive(), request: 'drive forward 2 tiles' },
    { robot: v5Drive(), request: 'drive forward 2 tiles', match: true },
    { robot: v5ArmRobot(), request: 'turn the arm 90 degrees' },
    { robot: v5ArmRobot(), request: 'drive forward until an object is near' },
    { robot: v5ArmRobot(), request: 'lift the arm and spin the intake' },
    { robot: v5BumperRobot(), request: 'drive forward until the bumper is pressed' },
    { robot: v5BumperRobot('c'), request: 'drive forward until the bumper is pressed' },
    { robot: iqRobot(), request: 'drive forward 2 tiles' },
    { robot: iqRobot(), request: 'drive until an object is near' },
    { robot: iqSmartBumperRobot(), request: 'drive forward until the bumper is pressed' },
    { robot: oneMotorRobot(), request: 'spin the motor forward' },
    { robot: noMotorRobot(), request: 'hello' },
  ];
  for (const c of cases) {
    const res = localGenerateCode(c.robot, c.request, { match: Boolean(c.match) });
    const out = checkCode(c.robot, res.code);
    assert.equal(out.applicable, true, `${c.robot.name}: ${c.request}`);
    assert.deepEqual(out.warnings, [], `${c.robot.name}: ${c.request} -> ${JSON.stringify(out.warnings)}`);
  }
});

test('plain Python and empty code are not checked', () => {
  assert.deepEqual(checkCode(v5Drive(), ''), { applicable: false, warnings: [] });
  assert.deepEqual(checkCode(v5Drive(), 'def add(a, b):\n    return a + b\n'), { applicable: false, warnings: [] });
  assert.equal(checkCode(v5Drive(), "print('hello')").applicable, false);
  assert.equal(checkCode(v5Drive(), 'page_mm = 10\nratio_percent = page_mm * 5\n').applicable, false);
});

test('devices and drivetrains used without a creation line are reported', () => {
  const noDrive = checkCode(
    v5Drive(),
    `${HEAD}left = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)\nright = Motor(Ports.PORT2, GearSetting.RATIO_18_1, True)\ndrivetrain.drive_for(FORWARD, 12, INCHES, 50, PERCENT)\n`,
  );
  assert.equal(noDrive.warnings.length, 1);
  assert.equal(noDrive.warnings[0].line, 5);
  assert.match(noDrive.warnings[0].message, /drivetrain is used here, but no line creates it/);

  const noMotor = checkCode(v5Drive(), `${HEAD}left_motor.spin(FORWARD, 50, PERCENT)\n`);
  assert.equal(noMotor.warnings.length, 1);
  assert.equal(noMotor.warnings[0].line, 3);
  assert.match(noMotor.warnings[0].message, /'left_motor' is used here, but no line creates it/);

  // A function parameter is a created object, so it must not be flagged.
  const param = checkCode(v5Drive(), `${HEAD}def spin_it(motor):\n    motor.spin(FORWARD, 50, PERCENT)\n`);
  assert.deepEqual(param.warnings, []);

  // One warning per missing receiver, not one per line.
  const twice = checkCode(v5Drive(), `${HEAD}drivetrain.drive_for(FORWARD, 12, INCHES, 50, PERCENT)\ndrivetrain.stop()\n`);
  assert.equal(twice.warnings.length, 1);
});

test('a device used before its creation line gets a warning', () => {
  const motorCode = [
    'from vex import *',
    'brain = Brain()',
    'left_motor.spin(FORWARD, 50, PERCENT)',
    'left_motor = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)',
    '',
  ].join('\n');
  const motor = checkCode(v5Drive(), motorCode);
  assert.equal(motor.warnings.length, 1);
  assert.equal(motor.warnings[0].line, 3);
  assert.equal(motor.warnings[0].level, 'warn');
  assert.match(motor.warnings[0].message, /'left_motor' is used before its creation line/);
  assert.match(motor.warnings[0].message, /created on line 4/);

  const torqueCode = [
    'from vex import *',
    'brain = Brain()',
    'left_motor.set_max_torque(50, PERCENT)',
    'left_motor = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)',
    '',
  ].join('\n');
  const torque = checkCode(v5Drive(), torqueCode);
  assert.equal(torque.warnings.length, 1);
  assert.equal(torque.warnings[0].line, 3);
  assert.equal(torque.warnings[0].level, 'warn');

  const helperCode = [
    'from vex import *',
    'brain = Brain()',
    'def spin_later():',
    '    left_motor.spin(FORWARD, 50, PERCENT)',
    'left_motor = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)',
    '',
  ].join('\n');
  assert.deepEqual(checkCode(v5Drive(), helperCode).warnings, []);

  const driveCode = [
    'from vex import *',
    'brain = Brain()',
    'left_motor = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)',
    'right_motor = Motor(Ports.PORT2, GearSetting.RATIO_18_1, True)',
    'drivetrain.drive_for(FORWARD, 12, INCHES, 50, PERCENT)',
    'drivetrain = DriveTrain(left_motor, right_motor, 319.19, 295, 40, MM, 1)',
    '',
  ].join('\n');
  const drive = checkCode(v5Drive(), driveCode);
  assert.equal(drive.warnings.length, 1);
  assert.equal(drive.warnings[0].line, 5);
  assert.equal(drive.warnings[0].level, 'warn');
  assert.match(drive.warnings[0].message, /drivetrain is used before its creation line/);
  assert.match(drive.warnings[0].message, /created on line 6/);
});

test('colons inside brackets are not treated as block starts', () => {
  const dict = checkCode(v5Drive(), `${HEAD}cfg = {\n    "a":\n    1,\n}\n`);
  assert.deepEqual(dict.warnings, []);
  const lambda = checkCode(v5Drive(), `${HEAD}fn = (\n    lambda x:\n    x + 1\n)\n`);
  assert.deepEqual(lambda.warnings, []);
  const topBlock = checkCode(v5Drive(), `${HEAD}if True:\nbrain.screen.print("x")\n`);
  assert.equal(topBlock.warnings.length, 1);
});

test('missing import and Brain are reported on line 1', () => {
  const out = checkCode(v5Drive(), 'motor = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)\nmotor.spin(FORWARD, 50, PERCENT)');
  assert.equal(out.applicable, true);
  const messages = out.warnings.filter((w) => w.line === 1).map((w) => w.message);
  assert.ok(messages.some((m) => m.includes("from vex import *")));
  assert.ok(messages.some((m) => m.includes('brain = Brain()')));
});

test('a Brain with a custom variable name is accepted', () => {
  const code = [
    'from vex import *',
    'my_brain = Brain()',
    'my_brain.screen.print("Hello")',
    'wait(1, SECONDS)',
    '',
  ].join('\n');
  assert.deepEqual(checkCode(v5Drive(), code).warnings, []);

  const multiline = [
    'from vex import *',
    'my_brain = Brain(',
    ')',
    'wait(1, SECONDS)',
    '',
  ].join('\n');
  assert.deepEqual(checkCode(v5Drive(), multiline).warnings, []);
});

test('comments and strings do not create false warnings', () => {
  const code = [
    'from vex import *',
    'brain = Brain()',
    '# left = Motor(Ports.PORT99, GearSetting.RATIO_18_1, False)',
    'brain.screen.print("Use Motor(Ports.PORT99) here")',
    '',
  ].join('\n');
  assert.deepEqual(checkCode(v5Drive(), code).warnings, []);
});

test('a port that is not set on the robot and an out-of-range port are errors', () => {
  const missing = checkCode(oneMotorRobot(), `${HEAD}m = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)\nd = Distance(Ports.PORT4)\n`);
  assert.equal(missing.warnings.length, 1);
  assert.equal(missing.warnings[0].line, 4);
  assert.match(missing.warnings[0].message, /No part is set to Port 4/);

  const v5Range = checkCode(v5Drive(), `${HEAD}m = Motor(Ports.PORT22, GearSetting.RATIO_18_1, False)\n`);
  assert.equal(v5Range.warnings.length, 1);
  assert.match(v5Range.warnings[0].message, /Port 22 does not exist\. V5 has ports 1 to 21/);

  const iqRange = checkCode(iqRobot(), `${HEAD}m = Motor(Ports.PORT13, 1.0, False)\n`);
  assert.equal(iqRange.warnings.length, 1);
  assert.match(iqRange.warnings[0].message, /Port 13 does not exist\. IQ \(2nd gen\) has ports 1 to 12/);
});

test('device type must match the part on that port', () => {
  const out = checkCode(v5Drive(), `${HEAD}looker = Distance(Ports.PORT3)\n`);
  assert.equal(out.warnings.length, 1);
  assert.equal(out.warnings[0].line, 3);
  assert.match(out.warnings[0].message, /Port 3 has V5 Inertial Sensor/);
  assert.match(out.warnings[0].message, /use 'Inertial\(Ports\.PORT3\)' instead/);
});

test('a port used twice in code is reported on the later line', () => {
  const code = [
    'from vex import *',
    'brain = Brain()',
    'left = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)',
    'spare = Motor(Ports.PORT1, GearSetting.RATIO_18_1, True)',
    'spare.spin(FORWARD, 50, PERCENT)',
    '',
  ].join('\n');
  const out = checkCode(v5Drive(), code);
  assert.equal(out.warnings.length, 1);
  assert.equal(out.warnings[0].line, 4);
  assert.match(out.warnings[0].message, /Port 1 is already used on line 3/);
});

test('a device needs a Brain port, except the IQ Inertial() brain sensor', () => {
  const noPort = checkCode(v5Drive(), `${HEAD}m = Motor(GearSetting.RATIO_18_1, False)\n`);
  assert.equal(noPort.warnings.length, 1);
  assert.match(noPort.warnings[0].message, /Add a Brain port to this Motor/);

  const iqBuiltIn = checkCode(iqRobot(), `${HEAD}gyro = Inertial()\nwhile True:\n    wait(20, MSEC)\n`);
  assert.deepEqual(iqBuiltIn.warnings, []);

  const v5Inertial = checkCode(v5Drive(), `${HEAD}gyro = Inertial()\n`);
  assert.equal(v5Inertial.warnings.length, 1);
  assert.match(v5Inertial.warnings[0].message, /Add a Brain port/);
});

test('platform rules: Gyro on V5, GearSetting on IQ, and Competition on IQ', () => {
  const v5Gyro = checkCode(v5Drive(), `${HEAD}gyro = Gyro(Ports.PORT3)\n`);
  assert.equal(v5Gyro.warnings.length, 1);
  assert.match(v5Gyro.warnings[0].message, /V5 robots use 'Inertial\(Ports\.PORTn\)' for the gyro, not 'Gyro\(\.\.\.\)'/);

  const iqGear = checkCode(iqRobot(), `${HEAD}left = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)\n`);
  assert.equal(iqGear.warnings.length, 1);
  assert.match(iqGear.warnings[0].message, /IQ motors use a ratio number/);

  const iqMatch = checkCode(
    iqRobot(),
    `${HEAD}def autonomous():\n    wait(1, SECONDS)\ncompetition = Competition(autonomous)\n`,
  );
  assert.equal(iqMatch.warnings.length, 1);
  assert.equal(iqMatch.warnings[0].line, 5);
  assert.match(iqMatch.warnings[0].message, /VEX IQ has no 'Competition' class/);
});

test('controller names follow the V5 and IQ APIs', () => {
  const iqCode = [
    'from vex import *',
    'brain = Brain()',
    'controller = Controller(PRIMARY)',
    'def driver_control():',
    '    x = controller.axis1.position()',
    '    y = controller.buttonA.pressing()',
    '',
  ].join('\n');
  const iq = checkCode(iqRobot(), iqCode);
  assert.deepEqual(
    iq.warnings.map((w) => w.line),
    [3, 5, 6],
  );
  assert.match(iq.warnings[0].message, /IQ controllers use 'Controller\(\)' with no argument/);
  assert.match(iq.warnings[1].message, /IQ controller axes are 'axisA'/);
  assert.match(iq.warnings[2].message, /IQ controllers have no 'buttonA'/);

  const v5Code = [
    'from vex import *',
    'brain = Brain()',
    'controller = Controller(PRIMARY)',
    'def driver_control():',
    '    x = controller.axisA.position()',
    '    y = controller.buttonEUp.pressing()',
    '    z = controller.buttonL3.pressing()',
    '',
  ].join('\n');
  const v5 = checkCode(v5Drive(), v5Code);
  assert.deepEqual(
    v5.warnings.map((w) => w.line),
    [5, 6, 7],
  );
  assert.match(v5.warnings[0].message, /V5 controller axes are 'axis1' to 'axis4'/);
  assert.match(v5.warnings[1].message, /V5 controllers have no 'buttonEUp'/);
  assert.match(v5.warnings[2].message, /V5 controllers have no 'buttonL3'/);

  const noDecl = checkCode(v5Drive(), `${HEAD}def driver_control():\n    x = controller.axis3.position()\n`);
  assert.equal(noDecl.warnings.length, 1);
  assert.equal(noDecl.warnings[0].line, 4);
  assert.match(noDecl.warnings[0].message, /Create the controller first: 'controller = Controller\(PRIMARY\)'/);
});

test('Gps and Touchled class names are checked against their ports', () => {
  const gpsRobot = mkRobot('GPS Bot', [
    mkPart('v5-brain', { id: 'b1', label: 'Brain' }),
    mkPart('v5-gps', { id: 'g1', port: '1', label: 'GPS' }),
  ]);
  const gps = checkCode(gpsRobot, `${HEAD}gps = GPS(Ports.PORT1)\n`);
  assert.equal(gps.warnings.length, 1);
  assert.match(gps.warnings[0].message, /The V5 GPS class is 'Gps', not 'GPS'/);

  const goodGps = checkCode(gpsRobot, `${HEAD}gps = Gps(Ports.PORT1)\n`);
  assert.deepEqual(goodGps.warnings, []);

  const touchRobot = mkRobot('Touch Bot', [
    mkPart('iq-brain', { id: 'b2', label: 'IQ Brain' }),
    mkPart('iq-touch', { id: 't1', port: '1', label: 'Touch LED' }),
  ]);
  const touch = checkCode(touchRobot, `${HEAD}led = TouchLED(Ports.PORT1)\n`);
  assert.equal(touch.warnings.length, 1);
  assert.match(touch.warnings[0].message, /The IQ Touch LED class is 'Touchled', not 'TouchLED'/);
  assert.deepEqual(checkCode(touchRobot, `${HEAD}led = Touchled(Ports.PORT1)\n`).warnings, []);
});

test('Bumper Switch matches V5 3-wire use and is rejected on IQ or a robot without one', () => {
  const good = `${HEAD}bumper = Bumper(brain.three_wire_port.a)\n`;
  assert.deepEqual(checkCode(v5BumperRobot(), good).warnings, []);

  const noBumper = checkCode(v5Drive(), good);
  assert.equal(noBumper.warnings.length, 1);
  assert.match(noBumper.warnings[0].message, /This robot has no Bumper Switch/);

  const iqBumper = checkCode(iqRobot(), good);
  assert.equal(iqBumper.warnings.length, 1);
  assert.match(iqBumper.warnings[0].message, /which V5 only has/);

  const wrongPort = checkCode(v5BumperRobot(), `${HEAD}bumper = Bumper(Ports.PORT1)\n`);
  assert.equal(wrongPort.warnings.length, 1);
  assert.match(wrongPort.warnings[0].message, /plugs into a 3-wire port: 'Bumper\(brain\.three_wire_port\.a\)'/);
});

test('Bumper Switch 3-wire port in code must match the port set in the Builder', () => {
  const robot = v5BumperRobot('b');
  assert.deepEqual(checkCode(robot, `${HEAD}bumper = Bumper(brain.three_wire_port.b)\n`).warnings, []);

  const mismatch = checkCode(robot, `${HEAD}bumper = Bumper(brain.three_wire_port.a)\n`);
  assert.equal(mismatch.warnings.length, 1);
  assert.equal(mismatch.warnings[0].level, 'error');
  assert.match(
    mismatch.warnings[0].message,
    /Bumper Switch is set to 3-wire port B in the Builder, but this line uses port A\./,
  );

  const outOfRange = checkCode(robot, `${HEAD}bumper = Bumper(brain.three_wire_port.i)\n`);
  assert.equal(outOfRange.warnings.length, 1);
  assert.equal(outOfRange.warnings[0].level, 'error');
  assert.match(outOfRange.warnings[0].message, /3-wire port 'i' does not exist\. V5 has 3-wire ports A to H/);

  const missing = checkCode(robot, `${HEAD}bumper = Bumper(Ports.PORT1)\n`);
  assert.equal(missing.warnings.length, 1);
  assert.match(missing.warnings[0].message, /brain\.three_wire_port\.b/);

  // A second Bumper Switch can still use its own 3-wire port.
  const parts = v5BumperRobot('b').parts;
  parts.push(mkPart('bumper', { id: 'bumper2', x: 12, y: 3, label: 'Rear bumper', wire: 'c' }));
  const two = mkRobot('Two bumpers', parts);
  assert.deepEqual(checkCode(two, `${HEAD}rear = Bumper(brain.three_wire_port.c)\n`).warnings, []);
});

test('IQ Bumper Switch uses Bumper(Ports.PORTn) and is checked against the robot port', () => {
  const robot = iqSmartBumperRobot();
  assert.deepEqual(checkCode(robot, `${HEAD}bumper = Bumper(Ports.PORT6)\nbumper.pressing()\n`).warnings, []);

  const v5Style = checkCode(robot, `${HEAD}bumper = Bumper(brain.three_wire_port.a)\n`);
  assert.equal(v5Style.warnings.length, 1);
  assert.equal(v5Style.warnings[0].level, 'error');
  assert.match(v5Style.warnings[0].message, /which V5 only has/);
  assert.match(v5Style.warnings[0].message, /Bumper\(Ports\.PORTn\)/);

  const wrongPort = checkCode(robot, `${HEAD}bumper = Bumper(Ports.PORT1)\n`);
  assert.equal(wrongPort.warnings.length, 1);
  assert.equal(wrongPort.warnings[0].level, 'error');
  assert.match(wrongPort.warnings[0].message, /Port 1 has IQ Smart Motor.*does not match that part/);

  const missingPart = checkCode(iqRobot(), `${HEAD}bumper = Bumper(Ports.PORT6)\n`);
  assert.equal(missingPart.warnings.length, 1);
  assert.match(missingPart.warnings[0].message, /This robot has no IQ Bumper Switch/);
});

test('DriveTrain and SmartDrive use the robot left/right drive motors and gyro', () => {
  const base = [
    'from vex import *',
    'brain = Brain()',
    'left_motor = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)',
    'right_motor = Motor(Ports.PORT2, GearSetting.RATIO_18_1, True)',
    'arm_motor = Motor(Ports.PORT3, GearSetting.RATIO_18_1, False)',
    'intake_motor = Motor(Ports.PORT4, GearSetting.RATIO_18_1, False)',
    'gyro = Inertial(Ports.PORT5)',
  ];
  const swapped = checkCode(v5ArmRobot(), [...base, 'drivetrain = DriveTrain(arm_motor, right_motor, 319.19, 295, 40, MM, 1)', ''].join('\n'));
  assert.equal(swapped.warnings.length, 1);
  assert.equal(swapped.warnings[0].line, 8);
  assert.match(swapped.warnings[0].message, /should use the left drive motor \(Port 1\) and the right drive motor \(Port 2\)/);

  const badGyro = checkCode(
    v5ArmRobot(),
    [...base, 'drivetrain = SmartDrive(left_motor, right_motor, arm_motor, 319.19, 295, 40, MM, 1)', ''].join('\n'),
  );
  assert.equal(badGyro.warnings.length, 1);
  assert.match(badGyro.warnings[0].message, /SmartDrive needs the gyro variable as its third argument/);

  const notMotors = checkCode(v5ArmRobot(), [...base, 'drivetrain = DriveTrain(gyro, right_motor, 319.19, 295, 40, MM, 1)', ''].join('\n'));
  assert.match(notMotors.warnings[0].message, /The first two arguments of 'DriveTrain' must be motor variables/);

  const noGyroRobot = mkRobot('Two Motor Bot', [
    mkPart('v5-brain', { id: 'b3', label: 'Brain' }),
    mkPart('v5-motor', { id: 'm1', port: '1', label: 'Left' }),
    mkPart('v5-motor', { id: 'm2', port: '2', label: 'Right' }),
  ]);
  const noGyro = checkCode(
    noGyroRobot,
    [
      'from vex import *',
      'brain = Brain()',
      'left_motor = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)',
      'right_motor = Motor(Ports.PORT2, GearSetting.RATIO_18_1, True)',
      'drivetrain = SmartDrive(left_motor, right_motor, left_motor, 319.19, 295, 40, MM, 1)',
      '',
    ].join('\n'),
  );
  assert.equal(noGyro.warnings.length, 1);
  assert.match(noGyro.warnings[0].message, /This robot has no gyro sensor\. Use 'DriveTrain' instead of 'SmartDrive'/);
});

test('MotorGroup variables work as the two sides of a multi-motor SmartDrive', () => {
  const robot = mkRobot('Four motor bot', [
    mkPart('v5-brain', { id: 'b', label: 'Brain' }),
    mkPart('v5-motor', { id: 'm1', port: '1', role: 'left', label: 'Left 1' }),
    mkPart('v5-motor', { id: 'm2', port: '2', role: 'left', label: 'Left 2' }),
    mkPart('v5-motor', { id: 'm3', port: '3', role: 'right', label: 'Right 1' }),
    mkPart('v5-motor', { id: 'm4', port: '4', role: 'right', label: 'Right 2' }),
    mkPart('v5-inertial', { id: 'g', port: '10', label: 'Gyro' }),
  ]);
  const code = [
    'from vex import *',
    'brain = Brain()',
    'left_a = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)',
    'left_b = Motor(Ports.PORT2, GearSetting.RATIO_18_1, False)',
    'left_group = MotorGroup(left_a, left_b)',
    'right_a = Motor(Ports.PORT3, GearSetting.RATIO_18_1, False)',
    'right_b = Motor(Ports.PORT4, GearSetting.RATIO_18_1, False)',
    'right_group = MotorGroup(right_a, right_b)',
    'gyro = Inertial(Ports.PORT10)',
    'drivetrain = SmartDrive(left_group, right_group, gyro, 319.19, 295, 40, MM, 1)',
    '',
  ].join('\n');
  assert.deepEqual(checkCode(robot, code).warnings, []);

  const swapped = checkCode(robot, code.replace('SmartDrive(left_group, right_group', 'SmartDrive(right_group, left_group'));
  assert.equal(swapped.warnings.length, 1);
  assert.match(
    swapped.warnings[0].message,
    /should use the left drive motor \(Port 1\) and the right drive motor \(Port 3\)/,
  );

  const emptyGroup = checkCode(robot, code.replace('MotorGroup(left_a, left_b)', 'MotorGroup(gyro)'));
  assert.ok(emptyGroup.warnings.some((w) => /must be motor variables/.test(w.message)));
});

test('using a motor set to Unused in the Builder gives a warning', () => {
  const robot = mkRobot('Spare Motor Bot', [
    mkPart('v5-brain', { id: 'b4', label: 'Brain' }),
    mkPart('v5-motor', { id: 'm3', port: '1', label: 'Spare', role: 'unused' }),
  ]);
  const code = [
    'from vex import *',
    'brain = Brain()',
    'spare = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)',
    'spare.spin(FORWARD, 50, PERCENT)',
    '',
  ].join('\n');
  const out = checkCode(robot, code);
  assert.equal(out.warnings.length, 1);
  assert.equal(out.warnings[0].line, 3);
  assert.equal(out.warnings[0].level, 'warn');
  assert.match(out.warnings[0].message, /set to Unused in the Builder, but this code uses it/);

  // A motor declared but never used is not flagged.
  const unused = checkCode(robot, `${HEAD}spare = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)\n`);
  assert.deepEqual(unused.warnings, []);

  // An inline Motor(...).spin(...) on an unused-role motor is flagged too.
  const inline = checkCode(robot, `${HEAD}Motor(Ports.PORT1, GearSetting.RATIO_18_1, False).spin(FORWARD, 50, PERCENT)\n`);
  assert.equal(inline.warnings.length, 1);
  assert.equal(inline.warnings[0].line, 3);
  assert.match(inline.warnings[0].message, /set to Unused in the Builder/);
});

test('syntax checks catch unclosed brackets and missing indentation after a colon', () => {
  const open = checkCode(v5Drive(), `${HEAD}left = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False\n`);
  assert.equal(open.warnings.length, 1);
  assert.equal(open.warnings[0].line, 3);
  assert.match(open.warnings[0].message, /This '\(' is never closed/);

  const colon = checkCode(v5Drive(), `${HEAD}if True:\nbrain.screen.print("x")\n`);
  assert.equal(colon.warnings.length, 1);
  assert.equal(colon.warnings[0].line, 3);
  assert.match(colon.warnings[0].message, /next line is not indented/);

  const emptyBlock = checkCode(v5Drive(), `${HEAD}if True:\n`);
  assert.equal(emptyBlock.warnings.length, 1);
  assert.match(emptyBlock.warnings[0].message, /block below is empty/);

  const extraClose = checkCode(v5Drive(), `${HEAD}brain.screen.print("x"))\n`);
  assert.equal(extraClose.warnings.length, 1);
  assert.match(extraClose.warnings[0].message, /Unexpected '\)'/);
});

test('warnings are sorted by line with errors before warnings on each line', () => {
  const code = [
    'from vex import *',
    'brain = Brain()',
    'left = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)',
    'right = Motor(Ports.PORT2, GearSetting.RATIO_18_1, True)',
    'drivetrain = SmartDrive(left, right, left, 319.19, 295, 40, MM, 1)',
    '',
  ].join('\n');
  const out = checkCode(v5Drive(), code);
  const lines = out.warnings.map((w) => w.line);
  assert.deepEqual(lines, [...lines].sort((a, b) => a - b));
  assert.match(out.warnings[0].message, /SmartDrive needs the gyro variable/);
});
