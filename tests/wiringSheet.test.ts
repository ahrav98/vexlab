import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWiringSheet, formatPortList } from '../src/wiringSheet.ts';
import { renderWiringSheetHtml } from '../src/wiringSheetHtml.ts';
import { iqRobot, mkPart, mkRobot, noMotorRobot, v5ArmRobot, v5BumperRobot, v5Drive } from './helpers.ts';

test('formatPortList groups port ranges', () => {
  assert.equal(formatPortList([]), 'none');
  assert.equal(formatPortList([3, 1, 2, 5, 7, 8]), '1–3, 5, 7–8');
  assert.equal(formatPortList([21]), '21');
});

test('wiring sheet lists every part and Brain port in port order with motor roles', () => {
  const sheet = buildWiringSheet(v5ArmRobot());
  assert.equal(sheet.robotName, 'V5 Arm');
  assert.equal(sheet.platform, 'v5');
  assert.equal(sheet.platformLabel, 'VEX V5');
  assert.equal(sheet.maxPorts, 21);
  assert.deepEqual(sheet.counts, { parts: 9, motors: 4, sensors: 3 });
  assert.deepEqual(
    sheet.ports.map((row) => [row.port, row.label, row.partName, row.role]),
    [
      [1, 'Left motor', 'V5 Smart Motor', 'Left drive (auto)'],
      [2, 'Right motor', 'V5 Smart Motor', 'Right drive (auto)'],
      [3, 'Arm motor', 'V5 Smart Motor', 'Arm / lift (auto)'],
      [4, 'Intake motor', 'V5 Smart Motor', 'Intake / roller (auto)'],
      [5, 'Gyro', 'V5 Inertial Sensor', ''],
      [6, 'Distance', 'V5 Distance Sensor', ''],
      [7, 'Optical', 'V5 Optical Sensor', ''],
    ],
  );
  assert.deepEqual(sheet.freePorts, [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
  assert.deepEqual(
    sheet.otherParts.map((part) => [part.label, part.partName, part.typeLabel]),
    [
      ['Brain', 'V5 Robot Brain', 'Brain'],
      ['Battery', 'V5 Robot Battery', 'Power'],
    ],
  );
  assert.equal(sheet.drive.cartridge, 'Green 18:1 (200 rpm)');
  assert.equal(sheet.drive.reversed, 'right drive');
  assert.deepEqual(sheet.checks, []);
  assert.equal(sheet.steps[sheet.steps.length - 1]?.title, 'Ready for the first run');
});

test('wiring sheet sorts missing ports last and includes check items in the test steps', () => {
  const robot = mkRobot('Port Problems', [
    mkPart('v5-brain', { id: 'brain', label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', label: 'Battery' }),
    mkPart('v5-motor', { id: 'm1', port: '1', label: 'Left' }),
    mkPart('v5-motor', { id: 'm2', port: '1', label: 'Right' }),
    mkPart('v5-distance', { id: 'distance', port: '', label: 'Front distance' }),
  ]);
  const sheet = buildWiringSheet(robot);
  assert.deepEqual(
    sheet.ports.map((row) => [row.label, row.port, row.role]),
    [
      ['Left', 1, 'Left drive (auto)'],
      ['Right', 1, 'Right drive (auto)'],
      ['Front distance', null, ''],
    ],
  );
  assert.deepEqual(sheet.freePorts, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
  assert.ok(sheet.checks.some((item) => item.title === 'Port 1 is used by 2 parts'));
  assert.ok(sheet.checks.some((item) => item.title === 'Front distance has no Brain port'));
  const connectStep = sheet.steps.find((step) => step.title.includes('VEXcode V5'));
  assert.ok(connectStep?.items.some((item) => item.includes('Front distance (V5 Distance Sensor): no Brain port set')));
  const sensorStep = sheet.steps.find((step) => step.title === 'Test each sensor');
  assert.ok(sensorStep?.items.some((item) => item.includes('Front distance (no Brain port set)')));
  assert.equal(sheet.steps[sheet.steps.length - 1]?.title, 'Fix the robot check items before the first run');

  const html = renderWiringSheetHtml(robot);
  assert.match(html, /Not connected/);
  assert.match(html, /Port 1 is used by 2 parts/);
  assert.match(html, /Front distance has no Brain port/);
});

test('IQ sheet uses IQ ports, hardware defaults, and tailored first-test actions', () => {
  const robot = iqRobot(true);
  const sheet = buildWiringSheet(robot);
  assert.equal(sheet.platform, 'iq');
  assert.equal(sheet.platformLabel, 'VEX IQ (2nd gen)');
  assert.equal(sheet.maxPorts, 12);
  assert.deepEqual(sheet.freePorts, [6, 7, 8, 9, 10, 11, 12]);
  assert.equal(sheet.drive.wheelSize, 200);
  assert.equal(sheet.drive.trackWidth, 173);
  assert.equal(sheet.drive.cartridge, 'IQ Smart Motor (built-in gearing)');
  assert.ok(sheet.steps.some((step) => step.title === 'Connect the Brain and check devices in VEXcode IQ (2nd gen)'));
  const sensorStep = sheet.steps.find((step) => step.title === 'Test each sensor');
  assert.ok(
    sensorStep?.items.some(
      (item) => item === 'Gyro on Port 3 — IQ Gyro Sensor: Turn the robot by hand and check that the heading changes.',
    ),
  );
  assert.ok(sensorStep?.items.some((item) => item.includes('Distance on Port 4')));
  assert.ok(sensorStep?.items.some((item) => item.includes('Optical on Port 5')));
  assert.ok(sheet.otherParts.some((part) => part.label === 'Wheel' && part.typeLabel === 'Wheels & gears'));

  const html = renderWiringSheetHtml(robot);
  assert.match(html, /ports-iq/);
  assert.match(html, /VEX IQ \(2nd gen\)/);
  assert.match(html, /Free Brain ports: 6–12/);
  assert.match(html, /Turn the robot by hand and check that the heading changes\./);
  assert.doesNotMatch(html, /Port 13/);
});

test('bumper appears as an other part, explains its 3-wire port, and gets a test step', () => {
  const robot = v5BumperRobot();
  const sheet = buildWiringSheet(robot);
  assert.ok(sheet.otherParts.some((part) => part.label === 'Bumper' && part.partName === 'Bumper Switch'));
  assert.ok(!sheet.ports.some((row) => row.label === 'Bumper'));
  const sensorStep = sheet.steps.find((step) => step.title === 'Test each sensor');
  assert.ok(
    sensorStep?.items.some(
      (item) =>
        item ===
        'Bumper (V5 3-wire port, not set in Builder) — Bumper Switch: Press the bumper and check that the switch changes state.',
    ),
  );
  const html = renderWiringSheetHtml(robot);
  assert.match(html, /the Builder does not set its 3-wire port/);
  assert.match(html, /Plug it into a V5 3-wire port and check that port in the Devices window\./);
  assert.match(html, /6 parts · 2 motors · 2 sensors/);
});

test('sheet counts use singular units for one sensor', () => {
  const html = renderWiringSheetHtml(v5Drive());
  assert.match(html, /5 parts · 2 motors · 1 sensor/);
  assert.doesNotMatch(html, /1 sensors/);
});

test('explicit motor roles and custom hardware appear on the sheet', () => {
  const robot = mkRobot('Custom Setup', [
    mkPart('v5-brain', { id: 'brain', label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', label: 'Battery' }),
    mkPart('v5-motor', { id: 'drive', port: '2', label: 'Drive', role: 'left' }),
    mkPart('v5-motor', { id: 'right', port: '3', label: 'Right', role: 'right' }),
    mkPart('v5-motor', { id: 'lift', port: '4', label: 'Lift', role: 'arm' }),
  ]);
  robot.hardware = { wheelSize: 250, trackWidth: 300, cartridge: 'blue', reverseLeft: true };
  const sheet = buildWiringSheet(robot);
  assert.deepEqual(
    sheet.ports.map((row) => [row.label, row.role]),
    [
      ['Drive', 'Left drive'],
      ['Right', 'Right drive'],
      ['Lift', 'Arm / lift'],
    ],
  );
  assert.equal(sheet.drive.wheelSize, 250);
  assert.equal(sheet.drive.trackWidth, 300);
  assert.equal(sheet.drive.cartridge, 'Blue 6:1 (600 rpm)');
  assert.equal(sheet.drive.reversed, 'left drive, right drive');
  assert.deepEqual(sheet.checks, []);
  const html = renderWiringSheetHtml(robot);
  assert.match(html, /Blue 6:1 \(600 rpm\)/);
  assert.match(html, /250 mm/);
  assert.match(html, /300 mm/);
  assert.match(html, /left drive, right drive/);
  assert.match(html, /Left drive: Drive on Port 2/);
  assert.match(html, /Right drive: Right on Port 3/);
  assert.match(html, /Arm \/ lift: Lift on Port 4/);
  assert.doesNotMatch(html, /\(auto\)/);
});

test('robot check warnings lead the sheet, and a robot with no motors is not ready to run', () => {
  const robot = noMotorRobot();
  const sheet = buildWiringSheet(robot);
  assert.equal(sheet.counts.motors, 0);
  assert.equal(sheet.steps[sheet.steps.length - 1]?.title, 'Add a motor before the first run');
  assert.ok(sheet.steps.some((step) => step.title === 'Add and test a motor'));
  assert.ok(!sheet.steps.some((step) => step.title === 'Ready for the first run'));
  const html = renderWiringSheetHtml(robot);
  assert.match(html, /2 parts · 0 motors · 0 sensors/);
  assert.match(html, /Add a motor before the first run/);
  assert.match(html, /A robot with no motors cannot move\./);
});

test('generated sheet is printable and escapes robot and part names', () => {
  const robot = mkRobot('R2 <Danger> & "Bot"', [
    mkPart('v5-brain', { id: 'brain', label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', label: 'Battery' }),
    mkPart('v5-motor', { id: 'motor', port: '1', label: '<script>alert(1)</script> & Left' }),
    mkPart('v5-motor', { id: 'motor2', port: '2', label: 'Right' }),
  ]);
  const html = renderWiringSheetHtml(robot);
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<title>Wiring map - R2 &lt;Danger&gt; &amp; &quot;Bot&quot;<\/title>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; Left/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /id="wiring-sheet"/);
  assert.match(html, /class="port used"/);
  assert.match(html, /onclick="window\.print\(\)"/);
  assert.match(html, /@media print/);
  assert.match(html, /\.no-print \{ display: none !important; \}/);
  assert.match(html, /Brain port map/);
  assert.match(html, /Parts and ports/);
  assert.match(html, /Other parts on the robot/);
  assert.match(html, /Robot check/);
  assert.match(html, /First test steps/);
  assert.match(html, /Test the motors one at a time/);
  assert.match(html, /Ready for the first run/);
  assert.match(html, /Free Brain ports: 3–21/);
});

test('empty robot sheet is graceful and asks for parts', () => {
  const sheet = buildWiringSheet(mkRobot('Empty', []));
  assert.equal(sheet.counts.parts, 0);
  assert.deepEqual(sheet.ports, []);
  assert.deepEqual(sheet.otherParts, []);
  assert.equal(sheet.freePorts.length, 21);
  assert.equal(sheet.steps[sheet.steps.length - 1]?.title, 'Add robot parts first');
  const html = renderWiringSheetHtml(mkRobot('Empty', []));
  assert.match(html, /No motors or sensors use Brain ports yet\./);
  assert.match(html, /No parts yet\./);
  assert.match(html, /0 parts · 0 motors · 0 sensors/);
  assert.doesNotMatch(html, /undefined/);
});
