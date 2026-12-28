import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDriverMove,
  buildTimeline,
  DRIVER_STEP_CELLS,
  normalizeDriverHeading,
  parseProgramPlan,
  SIM_INCHES_PER_CELL,
  SIM_START_X,
  SIM_START_Y,
} from '../src/simulator.ts';
import type { PlanStep } from '../src/simulator.ts';

const TANK_DRIVER = [
  'def driver_control():',
  '    while True:',
  '        left_motor.set_velocity(controller.axis3.position(), PERCENT)',
  '        right_motor.set_velocity(controller.axis2.position(), PERCENT)',
  '        left_motor.spin(FORWARD)',
  '        right_motor.spin(FORWARD)',
  '        if controller.buttonR1.pressing():',
  '            arm_motor.spin(FORWARD, 60, PERCENT)',
  '        if controller.buttonL1.pressing():',
  '            intake_motor.spin(REVERSE, 80, PERCENT)',
  '        if bumper.pressing():',
  '            break',
  '        wait(20, MSEC)',
].join('\n');

test('parseProgramPlan reads tank sticks, controller buttons, and a bumper stop in a driver loop', () => {
  const plan = parseProgramPlan(TANK_DRIVER);
  assert.equal(plan.length, 1);
  const step = plan[0];
  assert.equal(step.kind, 'driver');
  assert.equal(step.line, 2);
  if (step.kind !== 'driver') return;
  assert.equal(step.label, 'Driver control loop (drive with the controls)');
  const driver = step.driver;
  assert.ok(driver, 'driver controls are attached to the step');
  assert.equal(driver.interactive, true);
  assert.equal(driver.hasDrive, true);
  assert.deepEqual(driver.mapping, ['Left stick (axis3) drives left motor', 'Right stick (axis2) drives right motor']);
  assert.deepEqual(
    driver.actions.map((action) => ({ button: action.button, motor: action.motor, direction: action.direction, label: action.label })),
    [
      { button: 'R1', motor: 'arm_motor', direction: 'forward', label: 'Arm up (R1)' },
      { button: 'L1', motor: 'intake_motor', direction: 'reverse', label: 'Intake ejects (L1)' },
    ],
  );
  assert.deepEqual(driver.stops, [{ id: 'stop-1', kind: 'bumper', label: 'Bumper Switch pressed' }]);
  assert.equal(new Set(driver.actions.map((action) => action.id)).size, driver.actions.length);
});

test('parseProgramPlan reads a stick held in a variable and a single-motor driver loop', () => {
  const code = [
    'while True:',
    '    speed = controller_1.axis3.position()',
    '    left_motor.set_velocity(speed, PERCENT)',
    '    right_motor.set_velocity(controller_1.axis2.position(), PERCENT)',
    '    left_motor.spin(FORWARD)',
    '    right_motor.spin(FORWARD)',
    '    wait(20, MSEC)',
  ].join('\n');
  const [step] = parseProgramPlan(code);
  assert.equal(step.kind, 'driver');
  if (step.kind !== 'driver') return;
  assert.equal(step.driver?.hasDrive, true);
  assert.deepEqual(step.driver?.mapping, ['Left stick (axis3) drives left motor', 'Right stick (axis2) drives right motor']);

  const single = [
    'while True:',
    '    spin_motor.set_velocity(controller.axis3.position(), PERCENT)',
    '    spin_motor.spin(FORWARD)',
    '    wait(20, MSEC)',
  ].join('\n');
  const [one] = parseProgramPlan(single);
  assert.equal(one.kind, 'driver');
  if (one.kind !== 'driver') return;
  assert.equal(one.driver?.hasDrive, true);
  assert.deepEqual(one.driver?.mapping, ['Stick (axis3) drives spin motor']);
  assert.deepEqual(one.driver?.actions, []);
  assert.deepEqual(one.driver?.stops, []);
});

