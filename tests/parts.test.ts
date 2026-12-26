import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORIES,
  CATEGORY_META,
  PARTS,
  V5_PORT_COUNT,
  getPart,
  maxPorts,
  nearestFree,
  nextFreePort,
  partFitsKit,
  partMatchesQuery,
  partPlatform,
} from '../src/parts.ts';
import { mkPart } from './helpers.ts';

test('nearestFree finds a free spot more than six cells away', () => {
  const parts = [];
  for (let y = 0; y <= 6; y += 1) {
    for (let x = 0; x <= 6; x += 1) {
      parts.push(mkPart('gear', { id: `gear-${x}-${y}`, x, y }));
    }
  }
  assert.deepEqual(nearestFree(parts, 'gear', 0, 0, 0), { x: 7, y: 0 });
});

test('V5 ports go up to 21 and IQ ports go up to 12', () => {
  assert.equal(V5_PORT_COUNT, 21);
  assert.equal(maxPorts(getPart('v5-motor')!), 21);
  assert.equal(maxPorts(getPart('iq-motor')!), 12);
  assert.equal(nextFreePort([], undefined, V5_PORT_COUNT), '1');
  const parts = Array.from({ length: 21 }, (_, i) =>
    mkPart('v5-motor', { id: `m${i + 1}`, x: 0, y: 0, port: String(i + 1) }),
  );
  assert.equal(nextFreePort(parts, undefined, V5_PORT_COUNT), '');
  assert.equal(nextFreePort(parts), '');
});

test('the Bumper Switch is a 3-wire part, not a smart-port part', () => {
  const bumper = getPart('bumper');
  assert.ok(bumper);
  assert.equal(bumper?.port, false);
});

test('every part id is unique, has a category label, and fits on the build grid', () => {
  const ids = new Set<string>();
  for (const part of PARTS) {
    assert.ok(!ids.has(part.id), `duplicate part id ${part.id}`);
    ids.add(part.id);
    assert.ok(CATEGORIES.includes(part.category), `${part.id} has an unknown category`);
    assert.ok(CATEGORY_META[part.category].label.length > 0, `${part.id} category has no label`);
    assert.ok(part.w >= 1 && part.h >= 1 && part.w <= 8 && part.h <= 4, `${part.id} has bad grid size`);
    assert.ok(part.note.trim().length > 0, `${part.id} has no note`);
  }
});

test('library includes controllers, radio, expander, extra sensors, axles, pins, and chain', () => {
  const expected: Record<string, { name: string; category: string; kit: string; port: boolean }> = {
    'v5-controller': { name: 'V5 Controller', category: 'controller', kit: 'V5', port: false },
    'iq-controller': { name: 'IQ Controller (2nd gen)', category: 'controller', kit: 'IQ 2nd gen', port: false },
    'v5-radio': { name: 'V5 Robot Radio', category: 'controller', kit: 'V5', port: false },
    'v5-3wire-expander': { name: '3-Wire Expander', category: 'controller', kit: 'V5', port: true },
    'v5-potentiometer': { name: 'V5 Potentiometer', category: 'sensor', kit: 'V5', port: false },
    'v5-line-tracker': { name: 'V5 Line Tracker', category: 'sensor', kit: 'V5', port: false },
    'v5-limit-switch': { name: 'V5 Limit Switch', category: 'sensor', kit: 'V5', port: false },
    'iq-bumper': { name: 'IQ Bumper Switch', category: 'sensor', kit: 'IQ 2nd gen', port: true },
    'v5-axle': { name: 'V5 High Strength Axle', category: 'motion', kit: 'V5', port: false },
    'iq-axle': { name: 'IQ Motor Shaft (Axle)', category: 'motion', kit: 'IQ 2nd gen', port: false },
    'connector-pin': { name: 'Connector Pins', category: 'structure', kit: 'IQ 2nd gen', port: false },
    chain: { name: 'Chain', category: 'motion', kit: 'IQ 2nd gen', port: false },
  };
  for (const [id, want] of Object.entries(expected)) {
    const part = getPart(id);
    assert.ok(part, `${id} is missing`);
    assert.equal(part!.name, want.name);
    assert.equal(part!.category, want.category);
    assert.equal(part!.kit, want.kit);
    assert.equal(part!.port, want.port, `${id} port flag`);
  }
  assert.equal(CATEGORY_META.controller.label, 'Controllers');
  assert.ok(CATEGORIES.includes('controller'));
  // Hand controllers are not Robot Brains, so they must not use the 'control' category.
  assert.equal(getPart('v5-controller')!.category, 'controller');
  assert.equal(getPart('iq-controller')!.category, 'controller');
  assert.equal(partPlatform(getPart('iq-bumper')!), 'iq');
  assert.equal(partPlatform(getPart('v5-axle')!), 'v5');
});

test('part search matches names, notes, and kit text word by word', () => {
  const motor = getPart('v5-motor')!;
  assert.equal(partMatchesQuery(motor, ''), true);
  assert.equal(partMatchesQuery(motor, '   '), true);
  assert.equal(partMatchesQuery(motor, 'motor'), true);
  assert.equal(partMatchesQuery(motor, 'MOTOR v5'), true);
  assert.equal(partMatchesQuery(motor, 'motor v5'), true);
  assert.equal(partMatchesQuery(motor, 'motor iq'), false, 'every word must match');
  assert.equal(partMatchesQuery(getPart('v5-inertial')!, 'gyro'), true, 'notes count too');
  assert.equal(partMatchesQuery(getPart('iq-brain')!, 'brain'), true);
  assert.equal(partMatchesQuery(getPart('bumper')!, '3-wire'), true);
  assert.equal(partMatchesQuery(getPart('wheel')!, 'zzz'), false);

  const found = PARTS.filter((p) => partFitsKit(p, 'iq') && partMatchesQuery(p, 'sensor'));
  assert.ok(found.length > 0);
  assert.ok(found.every((p) => p.kit.includes('IQ')));
  assert.ok(found.some((p) => p.id === 'iq-distance'));
  assert.ok(!found.some((p) => p.id === 'v5-distance'));
});
