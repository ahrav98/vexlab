import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCode } from '../src/codeCheck.ts';
import { COLS, ROWS, dims, getPart } from '../src/parts.ts';
import { checkRobot } from '../src/robotCheck.ts';
import { planVexcodeRobot } from '../src/vexcodeRobot.ts';
import type { PlacedPart, Robot } from '../src/types.ts';

const FULL_PROJECT = [
  '#region VEXcode Generated Robot Configuration',
  'from vex import *',
  'import urandom',
  'import math',
  'brain = Brain()',
  '# Robot configuration code',
  'controller_1 = Controller(PRIMARY)',
  'gyro = Inertial(Ports.PORT10)',
  'distance_11 = Distance(Ports.PORT11)',
  'optical_12 = Optical(Ports.PORT12)',
  'rotation_13 = Rotation(Ports.PORT13)',
  'gps_14 = Gps(Ports.PORT14, 0.00, -587.38, MM, 180)',
  'vision_15 = Vision(Ports.PORT15)',
  'left_motor_a = Motor(Ports.PORT1, GearSetting.RATIO_6_1, False)',
  'left_motor_b = Motor(Ports.PORT2, GearSetting.RATIO_6_1, False)',
  'left_drive = MotorGroup(left_motor_a, left_motor_b)',
  'right_motor_a = Motor(Ports.PORT3, GearSetting.RATIO_6_1, True)',
  'right_motor_b = Motor(Ports.PORT4, GearSetting.RATIO_6_1, True)',
  'right_drive = MotorGroup(right_motor_a, right_motor_b)',
  'arm_motor = Motor(Ports.PORT5, GearSetting.RATIO_18_1, False)',
  'bumper_switch = Bumper(brain.three_wire_port.b)',
  'line_tracker = Line(brain.three_wire_port.c)',
  'limit_switch = Limit(brain.three_wire_port.d)',
  'pot = Potentiometer(brain.three_wire_port.e)',
  'drivetrain = SmartDrive(left_drive, right_drive, gyro, 319.19, 320, 40, MM, 1.5)',
  '#endregion VEXcode Generated Robot Configuration',
  '',
  'def autonomous():',
  '    drivetrain.drive_for(FORWARD, 200, MM)',
].join('\n');

function motor(parts: PlacedPart[], port: number): PlacedPart | undefined {
  return parts.find((p) => p.partId === 'v5-motor' && p.port === String(port));
}

function sensor(parts: PlacedPart[], partId: string, port?: number): PlacedPart | undefined {
  return parts.find((p) => p.partId === partId && (port === undefined || p.port === String(port)));
}

