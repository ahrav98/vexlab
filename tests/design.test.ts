import test from 'node:test';
import assert from 'node:assert/strict';
import { COLS, PARTS, ROWS, dims, getPart, maxPorts, partPlatform } from '../src/parts.ts';
import { checkRobot, portNumber, resolveMotorRoles } from '../src/robotCheck.ts';
import {
  MAX_DESIGN_PARTS,
  designCatalog,
  designMotorRoles,
  designPreviewRobot,
  designToPlacedParts,
  localDesignLayout,
  sanitizeDesignLayout,
} from '../src/design.ts';
import type { DesignLayout } from '../src/design.ts';

function checkValid(layout: DesignLayout, label = 'layout'): void {
  assert.ok(layout.parts.length > 0, `${label}: has parts`);
  assert.ok(layout.title.length > 0, `${label}: has a title`);
  assert.ok(layout.summary.length > 0, `${label}: has a summary`);
  const maxP = layout.platform === 'v5' ? 21 : 12;
  const usedPorts = new Set<string>();
  const brains: string[] = [];
  let batteries = 0;
  for (const p of layout.parts) {
    const part = getPart(p.partId);
    assert.ok(part, `${label}: ${p.partId} exists`);
    const pp = partPlatform(part!);
    assert.ok(pp === null || pp === layout.platform, `${label}: ${p.partId} matches ${layout.platform}`);
    const { w, h } = dims(part!, p.rotation);
    assert.ok(Number.isInteger(p.x) && Number.isInteger(p.y), `${label}: integer coordinates for ${p.partId}`);
    assert.ok(p.x >= 0 && p.y >= 0 && p.x + w <= COLS && p.y + h <= ROWS, `${label}: ${p.partId} in bounds`);
    assert.ok(p.label.trim().length > 0, `${label}: label for ${p.partId}`);
    if (part!.port) {
      const n = portNumber(p.port);
      assert.ok(n >= 1 && n <= maxP, `${label}: ${p.partId} has a valid port`);
      assert.ok(!usedPorts.has(p.port), `${label}: port ${p.port} is unique`);
      usedPorts.add(p.port);
    } else {
      assert.equal(p.port, '', `${label}: ${p.partId} has no port`);
    }
    if (part!.category === 'control') brains.push(p.partId);
    if (p.partId === 'v5-battery') batteries += 1;
  }
  assert.equal(brains.length, 1, `${label}: one Brain`);
  assert.equal(brains[0], layout.platform === 'v5' ? 'v5-brain' : 'iq-brain', `${label}: right Brain`);
  if (layout.platform === 'v5') assert.equal(batteries, 1, `${label}: one V5 battery`);
  else assert.equal(batteries, 0, `${label}: no V5 battery on IQ`);

  for (let i = 0; i < layout.parts.length; i += 1) {
    const a = layout.parts[i];
    const pa = getPart(a.partId)!;
    const da = dims(pa, a.rotation);
    for (let j = i + 1; j < layout.parts.length; j += 1) {
      const b = layout.parts[j];
      const pb = getPart(b.partId)!;
      const db = dims(pb, b.rotation);
      const apart = a.x + da.w <= b.x || b.x + db.w <= a.x || a.y + da.h <= b.y || b.y + db.h <= a.y;
      assert.ok(apart, `${label}: ${a.label} and ${b.label} do not overlap`);
    }
  }

  const roles = layout.parts.filter((p) => p.role);
  const seen = new Set<string>();
  for (const p of roles) {
    const part = getPart(p.partId)!;
    assert.equal(part.category, 'motor', `${label}: only motors have roles`);
    if (p.role !== 'unused') {
      assert.ok(!seen.has(p.role!), `${label}: role ${p.role} is unique`);
      seen.add(p.role!);
    }
  }
  for (const p of layout.parts) {
    if (getPart(p.partId)!.category === 'motor') assert.ok(p.role, `${label}: motor ${p.label} has a role`);
  }
  const robot = designPreviewRobot(layout);
  const assignments = resolveMotorRoles(robot);
  assert.ok(assignments.every((a) => !a.auto), `${label}: every motor role is explicit`);
}

