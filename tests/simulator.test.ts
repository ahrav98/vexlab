import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTimeline,
  parseProgramPlan,
  SIM_INCHES_PER_CELL,
  SIM_START_X,
  SIM_START_Y,
} from '../src/simulator.ts';
import type { PlanStep } from '../src/simulator.ts';

function close(actual: number, expected: number, msg?: string): void {
  assert.ok(Math.abs(actual - expected) < 0.05, msg ?? `expected ${actual} to be close to ${expected}`);
}

test('parseProgramPlan reads drives, turns, heading, motors, and waits', () => {
  const code = [
    '# drivetrain.drive_for(FORWARD, 99, INCHES)',
    'drivetrain.drive_for(FORWARD, 24, INCHES, 50, PERCENT)',
    'drivetrain.turn_for(RIGHT, 90, DEGREES, 50, PERCENT)',
    'drivetrain.drive_for(REVERSE, 304.8, MM, 50, PERCENT)',
    'drivetrain.turn_for(LEFT, 45, DEGREES)',
    'arm_motor.spin_for(FORWARD, 90, DEGREES, 50, PERCENT)',
    'intake_motor.spin_for(REVERSE, 720, DEGREES, 50, PERCENT)',
    'motor_x.spin_for(FORWARD, 180, DEGREES)',
    'wait(1, SECONDS)',
    'wait(500, MSEC)',
  ].join('\n');
  const plan = parseProgramPlan(code);
  assert.equal(plan.length, 9);

  const [s0, s1, s2, s3, s4, s5, s6, s7, s8] = plan;
  assert.deepEqual(s0, { kind: 'drive', direction: 'forward', inches: 24, label: 'Drive forward 24 in.', line: 2 });
  assert.deepEqual(s1, { kind: 'turn', direction: 'right', degrees: 90, label: 'Turn right 90°', line: 3 });
  assert.equal(s2.kind, 'drive');
  if (s2.kind === 'drive') {
    assert.equal(s2.direction, 'backward');
    close(s2.inches, 12);
    assert.equal(s2.label, 'Drive backward 12 in.');
    assert.equal(s2.line, 4);
  }
  assert.deepEqual(s3, { kind: 'turn', direction: 'left', degrees: 45, label: 'Turn left 45°', line: 5 });
  assert.deepEqual(s4, { kind: 'motor', name: 'arm_motor', direction: 'forward', degrees: 90, label: 'Arm up 90°', line: 6 });
  assert.deepEqual(s5, { kind: 'motor', name: 'intake_motor', direction: 'reverse', degrees: 720, label: 'Intake ejects (720°)', line: 7 });
  assert.deepEqual(s6, { kind: 'motor', name: 'motor_x', direction: 'forward', degrees: 180, label: 'motor_x spins forward 180°', line: 8 });
  assert.deepEqual(s7, { kind: 'wait', seconds: 1, label: 'Wait 1 s', line: 9 });
  assert.deepEqual(s8, { kind: 'wait', seconds: 0.5, label: 'Wait 0.5 s', line: 10 });
});

test('parseProgramPlan reads turn_to_heading and normalizes degrees', () => {
  const plan = parseProgramPlan('drivetrain.turn_to_heading(-90, DEGREES, 50, PERCENT)');
  assert.equal(plan.length, 1);
  assert.equal(plan[0].kind, 'heading');
  if (plan[0].kind === 'heading') {
    assert.equal(plan[0].degrees, 270);
    assert.equal(plan[0].label, 'Turn to heading 270°');
  }
  const plan2 = parseProgramPlan('drivetrain.turn_to_heading(450, DEGREES)');
  assert.equal(plan2[0].kind, 'heading');
  if (plan2[0].kind === 'heading') assert.equal(plan2[0].degrees, 90);
});

