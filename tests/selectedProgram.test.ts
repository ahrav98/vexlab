import test from 'node:test';
import assert from 'node:assert/strict';
import { forgetSelectedProgram, loadSelectedProgram, saveSelectedProgram } from '../src/storage.ts';

test('Programs remembers the open saved program for each robot', () => {
  const g = globalThis as unknown as { localStorage?: unknown };
  const had = Object.prototype.hasOwnProperty.call(g, 'localStorage');
  const original = g.localStorage;
  const store = new Map<string, string>();
  try {
    g.localStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    assert.equal(loadSelectedProgram('r1'), null);
    assert.equal(saveSelectedProgram('r1', 'p2'), true);
    assert.equal(loadSelectedProgram('r1'), 'p2');
    assert.equal(loadSelectedProgram('r2'), null);
    forgetSelectedProgram('r1');
    assert.equal(loadSelectedProgram('r1'), null);
  } finally {
    if (had) g.localStorage = original;
    else delete g.localStorage;
  }
});