test('designCatalog lists every part with the fields the prompt needs', () => {
  const catalog = designCatalog();
  assert.equal(catalog.length, PARTS.length);
  const motor = catalog.find((c) => c.id === 'v5-motor');
  assert.deepEqual(motor, {
    id: 'v5-motor',
    name: 'V5 Smart Motor',
    kit: 'V5',
    w: 2,
    h: 2,
    port: true,
    category: 'motor',
  });
  assert.equal(catalog.find((c) => c.id === 'v5-battery')?.port, false);
  assert.equal(catalog.find((c) => c.id === 'iq-gyro')?.w, 1);
});

test('sanitizeDesignLayout rejects values with nothing usable', () => {
  assert.equal(sanitizeDesignLayout(null), null);
  assert.equal(sanitizeDesignLayout('robot'), null);
  assert.equal(sanitizeDesignLayout({}), null);
  assert.equal(sanitizeDesignLayout({ parts: [] }), null);
  assert.equal(sanitizeDesignLayout({ parts: [null, 'x', { partId: 'not-a-part' }] }), null);
});

test('sanitizeDesignLayout repairs a messy AI layout into a valid one', () => {
  const layout = sanitizeDesignLayout({
    title: '  My   robot  ',
    summary: 'A messy plan.',
    platform: 'v5',
    parts: [
      { partId: 'v5-motor', x: 5, y: 4, rotation: 0, port: '1', role: 'left', label: 'Left drive' },
      { partId: 'v5-motor', x: 5, y: 4, rotation: 0, port: '1', role: 'left', label: 'Right drive' },
      { partId: 'v5-motor', x: -50, y: 999, rotation: 45, port: '1', role: 'arm', label: '' },
      { partId: 'unknown-part', x: 0, y: 0 },
      { partId: 'iq-motor', x: 8, y: 4, port: '2', role: 'right' },
      { partId: 'v5-inertial', x: 10, y: 0, port: '', role: 'arm' },
      { partId: 'v5-brain', x: -5, y: -3, rotation: 90, port: '2', label: 'Brain' },
      { partId: 'v5-brain', x: 2, y: 0, label: 'Brain 2' },
      { partId: 'v5-battery', x: 6, y: 0 },
      { partId: 'v5-battery', x: 7, y: 0 },
      'junk',
    ],
    notes: ['  Note   one  ', '', 'Note one', 'Another note'],
  });
  assert.ok(layout);
  checkValid(layout!, 'messy AI');
  assert.equal(layout!.title, 'My robot');
  assert.equal(layout!.summary, 'A messy plan.');
  assert.equal(layout!.platform, 'v5');
  assert.equal(layout!.notes.filter((n) => n === 'Note one').length, 1);
  assert.ok(layout!.notes.some((n) => /one Robot Brain/.test(n)));
  assert.ok(layout!.notes.some((n) => /one V5 Robot Battery/.test(n)));
  assert.ok(layout!.notes.some((n) => /another kit/.test(n)));
  assert.ok(!layout!.parts.some((p) => p.partId === 'iq-motor'));
  const motors = layout!.parts.filter((p) => p.partId === 'v5-motor');
  assert.equal(motors.length, 3);
  assert.deepEqual(motors.map((m) => m.role), ['left', 'right', 'arm']);
  assert.deepEqual(motors.map((m) => m.port).sort(), ['1', '2', '3']);
  const gyro = layout!.parts.find((p) => p.partId === 'v5-inertial');
  assert.ok(gyro);
  assert.ok(portNumber(gyro!.port) >= 1 && portNumber(gyro!.port) <= 21);
  assert.equal(gyro!.role, undefined);
  assert.equal(layout!.parts.filter((p) => p.partId === 'v5-brain').length, 1);
});

