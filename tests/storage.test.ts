import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRobot, saveState } from '../src/storage.ts';

test('saveState reports true on success and false when storage throws', () => {
  const g = globalThis as unknown as { localStorage?: unknown };
  const had = Object.prototype.hasOwnProperty.call(g, 'localStorage');
  const original = g.localStorage;
  let stored = '';
  try {
    g.localStorage = {
      setItem: (_key: string, value: string) => {
        stored = value;
      },
    };
    assert.equal(saveState({ robots: [], currentId: 'x' }), true);
    assert.match(stored, /"currentId":"x"/);

    g.localStorage = {
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    assert.equal(saveState({ robots: [], currentId: 'x' }), false);
  } finally {
    if (had) g.localStorage = original;
    else delete g.localStorage;
  }
});

test('normalizeRobot keeps a valid Bumper Switch 3-wire port and drops bad values', () => {
  const robot = normalizeRobot({
    name: 'Bumpers',
    parts: [
      { id: 'ok', partId: 'bumper', x: 0, y: 0, threeWirePort: 'B' },
      { id: 'bad', partId: 'bumper', x: 2, y: 0, threeWirePort: 'z' },
      { id: 'number', partId: 'bumper', x: 4, y: 0, threeWirePort: 2 },
      { id: 'motor', partId: 'v5-motor', x: 6, y: 2, port: '1', threeWirePort: 'c' },
    ],
  });
  assert.ok(robot);
  const wire = (id: string) => robot!.parts.find((p) => p.id === id)?.threeWirePort;
  assert.equal(wire('ok'), 'b');
  assert.equal(wire('bad'), undefined);
  assert.equal(wire('number'), undefined);
  assert.equal(wire('motor'), undefined);
  assert.equal(robot!.parts.find((p) => p.id === 'motor')?.port, '1');
});

test('normalizeRobot keeps the 3-wire port of other V5 3-wire sensors', () => {
  const robot = normalizeRobot({
    name: 'Wire sensors',
    parts: [
      { id: 'pot', partId: 'v5-potentiometer', x: 0, y: 0, threeWirePort: 'C' },
      { id: 'line', partId: 'v5-line-tracker', x: 2, y: 0, threeWirePort: 'd' },
      { id: 'limit', partId: 'v5-limit-switch', x: 4, y: 0, threeWirePort: 'z' },
    ],
  });
  assert.ok(robot);
  const wire = (id: string) => robot!.parts.find((p) => p.id === id)?.threeWirePort;
  assert.equal(wire('pot'), 'c');
  assert.equal(wire('line'), 'd');
  assert.equal(wire('limit'), undefined);
});