test('parseProgramPlan reads stick-driven drivetrain, turn, and same-line, spin_for, and reverse buttons', () => {
  const drive = [
    'while True:',
    '    drivetrain.set_drive_velocity(controller.axis3.position(), PERCENT)',
    '    drivetrain.set_turn_velocity(controller.axis1.position(), PERCENT)',
    '    drivetrain.drive(FORWARD)',
  ].join('\n');
  const [step] = parseProgramPlan(drive);
  assert.equal(step.kind, 'driver');
  if (step.kind === 'driver') {
    assert.equal(step.driver?.hasDrive, true);
    assert.deepEqual(step.driver?.mapping, ['Stick (axis3) drives drivetrain', 'Stick (axis1) turns drivetrain']);
  }

  const buttons = [
    'while True:',
    '    if controller.buttonA.pressing(): arm_motor.spin_for(FORWARD, 90, DEGREES)',
    '    if controller.buttonY.pressing():',
    '        lift_motor.spin(REVERSE, 50, PERCENT)',
    '    if controller.buttonB.pressing():',
    '        arm_motor.stop()',
    '    wait(20, MSEC)',
  ].join('\n');
  const [actions] = parseProgramPlan(buttons);
  assert.equal(actions.kind, 'driver');
  if (actions.kind === 'driver') {
    assert.equal(actions.label, 'Driver control loop (use the controls)');
    assert.equal(actions.driver?.hasDrive, false);
    assert.deepEqual(
      actions.driver?.actions.map((action) => action.label),
      ['Arm up (A)', 'Arm down (Y)'],
    );
  }
});

test('parseProgramPlan reads sensor stops for distance, optical, touch, and controller buttons', () => {
  const code = [
    'while True:',
    '    drivetrain.drive(FORWARD, 30, PERCENT)',
    '    if distance_sensor.object_distance(MM) < 100:',
    '        break',
    '    if optical.color() == Color.RED:',
    '        break',
    '    if touch.pressing():',
    '        break',
    '    if controller.buttonA.pressing():',
    '        break',
    '    if distance_sensor.object_distance(MM) > 100:',
    '        break',
    '    wait(20, MSEC)',
  ].join('\n');
  const [step] = parseProgramPlan(code);
  assert.equal(step.kind, 'driver');
  if (step.kind !== 'driver') return;
  assert.equal(step.label, 'Driver control loop (use the controls)');
  assert.equal(step.driver?.hasDrive, false);
  assert.deepEqual(
    step.driver?.stops.map((stop) => ({ kind: stop.kind, label: stop.label })),
    [
      { kind: 'distance', label: 'Object within 100 mm' },
      { kind: 'optical', label: 'Optical Sensor sees red' },
      { kind: 'touch', label: 'Touch Sensor pressed' },
      { kind: 'sensor', label: 'Controller button A pressed' },
      { kind: 'distance', label: 'Object farther than 100 mm' },
    ],
  );
  assert.deepEqual(
    step.driver?.stops.map((stop) => stop.id),
    ['stop-1', 'stop-2', 'stop-3', 'stop-4', 'stop-5'],
  );

  const released = parseProgramPlan(
    [
      'while True:',
      '    left_motor.set_velocity(controller.axis3.position(), PERCENT)',
      '    if not bumper.pressing():',
      '        break',
      '    wait(20, MSEC)',
    ].join('\n'),
  );
  assert.equal(released.length, 1);
  assert.equal(released[0].kind, 'driver');
  if (released[0].kind === 'driver') {
    assert.equal(released[0].driver?.stops[0].label, 'Bumper Switch released');
    assert.equal(released[0].driver?.stops[0].kind, 'bumper');
  }
});

test('driver loops with nothing to try keep the plain stop label and no controls', () => {
  const unreadable = [
    'while True:',
    '    speed = controller.axis4.position()',
    '    wait(20, MSEC)',
  ].join('\n');
  assert.deepEqual(parseProgramPlan(unreadable), [
    { kind: 'driver', label: 'Driver control loop (joystick moves are not simulated)', line: 1 },
  ]);

  const stoppedOnly = [
    'while True:',
    '    if controller.buttonA.pressing():',
    '        arm_motor.stop()',
    '    wait(20, MSEC)',
  ].join('\n');
  const [plain] = parseProgramPlan(stoppedOnly);
  assert.equal(plain.kind, 'driver');
  if (plain.kind === 'driver') {
    assert.equal(plain.label, 'Driver control loop (joystick moves are not simulated)');
    assert.equal(plain.driver, undefined);
  }

  const negated = [
    'while True:',
    '    if not controller.buttonB.pressing():',
    '        arm_motor.spin(FORWARD)',
    '    wait(20, MSEC)',
  ].join('\n');
  const [none] = parseProgramPlan(negated);
  assert.equal(none.kind, 'driver');
  if (none.kind === 'driver') assert.equal(none.driver, undefined);
});

