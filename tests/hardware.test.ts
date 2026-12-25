import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanHardware,
  compactHardware,
  defaultHardware,
  driveGeometryArgs,
  drivePreview,
  dryRunScales,
  formatHardwareNumber,
  hardwareNote,
  hardwareSummary,
  motorGearArg,
  resolveHardware,
  reversedComment,
  reversedLabel,
  reversedRoles,
} from '../src/hardware.ts';
import { cloneRobot, normalizeRobot } from '../src/storage.ts';
import { buildBackup, buildShareLink, parseBackup, parseShareHash } from '../src/backup.ts';
import { createHistory, recordHistory, redoHistory, snapshotRobot, undoHistory } from '../src/history.ts';
import type { Robot, RobotHardware } from '../src/types.ts';
import { mkPart, mkRobot } from './helpers.ts';

const customHardware: RobotHardware = {
  wheelSize: 259.33,
  gearRatio: 1.5,
  cartridge: 'blue',
  trackWidth: 250,
  reverseLeft: true,
  reverseRight: false,
  reverseArm: true,
  reverseIntake: false,
};

test('default hardware matches the old fixed code values for V5 and IQ', () => {
  assert.deepEqual(defaultHardware('v5'), {
    wheelSize: 319.19,
    gearRatio: 1,
    cartridge: 'green',
    trackWidth: 295,
    reverseLeft: false,
    reverseRight: true,
    reverseArm: false,
    reverseIntake: false,
  });
  assert.deepEqual(defaultHardware('iq'), {
    wheelSize: 200,
    gearRatio: 1,
    cartridge: 'green',
    trackWidth: 173,
    reverseLeft: false,
    reverseRight: true,
    reverseArm: false,
    reverseIntake: false,
  });
  // Each call returns a new object, so callers cannot mutate the defaults.
  const a = defaultHardware('v5');
  a.wheelSize = 1;
  assert.equal(defaultHardware('v5').wheelSize, 319.19);
});

test('old robots without hardware resolve to safe platform defaults', () => {
  assert.deepEqual(resolveHardware(undefined, 'v5'), defaultHardware('v5'));
  assert.deepEqual(resolveHardware(null, 'iq'), defaultHardware('iq'));
  assert.deepEqual(resolveHardware('junk', 'v5'), defaultHardware('v5'));
  assert.deepEqual(resolveHardware({}, 'iq'), defaultHardware('iq'));
  assert.deepEqual(resolveHardware({ wheelSize: 260 }, 'v5'), { ...defaultHardware('v5'), wheelSize: 260 });

  const old = normalizeRobot({ name: 'Old Robot', parts: [mkPart('v5-motor', { id: 'm1', port: '1' })] });
  assert.ok(old);
  assert.equal(old!.hardware, undefined);
  assert.deepEqual(resolveHardware(old!.hardware, 'v5'), defaultHardware('v5'));
});

test('cleanHardware keeps valid fields and clamps or drops bad values', () => {
  assert.equal(cleanHardware(null), undefined);
  assert.equal(cleanHardware('hardware'), undefined);
  assert.equal(cleanHardware({}), undefined);
  assert.equal(cleanHardware({ wheelSize: 'abc', cartridge: 'purple', reverseLeft: 'yes' }), undefined);

  const maxed = cleanHardware({
    wheelSize: 99999,
    trackWidth: 1,
    gearRatio: 0,
    cartridge: 'purple',
    reverseLeft: 'yes',
    reverseRight: false,
    reverseArm: true,
    extra: 'ignored',
  });
  assert.deepEqual(maxed, { wheelSize: 1000, trackWidth: 40, gearRatio: 0.1, reverseRight: false, reverseArm: true });

  const parsed = cleanHardware({ wheelSize: '259.33', gearRatio: '1.5', cartridge: 'blue', reverseIntake: true });
  assert.deepEqual(parsed, { wheelSize: 259.33, gearRatio: 1.5, cartridge: 'blue', reverseIntake: true });

  assert.equal(cleanHardware({ wheelSize: 319.196 })!.wheelSize, 319.2);
  assert.equal(cleanHardware({ gearRatio: -5 })!.gearRatio, 0.1);
});

