import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintPlacements } from '../src/blueprintLayout.ts';

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`);
}

test('blueprint previews place real parts at percent positions on the 16 x 12 grid', () => {
  const placed = blueprintPlacements([
    { partId: 'v5-brain', x: 6, y: 0 },
    { partId: 'wheel', x: 3, y: 4 },
    { partId: 'v5-motor', x: 5, y: 4, rotation: 0 },
  ]);
  assert.equal(placed.length, 3);
  assert.deepEqual([placed[0].x, placed[0].y, placed[0].w, placed[0].h], [6, 0, 4, 3]);
  near(placed[0].left, 37.5);
  near(placed[0].top, 0);
  near(placed[0].width, 25);
  near(placed[0].height, 25);
  near(placed[1].left, 18.75);
  near(placed[1].top, 100 / 3);
  near(placed[1].width, 12.5);
  near(placed[1].height, 100 / 6);
});

test('blueprint previews swap width and height for rotated parts and clamp to the grid', () => {
  const beam = blueprintPlacements([{ partId: 'beam-8', x: 5, y: 9, rotation: 90 }])[0];
  assert.deepEqual([beam.w, beam.h, beam.rotation], [1, 4, 90]);
  near(beam.left, (5 / 16) * 100);
  near(beam.top, (8 / 12) * 100);

  const clamped = blueprintPlacements([
    { partId: 'v5-brain', x: -3, y: -1 },
    { partId: 'v5-brain', x: 99, y: 99 },
  ]);
  assert.deepEqual([clamped[0].x, clamped[0].y], [0, 0]);
  assert.deepEqual([clamped[1].x, clamped[1].y], [12, 9]);
});

test('blueprint previews skip unknown parts', () => {
  assert.deepEqual(blueprintPlacements([{ partId: 'not-a-part', x: 0, y: 0 }, { partId: 'wheel', x: 0, y: 0 }]).map((p) => p.partId), ['wheel']);
});
