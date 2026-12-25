import test from 'node:test';
import assert from 'node:assert/strict';
import { localGenerateCode, platformName, robotContext, robotPlatform } from '../src/codegen.ts';
import { buildRobotFromTemplate, TEMPLATES } from '../src/templates.ts';
import { getPart, PARTS, robotCounts, partFitsKit } from '../src/parts.ts';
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

function idx(code: string, needle: string): number {
  return code.indexOf(needle);
}

test('V5 drive, turn, and stop run in order with default speed 50', () => {
  const res = localGenerateCode(v5Drive(), 'drive forward 24 inches, turn right 90 degrees, then stop');
  assert.equal(res.platform, 'v5');
  assert.match(res.code, /drivetrain\.drive_for\(FORWARD, 24, INCHES, 50, PERCENT\)/);
  assert.match(res.code, /drivetrain\.turn_for\(RIGHT, 90, DEGREES, 50, PERCENT\)/);
  assert.match(res.code, /drivetrain\.stop\(\)/);
  assert.ok(idx(res.code, 'drive_for(FORWARD, 24') < idx(res.code, 'turn_for(RIGHT, 90'));
  assert.ok(idx(res.code, 'turn_for(RIGHT, 90') < idx(res.code, 'drivetrain.stop()'));
  assert.match(res.code, /drivetrain = SmartDrive\(left_motor, right_motor, gyro, 319\.19, 295, 40, MM, 1\)/);
  assert.match(res.code, /right_motor = Motor\(Ports\.PORT2, GearSetting\.RATIO_18_1, True\)  # right side is reversed/);
});

test('"turn the arm 90 degrees" only moves the arm, not the robot', () => {
  const res = localGenerateCode(v5ArmRobot(), 'turn the arm 90 degrees');
  assert.match(res.code, /arm_motor\.spin_for\(FORWARD, 90, DEGREES, 50, PERCENT\)/);
  assert.ok(!res.code.includes('.turn_for('), 'must not write a robot turn');
  assert.ok(!res.code.includes('drivetrain.turn_for'));
  assert.ok(!res.code.includes('left_motor.spin_for'));
});

test('"rotate the intake" only spins the intake motor', () => {
  const res = localGenerateCode(v5ArmRobot(), 'rotate the intake');
  assert.match(res.code, /intake_motor\.spin_for\(FORWARD, 720, DEGREES, 50, PERCENT\)/);
  assert.ok(!res.code.includes('.turn_for('));
  assert.ok(!res.code.includes('arm_motor.spin_for'));
});

test('"lift the arm and spin the intake" runs arm then intake with no robot turn', () => {
  const res = localGenerateCode(v5ArmRobot(), 'lift the arm and spin the intake');
  assert.match(res.code, /arm_motor\.spin_for\(FORWARD, 360, DEGREES, 50, PERCENT\)/);
  assert.match(res.code, /intake_motor\.spin_for\(FORWARD, 720, DEGREES, 50, PERCENT\)/);
  assert.ok(!res.code.includes('.turn_for('));
  assert.ok(idx(res.code, 'arm_motor.spin_for') < idx(res.code, 'intake_motor.spin_for'));
});

test('"spin right 90 degrees" is a robot turn, not a motor spin', () => {
  const res = localGenerateCode(v5Drive(), 'spin right 90 degrees');
  assert.match(res.code, /drivetrain\.turn_for\(RIGHT, 90, DEGREES, 50, PERCENT\)/);
  assert.ok(!res.code.includes('.spin_for('));
});

test('"drive forward and turn right" writes both drive and turn', () => {
  const res = localGenerateCode(v5Drive(), 'drive forward and turn right');
  assert.match(res.code, /drivetrain\.drive_for\(FORWARD, 12, INCHES, 50, PERCENT\)/);
  assert.match(res.code, /drivetrain\.turn_for\(RIGHT, 90, DEGREES, 50, PERCENT\)/);
});

test('tiles convert to 48 inches on V5 and 24 inches on IQ', () => {
  const v5 = localGenerateCode(v5Drive(), 'drive forward 2 tiles');
  assert.match(v5.code, /drivetrain\.drive_for\(FORWARD, 48, INCHES, 50, PERCENT\)/);
  assert.match(v5.explanation, /24 inches per tile/);

  const iq = localGenerateCode(iqRobot(), 'drive forward 2 tiles');
  assert.equal(iq.platform, 'iq');
  assert.match(iq.code, /drivetrain\.drive_for\(FORWARD, 24, INCHES, 50, PERCENT\)/);
  assert.match(iq.explanation, /12 inches per tile/);
  assert.match(iq.code, /left_motor = Motor\(Ports\.PORT1, 1\.0, False\)/);
  assert.match(iq.code, /gyro = Gyro\(Ports\.PORT3\)/);
});

test('explicit speed percentages are honored in drive, turn, arm, and intake', () => {
  const drive = localGenerateCode(v5Drive(), 'drive forward 10 inches at 90%');
  assert.match(drive.code, /drivetrain\.drive_for\(FORWARD, 10, INCHES, 90, PERCENT\)/);

  const turn = localGenerateCode(v5Drive(), 'turn right 90 degrees at 80 percent');
  assert.match(turn.code, /drivetrain\.turn_for\(RIGHT, 90, DEGREES, 80, PERCENT\)/);

  const arm = localGenerateCode(v5ArmRobot(), 'lift the arm 90 degrees at 70%');
  assert.match(arm.code, /arm_motor\.spin_for\(FORWARD, 90, DEGREES, 70, PERCENT\)/);
});

test('distance sensor loop uses 40% by default and honors 85%', () => {
  const def = localGenerateCode(v5ArmRobot(), 'drive until the distance sensor sees an object, then stop');
  assert.match(def.code, /while distance_sensor\.object_distance\(MM\) > 200:/);
  assert.match(def.code, /drivetrain\.drive\(FORWARD, 40, PERCENT\)/);
  assert.match(def.code, /drivetrain\.stop\(\)/);

  const fast = localGenerateCode(v5ArmRobot(), 'drive until the distance sensor sees an object at 85%');
  assert.match(fast.code, /drivetrain\.drive\(FORWARD, 85, PERCENT\)/);
  assert.match(fast.code, /object_distance\(MM\) > 200:/);
});

test('bumper loop uses 40% by default and honors 80%', () => {
  const def = localGenerateCode(v5BumperRobot(), 'drive until the bumper is pressed');
  assert.match(def.code, /while not bumper\.pressing\(\):/);
  assert.match(def.code, /drivetrain\.drive\(FORWARD, 40, PERCENT\)/);
  assert.match(def.code, /bumper = Bumper\(brain\.three_wire_port\.a\)/);

  const fast = localGenerateCode(v5BumperRobot(), 'drive until the bumper is pressed at 80%');
  assert.match(fast.code, /drivetrain\.drive\(FORWARD, 80, PERCENT\)/);
});

test('bumper code, notes, and robot context use the 3-wire port set in the Builder', () => {
  const robot = v5BumperRobot('b');
  const res = localGenerateCode(robot, 'drive until the bumper is pressed');
  assert.match(res.code, /bumper = Bumper\(brain\.three_wire_port\.b\)  # Bumper Switch in V5 3-wire port B/);
  assert.match(res.explanation, /plug the Bumper Switch into 3-wire port B/);
  assert.match(res.explanation, /brain\.three_wire_port\.b/);
  assert.ok(!res.code.includes('three_wire_port.a'));
  assert.match(robotContext(robot), /Bumper Switch "Bumper" \(sensor, V5 \/ IQ\) at col 11, row 4, V5 3-wire port B/);
});

test('optical loop uses 35% by default and honors 70%', () => {
  const def = localGenerateCode(v5ArmRobot(), 'drive until the optical sensor sees red');
  assert.match(def.code, /while optical_sensor\.color\(\) != Color\.RED:/);
  assert.match(def.code, /drivetrain\.drive\(FORWARD, 35, PERCENT\)/);

  const fast = localGenerateCode(v5ArmRobot(), 'drive until the optical sensor sees blue at 70%');
  assert.match(fast.code, /while optical_sensor\.color\(\) != Color\.BLUE:/);
  assert.match(fast.code, /drivetrain\.drive\(FORWARD, 70, PERCENT\)/);
});

test('a bumper request wins over the Distance Sensor when both are on the robot', () => {
  const parts = v5ArmRobot().parts;
  parts.push(mkPart('bumper', { id: 'bumper', x: 10, y: 3, port: '8', label: 'Bumper' }));
  const robot = mkRobot('Sensors', parts);
  const bumper = localGenerateCode(robot, 'drive until the bumper is pressed');
  assert.match(bumper.code, /while not bumper\.pressing\(\):/);
  assert.ok(!bumper.code.includes('distance_sensor.object_distance'), 'bumper request must not use the distance loop');
  assert.match(bumper.code, /drivetrain\.drive\(FORWARD, 40, PERCENT\)/);
});

test('missing Distance Sensor gives safe no-motion code and a note', () => {
  const res = localGenerateCode(v5Drive(), 'drive until you hit the wall');
  assert.ok(!res.code.includes('drive_for'), 'must not drive when the sensor is missing');
  assert.match(res.code, /brain\.screen\.print\("Add the missing part in VEX Lab"\)/);
  assert.match(res.explanation, /needs a Distance Sensor/);
  assert.match(res.explanation, /\*\*No motion code was written\*\*/);
});

test('missing Bumper Switch gives safe no-motion code and a note', () => {
  const res = localGenerateCode(v5Drive(), 'drive until the bumper is pressed');
  assert.ok(!res.code.includes('drive_for'));
  assert.match(res.code, /Add the missing part in VEX Lab/);
  assert.match(res.explanation, /needs a Bumper Switch/);
});

test('missing Optical Sensor gives safe no-motion code and a note', () => {
  const res = localGenerateCode(v5Drive(), 'drive until the optical sensor sees red');
  assert.ok(!res.code.includes('drive_for'));
  assert.match(res.explanation, /needs an Optical Sensor/);
});

test('missing arm and intake motors give safe no-motion code and notes', () => {
  const arm = localGenerateCode(v5Drive(), 'lift the arm');
  assert.ok(!arm.code.includes('arm_motor'));
  assert.match(arm.code, /Add the missing part in VEX Lab/);
  assert.match(arm.explanation, /Arm \/ lift role/);

  const intake = localGenerateCode(v5Drive(), 'spin the intake');
  assert.ok(!intake.code.includes('intake_motor'));
  assert.match(intake.explanation, /Intake \/ roller role/);
});

test('single motor spins directly and notes the direct drive', () => {
  const res = localGenerateCode(oneMotorRobot(), 'drive forward 12 inches');
  assert.match(res.code, /motor_a\.spin_for\(FORWARD, 360, DEGREES, 50, PERCENT\)/);
  assert.ok(!res.code.includes('drivetrain'));
  assert.match(res.explanation, /Only one motor is on the robot/);

  const turn = localGenerateCode(oneMotorRobot(), 'turn right 90 degrees');
  assert.match(turn.code, /motor_a\.spin_for\(FORWARD, 90, DEGREES, 50, PERCENT\)/);
});

test('a single motor with role unused is never spun for drive, turn, or default routines', () => {
  const robot = mkRobot('Unused One', [
    mkPart('v5-motor', { id: 'spare', port: '1', label: 'Spare motor', role: 'unused', x: 6, y: 4 }),
  ]);

  const drive = localGenerateCode(robot, 'drive forward 12 inches');
  assert.ok(!drive.code.includes('spin_for'), 'must not spin an unused motor');
  assert.ok(!drive.code.includes('drive_for'));
  assert.match(drive.code, /Add the missing part in VEX Lab/);
  assert.match(drive.explanation, /set to unused/);
  assert.match(drive.explanation, /\*\*No motion code was written\*\*/);

  const turn = localGenerateCode(robot, 'turn right 90 degrees');
  assert.ok(!turn.code.includes('spin_for'));
  assert.match(turn.code, /Add the missing part in VEX Lab/);

  const def = localGenerateCode(robot, '');
  assert.ok(!def.code.includes('spin_for'), 'default routine must not spin an unused motor');
});

test('a single motor with role arm is used for arm steps, not for driving', () => {
  const robot = mkRobot('Arm One', [
    mkPart('v5-motor', { id: 'arm', port: '1', label: 'Lift motor', role: 'arm', x: 6, y: 4 }),
  ]);

  const lift = localGenerateCode(robot, 'lift the arm 90 degrees');
  assert.match(lift.code, /lift_motor\.spin_for\(FORWARD, 90, DEGREES, 50, PERCENT\)/);

  const drive = localGenerateCode(robot, 'drive forward 12 inches');
  assert.ok(!drive.code.includes('lift_motor.spin_for'), 'must not drive with the arm motor');
  assert.ok(!drive.code.includes('drivetrain'));
  assert.match(drive.code, /Add the missing part in VEX Lab/);
  assert.match(drive.explanation, /set to arm \/ lift/);
  assert.match(drive.explanation, /\*\*No motion code was written\*\*/);

  const turn = localGenerateCode(robot, 'turn right 90 degrees');
  assert.ok(!turn.code.includes('spin_for'));

  const def = localGenerateCode(robot, '');
  assert.ok(!def.code.includes('spin_for'), 'default routine must not spin an arm motor');
});

test('a single motor with role intake is used for intake steps, not for driving', () => {
  const robot = mkRobot('Intake One', [
    mkPart('v5-motor', { id: 'roller', port: '1', label: 'Roller', role: 'intake', x: 6, y: 4 }),
  ]);

  const spin = localGenerateCode(robot, 'spin the intake');
  assert.match(spin.code, /roller\.spin_for\(FORWARD, 720, DEGREES, 50, PERCENT\)/);

  const drive = localGenerateCode(robot, 'drive forward 12 inches');
  assert.ok(!drive.code.includes('roller.spin_for'));
  assert.match(drive.code, /Add the missing part in VEX Lab/);
  assert.match(drive.explanation, /set to intake \/ roller/);

  const def = localGenerateCode(robot, '');
  assert.ok(!def.code.includes('spin_for'));
});

test('an IQ bumper request writes safe code instead of an unrelated demo drive', () => {
  const parts = iqRobotParts();
  parts.push(mkPart('bumper', { id: 'bumper', x: 10, y: 3, port: '8', label: 'Bumper' }));
  const robot = mkRobot('IQ Bumper', parts);

  const res = localGenerateCode(robot, 'drive forward until the bumper is pressed');
  assert.equal(res.platform, 'iq');
  assert.ok(!res.code.includes('drive_for'), 'must not fall back to the demo drive');
  assert.ok(!res.code.includes('turn_for'));
  assert.match(res.code, /Add the missing part in VEX Lab/);
  assert.match(res.explanation, /IQ code from the generator does not support the Bumper Switch/i);
  assert.match(res.explanation, /\*\*No motion code was written\*\*/);

  const withStop = localGenerateCode(robot, 'drive forward until the bumper is pressed, then stop');
  assert.ok(!withStop.code.includes('drive_for'));
  assert.ok(!withStop.code.includes('turn_for'));
});

test('IQ Bumper Switch generates a smart-port bumper loop in IQ code', () => {
  const parts = iqRobotParts();
  parts.push(mkPart('iq-bumper', { id: 'iq-bumper', x: 10, y: 3, port: '6', label: 'Bumper' }));
  const robot = mkRobot('IQ Smart Bumper', parts);

  const res = localGenerateCode(robot, 'drive forward until the bumper is pressed');
  assert.equal(res.platform, 'iq');
  assert.match(res.code, /bumper = Bumper\(Ports\.PORT6\)/);
  assert.match(res.code, /while not bumper\.pressing\(\):/);
  assert.ok(!res.code.includes('three_wire_port'));
  assert.ok(!res.code.includes('Add the missing part'));
  assert.match(res.explanation, /IQ Bumper Switch into smart port 6/);
  assert.ok(!res.explanation.includes('does not support the Bumper Switch'));
});

test('a single drive motor can run a bumper loop directly', () => {
  const robot = mkRobot('Bumper One', [
    mkPart('v5-motor', { id: 'm', port: '1', label: 'Drive motor', x: 6, y: 4 }),
    mkPart('bumper', { id: 'bumper', port: '8', label: 'Bumper', x: 10, y: 3 }),
  ]);
  const res = localGenerateCode(robot, 'drive forward until the bumper is pressed');
  assert.match(res.code, /while not bumper\.pressing\(\):/);
  assert.match(res.code, /drive_motor\.spin\(FORWARD, 40, PERCENT\)/);
  assert.match(res.code, /drive_motor\.stop\(\)/);
  assert.ok(!res.code.includes('drivetrain'));
});

test('a robot with no motors writes a safe screen program and a note', () => {
  const res = localGenerateCode(noMotorRobot(), 'drive forward 12 inches');
  assert.ok(!res.code.includes('drive_for'));
  assert.match(res.code, /brain\.screen\.print\("No Motor Bot"\)/);
  assert.match(res.explanation, /No motors are on the grid/);
});

test('loop requests wrap the steps in while True; default routines do not', () => {
  const loop = localGenerateCode(v5Drive(), 'repeat forever: drive forward 1 tile');
  assert.match(loop.code, /\nwhile True:\n    drivetrain\.drive_for\(FORWARD, 24, INCHES, 50, PERCENT\)\n    wait\(0\.5, SECONDS\)\n/);
  assert.match(loop.explanation, /repeats forever because the request asked for a loop/);

  const def = localGenerateCode(v5Drive(), '');
  assert.ok(!def.code.includes('while True:'));
  assert.match(def.code, /drivetrain\.drive_for\(FORWARD, 300, MM, 50, PERCENT\)/);
  assert.match(def.code, /drivetrain\.turn_for\(RIGHT, 90, DEGREES, 40, PERCENT\)/);
  assert.match(def.code, /brain\.screen\.print\("Done"\)/);
  assert.equal((def.code.match(/drive_for\(FORWARD, 300, MM/g) || []).length, 2);
});

test('robotContext lists platform, parts, ports, and motor roles', () => {
  const ctx = robotContext(v5ArmRobot());
  assert.match(ctx, /Robot name: V5 Arm/);
  assert.match(ctx, /Target platform: VEXcode V5 Python/);
  assert.match(ctx, /- V5 Smart Motor "Left motor" \(motor, V5\) at col 2, row 5, port 1, role left drive \(auto\)/);
  assert.match(ctx, /- V5 Smart Motor "Arm motor" \(motor, V5\) at col 6, row 5, port 3, role arm \/ lift \(auto\)/);
  assert.match(ctx, /- V5 Optical Sensor "Optical" \(sensor, V5\) at col 13, row 1, port 7/);

  const bumper = robotContext(v5BumperRobot());
  assert.match(bumper, /Bumper Switch "Bumper" \(sensor, V5 \/ IQ\) at col 11, row 4, V5 3-wire port A/);

  const iq = robotContext(iqRobot());
  assert.match(iq, /Target platform: VEXcode IQ \(2nd gen\) Python/);
  assert.match(iq, /- IQ Smart Motor "Left motor" \(motor, IQ 2nd gen\) at col 2, row 5, port 1, role left drive \(auto\)/);

  const empty = robotContext(mkRobot('Empty', []));
  assert.match(empty, /Parts on grid: none yet\./);
});

test('explicit motor roles change which motors drive and which is reversed', () => {
  const robot = mkRobot('Roles', [
    mkPart('v5-motor', { id: 'arm', port: '1', label: 'Lift motor', role: 'arm', x: 1, y: 4 }),
    mkPart('v5-motor', { id: 'alpha', port: '2', label: 'Alpha', x: 3, y: 4 }),
    mkPart('v5-motor', { id: 'beta', port: '3', label: 'Beta', x: 5, y: 4 }),
    mkPart('v5-inertial', { id: 'gyro', port: '5', label: 'Gyro', x: 10, y: 0 }),
  ]);
  const res = localGenerateCode(robot, 'drive forward 12 inches');
  assert.match(res.code, /lift_motor = Motor\(Ports\.PORT1, GearSetting\.RATIO_18_1, False\)/);
  assert.match(res.code, /alpha = Motor\(Ports\.PORT2, GearSetting\.RATIO_18_1, False\)/);
  assert.match(res.code, /beta = Motor\(Ports\.PORT3, GearSetting\.RATIO_18_1, True\)  # right side is reversed/);
  assert.match(res.code, /drivetrain = SmartDrive\(alpha, beta, gyro, 319\.19, 295, 40, MM, 1\)/);
  assert.match(res.code, /drivetrain\.drive_for\(FORWARD, 12, INCHES, 50, PERCENT\)/);
});

test('duplicate left roles use the first motor in port order as drive', () => {
  const robot = mkRobot('Dupe roles', [
    mkPart('v5-motor', { id: 'm1', port: '1', label: 'First', role: 'left', x: 1, y: 4 }),
    mkPart('v5-motor', { id: 'm2', port: '2', label: 'Second', role: 'left', x: 3, y: 4 }),
    mkPart('v5-motor', { id: 'm3', port: '3', label: 'Third', x: 5, y: 4 }),
  ]);
  const res = localGenerateCode(robot, 'drive forward 12 inches');
  assert.match(res.code, /drivetrain = DriveTrain\(first, third, 319\.19, 295, 40, MM, 1\)/);
  assert.match(res.code, /third = Motor\(Ports\.PORT3, GearSetting\.RATIO_18_1, True\)/);
  assert.match(res.code, /second = Motor\(Ports\.PORT2, GearSetting\.RATIO_18_1, False\)/);
});

test('two or more motors with no drive pair writes safe code and a note', () => {
  const robot = mkRobot('No drive', [
    mkPart('v5-motor', { id: 'arm', port: '1', label: 'Arm motor', role: 'arm', x: 1, y: 4 }),
    mkPart('v5-motor', { id: 'intake', port: '2', label: 'Intake motor', role: 'intake', x: 3, y: 4 }),
  ]);
  const res = localGenerateCode(robot, 'drive forward 12 inches');
  assert.ok(!res.code.includes('drivetrain'));
  assert.ok(!res.code.includes('drive_for'));
  assert.match(res.code, /Add the missing part in VEX Lab/);
  assert.match(res.explanation, /needs a left and right drive motor/);
  assert.match(res.explanation, /\*\*No motion code was written\*\*/);
});

test('match mode on V5 writes a Competition program with autonomous and driver control', () => {
  const res = localGenerateCode(v5Drive(), 'drive forward 24 inches, turn right 90 degrees', { match: true });
  const code = res.code;
  assert.match(code, /from vex import \*/);
  assert.match(code, /\ncontroller = Controller\(PRIMARY\)\n/);
  assert.match(code, /\ndef autonomous\(\):\n/);
  assert.match(code, /\ndef driver_control\(\):\n/);
  assert.match(code, /\ncompetition = Competition\(driver_control, autonomous\)\n/);
  assert.ok(idx(code, 'def autonomous') < idx(code, 'def driver_control'));
  assert.ok(idx(code, 'def driver_control') < idx(code, 'competition = Competition'));
  assert.match(code, /\n    drivetrain\.drive_for\(FORWARD, 24, INCHES, 50, PERCENT\)\n/);
  assert.match(code, /\n    drivetrain\.turn_for\(RIGHT, 90, DEGREES, 50, PERCENT\)\n/);
  assert.match(code, /\n    gyro\.calibrate\(\)/);
  assert.match(code, /\n    while True:\n/);
  assert.match(code, /left_motor\.set_velocity\(controller\.axis3\.position\(\), PERCENT\)/);
  assert.match(code, /right_motor\.set_velocity\(controller\.axis2\.position\(\), PERCENT\)/);
  assert.match(code, /left_motor\.spin\(FORWARD\)/);
  assert.match(code, /right_motor\.spin\(FORWARD\)/);
  assert.ok(!/^while True:$/m.test(code), 'no top-level while True loop in a match program');
  assert.match(res.explanation, /Match program \(VEX V5\)/);
  assert.equal(res.platform, 'v5');
});

test('match mode on IQ is ignored with a note and no Competition class', () => {
  const res = localGenerateCode(iqRobot(), 'drive forward 24 inches', { match: true });
  assert.equal(res.platform, 'iq');
  assert.ok(!res.code.includes('Competition'));
  assert.ok(!res.code.includes('def autonomous'));
  assert.ok(!res.code.includes('def driver_control'));
  assert.match(res.code, /drivetrain\.drive_for\(FORWARD, 24, INCHES, 50, PERCENT\)/);
  assert.match(res.explanation, /Match programs use the V5 Competition template/);
  assert.match(res.explanation, /normal IQ program/);
});

test('match mode skips a forever loop and adds a note', () => {
  const res = localGenerateCode(v5Drive(), 'repeat forever: drive forward 12 inches', { match: true });
  assert.ok(!/^while True:$/m.test(res.code));
  assert.equal((res.code.match(/drivetrain\.drive_for\(FORWARD, 12, INCHES, 50, PERCENT\)/g) || []).length, 1);
  assert.match(res.code, /\n    drivetrain\.drive_for\(FORWARD, 12, INCHES, 50, PERCENT\)\n/);
  assert.match(res.explanation, /loop was skipped because autonomous code must finish/);
  assert.match(res.code, /competition = Competition\(driver_control, autonomous\)/);
});

test('the V5 5.5W motor works like a normal V5 motor in code and context', () => {
  const robot = mkRobot('55W Bot', [
    mkPart('v5-brain', { id: 'brain', x: 1, y: 0, label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', x: 6, y: 0, label: 'Battery' }),
    mkPart('v5-motor-55w', { id: 'l', port: '1', label: 'Left motor', role: 'left', x: 1, y: 4 }),
    mkPart('v5-motor-55w', { id: 'r', port: '2', label: 'Right motor', role: 'right', x: 3, y: 4 }),
  ]);
  const res = localGenerateCode(robot, 'drive forward 6 inches');
  assert.match(res.code, /left_motor = Motor\(Ports\.PORT1, GearSetting\.RATIO_18_1, False\)/);
  assert.match(res.code, /right_motor = Motor\(Ports\.PORT2, GearSetting\.RATIO_18_1, True\)/);
  assert.match(res.code, /drivetrain = DriveTrain\(left_motor, right_motor, 319\.19, 295, 40, MM, 1\)/);
  assert.match(res.code, /drivetrain\.drive_for\(FORWARD, 6, INCHES, 50, PERCENT\)/);
  assert.match(robotContext(robot), /V5 Smart Motor \(5\.5W\) "Left motor"/);
  assert.deepEqual(robotCounts(robot), { parts: 4, motors: 2, sensors: 0 });
});

test('new sensor parts are listed in robotContext and the part library', () => {
  const robot = mkRobot('Sensors', [
    mkPart('v5-brain', { id: 'brain', x: 1, y: 0, label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', x: 6, y: 0, label: 'Battery' }),
    mkPart('v5-rotation', { id: 'rot', x: 10, y: 0, port: '1', label: 'Rotation' }),
    mkPart('v5-gps', { id: 'gps', x: 11, y: 0, port: '2', label: 'GPS' }),
    mkPart('v5-vision', { id: 'vision', x: 12, y: 0, port: '3', label: 'Vision' }),
    mkPart('iq-touch', { id: 'touch', x: 13, y: 0, port: '4', label: 'Touch' }),
  ]);
  const ctx = robotContext(robot);
  assert.match(ctx, /V5 Rotation Sensor "Rotation".*port 1/);
  assert.match(ctx, /V5 GPS Sensor "GPS".*port 2/);
  assert.match(ctx, /V5 Vision Sensor "Vision".*port 3/);
  assert.match(ctx, /IQ Touch LED "Touch".*port 4/);
  assert.deepEqual(robotCounts(robot), { parts: 6, motors: 0, sensors: 4 });
  for (const id of ['v5-motor-55w', 'v5-rotation', 'v5-gps', 'v5-vision', 'iq-touch', 'omni-wheel', 'mecanum-wheel', 'sprocket', 'beam-16']) {
    assert.ok(getPart(id), `${id} should be in PARTS`);
  }
  assert.ok(PARTS.length >= 25);
  const wheel = getPart('wheel')!;
  const v5Motor = getPart('v5-motor')!;
  assert.equal(partFitsKit(wheel, 'v5'), true);
  assert.equal(partFitsKit(wheel, 'iq'), true);
  assert.equal(partFitsKit(v5Motor, 'v5'), true);
  assert.equal(partFitsKit(v5Motor, 'iq'), false);
  assert.equal(platformName('v5'), 'VEXcode V5 Python');
  assert.equal(platformName('iq'), 'VEXcode IQ (2nd gen) Python');
});

test('an IQ robot with shared parts such as wheels still targets IQ', () => {
  assert.equal(robotPlatform(iqRobot(true)), 'iq');
  const ctx = robotContext(iqRobot(true));
  assert.match(ctx, /Target platform: VEXcode IQ \(2nd gen\) Python/);
  const res = localGenerateCode(iqRobot(true), 'drive forward 12 inches');
  assert.equal(res.platform, 'iq');
  assert.match(res.code, /left_motor = Motor\(Ports\.PORT1, 1\.0, False\)/);
  assert.match(res.code, /drivetrain = SmartDrive\(left_motor, right_motor, gyro, 200, 173, 76, MM, 1\)/);
  assert.ok(!res.code.includes('GearSetting'), 'IQ code must not use V5 gear settings');
  assert.ok(!res.code.includes('Inertial('), 'IQ code must use Gyro, not Inertial');
});

test('the IQ starter template generates IQ code, not V5 code', () => {
  const tpl = TEMPLATES.find((t) => t.id === 'iq-arm');
  assert.ok(tpl, 'iq-arm template must exist');
  const robot = buildRobotFromTemplate(tpl!, 'IQ From Template');
  assert.equal(robotPlatform(robot), 'iq');
  const res = localGenerateCode(robot, 'drive forward 1 tile');
  assert.equal(res.platform, 'iq');
  assert.match(res.code, /gyro = Gyro\(Ports\.PORT3\)/);
  assert.match(res.code, /left_drive = Motor\(Ports\.PORT1, 1\.0, False\)/);
  assert.match(res.code, /right_drive = Motor\(Ports\.PORT2, 1\.0, True\)/);
  assert.match(res.code, /drivetrain = SmartDrive\(left_drive, right_drive, gyro, 200, 173, 76, MM, 1\)/);
  assert.ok(!res.code.includes('Competition'));
  assert.ok(!res.code.includes('GearSetting'));
});

test('IQ robot data helpers stay self-consistent', () => {
  const robot = iqRobot(false);
  assert.equal(robot.parts.length, 6);
  assert.equal(iqRobotParts(true).length, 7);
});

test('V5 hardware settings set cartridge, reversed motors, and drivetrain values', () => {
  const robot = v5ArmRobot();
  robot.hardware = {
    wheelSize: 259.33,
    trackWidth: 250,
    gearRatio: 1.5,
    cartridge: 'blue',
    reverseLeft: true,
    reverseRight: false,
    reverseArm: true,
    reverseIntake: true,
  };
  const res = localGenerateCode(robot, 'drive forward 24 inches');
  const lines = res.code.split('\n');
  const lineFor = (name: string) => lines.find((line) => line.startsWith(`${name} = `));
  assert.equal(lines.filter((line) => line.startsWith('left_motor = Motor(')).length, 1);
  assert.match(res.code, /left_motor = Motor\(Ports\.PORT1, GearSetting\.RATIO_6_1, True\)  # left side is reversed/);
  assert.equal(lineFor('right_motor'), 'right_motor = Motor(Ports.PORT2, GearSetting.RATIO_6_1, False)');
  assert.match(res.code, /arm_motor = Motor\(Ports\.PORT3, GearSetting\.RATIO_6_1, True\)  # arm motor is reversed/);
  assert.match(res.code, /intake_motor = Motor\(Ports\.PORT4, GearSetting\.RATIO_6_1, True\)  # intake motor is reversed/);
  assert.match(res.code, /drivetrain = SmartDrive\(left_motor, right_motor, gyro, 259\.33, 250, 40, MM, 1\.5\)/);
  assert.match(res.explanation, /wheel size 259\.33 mm around, track width 250 mm, gear ratio 1\.5, 6:1 blue motor cartridge/);
  assert.match(res.explanation, /reversed motors: left drive, arm, intake\./);
});

test('V5 red cartridge and custom drive values appear in default drive code', () => {
  const robot = v5Drive();
  robot.hardware = { cartridge: 'red', wheelSize: 400, trackWidth: 310, gearRatio: 2.5, reverseLeft: false, reverseRight: true };
  const res = localGenerateCode(robot, 'drive forward 12 inches');
  assert.match(res.code, /left_motor = Motor\(Ports\.PORT1, GearSetting\.RATIO_36_1, False\)/);
  assert.match(res.code, /right_motor = Motor\(Ports\.PORT2, GearSetting\.RATIO_36_1, True\)  # right side is reversed/);
  assert.match(res.code, /drivetrain = SmartDrive\(left_motor, right_motor, gyro, 400, 310, 40, MM, 2\.5\)/);
  // Defaults stay exact when hardware is not set.
  const defaultValue = localGenerateCode(v5Drive(), 'drive forward 12 inches');
  assert.match(defaultValue.code, /drivetrain = SmartDrive\(left_motor, right_motor, gyro, 319\.19, 295, 40, MM, 1\)/);
});

test('IQ hardware settings change the drivetrain and reversed motors but keep 1.0 motors', () => {
  const robot = iqRobot();
  robot.hardware = {
    wheelSize: 250,
    trackWidth: 180,
    gearRatio: 0.5,
    cartridge: 'blue',
    reverseLeft: true,
    reverseRight: false,
  };
  const res = localGenerateCode(robot, 'drive forward 12 inches');
  const lines = res.code.split('\n');
  assert.match(res.code, /left_motor = Motor\(Ports\.PORT1, 1\.0, True\)  # left side is reversed/);
  assert.equal(
    lines.find((line) => line.startsWith('right_motor = ')),
    'right_motor = Motor(Ports.PORT2, 1.0, False)',
  );
  assert.match(res.code, /drivetrain = SmartDrive\(left_motor, right_motor, gyro, 250, 180, 76, MM, 0\.5\)/);
  assert.ok(!res.code.includes('GearSetting'), 'IQ code must not use V5 gear settings');
  assert.match(res.explanation, /IQ Smart Motor gear setting/);
});

test('duplicate right roles reverse only the motor used by the drivetrain', () => {
  const robot = mkRobot('Dupe right roles', [
    mkPart('v5-brain', { id: 'brain', label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', label: 'Battery' }),
    mkPart('v5-motor', { id: 'l', port: '1', label: 'Left motor', role: 'left', x: 1, y: 4 }),
    mkPart('v5-motor', { id: 'r1', port: '2', label: 'Right A', role: 'right', x: 3, y: 4 }),
    mkPart('v5-motor', { id: 'r2', port: '3', label: 'Right B', role: 'right', x: 5, y: 4 }),
  ]);
  const res = localGenerateCode(robot, 'drive forward 12 inches');
  const lines = res.code.split('\n');
  assert.match(res.code, /left_motor = Motor\(Ports\.PORT1, GearSetting\.RATIO_18_1, False\)/);
  assert.match(res.code, /right_a = Motor\(Ports\.PORT2, GearSetting\.RATIO_18_1, True\)  # right side is reversed/);
  assert.equal(
    lines.find((line) => line.startsWith('right_b = ')),
    'right_b = Motor(Ports.PORT3, GearSetting.RATIO_18_1, False)',
    'a second motor with the same role must not get the reversed flag or comment',
  );
});

test('single motor uses its role hardware reverse flag', () => {
  const robot = oneMotorRobot();
  robot.parts.find((p) => p.id === 'motor-a')!.role = 'left';
  robot.hardware = { reverseLeft: true };
  const res = localGenerateCode(robot, 'drive forward 12 inches');
  assert.match(res.code, /^motor_a = Motor\(Ports\.PORT1, GearSetting\.RATIO_18_1, True\)  # left side is reversed$/m);

  robot.hardware = { reverseLeft: false };
  const forward = localGenerateCode(robot, 'drive forward 12 inches');
  assert.match(forward.code, /^motor_a = Motor\(Ports\.PORT1, GearSetting\.RATIO_18_1, False\)$/m);
});

test('robotContext includes the Hardware line with defaults and custom values', () => {
  const old = robotContext(v5Drive());
  assert.match(
    old,
    /Hardware: wheel size 319\.19 mm around, track width 295 mm, gear ratio 1, 18:1 green motor cartridge, reversed motors: right drive\./,
  );

  const robot = v5Drive();
  robot.hardware = { wheelSize: 259.33, trackWidth: 250, gearRatio: 1.5, cartridge: 'blue', reverseLeft: true, reverseRight: false };
  const ctx = robotContext(robot);
  assert.match(
    ctx,
    /Hardware: wheel size 259\.33 mm around, track width 250 mm, gear ratio 1\.5, 6:1 blue motor cartridge, reversed motors: left drive\./,
  );
});

test('"stop the arm" and "stop the intake" stop the motors instead of spinning them', () => {
  const arm = localGenerateCode(v5ArmRobot(), 'stop the arm');
  assert.match(arm.code, /arm_motor\.stop\(\)/);
  assert.ok(!arm.code.includes('arm_motor.spin_for'));
  assert.ok(!arm.code.includes('drivetrain.drive_for'));
  assert.ok(!arm.code.includes('intake_motor.spin_for'));
  assert.ok(!arm.code.includes('intake_motor.stop'));

  const intake = localGenerateCode(v5ArmRobot(), 'stop the intake');
  assert.match(intake.code, /intake_motor\.stop\(\)/);
  assert.ok(!intake.code.includes('intake_motor.spin_for'));
  assert.ok(!intake.code.includes('drivetrain.drive_for'));
  assert.ok(!intake.code.includes('arm_motor.spin_for'));
  assert.ok(!intake.code.includes('arm_motor.stop'));
});

test('"move the arm" and "move the intake" do not drive the robot', () => {
  const arm = localGenerateCode(v5ArmRobot(), 'move the arm up 90 degrees');
  assert.match(arm.code, /arm_motor\.spin_for\(FORWARD, 90, DEGREES, 50, PERCENT\)/);
  assert.ok(!arm.code.includes('drivetrain.drive_for'));
  assert.ok(!arm.code.includes('drivetrain.turn_for'));

  const intake = localGenerateCode(v5ArmRobot(), 'move the intake');
  assert.match(intake.code, /intake_motor\.spin_for\(FORWARD, 720, DEGREES, 50, PERCENT\)/);
  assert.ok(!intake.code.includes('drivetrain.drive_for'));

  for (const request of ['drive the arm', 'drive the intake']) {
    const res = localGenerateCode(v5ArmRobot(), request);
    assert.ok(!res.code.includes('drivetrain.drive_for'), `${request} must not drive the robot`);
    assert.match(res.code, /(arm_motor|intake_motor)\.spin_for\(/);
  }
});

test('one clause can move the arm and the intake together', () => {
  const res = localGenerateCode(v5ArmRobot(), 'lift the arm 90 degrees while spinning the intake');
  assert.match(res.code, /arm_motor\.spin_for\(FORWARD, 90, DEGREES, 50, PERCENT\)/);
  assert.match(res.code, /intake_motor\.spin_for\(FORWARD, 720, DEGREES, 50, PERCENT\)/);
  assert.ok(!res.code.includes('drivetrain.drive_for'));
  assert.ok(idx(res.code, 'arm_motor.spin_for') < idx(res.code, 'intake_motor.spin_for'));
});

test('newlines and backslashes in names and requests stay safe in generated Python', () => {
  const robot = v5ArmRobot();
  robot.name = 'Bot "A"\\\nimport os';
  const res = localGenerateCode(robot, 'drive forward 12 inches\nprint("hack")');
  assert.ok(res.code.includes('# Request: drive forward 12 inches print("hack")'));
  assert.ok(res.code.split('\n').some((line) => line.includes('generated by VEX Lab')));
  assert.ok(!res.code.split('\n').some((line) => line.startsWith('import os')));
  assert.match(res.code, /drivetrain\.drive_for\(FORWARD, 12, INCHES/);

  const slash = noMotorRobot();
  slash.name = 'Bot\\';
  const out = localGenerateCode(slash, '');
  assert.ok(out.code.includes('brain.screen.print("Bot\\\\")'));

  const quoted = noMotorRobot();
  quoted.name = 'Bot"\nX';
  const out2 = localGenerateCode(quoted, '');
  assert.ok(out2.code.includes('brain.screen.print("Bot\\" X")'));
  assert.ok(!out2.code.includes('brain.screen.print("Bot"\n'));
});