test('parseProgramPlan handles CRLF, missing units, and spin_for limits', () => {
  const crlf = 'drivetrain.drive_for(FORWARD, 6, INCHES)\r\ndrivetrain.turn_for(RIGHT, 30, DEGREES)\r\nwait(2, SECONDS)\r\n';
  const plan = parseProgramPlan(crlf);
  assert.equal(plan.length, 3);
  assert.equal(plan[0].kind, 'drive');
  if (plan[0].kind === 'drive') assert.equal(plan[0].inches, 6);
  assert.equal(plan[1].kind, 'turn');
  if (plan[1].kind === 'turn') assert.equal(plan[1].degrees, 30);

  const huge = parseProgramPlan('arm.spin_for(FORWARD, 999999, DEGREES)');
  assert.equal(huge.length, 1);
  if (huge[0].kind === 'motor') assert.equal(huge[0].degrees, 10000);

  const longDrive = parseProgramPlan('drivetrain.drive_for(FORWARD, 1000, INCHES)');
  if (longDrive[0].kind === 'drive') assert.equal(longDrive[0].inches, 240);
});

test('parseProgramPlan shows a joystick loop as a driver step and a sensor loop as one rough step', () => {
  const code = [
    'while True:',
    '    left_motor.set_velocity(controller.axis3.position(), PERCENT)',
    '    left_motor.spin(FORWARD)',
    'drivetrain.drive(FORWARD, 40, PERCENT)',
    'while distance_sensor.object_distance(MM) > 200:',
    '    drivetrain.drive(FORWARD, 40, PERCENT)',
    'drivetrain.spin_for(FORWARD, 90, DEGREES)',
    'left_motor.spin(FORWARD, 50, PERCENT)',
  ].join('\n');
  const plan = parseProgramPlan(code);
  assert.equal(plan.length, 2);
  const first = plan[0];
  assert.equal(first.kind, 'driver');
  if (first.kind === 'driver') {
    assert.equal(first.label, 'Driver control loop (drive with the controls)');
    assert.equal(first.line, 1);
    assert.equal(first.driver?.interactive, true);
    assert.equal(first.driver?.hasDrive, true);
  }
  assert.deepEqual(plan[1], {
    kind: 'until',
    direction: 'forward',
    inches: 18,
    label: 'Drive forward until an object is closer than 200 mm, then stop (rough)',
    line: 5,
  });
  assert.deepEqual(parseProgramPlan(''), []);
});

test('parseProgramPlan reads sensor loops for bumper, optical, single motor, and waiting', () => {
  const bumper = [
    'while not bumper.pressing():',
    '    drivetrain.drive(FORWARD, 40, PERCENT)',
    '    wait(20, MSEC)',
    'drivetrain.stop()',
  ].join('\n');
  assert.deepEqual(parseProgramPlan(bumper), [
    {
      kind: 'until',
      direction: 'forward',
      inches: 18,
      label: 'Drive forward until the Bumper Switch is pressed, then stop (rough)',
      line: 1,
    },
  ]);

  const optical = [
    'while optical_sensor.color() != Color.RED:',
    '    drivetrain.drive(REVERSE, 35, PERCENT)',
    '    wait(20, MSEC)',
    'drivetrain.stop()',
  ].join('\n');
  const opticalPlan = parseProgramPlan(optical);
  assert.equal(opticalPlan.length, 1);
  assert.equal(opticalPlan[0].kind, 'until');
  if (opticalPlan[0].kind === 'until') {
    assert.equal(opticalPlan[0].direction, 'backward');
    assert.equal(opticalPlan[0].inches, 12);
    assert.equal(opticalPlan[0].label, 'Drive backward until the Optical Sensor sees red, then stop (rough)');
  }

  const single = [
    'while distance_sensor.object_distance(MM) > 150:',
    '    motor_1.spin(FORWARD, 40, PERCENT)',
    '    wait(20, MSEC)',
    'motor_1.stop()',
  ].join('\n');
  const singlePlan = parseProgramPlan(single);
  assert.equal(singlePlan.length, 1);
  assert.equal(singlePlan[0].kind, 'until');
  if (singlePlan[0].kind === 'until') {
    assert.equal(singlePlan[0].direction, 'forward');
    assert.equal(singlePlan[0].label, 'Drive forward until an object is closer than 150 mm, then stop (rough)');
  }

  const armLoop = [
    'while not bumper.pressing():',
    '    arm_motor.spin(FORWARD, 30, PERCENT)',
    '    wait(20, MSEC)',
    'arm_motor.stop()',
  ].join('\n');
  const armPlan = parseProgramPlan(armLoop);
  assert.equal(armPlan.length, 1);
  if (armPlan[0].kind === 'until') {
    assert.equal(armPlan[0].direction, null);
    assert.equal(armPlan[0].inches, 0);
    assert.match(armPlan[0].label, /^arm motor runs until the Bumper Switch is pressed/);
  }

  const waitLoop = [
    'while not bumper.pressing():',
    '    wait(20, MSEC)',
    'bumper.wait_for_press()',
  ].join('\n');
  assert.deepEqual(parseProgramPlan(waitLoop), [
    { kind: 'until', direction: null, inches: 0, label: 'Wait until the Bumper Switch is pressed', line: 1 },
  ]);
});

