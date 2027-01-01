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
  assert.ok(sensorStep?.items.some((item) => item.includes('Front distance (V5 Distance Sensor, no Brain port set)')));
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
      (item) => item === 'Gyro (IQ Gyro Sensor, Port 3): Turn it by hand; the heading changes.',
    ),
  );
  assert.ok(sensorStep?.items.some((item) => item.includes('Distance (IQ Distance Sensor, Port 4)')));
  assert.ok(sensorStep?.items.some((item) => item.includes('Optical (IQ Optical Sensor, Port 5)')));
  assert.ok(sheet.otherParts.some((part) => part.label === 'Wheel' && part.typeLabel === 'Wheels & gears'));

  const html = renderWiringSheetHtml(robot);
  assert.match(html, /ports-iq/);
  assert.match(html, /VEX IQ \(2nd gen\)/);
  assert.match(html, /Free Brain ports: 6–12/);
  assert.match(html, /Turn it by hand; the heading changes\./);
  assert.doesNotMatch(html, /Port 13/);
});

test('bumper appears as an other part, shows its 3-wire port, and gets a test step', () => {
  const robot = v5BumperRobot();
  const sheet = buildWiringSheet(robot);
  const bumper = sheet.otherParts.find((part) => part.label === 'Bumper');
  assert.ok(bumper);
  assert.equal(bumper.partName, 'Bumper Switch');
  assert.equal(bumper.wireLabel, 'Port A (default)');
  assert.ok(!sheet.ports.some((row) => row.label === 'Bumper'));
  const sensorStep = sheet.steps.find((step) => step.title === 'Test each sensor');
  assert.ok(
    sensorStep?.items.some(
      (item) => item === 'Bumper (Bumper Switch, 3-wire port A (default)): Press it; the switch value changes.',
    ),
  );
  const html = renderWiringSheetHtml(robot);
  assert.match(html, /<th>3-wire port<\/th>/);
  assert.match(html, /Port A \(default\)/);
  assert.match(html, /Bumper Switch: plug it into its V5 3-wire port and check that port in the Devices window\./);
  assert.doesNotMatch(html, /does not set its 3-wire port/);
  assert.match(html, /6 parts · 2 motors · 2 sensors/);
});

test('bumper 3-wire port chosen in the Builder appears on the sheet and in the test steps', () => {
  const robot = v5BumperRobot('b');
  const sheet = buildWiringSheet(robot);
  assert.equal(sheet.otherParts.find((part) => part.partName === 'Bumper Switch')?.wireLabel, 'Port B');
  const sensorStep = sheet.steps.find((step) => step.title === 'Test each sensor');
  assert.ok(
    sensorStep?.items.some(
      (item) => item === 'Bumper (Bumper Switch, 3-wire port B): Press it; the switch value changes.',
    ),
  );
  const html = renderWiringSheetHtml(robot);
  assert.match(html, /<td>Port B<\/td>/);
  assert.match(html, /Bumper \(Bumper Switch, 3-wire port B\)/);
  assert.doesNotMatch(html, /Port A \(default\)/);
});

