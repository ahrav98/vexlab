import test from 'node:test';
import assert from 'node:assert/strict';
import { placeScannedParts } from '../src/photoBuild.ts';
import { mkPart } from './helpers.ts';

test('placeScannedParts adds parts to free cells and assigns ports', () => {
  const existing = [mkPart('gear', { id: 'g1', x: 0, y: 0, label: 'Gear' })];
  const res = placeScannedParts(existing, [{ partId: 'v5-motor', count: 2 }], false);
  assert.equal(res.added, 2);
  assert.equal(res.skipped, 0);
  assert.equal(res.parts.length, 3);
  assert.equal(res.parts[0].id, 'g1');
  const motors = res.parts.filter((p) => p.partId === 'v5-motor');
  assert.deepEqual(motors.map((p) => p.port), ['1', '2']);
  assert.deepEqual(motors.map((p) => p.label), ['V5 Smart Motor', 'V5 Smart Motor 2']);
  assert.ok(motors.every((p) => p.rotation === 0));
  assert.equal(existing.length, 1, 'the input list must not change');
});

test('placeScannedParts with replace clears old parts first', () => {
  const existing = [mkPart('gear', { id: 'g1', x: 0, y: 0 })];
  const res = placeScannedParts(existing, [{ partId: 'gear', count: 1 }], true);
  assert.equal(res.added, 1);
  assert.equal(res.skipped, 0);
  assert.equal(res.parts.length, 1);
  assert.equal(res.parts[0].partId, 'gear');
  assert.equal(res.parts[0].label, 'Gear');
  assert.notEqual(res.parts[0].id, 'g1');
  assert.equal(existing.length, 1, 'the input list must not change');

  const empty = placeScannedParts(existing, [{ partId: 'not-a-part', count: 1 }], true);
  assert.deepEqual(empty, { parts: [], added: 0, skipped: 1 });
});

test('placeScannedParts counts unknown parts as skipped and clamps counts to 20', () => {
  const unknown = placeScannedParts([], [{ partId: 'not-a-part', count: 3 }], false);
  assert.deepEqual(unknown, { parts: [], added: 0, skipped: 3 });

  const big = placeScannedParts([], [{ partId: 'v5-motor', count: 99 }], false);
  assert.equal(big.added, 20);
  assert.equal(big.skipped, 0);
  assert.equal(big.parts.length, 20);
});