test('parseProgramPlan reads a drive before a sensor wait loop and drive_for inside a loop as rough steps', () => {
  // The shape of the trainer IQ distance and IQ bumper examples: start a drive, then wait on a sensor.
  const distance = [
    'drivetrain.drive(FORWARD, 50, PERCENT)',
    '',
    '# Keep driving until an object is closer than 100 mm',
    'while distance.object_distance(MM) > 100:',
    '    wait(20, MSEC)',
    'drivetrain.stop()',
  ].join('\n');
  assert.deepEqual(parseProgramPlan(distance), [
    {
      kind: 'until',
      direction: 'forward',
      inches: 18,
      label: 'Drive forward until an object is closer than 100 mm, then stop (rough)',
      line: 4,
    },
  ]);

  const bumper = [
    'right_motor.spin(FORWARD, 50, PERCENT)',
    'while not bumper.pressing():',
    '    wait(20, MSEC)',
    'right_motor.stop()',
  ].join('\n');
  assert.deepEqual(parseProgramPlan(bumper), [
    {
      kind: 'until',
      direction: 'forward',
      inches: 18,
      label: 'Drive forward until the Bumper Switch is pressed, then stop (rough)',
      line: 2,
    },
  ]);

  // A drive_for inside a sensor loop is a drive until the sensor triggers.
  const driveFor = [
    'while not bumper.pressing():',
    '    drivetrain.drive_for(REVERSE, 2, INCHES)',
    'drivetrain.stop()',
  ].join('\n');
  assert.deepEqual(parseProgramPlan(driveFor), [
    {
      kind: 'until',
      direction: 'backward',
      inches: 12,
      label: 'Drive backward until the Bumper Switch is pressed, then stop (rough)',
      line: 1,
    },
  ]);
});

test('parseProgramPlan skips gyro calibration, keeps fixed steps inside other loops, and reads match driver loops', () => {
  const code = [
    'gyro.calibrate()',
    'while gyro.is_calibrating():',
    '    wait(10, MSEC)',
    'while True:',
    '    drivetrain.drive_for(FORWARD, 12, INCHES)',
    '    wait(0.5, SECONDS)',
    'def driver_control():',
    '    while True:',
    '        left_motor.set_velocity(controller.axis3.position(), PERCENT)',
    '        wait(20, MSEC)',
  ].join('\n');
  const parsed = parseProgramPlan(code);
  assert.deepEqual(parsed.slice(0, 2), [
    { kind: 'drive', direction: 'forward', inches: 12, label: 'Drive forward 12 in.', line: 5 },
    { kind: 'wait', seconds: 0.5, label: 'Wait 0.5 s', line: 6 },
  ]);
  assert.equal(parsed[2].kind, 'driver');
  if (parsed[2].kind === 'driver') {
    assert.equal(parsed[2].label, 'Driver control loop (drive with the controls)');
    assert.equal(parsed[2].line, 8);
    assert.deepEqual(parsed[2].driver?.mapping, ['Stick (axis3) drives left motor']);
  }

  const nested = [
    'def autonomous():',
    '    while True:',
    '        if controller.buttonA.pressing():',
    '            arm_motor.spin(FORWARD, 30, PERCENT)',
    '        wait(20, MSEC)',
  ].join('\n');
  const nestedPlan = parseProgramPlan(nested);
  assert.equal(nestedPlan.length, 1);
  assert.equal(nestedPlan[0].kind, 'driver');
  if (nestedPlan[0].kind === 'driver') {
    assert.equal(nestedPlan[0].label, 'Driver control loop (use the controls)');
    assert.equal(nestedPlan[0].line, 2);
    assert.equal(nestedPlan[0].driver?.hasDrive, false);
    assert.deepEqual(
      nestedPlan[0].driver?.actions.map((action) => action.label),
      ['Arm up (A)'],
    );
  }
});