test('resolveHardware merges custom fields over platform defaults', () => {
  const v5 = resolveHardware(
    { wheelSize: 250, cartridge: 'blue', reverseLeft: true, reverseRight: false, reverseArm: true },
    'v5',
  );
  assert.deepEqual(v5, {
    wheelSize: 250,
    gearRatio: 1,
    cartridge: 'blue',
    trackWidth: 295,
    reverseLeft: true,
    reverseRight: false,
    reverseArm: true,
    reverseIntake: false,
  });

  const iq = resolveHardware({ trackWidth: 1000, gearRatio: 2, cartridge: 'red' }, 'iq');
  assert.equal(iq.wheelSize, 200);
  assert.equal(iq.trackWidth, 1000);
  assert.equal(iq.gearRatio, 2);
  assert.equal(iq.cartridge, 'red');
  assert.equal(iq.reverseRight, true);
});

test('compactHardware stores only overrides so untouched fields follow the platform defaults', () => {
  assert.equal(compactHardware(undefined, 'v5'), undefined);
  assert.equal(compactHardware(defaultHardware('v5'), 'v5'), undefined);
  assert.equal(compactHardware(defaultHardware('iq'), 'iq'), undefined);
  assert.deepEqual(compactHardware({ wheelSize: 260, reverseIntake: false }, 'v5'), { wheelSize: 260 });
  assert.deepEqual(compactHardware({ cartridge: 'blue', reverseLeft: true }, 'v5'), {
    cartridge: 'blue',
    reverseLeft: true,
  });
  // V5 default values are overrides on an IQ robot.
  assert.deepEqual(compactHardware({ wheelSize: 319.19, trackWidth: 295, cartridge: 'green' }, 'iq'), {
    wheelSize: 319.19,
    trackWidth: 295,
  });
  assert.deepEqual(compactHardware(customHardware, 'v5'), {
    wheelSize: 259.33,
    gearRatio: 1.5,
    cartridge: 'blue',
    trackWidth: 250,
    reverseLeft: true,
    reverseRight: false,
    reverseArm: true,
  });
  // Reset to defaults clears every stored override.
  assert.equal(compactHardware({ ...customHardware, ...defaultHardware('v5') }, 'v5'), undefined);
});

test('shared Python fragments use the platform and hardware values', () => {
  assert.equal(motorGearArg(defaultHardware('v5'), 'v5'), 'GearSetting.RATIO_18_1');
  assert.equal(motorGearArg({ ...defaultHardware('v5'), cartridge: 'blue' }, 'v5'), 'GearSetting.RATIO_6_1');
  assert.equal(motorGearArg({ ...defaultHardware('v5'), cartridge: 'red' }, 'v5'), 'GearSetting.RATIO_36_1');
  assert.equal(motorGearArg({ ...defaultHardware('iq'), cartridge: 'red' }, 'iq'), '1.0');
  assert.equal(driveGeometryArgs(defaultHardware('v5'), 'v5'), '319.19, 295, 40, MM, 1');
  assert.equal(driveGeometryArgs(defaultHardware('iq'), 'iq'), '200, 173, 76, MM, 1');
  assert.equal(driveGeometryArgs(customHardware, 'v5'), '259.33, 250, 40, MM, 1.5');
  assert.equal(reversedComment('left', true), '  # left side is reversed');
  assert.equal(reversedComment('right', true), '  # right side is reversed');
  assert.equal(reversedComment('arm', true), '  # arm motor is reversed');
  assert.equal(reversedComment('intake', true), '  # intake motor is reversed');
  assert.equal(reversedComment('left', false), '');
  assert.equal(reversedComment(undefined, true), '');
});

