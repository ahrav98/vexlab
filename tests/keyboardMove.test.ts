import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARROW_STEPS,
  keyboardMoveTarget,
  partAriaLabel,
  placedPartName,
  removedMessage,
  rotatedMessage,
  rotationWords,
} from '../src/builder/keyboardMove';
import { getPart } from '../src/parts';
import type { PlacedPart } from '../src/types';

function wheel(id: string, x: number, y: number): PlacedPart {
  return { id, partId: 'wheel', x, y, rotation: 0, label: id === 'a' ? 'Left wheel' : 'Right wheel', port: '' };
}

test('arrow steps cover all four arrow keys and nothing else', () => {
  assert.deepEqual(Object.keys(ARROW_STEPS).sort(), ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp']);
  assert.equal(keyboardMoveTarget([wheel('a', 4, 4)], 'a', 'KeyR'), null);
  assert.equal(keyboardMoveTarget([wheel('a', 4, 4)], 'missing', 'ArrowRight'), null);
});

test('an arrow key moves a selected part one free cell and describes the new place', () => {
  const move = keyboardMoveTarget([wheel('a', 4, 4), wheel('b', 0, 0)], 'a', 'ArrowRight');
  assert.deepEqual(move, {
    ok: true,
    x: 5,
    y: 4,
    message: 'Moved Left wheel right to column 6, row 5.',
  });
  const up = keyboardMoveTarget([wheel('a', 4, 4)], 'a', 'ArrowUp');
  assert.equal(up?.ok, true);
  assert.equal(up?.ok ? up.y : -1, 3);
});

test('a blocked move keeps the part in place and says why', () => {
  const part = getPart('wheel');
  assert.ok(part, 'wheel part exists');
  const w = part.w;
  const parts = [wheel('a', 4, 4), wheel('b', 4 + w, 4)];
  const right = keyboardMoveTarget(parts, 'a', 'ArrowRight');
  assert.equal(right?.ok, false);
  assert.match(right && !right.ok ? right.message : '', /^No free space to the right of Left wheel\.$/);
  // At the left grid edge the same clear message appears.
  const edge = keyboardMoveTarget([wheel('a', 0, 4)], 'a', 'ArrowLeft');
  assert.equal(edge?.ok, false);
  assert.match(edge && !edge.ok ? edge.message : '', /left of Left wheel/);
});

test('spoken part text falls back from label to part name and describes rotation and position', () => {
  assert.equal(placedPartName({ label: '  ', partId: 'wheel' }), getPart('wheel')?.name);
  assert.equal(placedPartName({ label: 'Arm motor', partId: 'v5-motor' }), 'Arm motor');
  assert.equal(placedPartName({ label: '', partId: 'not-a-part' }), 'Part');
  assert.equal(rotationWords(0), '0 degrees');
  assert.equal(rotationWords(90), '90 degrees');
  assert.equal(rotatedMessage({ label: 'Left wheel', partId: 'wheel' }, 180), 'Turned Left wheel to 180 degrees.');
  assert.equal(removedMessage({ label: 'Left wheel', partId: 'wheel' }), 'Removed Left wheel from the grid.');

  const label = partAriaLabel({ id: 'p1', partId: 'wheel', x: 3, y: 2, rotation: 90, label: 'Left wheel', port: '3' });
  assert.match(label, /^Left wheel, Wheel, port 3, column 4, row 3, 90 degrees\./);
  assert.match(label, /Arrow keys move it, R turns it, Delete removes it\.$/);
});