test('a 3-wire Potentiometer shows its 3-wire port on the wiring sheet', () => {
  const robot = mkRobot('Potentiometer Bot', [
    mkPart('v5-brain', { id: 'brain', label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', label: 'Battery' }),
    mkPart('v5-motor', { id: 'm1', port: '1', label: 'Motor' }),
    mkPart('v5-potentiometer', { id: 'pot', label: 'Pot', wire: 'c' }),
  ]);
  const sheet = buildWiringSheet(robot);
  assert.equal(sheet.otherParts.find((part) => part.partName === 'V5 Potentiometer')?.wireLabel, 'Port C');
  const sensorStep = sheet.steps.find((step) => step.title === 'Test each sensor');
  assert.ok(sensorStep?.items.some((item) => /V5 Potentiometer.*3-wire port C/.test(item)));
  assert.equal(sheet.layout.find((part) => part.id === 'pot')?.wireLabel, '3W C');
  const html = renderWiringSheetHtml(robot);
  assert.match(html, /<td>Port C<\/td>/);
});

test('IQ bumper sheet says the built-in code supports it on V5 only', () => {
  const robot = mkRobot('IQ Bumper Bot', [
    mkPart('iq-brain', { id: 'iqbrain', label: 'IQ Brain' }),
    mkPart('iq-motor', { id: 'iqm', port: '1', label: 'Motor' }),
    mkPart('bumper', { id: 'bumper', label: 'Bumper' }),
  ]);
  const sheet = buildWiringSheet(robot);
  assert.equal(sheet.otherParts.find((part) => part.partName === 'Bumper Switch')?.wireLabel, 'Not in IQ code');
  const sensorStep = sheet.steps.find((step) => step.title === 'Test each sensor');
  assert.ok(sensorStep?.items.some((item) => item.includes('Bumper (Bumper Switch, not in IQ code)')));
  const html = renderWiringSheetHtml(robot);
  assert.match(html, /Bumper Switch: the built-in code supports it on V5 only\./);
  assert.match(html, /Not in IQ code/);
});

test('IQ Bumper Switch appears as a smart-port sensor with a press test', () => {
  const robot = mkRobot('IQ Smart Bumper', [
    mkPart('iq-brain', { id: 'iqbrain', label: 'IQ Brain' }),
    mkPart('iq-motor', { id: 'iqm', port: '1', label: 'Motor' }),
    mkPart('iq-bumper', { id: 'iqb', port: '2', label: 'Bumper' }),
  ]);
  const sheet = buildWiringSheet(robot);
  const row = sheet.ports.find((port) => port.label === 'Bumper');
  assert.ok(row);
  assert.equal(row!.port, 2);
  assert.equal(row!.partName, 'IQ Bumper Switch');
  assert.equal(sheet.otherParts.some((part) => part.partName === 'IQ Bumper Switch'), false);
  assert.ok(
    sheet.steps
      .find((step) => step.title === 'Test each sensor')
      ?.items.includes('Bumper (IQ Bumper Switch, Port 2): Press it; the switch value changes.'),
  );
  assert.equal(sheet.layout.find((part) => part.id === 'iqb')?.port, 2);
  assert.deepEqual(sheet.checks, []);
  const html = renderWiringSheetHtml(robot);
  assert.match(html, /IQ Bumper Switch/);
  assert.doesNotMatch(html, /Not in IQ code/);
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
  assert.match(html, /<title>Design sheet and build list - R2 &lt;Danger&gt; &amp; &quot;Bot&quot;<\/title>/);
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
  assert.match(html, /Robot layout/);
  assert.match(html, /Build list/);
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

test('build list groups placed parts by part id with counts in library order', () => {
  const robot = v5ArmRobot();
  const sheet = buildWiringSheet(robot);
  assert.deepEqual(
    sheet.buildList.map((item) => [item.partName, item.kit, item.quantity]),
    [
      ['V5 Robot Brain', 'V5', 1],
      ['V5 Smart Motor', 'V5', 4],
      ['V5 Inertial Sensor', 'V5', 1],
      ['V5 Distance Sensor', 'V5', 1],
      ['V5 Optical Sensor', 'V5', 1],
      ['V5 Robot Battery', 'V5', 1],
    ],
  );
  assert.deepEqual(
    sheet.buildList.find((item) => item.partId === 'v5-motor')?.labels,
    ['Left motor', 'Right motor', 'Arm motor', 'Intake motor'],
  );
  assert.equal(
    sheet.buildList.reduce((sum, item) => sum + item.quantity, 0),
    sheet.counts.parts,
  );

  const html = renderWiringSheetHtml(robot);
  assert.match(html, /<h2>Build list<\/h2>/);
  assert.match(html, /<th class="qty">Qty<\/th>/);
  assert.match(html, /<td><strong>V5 Smart Motor<\/strong><\/td>\s*<td>Motors<\/td>\s*<td>V5<\/td>\s*<td class="qty">4<\/td>/);
  assert.match(html, /Total count<\/td><td class="qty">9<\/td><td>6 part types<\/td>/);
  assert.match(html, /Left motor, Right motor, Arm motor, Intake motor/);
});

test('robot picture draws placed parts with position, size, label, port, and role badges', () => {
  const robot = mkRobot('Picture Bot', [
    mkPart('v5-brain', { id: 'brain', x: 1, y: 0, label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', x: 6, y: 0, label: 'Battery' }),
    mkPart('v5-motor', { id: 'left', x: 1, y: 4, port: '1', label: 'Left drive', role: 'left' }),
    mkPart('v5-motor', { id: 'arm', x: 4, y: 4, port: '3', label: 'Arm lift', role: 'arm' }),
    mkPart('v5-inertial', { id: 'gyro', x: 7, y: 4, port: '2', label: 'Gyro' }),
    mkPart('beam-8', { id: 'beam', x: 5, y: 8, rotation: 90, label: 'Lift beam' }),
  ]);
  const sheet = buildWiringSheet(robot);
  assert.equal(sheet.layout.length, 6);
  const left = sheet.layout.find((part) => part.id === 'left')!;
  assert.deepEqual([left.x, left.y, left.w, left.h, left.rotation, left.port, left.role, left.roleLabel], [
    1, 4, 2, 2, 0, 1, 'L', 'Left drive',
  ]);
  assert.equal(left.categoryLabel, 'Motors');
  const arm = sheet.layout.find((part) => part.id === 'arm')!;
  assert.deepEqual([arm.role, arm.roleLabel], ['ARM', 'Arm / lift']);
  const gyro = sheet.layout.find((part) => part.id === 'gyro')!;
  assert.deepEqual([gyro.w, gyro.h, gyro.port, gyro.role], [1, 1, 2, '']);
  const beam = sheet.layout.find((part) => part.id === 'beam')!;
  assert.deepEqual([beam.x, beam.y, beam.w, beam.h, beam.rotation], [5, 8, 1, 4, 90]);
  assert.equal(beam.color, '#7a7266');

  const html = renderWiringSheetHtml(robot);
  assert.match(html, /<svg class="layout-svg"/);
  assert.match(html, /viewBox="-0\.25 -0\.25 16\.5 12\.5"/);
  // The rotated beam swaps its grid width and height.
  assert.match(
    html,
    /<g class="layout-part" data-part-id="beam-8" data-x="5" data-y="8" data-w="1" data-h="4" data-rotation="90">/,
  );
  assert.match(html, /class="layout-rot"/);
  assert.match(html, /<text class="layout-label"[^>]*>Lift beam<\/text>/);
  assert.match(html, /<text class="layout-role"[^>]*>L<\/text>/);
  assert.match(html, /<text class="layout-role"[^>]*>ARM<\/text>/);
  assert.match(html, /<text class="layout-port"[^>]*>P1<\/text>/);
  assert.match(html, /rotation 0° · Brain port 2<\/title>/);
  assert.match(html, /class="layout-legend"/);
  assert.match(html, /legend-swatch" style="background:#7a7266"><\/span>Structure/);
  assert.match(html, /Badges: <strong>P<\/strong> = Brain port/);
  assert.doesNotMatch(html, /<image\b/);
});

test('robot picture shows 3-wire and unused badges, and escapes labels in the SVG', () => {
  const robot = mkRobot('Bumper <Bot>', [
    mkPart('v5-brain', { id: 'brain', x: 1, y: 0, label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', x: 6, y: 0, label: 'Battery' }),
    mkPart('v5-motor', { id: 'left', x: 1, y: 4, port: '1', label: 'Drive <Left> & "front"' }),
    mkPart('v5-motor', { id: 'spare', x: 4, y: 4, port: '2', label: 'Spare', role: 'unused' }),
    mkPart('bumper', { id: 'bumper', x: 10, y: 3, label: 'Bump <1>', wire: 'a' }),
  ]);
  const sheet = buildWiringSheet(robot);
  const bumper = sheet.layout.find((part) => part.id === 'bumper')!;
  assert.equal(bumper.wireLabel, '3W A');
  const spare = sheet.layout.find((part) => part.id === 'spare')!;
  assert.equal(spare.role, '—');
  const html = renderWiringSheetHtml(robot);
  assert.match(html, /<text class="layout-wire"[^>]*>3W A<\/text>/);
  assert.match(html, /<text class="layout-role"[^>]*>—<\/text>/);
  assert.match(html, /Drive &lt;Left&gt; &amp; &quot;front&quot;/);
  assert.match(html, /Bump &lt;1&gt;/);
  assert.doesNotMatch(html, /Drive <Left>/);
});

test('empty robot has an empty robot picture and build list message', () => {
  const robot = mkRobot('Empty', []);
  const sheet = buildWiringSheet(robot);
  assert.deepEqual(sheet.buildList, []);
  assert.deepEqual(sheet.layout, []);
  const html = renderWiringSheetHtml(robot);
  assert.match(html, /class="layout-svg"/);
  assert.match(html, /No parts placed yet<\/text>/);
  assert.match(html, /No parts placed yet\. Add parts in the Builder, then print a new sheet\./);
  assert.doesNotMatch(html, /class="layout-legend"/);
  assert.doesNotMatch(html, /undefined/);
});