test('hardware numbers, reversal labels, and summaries read clearly', () => {
  assert.equal(formatHardwareNumber(319.19), '319.19');
  assert.equal(formatHardwareNumber(295), '295');
  assert.equal(formatHardwareNumber(1), '1');
  assert.equal(formatHardwareNumber(1.5), '1.5');
  assert.equal(formatHardwareNumber(1.234), '1.23');
  assert.equal(formatHardwareNumber(Number.NaN), '0');

  const base = defaultHardware('v5');
  assert.deepEqual(reversedRoles(base), ['right drive']);
  assert.equal(reversedLabel(base), 'right drive');
  assert.deepEqual(reversedRoles({ ...base, reverseLeft: true, reverseRight: true, reverseArm: true, reverseIntake: true }), [
    'left drive',
    'right drive',
    'arm',
    'intake',
  ]);
  assert.equal(reversedLabel({ ...base, reverseLeft: false, reverseRight: false }), 'none');

  assert.equal(
    hardwareSummary(base, 'v5'),
    'wheel size 319.19 mm around, track width 295 mm, gear ratio 1, 18:1 green motor cartridge, reversed motors: right drive.',
  );
  assert.match(hardwareSummary(defaultHardware('iq'), 'iq'), /track width 173 mm, gear ratio 1, IQ Smart Motor gear setting/);
  assert.match(hardwareSummary({ ...customHardware, reverseRight: true }, 'v5'), /reversed motors: left drive, right drive, arm\./);

  assert.equal(hardwareNote(base, 'v5'), 'wheel 319.19 mm · track 295 mm · gear 1 · 18:1 green · reversed right');
  assert.equal(
    hardwareNote({ ...defaultHardware('iq'), reverseRight: false }, 'iq'),
    'wheel 200 mm · track 173 mm · gear 1 · IQ motor · reversed none',
  );
  assert.match(hardwareNote(customHardware, 'v5'), /6:1 blue · reversed left\+arm/);
});

test('dry-run scales are 1 for defaults and change with hardware', () => {
  assert.deepEqual(dryRunScales(defaultHardware('v5'), 'v5'), { drive: 1, turn: 1, motor: 1 });
  assert.deepEqual(dryRunScales(defaultHardware('iq'), 'iq'), { drive: 1, turn: 1, motor: 1 });

  // Blue cartridge is 3x faster, so drive, turn, and motor steps take one third of the time.
  assert.deepEqual(dryRunScales({ ...defaultHardware('v5'), cartridge: 'blue' }, 'v5'), {
    drive: 1 / 3,
    turn: 1 / 3,
    motor: 1 / 3,
  });
  // Red cartridge is half speed, so steps take twice as long.
  assert.deepEqual(dryRunScales({ ...defaultHardware('v5'), cartridge: 'red' }, 'v5'), { drive: 2, turn: 2, motor: 2 });
  // A wheel with twice the circumference covers twice the distance per turn.
  assert.deepEqual(dryRunScales({ ...defaultHardware('v5'), wheelSize: 638.38 }, 'v5'), {
    drive: 0.5,
    turn: 0.5,
    motor: 1,
  });
  // External gearing of 2:1 halves the wheel speed, but not the arm/intake speed.
  assert.deepEqual(dryRunScales({ ...defaultHardware('v5'), gearRatio: 2 }, 'v5'), { drive: 2, turn: 2, motor: 1 });
  // A wider track takes longer to turn, but drive and motor time stay the same.
  assert.deepEqual(dryRunScales({ ...defaultHardware('v5'), trackWidth: 590 }, 'v5'), {
    drive: 1,
    turn: 2,
    motor: 1,
  });
  // IQ motors ignore the V5 cartridge setting.
  assert.deepEqual(dryRunScales({ ...defaultHardware('iq'), cartridge: 'blue' }, 'iq'), {
    drive: 1,
    turn: 1,
    motor: 1,
  });
  // Combined: half-size wheel and double track width.
  assert.deepEqual(
    dryRunScales({ ...defaultHardware('v5'), wheelSize: 159.595, trackWidth: 590 }, 'v5'),
    { drive: 2, turn: 4, motor: 1 },
  );

  const clampedFast = dryRunScales({ ...defaultHardware('v5'), wheelSize: 1000, cartridge: 'blue', gearRatio: 0.1 }, 'v5');
  assert.equal(clampedFast.drive, 0.2);
  assert.equal(clampedFast.motor, 1 / 3);
  const clampedSlow = dryRunScales(
    { ...defaultHardware('v5'), wheelSize: 50, cartridge: 'red', gearRatio: 10 },
    'v5',
  );
  assert.equal(clampedSlow.drive, 5);
  assert.equal(clampedSlow.motor, 2);
  assert.ok(clampedSlow.turn <= 5 && clampedSlow.turn >= 0.2);
});