test('sanitizeDesignLayout fits overlapping parts on the grid and skips overflow', () => {
  const rawParts = Array.from({ length: 40 }, (_, i) => ({
    partId: 'beam-16',
    x: 0,
    y: 0,
    rotation: 0,
    port: '',
    role: '',
    label: `Beam ${i + 1}`,
  }));
  const layout = sanitizeDesignLayout({ platform: 'v5', parts: rawParts });
  assert.ok(layout);
  checkValid(layout!, 'overflow');
  assert.ok(layout!.parts.length <= MAX_DESIGN_PARTS);
  assert.ok(layout!.parts.length >= 10, 'many beams fit');
  assert.ok(layout!.notes.some((n) => /Left out/.test(n)));
});

test('sanitizeDesignLayout drops parts from a different kit and adds the right Brain', () => {
  const forced = sanitizeDesignLayout(
    { platform: 'v5', parts: [{ partId: 'v5-motor', x: 3, y: 3, port: '1', role: 'left' }, { partId: 'wheel', x: 1, y: 3 }] },
    { platform: 'iq' },
  );
  assert.ok(forced);
  assert.equal(forced!.platform, 'iq');
  checkValid(forced!, 'forced IQ');
  assert.ok(forced!.parts.some((p) => p.partId === 'iq-brain'));
  assert.ok(forced!.parts.some((p) => p.partId === 'wheel'));
  assert.ok(!forced!.parts.some((p) => p.partId === 'v5-motor'));

  const iq = sanitizeDesignLayout({
    parts: [
      { partId: 'iq-motor', x: 3, y: 4, port: '1', role: 'left' },
      { partId: 'iq-motor', x: 5, y: 4, port: '2', role: 'right' },
      { partId: 'iq-distance', x: 6, y: 0, port: '99' },
    ],
  });
  assert.ok(iq);
  assert.equal(iq!.platform, 'iq');
  checkValid(iq!, 'IQ auto detect');
  assert.equal(iq!.parts.find((p) => p.partId === 'iq-distance')?.port, '3');
});

test('sanitizeDesignLayout keeps shared-only layouts on the requested kit and defaults to V5', () => {
  const iq = sanitizeDesignLayout({ platform: 'iq', parts: [{ partId: 'wheel', x: 1, y: 1 }] });
  assert.ok(iq);
  assert.equal(iq!.platform, 'iq');
  checkValid(iq!, 'IQ wheel only');

  const def = sanitizeDesignLayout({ parts: [{ partId: 'gear', x: 1, y: 1 }] });
  assert.ok(def);
  assert.equal(def!.platform, 'v5');
  checkValid(def!, 'default V5');
});

test('sanitizeDesignLayout makes motor roles clear and prevents duplicate roles', () => {
  const noRoles = sanitizeDesignLayout({
    platform: 'v5',
    parts: [
      { partId: 'v5-motor', x: 2, y: 4, port: '1' },
      { partId: 'v5-motor', x: 4, y: 4, port: '2' },
      { partId: 'v5-motor', x: 6, y: 4, port: '3' },
    ],
  });
  assert.ok(noRoles);
  checkValid(noRoles!, 'auto roles');
  assert.deepEqual(
    noRoles!.parts.filter((p) => p.partId === 'v5-motor').map((p) => p.role),
    ['left', 'right', 'unused'],
  );

  const duplicate = sanitizeDesignLayout({
    platform: 'v5',
    parts: [
      { partId: 'v5-motor', x: 2, y: 4, port: '1', role: 'left' },
      { partId: 'v5-motor', x: 4, y: 4, port: '2', role: 'left' },
      { partId: 'v5-motor', x: 6, y: 4, port: '3', role: 'arm' },
      { partId: 'v5-motor', x: 8, y: 4, port: '4', role: 'arm' },
      { partId: 'v5-motor', x: 10, y: 4, port: '5', role: 'unused' },
    ],
  });
  assert.ok(duplicate);
  checkValid(duplicate!, 'duplicate roles');
  const roles = duplicate!.parts.filter((p) => p.partId === 'v5-motor').map((p) => p.role);
  assert.deepEqual(roles, ['left', 'right', 'arm', 'unused', 'unused']);
});

