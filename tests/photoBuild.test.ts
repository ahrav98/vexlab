import test from 'node:test';
import assert from 'node:assert/strict';
import { isPhotoRegion, placeScannedParts, regionGridSpot } from '../src/photoBuild.ts';
import { COLS, ROWS, dims, getPart } from '../src/parts.ts';
import { mkPart } from './helpers.ts';

test('placeScannedParts adds parts to free cells and assigns ports', () => {
  const existing = [mkPart('gear', { id: 'g1', x: 0, y: 0, label: 'Gear' })];
  const res = placeScannedParts(existing, [{ partId: 'v5-motor', count: 2 }], false);
  assert.equal(res.added, 2);
  assert.equal(res.skipped, 0);
  assert.equal(res.approximate, false);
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
  assert.deepEqual(empty, { parts: [], added: 0, skipped: 1, approximate: false });
});

test('placeScannedParts counts unknown parts as skipped and clamps counts to 20', () => {
  const unknown = placeScannedParts([], [{ partId: 'not-a-part', count: 3, region: [0, 0, 100, 100] }], false);
  assert.deepEqual(unknown, { parts: [], added: 0, skipped: 3, approximate: false });

  const big = placeScannedParts([], [{ partId: 'v5-motor', count: 99 }], false);
  assert.equal(big.added, 20);
  assert.equal(big.skipped, 0);
  assert.equal(big.approximate, false);
  assert.equal(big.parts.length, 20);
});

test('isPhotoRegion accepts rough boxes and rejects bad values', () => {
  assert.equal(isPhotoRegion([0, 0, 100, 100]), true);
  assert.equal(isPhotoRegion([999, 999, 50, 50]), true);
  assert.equal(isPhotoRegion([-20, 10, 100, 100]), true, 'a box can start just outside the photo edge');
  for (const bad of [
    null,
    'box',
    [0, 0, 100],
    [0, 0, 0, 100],
    [0, 0, 100, -5],
    [1000, 0, 50, 50],
    [0, 1000, 50, 50],
    [-100, 0, 50, 50],
    [0, 0, 50, 50, 10].map((n, i) => (i === 0 ? NaN : n)),
  ]) {
    assert.equal(isPhotoRegion(bad), false, `should reject ${JSON.stringify(bad)}`);
  }
});

test('regionGridSpot matches the box center to the part center and clamps to the grid', () => {
  // A 1x1 gear centered at 75% across and 75% down: cell 12, 9.
  assert.deepEqual(regionGridSpot([730, 720, 40, 60], 'gear'), { x: 12, y: 9 });
  // A 4x3 Brain centered in the photo: cells 6..9 and 4..6, so it starts at 6, 5.
  assert.deepEqual(regionGridSpot([400, 400, 200, 200], 'v5-brain'), { x: 6, y: 5 });
  // Boxes near the edge clamp so the whole part stays inside the grid.
  assert.deepEqual(regionGridSpot([980, 980, 100, 100], 'gear'), { x: COLS - 1, y: ROWS - 1 });
  assert.deepEqual(regionGridSpot([-5, -5, 20, 20], 'v5-brain'), { x: 0, y: 0 });
  assert.equal(regionGridSpot([-50, -50, 10, 10], 'v5-brain'), null, 'a box fully outside the photo is ignored');
  // A rotated part uses its turned size.
  assert.deepEqual(regionGridSpot([980, 980, 100, 100], 'beam-8', 90), {
    x: COLS - dims(getPart('beam-8')!, 90).w,
    y: ROWS - dims(getPart('beam-8')!, 90).h,
  });
  assert.equal(regionGridSpot([730, 720, 40, 60], 'not-a-part'), null);
  assert.equal(regionGridSpot([0, 0, 0, 0], 'gear'), null);
});

test('photo boxes place parts near their box and mark the layout approximate', () => {
  const res = placeScannedParts([], [{ partId: 'gear', count: 1, region: [730, 720, 40, 60] }], false);
  assert.equal(res.added, 1);
  assert.equal(res.approximate, true);
  assert.deepEqual({ x: res.parts[0].x, y: res.parts[0].y }, { x: 12, y: 9 });
});

test('overlapping photo boxes move the later part to the nearest free spot', () => {
  const existing = [mkPart('gear', { id: 'blocker', x: 12, y: 9 })];
  const res = placeScannedParts(existing, [{ partId: 'gear', count: 1, region: [730, 720, 40, 60] }], false);
  assert.equal(res.added, 1);
  assert.equal(res.approximate, true);
  const placed = res.parts.find((p) => p.id !== 'blocker')!;
  assert.notDeepEqual({ x: placed.x, y: placed.y }, { x: 12, y: 9 });
  const distance = Math.abs(placed.x - 12) + Math.abs(placed.y - 9);
  assert.equal(distance, 1, 'the repaired spot should be right next to the box spot');
});

test('count greater than one fills near the box, then the closest free spots', () => {
  const res = placeScannedParts([], [{ partId: 'gear', count: 3, region: [730, 720, 40, 60] }], false);
  assert.equal(res.added, 3);
  assert.equal(res.approximate, true);
  assert.equal(new Set(res.parts.map((p) => `${p.x},${p.y}`)).size, 3);
  assert.ok(res.parts.some((p) => p.x === 12 && p.y === 9));
  for (const p of res.parts.slice(1)) {
    const distance = Math.abs(p.x - 12) + Math.abs(p.y - 9);
    assert.ok(distance > 0 && distance <= 2, `part ${p.x},${p.y} is not near the box`);
  }
});

test('parts without a valid box fall back to the top-left free spot', () => {
  for (const region of [undefined, [NaN, 0, 0, 0] as [number, number, number, number], [1000, 1000, 0, 0] as [number, number, number, number]]) {
    const res = placeScannedParts([], [{ partId: 'gear', count: 1, ...(region ? { region } : {}) }], false);
    assert.equal(res.added, 1);
    assert.equal(res.approximate, false);
    assert.deepEqual({ x: res.parts[0].x, y: res.parts[0].y }, { x: 0, y: 0 });
  }
});