test('drive preview estimates top speed and turn rate from hardware', () => {
  const v5 = drivePreview(defaultHardware('v5'), 'v5');
  assert.ok(Math.abs(v5.wheelRpm - 200) < 0.01);
  assert.ok(Math.abs(v5.wheelSpeedMmPerSec - 1063.97) < 0.02);
  assert.ok(Math.abs(v5.topSpeedMs - 1.06) < 0.01);
  assert.ok(Math.abs(v5.topSpeedMph - 2.38) < 0.01);
  // Spin in place: the wheels move at equal and opposite speeds, so the rate is 2v / track.
  assert.ok(Math.abs(v5.spinDegPerSec - 413.31) < 0.05);
  assert.ok(Math.abs(v5.fullTurnSec - 0.87) < 0.01);
  assert.deepEqual(v5.warnings, []);

  const iq = drivePreview(defaultHardware('iq'), 'iq');
  assert.ok(Math.abs(iq.wheelRpm - 200) < 0.01);
  assert.ok(Math.abs(iq.wheelSpeedMmPerSec - 666.67) < 0.02);
  assert.ok(Math.abs(iq.topSpeedMs - 0.67) < 0.01);
  assert.ok(Math.abs(iq.topSpeedMph - 1.49) < 0.01);
  assert.ok(Math.abs(iq.spinDegPerSec - 441.58) < 0.05);
  assert.ok(Math.abs(iq.fullTurnSec - 0.82) < 0.01);
  assert.deepEqual(iq.warnings, []);

  // A normal custom setup stays clean too.
  assert.deepEqual(drivePreview(customHardware, 'v5').warnings, []);
});

test('drive preview reacts to gear ratio, cartridge, track width, and platform', () => {
  const base = drivePreview(defaultHardware('v5'), 'v5');

  const geared = drivePreview({ ...defaultHardware('v5'), gearRatio: 2 }, 'v5');
  assert.ok(Math.abs(geared.wheelRpm - 100) < 0.01);
  assert.ok(Math.abs(geared.topSpeedMs - base.topSpeedMs / 2) < 0.02);

  const blue = drivePreview({ ...defaultHardware('v5'), cartridge: 'blue' }, 'v5');
  assert.ok(Math.abs(blue.topSpeedMs - base.topSpeedMs * 3) < 0.05);
  assert.ok(Math.abs(blue.spinDegPerSec - base.spinDegPerSec * 3) < 0.1);
  assert.deepEqual(blue.warnings, []);
  const red = drivePreview({ ...defaultHardware('v5'), cartridge: 'red' }, 'v5');
  assert.ok(Math.abs(red.topSpeedMs - base.topSpeedMs / 2) < 0.03);

  // IQ motors ignore the V5 cartridge setting.
  const iqBase = drivePreview(defaultHardware('iq'), 'iq');
  const iqBlue = drivePreview({ ...defaultHardware('iq'), cartridge: 'blue' }, 'iq');
  assert.equal(iqBlue.topSpeedMs, iqBase.topSpeedMs);
  assert.equal(iqBlue.spinDegPerSec, iqBase.spinDegPerSec);

  // A wider track turns slower, but top speed stays the same.
  const wide = drivePreview({ ...defaultHardware('v5'), trackWidth: 590 }, 'v5');
  assert.ok(Math.abs(wide.spinDegPerSec - base.spinDegPerSec / 2) < 0.1);
  assert.ok(Math.abs(wide.fullTurnSec - base.fullTurnSec * 2) < 0.06);
  assert.equal(wide.topSpeedMs, base.topSpeedMs);

  // A wheel with twice the circumference covers twice the distance per turn.
  const bigWheel = drivePreview({ ...defaultHardware('v5'), wheelSize: 638.38 }, 'v5');
  assert.ok(Math.abs(bigWheel.topSpeedMs - base.topSpeedMs * 2) < 0.05);
});

test('drive preview warns on extreme settings but not normal ones', () => {
  const base = defaultHardware('v5');
  assert.deepEqual(drivePreview(base, 'v5').warnings, []);
  assert.deepEqual(drivePreview(defaultHardware('iq'), 'iq').warnings, []);
  assert.deepEqual(drivePreview(customHardware, 'v5').warnings, []);

  assert.match(drivePreview({ ...base, gearRatio: 10 }, 'v5').warnings.join(' '), /gear ratio/i);
  assert.match(drivePreview({ ...base, gearRatio: 0.1 }, 'v5').warnings.join(' '), /gear ratio/i);
  assert.match(drivePreview({ ...base, wheelSize: 50 }, 'v5').warnings.join(' '), /wheel size/i);
  assert.match(drivePreview({ ...base, wheelSize: 1000 }, 'v5').warnings.join(' '), /wheel size/i);
  assert.match(drivePreview({ ...base, trackWidth: 40 }, 'v5').warnings.join(' '), /track width/i);
  assert.match(drivePreview({ ...base, trackWidth: 1000 }, 'v5').warnings.join(' '), /track width/i);

  const fast = drivePreview({ ...base, wheelSize: 480, cartridge: 'blue', gearRatio: 0.4 }, 'v5');
  assert.ok(fast.topSpeedMs > 6);
  assert.match(fast.warnings.join(' '), /top speed/i);

  // Bad input is cleaned like resolveHardware, so the preview never shows NaN.
  const junk = drivePreview({ wheelSize: 'bad', gearRatio: -5 }, 'v5');
  assert.ok(Number.isFinite(junk.topSpeedMs));
  assert.ok(Number.isFinite(junk.spinDegPerSec));
  assert.ok(junk.warnings.length > 0);
});

