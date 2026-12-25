import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HEARTBEAT_MS,
  LOST_TAB_BANNER,
  OTHER_TAB_BANNER,
  STALE_MS,
  TAB_LOCK_KEY,
  checkTabLock,
  claimTabLock,
  isLockLive,
  parseTabLock,
  readTabLock,
  refreshTabLock,
  releaseTabLock,
  takeOverTabLock,
} from '../src/tabSync.ts';
import type { LockStorage } from '../src/tabSync.ts';

class FakeStorage implements LockStorage {
  data = new Map<string, string>();
  failRead = false;
  failWrite = false;
  failRemove = false;

  getItem(key: string): string | null {
    if (this.failRead) throw new Error('blocked');
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failWrite) throw new Error('full');
    this.data.set(key, value);
  }

  removeItem(key: string): void {
    if (this.failRemove) throw new Error('blocked');
    this.data.delete(key);
  }
}

test('a first tab takes a free lock and owns saving', () => {
  const storage = new FakeStorage();
  const result = claimTabLock(storage, 'tab-a', 1000);
  assert.deepEqual(result, { acquired: true, unavailable: false });
  assert.equal(parseTabLock(storage.getItem(TAB_LOCK_KEY))?.id, 'tab-a');
});

test('a second tab sees the live owner and stays read-only', () => {
  const storage = new FakeStorage();
  claimTabLock(storage, 'tab-a', 1000);
  const second = claimTabLock(storage, 'tab-b', 1000 + HEARTBEAT_MS);
  assert.deepEqual(second, { acquired: false, unavailable: false });
  assert.equal(parseTabLock(storage.getItem(TAB_LOCK_KEY))?.id, 'tab-a');
});

test('a stale lock from a closed tab can be taken over on startup', () => {
  const storage = new FakeStorage();
  claimTabLock(storage, 'tab-a', 1000);
  const second = claimTabLock(storage, 'tab-b', 1000 + STALE_MS);
  assert.equal(second.acquired, true);
  assert.equal(parseTabLock(storage.getItem(TAB_LOCK_KEY))?.id, 'tab-b');
});

test('the owner heartbeat refreshes its lock and keeps ownership', () => {
  const storage = new FakeStorage();
  claimTabLock(storage, 'tab-a', 1000);
  const beat = refreshTabLock(storage, 'tab-a', 1000 + HEARTBEAT_MS);
  assert.deepEqual(beat, { owner: true, unavailable: false });
  const lock = parseTabLock(storage.getItem(TAB_LOCK_KEY));
  assert.equal(lock?.id, 'tab-a');
  assert.equal(lock?.at, 1000 + HEARTBEAT_MS);
});

test('the owner loses its lock when another tab is the live owner', () => {
  const storage = new FakeStorage();
  claimTabLock(storage, 'tab-a', 1000);
  takeOverTabLock(storage, 'tab-b', 2000);
  const beat = refreshTabLock(storage, 'tab-a', 2500);
  assert.deepEqual(beat, { owner: false, unavailable: false });
  // The old owner must not write over the new owner's lock.
  assert.equal(parseTabLock(storage.getItem(TAB_LOCK_KEY))?.id, 'tab-b');
});

test('the owner claims the lock again when it is missing or stale', () => {
  const storage = new FakeStorage();
  claimTabLock(storage, 'tab-a', 1000);
  storage.removeItem(TAB_LOCK_KEY);
  assert.equal(refreshTabLock(storage, 'tab-a', 2000).owner, true);
  assert.equal(parseTabLock(storage.getItem(TAB_LOCK_KEY))?.id, 'tab-a');

  storage.setItem(TAB_LOCK_KEY, JSON.stringify({ id: 'tab-b', at: 2000 }));
  assert.equal(refreshTabLock(storage, 'tab-a', 2000 + STALE_MS).owner, true);
  assert.equal(parseTabLock(storage.getItem(TAB_LOCK_KEY))?.id, 'tab-a');
});