test('buildTimeline attaches driver controls to the driver frame and keeps positions', () => {
  const code = [
    'def autonomous():',
    '    drivetrain.drive_for(FORWARD, 12, INCHES)',
    'def driver_control():',
    '    while True:',
    '        left_motor.set_velocity(controller.axis3.position(), PERCENT)',
    '        right_motor.set_velocity(controller.axis2.position(), PERCENT)',
    '        left_motor.spin(FORWARD)',
    '        right_motor.spin(FORWARD)',
    '        if bumper.pressing():',
    '            break',
    '        wait(20, MSEC)',
  ].join('\n');
  const plan = parseProgramPlan(code);
  assert.deepEqual(
    plan.map((step) => step.kind),
    ['drive', 'driver'],
  );
  const frames = buildTimeline(plan);
  assert.equal(frames.length, 3);
  assert.equal(frames[0].driver, undefined);
  assert.equal(frames[1].driver, undefined);
  assert.equal(frames[2].x, frames[1].x);
  assert.equal(frames[2].y, frames[1].y);
  assert.equal(frames[2].heading, frames[1].heading);
  assert.equal(frames[2].label, 'Driver control loop (drive with the controls)');
  assert.equal(frames[2].driver?.hasDrive, true);
  assert.equal(frames[2].driver?.stops[0].label, 'Bumper Switch pressed');
  assert.ok(frames[2].duration > 0 && Number.isFinite(frames[2].duration));

  // A plan step without parsed controls still makes a plain finish frame.
  const plainPlan: PlanStep[] = [{ kind: 'driver', label: 'Driver control loop (joystick moves are not simulated)' }];
  const plainFrames = buildTimeline(plainPlan);
  assert.equal(plainFrames.length, 2);
  assert.equal(plainFrames[1].driver, undefined);
  assert.equal(plainFrames[1].label, 'Driver control loop (joystick moves are not simulated)');
});

test('applyDriverMove drives and turns the marker one rough step inside the grid', () => {
  assert.equal(DRIVER_STEP_CELLS * SIM_INCHES_PER_CELL, 3);
  const start = { x: SIM_START_X, y: SIM_START_Y, heading: 0 };

  const forward = applyDriverMove(start, 'forward');
  assert.deepEqual(forward.position, { x: 8, y: 9.5, heading: 0 });
  assert.equal(forward.label, 'Drove forward');

  const backward = applyDriverMove(start, 'backward');
  assert.deepEqual(backward.position, { x: 8, y: 10.5, heading: 0 });
  assert.equal(backward.label, 'Drove backward');

  const right = applyDriverMove(start, 'right');
  assert.deepEqual(right.position, { x: 8, y: 10, heading: 90 });
  assert.equal(right.label, 'Turned right 90°');
  const thenForward = applyDriverMove(right.position, 'forward');
  assert.deepEqual(thenForward.position, { x: 8.5, y: 10, heading: 90 });

  const left = applyDriverMove(start, 'left');
  assert.deepEqual(left.position, { x: 8, y: 10, heading: -90 });
  assert.equal(left.label, 'Turned left 90°');
  const thenDrive = applyDriverMove(left.position, 'forward');
  assert.deepEqual(thenDrive.position, { x: 7.5, y: 10, heading: -90 });

  // The marker stops at the grid edge and says so.
  const topEdge = applyDriverMove({ x: 8, y: 0.8, heading: 0 }, 'forward');
  assert.deepEqual(topEdge.position, { x: 8, y: 0.8, heading: 0 });
  assert.equal(topEdge.label, 'Drove forward (at the grid edge)');
  const sideEdge = applyDriverMove({ x: 15.2, y: 5, heading: 90 }, 'forward');
  assert.deepEqual(sideEdge.position, { x: 15.2, y: 5, heading: 90 });
  assert.equal(sideEdge.label, 'Drove forward (at the grid edge)');
});

test('normalizeDriverHeading keeps headings between -180 and 180 degrees', () => {
  assert.equal(normalizeDriverHeading(0), 0);
  assert.equal(normalizeDriverHeading(90), 90);
  assert.equal(normalizeDriverHeading(180), 180);
  assert.equal(normalizeDriverHeading(270), -90);
  assert.equal(normalizeDriverHeading(-90), -90);
  assert.equal(normalizeDriverHeading(-180), 180);
  assert.equal(normalizeDriverHeading(450), 90);
  assert.equal(normalizeDriverHeading(-450), -90);
  assert.equal(normalizeDriverHeading(720), 0);
});