test('planVexcodeRobot reads VEXcode V5 motors, motor groups, sensors, and a SmartDrive', () => {
  const plan = planVexcodeRobot(FULL_PROJECT);
  assert.equal(plan.usable, true);
  assert.equal(plan.motors, 5);
  assert.equal(plan.sensors, 10);
  assert.equal(plan.drivetrain, 'SmartDrive');
  assert.equal(
    plan.summary,
    '5 motors, 10 sensors, 1 controller, and a SmartDrive drivetrain',
  );

  // Base parts, controller, two drive wheels, five motors, and ten sensors.
  assert.equal(plan.parts.filter((p) => p.partId === 'v5-brain').length, 1);
  assert.equal(plan.parts.filter((p) => p.partId === 'v5-battery').length, 1);
  assert.equal(plan.parts.filter((p) => p.partId === 'v5-controller').length, 1);
  assert.equal(plan.parts.filter((p) => p.partId === 'wheel').length, 2);
  assert.equal(plan.parts.filter((p) => p.partId === 'v5-motor').length, 5);

  // Left and right groups give drive roles to every motor in the group.
  assert.equal(motor(plan.parts, 1)?.role, 'left');
  assert.equal(motor(plan.parts, 2)?.role, 'left');
  assert.equal(motor(plan.parts, 3)?.role, 'right');
  assert.equal(motor(plan.parts, 4)?.role, 'right');
  assert.equal(motor(plan.parts, 5)?.role, undefined);
  assert.equal(motor(plan.parts, 1)?.label, 'Left motor a');

  // Smart sensors keep their ports and part types.
  assert.equal(sensor(plan.parts, 'v5-inertial', 10)?.label, 'Gyro');
  assert.equal(sensor(plan.parts, 'v5-distance', 11)?.partId, 'v5-distance');
  assert.equal(sensor(plan.parts, 'v5-optical', 12)?.partId, 'v5-optical');
  assert.equal(sensor(plan.parts, 'v5-rotation', 13)?.partId, 'v5-rotation');
  assert.equal(sensor(plan.parts, 'v5-gps', 14)?.partId, 'v5-gps');
  assert.equal(sensor(plan.parts, 'v5-vision', 15)?.partId, 'v5-vision');

  // 3-wire sensors keep their Brain 3-wire port letters.
  assert.equal(sensor(plan.parts, 'bumper')?.threeWirePort, 'b');
  assert.equal(sensor(plan.parts, 'v5-line-tracker')?.threeWirePort, 'c');
  assert.equal(sensor(plan.parts, 'v5-limit-switch')?.threeWirePort, 'd');
  assert.equal(sensor(plan.parts, 'v5-potentiometer')?.threeWirePort, 'e');
  assert.equal(sensor(plan.parts, 'bumper')?.port, '');

  // Drive hardware comes from the SmartDrive line and the left drive motor.
  assert.deepEqual(plan.hardware, {
    wheelSize: 319.19,
    trackWidth: 320,
    gearRatio: 1.5,
    reverseLeft: false,
    reverseRight: true,
    cartridge: 'blue',
  });
  assert.ok(plan.notes.some((note) => /more than one gear cartridge/.test(note)));
  assert.match(plan.preview, /Save to rebuild the Builder robot: 5 motors, 10 sensors, 1 controller, and a SmartDrive drivetrain\./);
  assert.match(plan.preview, /Parts use Ports 1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15 and 3-wire ports B, C, D, E\./);

  // Every part sits on the grid with no overlaps.
  for (const part of plan.parts) {
    const def = getPart(part.partId);
    assert.ok(def);
    const { w, h } = dims(def, part.rotation);
    assert.ok(part.x >= 0 && part.y >= 0 && part.x + w <= COLS && part.y + h <= ROWS, `${part.label} fits the grid`);
    for (const other of plan.parts) {
      if (other.id === part.id) continue;
      const od = dims(getPart(other.partId)!, other.rotation);
      const apart = part.x + w <= other.x || other.x + od.w <= part.x || part.y + h <= other.y || other.y + od.h <= part.y;
      assert.ok(apart, `${part.label} does not overlap ${other.label}`);
    }
  }
});

test('planVexcodeRobot reads code made by the VEX Lab generator', () => {
  const code = [
    'from vex import *',
    '',
    'brain = Brain()',
    'left_motor = Motor(Ports.PORT1, GearSetting.RATIO_18_1, True)',
    'right_motor = Motor(Ports.PORT2, GearSetting.RATIO_18_1, False)',
    'gyro = Inertial(Ports.PORT3)',
    'drivetrain = SmartDrive(left_motor, right_motor, gyro, 319.19, 295, 40, MM, 1)',
    '',
    'drivetrain.drive_for(FORWARD, 100, MM, 50, PERCENT)',
  ].join('\n');
  const plan = planVexcodeRobot(code);
  assert.equal(plan.usable, true);
  assert.equal(plan.summary, '2 motors, 1 sensor, and a SmartDrive drivetrain');
  assert.equal(motor(plan.parts, 1)?.role, 'left');
  assert.equal(motor(plan.parts, 2)?.role, 'right');
  assert.equal(sensor(plan.parts, 'v5-inertial', 3)?.partId, 'v5-inertial');
  assert.deepEqual(plan.hardware, {
    wheelSize: 319.19,
    trackWidth: 295,
    gearRatio: 1,
    reverseLeft: true,
    reverseRight: false,
    cartridge: 'green',
  });
  assert.equal(plan.preview, 'Save to rebuild the Builder robot: 2 motors, 1 sensor, and a SmartDrive drivetrain. Parts use Ports 1, 2, 3.');
  assert.equal(plan.parts.filter((p) => p.partId === 'wheel').length, 2);
});