test('buildTimeline moves the marker a rough amount for a sensor drive and stops at a driver step', () => {
  const plan: PlanStep[] = [
    { kind: 'until', direction: 'forward', inches: 18, label: 'Drive until the bumper is pressed (rough)' },
    { kind: 'driver', label: 'Driver control loop (joystick moves are not simulated)' },
  ];
  const frames = buildTimeline(plan);
  assert.equal(frames.length, 3);
  assert.equal(frames[1].y, 7);
  assert.equal(frames[1].x, 8);
  assert.ok(frames[1].duration > 0 && Number.isFinite(frames[1].duration));
  assert.equal(frames[2].x, frames[1].x);
  assert.equal(frames[2].y, frames[1].y);
  assert.equal(frames[2].label, 'Driver control loop (joystick moves are not simulated)');
  assert.ok(frames[2].duration > 0);

  const wait: PlanStep[] = [{ kind: 'until', direction: null, inches: 0, label: 'Wait until the bumper is pressed' }];
  const waitFrames = buildTimeline(wait);
  assert.equal(waitFrames.length, 2);
  assert.equal(waitFrames[1].x, SIM_START_X);
  assert.equal(waitFrames[1].y, SIM_START_Y);
});

test('parseProgramPlan stops after 40 steps', () => {
  const many = Array.from({ length: 60 }, () => 'drivetrain.drive_for(FORWARD, 6, INCHES)').join('\n');
  assert.equal(parseProgramPlan(many).length, 40);
});

test('parseProgramPlan ignores zero waits and zero drives', () => {
  assert.deepEqual(parseProgramPlan('wait(0, SECONDS)'), []);
  assert.deepEqual(parseProgramPlan('drivetrain.drive_for(FORWARD, 0, INCHES)'), []);
});

test('parseProgramPlan ignores tiny loop waits like wait(20, MSEC)', () => {
  assert.deepEqual(parseProgramPlan('while True:\n    wait(20, MSEC)'), []);
  assert.deepEqual(parseProgramPlan('wait(5, MS)'), []);
});

test('buildTimeline returns an empty list for an empty plan', () => {
  assert.deepEqual(buildTimeline([]), []);
});

test('buildTimeline moves forward up the grid and keeps heading 0', () => {
  assert.equal(SIM_INCHES_PER_CELL, 6);
  const plan: PlanStep[] = [{ kind: 'drive', direction: 'forward', inches: 12, label: 'Drive forward 12 in.' }];
  const frames = buildTimeline(plan);
  assert.equal(frames.length, 2);
  assert.equal(frames[0].x, SIM_START_X);
  assert.equal(frames[0].y, SIM_START_Y);
  assert.equal(frames[0].heading, 0);
  assert.equal(frames[0].label, 'Start position');
  assert.equal(frames[1].x, 8);
  assert.equal(frames[1].y, 8);
  assert.equal(frames[1].heading, 0);
  assert.equal(frames[1].label, 'Drive forward 12 in.');
  assert.ok(frames[1].duration > 0 && Number.isFinite(frames[1].duration));
  assert.ok(frames.every((f) => Number.isFinite(f.duration) && f.duration > 0));
});