test('sanitizeDesignLayout turns a non-driving pair into a drive pair when needed', () => {
  const layout = sanitizeDesignLayout({
    platform: 'v5',
    parts: [
      { partId: 'v5-motor', x: 2, y: 4, port: '1', role: 'arm' },
      { partId: 'v5-motor', x: 4, y: 4, port: '2', role: 'intake' },
    ],
  });
  assert.ok(layout);
  checkValid(layout!, 'drive pair fix');
  assert.deepEqual(layout!.parts.filter((p) => p.partId === 'v5-motor').map((p) => p.role), ['right', 'left']);

  const single = sanitizeDesignLayout({ platform: 'iq', parts: [{ partId: 'iq-motor', x: 2, y: 4, port: '3' }] });
  assert.ok(single);
  checkValid(single!, 'single motor');
  assert.equal(single!.parts.find((p) => p.partId === 'iq-motor')?.role, 'left');
});

test('sanitizeDesignLayout keeps part rotations and reports when rotation had to reset', () => {
  const layout = sanitizeDesignLayout({
    platform: 'v5',
    parts: [
      { partId: 'v5-motor', x: 2, y: 8, rotation: 90, port: '1', role: 'left' },
      { partId: 'v5-distance', x: 10, y: 0, rotation: 180, port: '2' },
    ],
  });
  assert.ok(layout);
  checkValid(layout!, 'rotations');
  const motor = layout!.parts.find((p) => p.partId === 'v5-motor');
  assert.equal(motor?.rotation, 90);
  const sensor = layout!.parts.find((p) => p.partId === 'v5-distance');
  assert.equal(sensor?.rotation, 180);
});

test('localDesignLayout builds a V5 arm and intake robot from words', () => {
  const layout = localDesignLayout(
    'A V5 robot with two drive motors, an arm, an intake, a gyro, and a distance sensor',
  );
  checkValid(layout, 'local V5');
  assert.equal(layout.platform, 'v5');
  assert.match(layout.title, /V5 arm and intake robot/);
  const motors = layout.parts.filter((p) => p.partId === 'v5-motor');
  assert.equal(motors.length, 4);
  assert.deepEqual(motors.map((m) => [m.port, m.role]), [
    ['1', 'left'],
    ['2', 'right'],
    ['3', 'arm'],
    ['4', 'intake'],
  ]);
  assert.equal(layout.parts.find((p) => p.partId === 'v5-inertial')?.port, '5');
  assert.equal(layout.parts.find((p) => p.partId === 'v5-distance')?.port, '6');
  assert.equal(layout.parts.filter((p) => p.partId === 'wheel').length, 2);
  assert.ok(layout.parts.some((p) => p.partId === 'v5-brain'));
  assert.ok(layout.parts.some((p) => p.partId === 'v5-battery'));
  assert.ok(layout.notes.some((n) => /Motor roles/.test(n)));
  assert.match(layout.summary, /two drive motors/);
});

test('localDesignLayout builds a simple V5 drive robot and a mecanum sensor robot', () => {
  const simple = localDesignLayout('A simple V5 test robot with two drive motors and a gyro');
  checkValid(simple, 'simple V5');
  assert.equal(simple.parts.filter((p) => p.partId === 'v5-motor').length, 2);
  assert.equal(simple.parts.find((p) => p.partId === 'v5-inertial')?.port, '3');
  assert.match(simple.title, /drive robot/);
  assert.ok(simple.parts.filter((p) => p.partId === 'v5-motor').every((m) => m.role === 'left' || m.role === 'right'));

  const loaded = localDesignLayout(
    'A V5 robot with mecanum wheels, a claw, a color sensor, a bumper, a rotation sensor, a GPS sensor, and a camera, with a beam frame and gears',
  );
  checkValid(loaded, 'loaded V5');
  assert.equal(loaded.parts.filter((p) => p.partId === 'mecanum-wheel').length, 2);
  assert.ok(loaded.parts.some((p) => p.partId === 'v5-optical'));
  assert.ok(loaded.parts.some((p) => p.partId === 'bumper'));
  assert.equal(loaded.parts.find((p) => p.partId === 'bumper')?.port, '');
  assert.ok(loaded.parts.some((p) => p.partId === 'v5-rotation'));
  assert.ok(loaded.parts.some((p) => p.partId === 'v5-gps'));
  assert.ok(loaded.parts.some((p) => p.partId === 'v5-vision'));
  assert.ok(loaded.parts.some((p) => p.partId === 'beam-8'));
  assert.equal(loaded.parts.filter((p) => p.partId === 'gear').length, 2);
  const roles = loaded.parts.filter((p) => p.partId === 'v5-motor').map((p) => p.role);
  assert.ok(roles.includes('left') && roles.includes('right') && roles.includes('arm'));
});