test('checkTabLock reports a lost lock without writing', () => {
  const storage = new FakeStorage();
  claimTabLock(storage, 'tab-a', 1000);
  takeOverTabLock(storage, 'tab-b', 1500);
  const lost = checkTabLock(storage, 'tab-a', 1600);
  assert.deepEqual(lost, { owner: false, unavailable: false });
  // Own lock or a missing lock does not count as lost.
  assert.equal(checkTabLock(storage, 'tab-b', 1600).owner, true);
  assert.equal(checkTabLock(storage, 'tab-a', 1600).unavailable, false);
  storage.removeItem(TAB_LOCK_KEY);
  assert.equal(checkTabLock(storage, 'tab-a', 1700).owner, true);
});

test('taking over writes this tab as the owner and lets the reload load fresh data', () => {
  const storage = new FakeStorage();
  claimTabLock(storage, 'tab-a', 1000);
  const result = takeOverTabLock(storage, 'tab-b', 1500);
  assert.equal(result.owner, true);
  assert.equal(parseTabLock(storage.getItem(TAB_LOCK_KEY))?.id, 'tab-b');
});

test('closing a tab releases only its own lock', () => {
  const storage = new FakeStorage();
  claimTabLock(storage, 'tab-a', 1000);
  releaseTabLock(storage, 'tab-b');
  assert.equal(parseTabLock(storage.getItem(TAB_LOCK_KEY))?.id, 'tab-a');
  releaseTabLock(storage, 'tab-a');
  assert.equal(storage.getItem(TAB_LOCK_KEY), null);
});

test('bad or old lock data counts as no lock', () => {
  const storage = new FakeStorage();
  for (const raw of ['not json', 'null', '[]', '{"id":"","at":1}', '{"id":"tab-a"}', '{"id":"tab-a","at":"soon"}']) {
    storage.setItem(TAB_LOCK_KEY, raw);
    assert.equal(parseTabLock(raw), null);
    assert.equal(readTabLock(storage, 1000).live, false);
    assert.equal(claimTabLock(storage, 'tab-a', 1000).acquired, true);
  }
});

test('a lock with a future time stays live, so clock jumps do not steal ownership', () => {
  const lock = { id: 'tab-a', at: 5000 };
  assert.equal(isLockLive(lock, 1000), true);
  assert.equal(isLockLive(lock, 5000 + STALE_MS - 1), true);
  assert.equal(isLockLive(lock, 5000 + STALE_MS), false);
  assert.equal(isLockLive(null, 1000), false);
});

test('blocked storage fails open and never throws', () => {
  const storage = new FakeStorage();
  storage.failWrite = true;
  assert.deepEqual(claimTabLock(storage, 'tab-a', 1000), { acquired: true, unavailable: true });
  assert.deepEqual(refreshTabLock(storage, 'tab-a', 2000), { owner: true, unavailable: true });
  // A read-only check still works when writes fail, and ownership stays true.
  assert.deepEqual(checkTabLock(storage, 'tab-a', 2000), { owner: true, unavailable: false });
  assert.deepEqual(takeOverTabLock(storage, 'tab-a', 2000), { owner: true, unavailable: true });

  storage.failWrite = false;
  storage.failRead = true;
  assert.deepEqual(claimTabLock(storage, 'tab-a', 1000), { acquired: true, unavailable: true });
  assert.deepEqual(checkTabLock(storage, 'tab-a', 1000), { owner: true, unavailable: true });
  assert.equal(readTabLock(storage, 1000).unavailable, true);

  storage.failRead = false;
  storage.failRemove = true;
  assert.doesNotThrow(() => releaseTabLock(storage, 'tab-a'));
});

test('the banner messages explain why saving stops and what the button does', () => {
  for (const message of [OTHER_TAB_BANNER, LOST_TAB_BANNER]) {
    assert.match(message, /does not save changes/);
    assert.match(message, /Use this tab/);
  }
});