test('buildTimeline turns right before moving and moves along the new heading', () => {
  const plan: PlanStep[] = [
    { kind: 'turn', direction: 'right', degrees: 90, label: 'Turn right 90°' },
    { kind: 'drive', direction: 'forward', inches: 12, label: 'Drive forward 12 in.' },
  ];
  const frames = buildTimeline(plan);
  assert.equal(frames.length, 3);
  close(frames[1].heading, 90);
  assert.equal(frames[1].x, 8);
  assert.equal(frames[1].y, 10);
  close(frames[2].heading, 90);
  close(frames[2].x, 10);
  close(frames[2].y, 10);
  close(frames[2].x, frames[1].x + 2);
  close(frames[2].y, frames[1].y);
});

test('buildTimeline left turns subtract heading and backward drives move opposite', () => {
  const turnLeft: PlanStep[] = [{ kind: 'turn', direction: 'left', degrees: 90, label: 'Turn left 90°' }];
  const turned = buildTimeline(turnLeft);
  close(turned[1].heading, -90);

  const back: PlanStep[] = [{ kind: 'drive', direction: 'backward', inches: 6, label: 'Drive backward 6 in.' }];
  const frames = buildTimeline(back);
  close(frames[1].x, 8);
  close(frames[1].y, 11);
});

test('buildTimeline clamps at the grid edge and says so', () => {
  const plan: PlanStep[] = [{ kind: 'drive', direction: 'forward', inches: 240, label: 'Drive forward 240 in.' }];
  const frames = buildTimeline(plan);
  assert.equal(frames[1].y, 0.8);
  assert.equal(frames[1].x, 8);
  assert.match(frames[1].label, /at the grid edge/);
  assert.ok(frames[1].duration <= 1500);
});

test('buildTimeline heading steps take the short way around', () => {
  const one: PlanStep[] = [{ kind: 'heading', degrees: 270, label: 'Turn to heading 270°' }];
  const f1 = buildTimeline(one);
  close(f1[1].heading, -90);
  close(f1[1].x, 8);
  close(f1[1].y, 10);

  const two: PlanStep[] = [
    { kind: 'heading', degrees: 270, label: 'Turn to heading 270°' },
    { kind: 'heading', degrees: 90, label: 'Turn to heading 90°' },
  ];
  const f2 = buildTimeline(two);
  close(f2[2].heading, 90);
});

test('buildTimeline keeps position for motor and wait steps and clamps waits', () => {
  const plan: PlanStep[] = [
    { kind: 'motor', name: 'arm_motor', direction: 'forward', degrees: 90, label: 'Arm up 90°' },
    { kind: 'wait', seconds: 0.1, label: 'Wait 0.1 s' },
    { kind: 'wait', seconds: 10, label: 'Wait 10 s' },
  ];
  const frames = buildTimeline(plan);
  assert.equal(frames.length, 4);
  assert.equal(frames[1].x, 8);
  assert.equal(frames[1].y, 10);
  assert.equal(frames[1].label, 'Arm up 90°');
  assert.equal(frames[1].duration, 700);
  assert.equal(frames[2].duration, 350);
  assert.equal(frames[3].duration, 1600);
  assert.equal(frames[3].x, 8);
  assert.equal(frames[3].y, 10);
});

test('buildTimeline length is steps plus one and all values are finite', () => {
  const plan: PlanStep[] = [
    { kind: 'drive', direction: 'forward', inches: 24, label: 'a' },
    { kind: 'turn', direction: 'right', degrees: 90, label: 'b' },
    { kind: 'drive', direction: 'forward', inches: 12, label: 'c' },
    { kind: 'wait', seconds: 1, label: 'd' },
  ];
  const frames = buildTimeline(plan);
  assert.equal(frames.length, plan.length + 1);
  for (const f of frames) {
    assert.ok(Number.isFinite(f.x) && Number.isFinite(f.y) && Number.isFinite(f.heading));
    assert.ok(Number.isFinite(f.duration) && f.duration > 0);
    assert.ok(f.x >= 0.8 && f.x <= 15.2);
    assert.ok(f.y >= 0.8 && f.y <= 11.2);
    assert.equal(typeof f.label, 'string');
  }
});