test('localDesignLayout builds IQ robots and notes parts IQ does not have', () => {
  const layout = localDesignLayout(
    'An IQ robot with two drive motors, an arm, a gyro, a distance sensor, and a touch LED, plus a camera',
  );
  checkValid(layout, 'local IQ');
  assert.equal(layout.platform, 'iq');
  assert.ok(layout.parts.some((p) => p.partId === 'iq-brain'));
  assert.ok(layout.parts.every((p) => p.partId !== 'v5-battery'));
  const motors = layout.parts.filter((p) => p.partId === 'iq-motor');
  assert.deepEqual(motors.map((m) => [m.port, m.role]), [
    ['1', 'left'],
    ['2', 'right'],
    ['3', 'arm'],
  ]);
  assert.ok(layout.parts.some((p) => p.partId === 'iq-gyro'));
  assert.ok(layout.parts.some((p) => p.partId === 'iq-distance'));
  assert.ok(layout.parts.some((p) => p.partId === 'iq-touch'));
  assert.ok(!layout.parts.some((p) => p.partId === 'v5-vision'));
  assert.ok(layout.notes.some((n) => /no Vision Sensor/.test(n)));
});

test('localDesignLayout handles other wording and always makes a valid robot', () => {
  const cases = [
    '',
    'a robot',
    'four motors: two for driving, an arm, and an intake',
    'VEX IQ 2nd gen omni-wheel robot with a shooter and a touch sensor',
    'robot with LED and a bumper',
  ];
  for (const text of cases) {
    const layout = localDesignLayout(text);
    checkValid(layout, `local "${text}"`);
  }
  const intakeOnly = localDesignLayout('A V5 robot with an intake roller');
  assert.match(intakeOnly.title, /intake robot/);
  assert.ok(!intakeOnly.parts.some((m) => m.role === 'arm'));
  assert.equal(intakeOnly.parts.find((p) => p.role === 'intake')?.port, '3');
});

test('designToPlacedParts makes new ids and designPreviewRobot keeps stable ids', () => {
  const layout = localDesignLayout('V5 robot with an arm and a gyro');
  const before = JSON.stringify(layout);
  const placed = designToPlacedParts(layout);
  assert.equal(placed.length, layout.parts.length);
  assert.equal(new Set(placed.map((p) => p.id)).size, placed.length);
  const again = designToPlacedParts(layout);
  assert.ok(again.every((p, i) => p.id !== placed[i].id));
  assert.equal(placed[0].partId, layout.parts[0].partId);
  assert.equal(placed[0].role, layout.parts[0].role);
  assert.equal(JSON.stringify(layout), before, 'input layout was not changed');

  const preview = designPreviewRobot(layout);
  assert.equal(preview.parts[0].id, 'design-0');
  assert.equal(preview.parts.length, layout.parts.length);
  assert.equal(resolveMotorRoles(preview).filter((a) => a.role === 'left').length, 1);
});

test('sanitizeDesignLayout leaves the Bumper Switch out of IQ layouts', () => {
  const layout = sanitizeDesignLayout({
    platform: 'iq',
    parts: [
      { partId: 'bumper', x: 6, y: 0 },
      { partId: 'iq-motor', x: 2, y: 4, port: '1', role: 'left', label: 'Left drive' },
      { partId: 'iq-motor', x: 4, y: 4, port: '2', role: 'right', label: 'Right drive' },
    ],
  });
  assert.ok(layout);
  checkValid(layout!, 'IQ bumper');
  assert.equal(layout!.platform, 'iq');
  assert.ok(!layout!.parts.some((p) => p.partId === 'bumper'));
  assert.ok(layout!.notes.some((n) => /Bumper Switch/.test(n)));
  assert.equal(checkRobot(designPreviewRobot(layout!)).length, 0);
});