test('planVexcodeRobot reads DriveTrain sizes in inches and a motor with no reverse flag', () => {
  const code = [
    'from vex import *',
    'brain = Brain()',
    'left = Motor(Ports.PORT4, GearSetting.RATIO_36_1)',
    'right = Motor(Ports.PORT5, GearSetting.RATIO_36_1, True)',
    'drive = DriveTrain(left, right, 12.5, 12, 40, IN, 0.75)',
  ].join('\n');
  const plan = planVexcodeRobot(code);
  assert.equal(plan.usable, true);
  assert.equal(plan.drivetrain, 'DriveTrain');
  assert.equal(plan.summary, '2 motors and a DriveTrain drivetrain');
  assert.equal(motor(plan.parts, 4)?.role, 'left');
  assert.equal(motor(plan.parts, 5)?.role, 'right');
  assert.deepEqual(plan.hardware, {
    wheelSize: 317.5,
    trackWidth: 304.8,
    gearRatio: 0.75,
    reverseLeft: false,
    reverseRight: true,
    cartridge: 'red',
  });
});

test('planVexcodeRobot reads an older Motor(port, True) line', () => {
  const plan = planVexcodeRobot(['from vex import *', 'brain = Brain()', 'motor = Motor(Ports.PORT1, True)'].join('\n'));
  assert.equal(plan.usable, true);
  assert.equal(plan.motors, 1);
  assert.equal(motor(plan.parts, 1)?.port, '1');
  assert.equal(motor(plan.parts, 1)?.role, undefined);
  assert.equal(plan.hardware, undefined);
  assert.equal(plan.summary, '1 motor');
});

test('planVexcodeRobot skips duplicate ports, bad ports, unsupported devices, and indented calls', () => {
  const code = [
    'from vex import *',
    'brain = Brain()',
    'motor_1 = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)  # first on port 1',
    'motor_2 = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)',
    'motor_bad = Motor(Ports.PORT99, GearSetting.RATIO_18_1, False)',
    'gyro = Inertial(Ports.PORT1)',
    'bumper_a = Bumper(brain.three_wire_port.a)',
    'bumper_b = Bumper(brain.three_wire_port.a)',
    'bumper_x = Bumper(brain.three_wire_port.z)',
    'ai = AiVision(Ports.PORT7, AiVision.ALL_AIOBJS)',
    'def setup():',
    '    hidden = Motor(Ports.PORT9, GearSetting.RATIO_18_1, False)',
    'print("motor = Motor(Ports.PORT8, GearSetting.RATIO_18_1, False)")',
  ].join('\n');
  const plan = planVexcodeRobot(code);
  assert.equal(plan.usable, true);
  assert.equal(plan.motors, 1);
  assert.equal(plan.sensors, 1);
  assert.equal(plan.parts.filter((p) => p.partId === 'v5-motor').length, 1);
  assert.equal(motor(plan.parts, 1)?.label, 'Motor 1');
  assert.equal(motor(plan.parts, 9), undefined);
  assert.equal(sensor(plan.parts, 'bumper')?.threeWirePort, 'a');
  assert.ok(plan.notes.some((n) => /Port 1 is used by Motor 1 and Gyro/.test(n)));
  assert.ok(plan.notes.some((n) => /Motor 'motor_bad' on line 5/.test(n)));
  assert.ok(plan.notes.some((n) => /3-wire port A is used by Bumper a and Bumper b/.test(n)));
  assert.ok(plan.notes.some((n) => /Bumper 'bumper_x' on line 9/.test(n)));
  assert.ok(plan.notes.some((n) => /AI Vision \('ai'\) is not a VEX Lab part/.test(n)));
});