test('buildTimeline keeps default timings when hardware is omitted or default', () => {
  const plan: PlanStep[] = [
    { kind: 'drive', direction: 'forward', inches: 12, label: 'Drive forward 12 in.' },
    { kind: 'turn', direction: 'right', degrees: 90, label: 'Turn right 90°' },
    { kind: 'motor', name: 'arm_motor', direction: 'forward', degrees: 90, label: 'Arm up 90°' },
    { kind: 'wait', seconds: 1, label: 'Wait 1 s' },
  ];
  const base = buildTimeline(plan);
  assert.deepEqual(buildTimeline(plan, { platform: 'v5' }), base);
  assert.deepEqual(buildTimeline(plan, { hardware: {}, platform: 'v5' }), base);
  assert.deepEqual(buildTimeline(plan, { platform: 'iq' }), base);
  // IQ motors ignore the V5 cartridge setting and use IQ default timings.
  assert.deepEqual(buildTimeline(plan, { hardware: { cartridge: 'blue' }, platform: 'iq' }), base);
  assert.equal(base[1].duration, 740);
  assert.equal(base[2].duration, 810);
  assert.equal(base[3].duration, 700);
  assert.equal(base[4].duration, 1000);
});

test('buildTimeline uses cartridge, wheel size, gear ratio, and track width for drive and turn times', () => {
  const plan: PlanStep[] = [
    { kind: 'drive', direction: 'forward', inches: 12, label: 'Drive forward 12 in.' },
    { kind: 'turn', direction: 'right', degrees: 90, label: 'Turn right 90°' },
    { kind: 'motor', name: 'arm_motor', direction: 'forward', degrees: 90, label: 'Arm up 90°' },
    { kind: 'wait', seconds: 1, label: 'Wait 1 s' },
  ];
  const base = buildTimeline(plan);

  const fast = buildTimeline(plan, { hardware: { cartridge: 'blue' }, platform: 'v5' });
  assert.equal(fast[1].duration, 250, 'fast steps stop at the 250 ms floor');
  assert.equal(fast[2].duration, 270);
  assert.ok(fast[1].duration < base[1].duration);

  const slow = buildTimeline(plan, { hardware: { cartridge: 'red' }, platform: 'v5' });
  assert.equal(slow[1].duration, 1480);
  assert.equal(slow[2].duration, 1620);

  const bigWheel = buildTimeline(plan, { hardware: { wheelSize: 638.38 }, platform: 'v5' });
  assert.equal(bigWheel[1].duration, 370);
  assert.equal(bigWheel[2].duration, 405);

  const geared = buildTimeline(plan, { hardware: { gearRatio: 2 }, platform: 'v5' });
  assert.equal(geared[1].duration, 1480);
  assert.equal(geared[2].duration, 1620);

  const wideTrack = buildTimeline(plan, { hardware: { trackWidth: 590 }, platform: 'v5' });
  assert.equal(wideTrack[1].duration, 740);
  assert.equal(wideTrack[2].duration, 1620);

  const combined = buildTimeline(
    plan,
    { hardware: { wheelSize: 159.595, trackWidth: 590 }, platform: 'v5' },
  );
  assert.equal(combined[1].duration, 1480);
  assert.equal(combined[2].duration, 3000, 'slow steps stop at the 3000 ms ceiling');

  // Arm/intake motor steps follow the V5 cartridge, but not the drive geometry.
  assert.equal(fast[3].duration, 250, 'blue motor steps stop at the 250 ms floor');
  assert.equal(slow[3].duration, 1400, 'red motor steps take twice the default time');
  for (const frames of [bigWheel, geared, wideTrack, combined]) {
    assert.equal(frames[3].duration, 700);
  }
  // Wait step times do not depend on the drive hardware.
  for (const frames of [fast, slow, bigWheel, geared, wideTrack, combined]) {
    assert.equal(frames[4].duration, 1000);
  }
});