test('sanitizeDesignLayout notes role changes and makes a lone unused motor the left drive', () => {
  const two = sanitizeDesignLayout({
    platform: 'v5',
    parts: [
      { partId: 'v5-motor', x: 2, y: 4, port: '1', role: 'left', label: 'Left drive' },
      { partId: 'v5-motor', x: 4, y: 4, port: '2', role: 'arm', label: 'Arm lift' },
    ],
  });
  assert.ok(two);
  checkValid(two!, 'role swap');
  assert.deepEqual(
    two!.parts.filter((p) => p.partId === 'v5-motor').map((p) => p.role),
    ['left', 'right'],
  );
  assert.ok(two!.notes.some((n) => /Arm lift.*from arm to right drive/.test(n)));

  const lone = sanitizeDesignLayout({
    platform: 'iq',
    parts: [{ partId: 'iq-motor', x: 2, y: 4, port: '1', role: 'unused', label: 'Motor' }],
  });
  assert.ok(lone);
  checkValid(lone!, 'lone unused motor');
  assert.equal(lone!.parts.find((p) => p.partId === 'iq-motor')?.role, 'left');
  assert.ok(lone!.notes.some((n) => /only motor/.test(n)));
});

test('localDesignLayout respects plain negations and counts', () => {
  const noArm = localDesignLayout('A V5 robot with no arm, two drive motors and a gyro');
  checkValid(noArm, 'negated arm');
  assert.ok(!noArm.parts.some((p) => p.role === 'arm'));
  assert.ok(!noArm.parts.some((p) => p.role === 'intake'));
  assert.ok(noArm.parts.some((p) => p.partId === 'v5-inertial'));
  assert.equal(noArm.parts.filter((p) => p.partId === 'v5-motor').length, 2);

  const without = localDesignLayout('A V5 robot without an intake or a claw');
  checkValid(without, 'without intake or claw');
  assert.ok(!without.parts.some((p) => p.role === 'arm' || p.role === 'intake'));
  assert.equal(without.parts.filter((p) => p.partId === 'v5-motor').length, 2);

  const many = localDesignLayout('A V5 robot with four drive motors and six wheels');
  checkValid(many, 'counted parts');
  assert.equal(many.parts.filter((p) => p.partId === 'v5-motor').length, 4);
  assert.deepEqual(
    many.parts.filter((p) => p.partId === 'v5-motor').map((p) => p.role),
    ['left', 'right', 'unused', 'unused'],
  );
  assert.equal(many.parts.filter((p) => p.partId === 'wheel').length, 6);
  assert.match(many.summary, /four drive motors/);
});

test('designMotorRoles maps roles by layout part index', () => {
  const layout = localDesignLayout('A V5 robot with an arm and a gyro');
  const roles = designMotorRoles(layout);
  const motorCount = layout.parts.filter((p) => getPart(p.partId)?.category === 'motor').length;
  assert.equal(roles.size, motorCount);
  for (const [i, a] of roles) {
    assert.equal(getPart(layout.parts[i].partId)?.category, 'motor');
    assert.equal(a.auto, false);
  }
  assert.ok([...roles.values()].some((a) => a.role === 'arm'));
});

test('local layouts never exceed the IQ port limit', () => {
  const layout = localDesignLayout(
    'IQ robot with arm, intake, gyro, distance sensor, color sensor, touch LED, bumper, rotation sensor, GPS, vision',
  );
  checkValid(layout, 'IQ limits');
  for (const p of layout.parts) {
    const part = getPart(p.partId)!;
    if (part.port) assert.ok(portNumber(p.port) <= maxPorts(part));
  }
});
