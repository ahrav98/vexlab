import test from 'node:test';
import assert from 'node:assert/strict';
import { saveState } from '../src/storage.ts';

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
