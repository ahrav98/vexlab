import test from 'node:test';
import assert from 'node:assert/strict';
import { V5_PORT_COUNT, getPart, maxPorts, nearestFree, nextFreePort } from '../src/parts.ts';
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