test('storage keeps cleaned hardware and deep-copies it', () => {
  const robot: Robot = { ...mkRobot('HW Bot', [mkPart('gear', { id: 'g1' })]), hardware: { ...customHardware } };

  const normalized = normalizeRobot(JSON.parse(JSON.stringify(robot)));
  assert.ok(normalized);
  assert.deepEqual(normalized!.hardware, customHardware);

  const cleaned = normalizeRobot({
    name: 'Bad HW',
    parts: [],
    hardware: { wheelSize: 5, gearRatio: 99, cartridge: 'pink', reverseArm: 'yes', reverseIntake: true },
  });
  assert.deepEqual(cleaned!.hardware, { wheelSize: 50, gearRatio: 10, reverseIntake: true });

  const clone = cloneRobot(robot);
  assert.deepEqual(clone.hardware, customHardware);
  clone.hardware!.wheelSize = 1;
  clone.hardware!.cartridge = 'red';
  assert.equal(robot.hardware!.wheelSize, 259.33);
  assert.equal(robot.hardware!.cartridge, 'blue');
});

test('undo and redo keep hardware settings', () => {
  const robot: Robot = { ...mkRobot('History Bot', [mkPart('gear', { id: 'g1' })]), hardware: { ...defaultHardware('v5') } };

  const snap = snapshotRobot(robot);
  assert.deepEqual(snap.hardware, defaultHardware('v5'));
  robot.hardware!.wheelSize = 500;
  assert.equal(snap.hardware!.wheelSize, 319.19, 'snapshot must copy hardware');

  const h = createHistory();
  const before: Robot = { ...robot, hardware: { ...defaultHardware('v5') } };
  recordHistory(h, before, { now: 1 });
  const edited: Robot = { ...before, hardware: { ...before.hardware!, cartridge: 'red', reverseLeft: true }, updatedAt: 2 };

  const undone = undoHistory(h, edited, 3);
  assert.ok(undone);
  assert.equal(undone!.hardware!.cartridge, 'green');
  assert.equal(undone!.hardware!.reverseLeft, false);
  assert.equal(undone!.hardware!.trackWidth, 295);

  const redone = redoHistory(h, undone!, 4);
  assert.ok(redone);
  assert.equal(redone!.hardware!.cartridge, 'red');
  assert.equal(redone!.hardware!.reverseLeft, true);
});

test('backup and share links keep hardware settings and old links still work', () => {
  const robot: Robot = { ...mkRobot('Backup HW Bot', [mkPart('v5-motor', { id: 'm1', port: '1' })]), hardware: { ...customHardware } };

  const text = buildBackup({ robots: [robot], currentId: robot.id }, {});
  const backup = parseBackup(text);
  assert.equal(backup.ok, true);
  if (backup.ok) assert.deepEqual(backup.robots[0].hardware, customHardware);

  const share = parseShareHash(buildShareLink(robot).slice(buildShareLink(robot).indexOf('#')));
  assert.ok(share);
  assert.deepEqual(share!.hardware, customHardware);

  const oldRobot = mkRobot('Old Share', [mkPart('v5-motor', { id: 'm1', port: '1' })]);
  const oldShare = parseShareHash(buildShareLink(oldRobot).slice(buildShareLink(oldRobot).indexOf('#')));
  assert.ok(oldShare);
  assert.equal(oldShare!.hardware, undefined);
  assert.deepEqual(resolveHardware(oldShare!.hardware, 'v5'), defaultHardware('v5'));
});