test('planVexcodeRobot ignores drive sizes outside the hardware limits and notes them', () => {
  const code = [
    'from vex import *',
    'left = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)',
    'right = Motor(Ports.PORT2, GearSetting.RATIO_18_1, True)',
    'drivetrain = DriveTrain(left, right, 5000, 30, 40, MM, 20)',
  ].join('\n');
  const plan = planVexcodeRobot(code);
  assert.equal(plan.usable, true);
  assert.deepEqual(plan.hardware, { reverseLeft: false, reverseRight: true, cartridge: 'green' });
  assert.ok(plan.notes.some((n) => /wheel size 5000 mm is outside 50 to 1000 mm/.test(n)));
  assert.ok(plan.notes.some((n) => /track width 30 mm is outside 40 to 1000 mm/.test(n)));
  assert.ok(plan.notes.some((n) => /gear ratio 20 is outside 0.1 to 10/.test(n)));
  assert.match(plan.preview, /wheel size 5000 mm is outside/);
});

test('planVexcodeRobot notes an unmatched drivetrain side and keeps the matched motor', () => {
  const code = [
    'from vex import *',
    'right = Motor(Ports.PORT2, GearSetting.RATIO_18_1, True)',
    'drivetrain = DriveTrain(missing_motor, right, 319.19, 295, 40, MM, 1)',
  ].join('\n');
  const plan = planVexcodeRobot(code);
  assert.equal(plan.usable, true);
  assert.equal(motor(plan.parts, 2)?.role, 'right');
  assert.equal(plan.hardware?.reverseRight, true);
  assert.equal(plan.hardware?.reverseLeft, undefined);
  assert.ok(plan.notes.some((n) => /Could not match the left side of DriveTrain/.test(n)));
});

test('planVexcodeRobot takes hardware flags from the lowest port on each side', () => {
  const code = [
    'from vex import *',
    'right_b = Motor(Ports.PORT3, GearSetting.RATIO_36_1, False)',
    'left_b = Motor(Ports.PORT4, GearSetting.RATIO_6_1, True)',
    'left_a = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)',
    'right_a = Motor(Ports.PORT2, GearSetting.RATIO_36_1, True)',
    'left_group = MotorGroup(left_a, left_b)',
    'right_group = MotorGroup(right_a, right_b)',
    'drivetrain = DriveTrain(left_group, right_group, 319.19, 295, 40, MM, 1)',
  ].join('\n');
  const plan = planVexcodeRobot(code);
  assert.equal(motor(plan.parts, 1)?.role, 'left');
  assert.equal(motor(plan.parts, 4)?.role, 'left');
  assert.equal(motor(plan.parts, 2)?.role, 'right');
  assert.equal(motor(plan.parts, 3)?.role, 'right');
  assert.equal(plan.hardware?.reverseLeft, false);
  assert.equal(plan.hardware?.reverseRight, true);
  assert.equal(plan.hardware?.cartridge, 'green');
  assert.ok(plan.notes.some((n) => /more than one gear cartridge/.test(n)));
});

test('the full VEXcode project passes the robot check and the code check after rebuild', () => {
  const plan = planVexcodeRobot(FULL_PROJECT);
  const robot: Robot = {
    id: 'imported',
    name: 'Imported VEXcode project',
    parts: plan.parts,
    ...(plan.hardware ? { hardware: plan.hardware } : {}),
    createdAt: 1,
    updatedAt: 1,
    programs: [],
  };
  assert.deepEqual(checkRobot(robot).filter((item) => item.level === 'error'), []);
  const result = checkCode(robot, FULL_PROJECT);
  assert.equal(result.applicable, true);
  assert.deepEqual(result.warnings, []);
});

test('planVexcodeRobot returns an unusable empty plan when the code has no device lines', () => {
  const plan = planVexcodeRobot('from vex import *\n\nbrain = Brain()\nprint("hello")\n');
  assert.equal(plan.usable, false);
  assert.equal(plan.summary, '');
  assert.equal(plan.preview, '');
  assert.deepEqual(plan.parts, []);
  assert.equal(plan.hardware, undefined);
  assert.equal(planVexcodeRobot('').usable, false);
});