test('buildTimeline motor steps use the V5 cartridge and ignore it on IQ', () => {
  const plan: PlanStep[] = [
    { kind: 'motor', name: 'arm_motor', direction: 'forward', degrees: 90, label: 'Arm up 90°' },
    { kind: 'motor', name: 'intake_motor', direction: 'forward', degrees: 720, label: 'Intake collects (720°)' },
  ];
  const base = buildTimeline(plan);
  assert.equal(base[1].duration, 700);
  assert.equal(base[2].duration, 700);

  const blue = buildTimeline(plan, { hardware: { cartridge: 'blue' }, platform: 'v5' });
  assert.equal(blue[1].duration, 250);
  assert.equal(blue[2].duration, 250);

  const red = buildTimeline(plan, { hardware: { cartridge: 'red' }, platform: 'v5' });
  assert.equal(red[1].duration, 1400);
  assert.equal(red[2].duration, 1400);

  const redBigWheel = buildTimeline(
    plan,
    { hardware: { cartridge: 'red', wheelSize: 638.38, gearRatio: 2, trackWidth: 590 }, platform: 'v5' },
  );
  assert.deepEqual(redBigWheel, red, 'only the cartridge changes motor step times');

  const iqBlue = buildTimeline(plan, { hardware: { cartridge: 'blue' }, platform: 'iq' });
  assert.deepEqual(iqBlue, base, 'IQ motors ignore the V5 cartridge setting');
});

test('buildTimeline heading steps also use the hardware turn time', () => {
  const plan: PlanStep[] = [{ kind: 'heading', degrees: 90, label: 'Turn to heading 90°' }];
  const base = buildTimeline(plan);
  assert.equal(base[1].duration, 810);
  const fast = buildTimeline(plan, { hardware: { cartridge: 'blue' }, platform: 'v5' });
  assert.equal(fast[1].duration, 270);
  const wide = buildTimeline(plan, { hardware: { trackWidth: 590 }, platform: 'v5' });
  assert.equal(wide[1].duration, 1620);
});

test('parseProgramPlan caps steps when commands share one line with semicolons', () => {
  const many = Array.from({ length: 60 }, () => 'drivetrain.drive_for(FORWARD, 6, INCHES)').join('; ');
  assert.equal(parseProgramPlan(many).length, 40);
});

test('parseProgramPlan records 1-based source lines for every step', () => {
  const code = [
    '# setup',
    'brain = Brain()',
    'drivetrain.drive_for(FORWARD, 6, INCHES); drivetrain.turn_for(RIGHT, 90, DEGREES)',
    '',
    'arm_motor.spin_for(FORWARD, 90, DEGREES)',
  ].join('\n');
  const plan = parseProgramPlan(code);
  assert.equal(plan.length, 3);
  assert.deepEqual(
    plan.map((step) => step.line),
    [3, 3, 5],
    'two steps on one line share a line number, and comments and blank lines keep their count',
  );

  const crlf = 'wait(1, SECONDS)\r\ndrivetrain.drive_for(FORWARD, 6, INCHES)\r\n\r\narm_motor.spin_for(FORWARD, 90, DEGREES)\r\n';
  assert.deepEqual(
    parseProgramPlan(crlf).map((step) => step.line),
    [1, 2, 4],
  );
});

test('buildTimeline carries each step source line onto its frame', () => {
  const code = ['# start', 'drivetrain.drive_for(FORWARD, 6, INCHES)', '', 'drivetrain.turn_for(RIGHT, 90, DEGREES)'].join('\n');
  const frames = buildTimeline(parseProgramPlan(code));
  assert.equal(frames.length, 3);
  assert.equal(frames[0].line, undefined, 'the start frame has no source line');
  assert.equal(frames[1].line, 2);
  assert.equal(frames[2].line, 4);
  assert.ok(!('line' in frames[0]));
});

test('parseProgramPlan ignores motion commands inside strings', () => {
  assert.deepEqual(parseProgramPlan('brain.screen.print("drivetrain.drive_for(FORWARD, 12, INCHES)")'), []);
  assert.deepEqual(parseProgramPlan("brain.screen.print('drivetrain.turn_for(RIGHT, 90, DEGREES)')"), []);
  const mixed = 'brain.screen.print("drive_for"); drivetrain.drive_for(FORWARD, 6, INCHES)';
  assert.equal(parseProgramPlan(mixed).length, 1);
  const withHash = 'brain.screen.print("a#b"); drivetrain.drive_for(FORWARD, 6, INCHES)';
  assert.equal(parseProgramPlan(withHash).length, 1);
});
