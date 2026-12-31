import test from 'node:test';
import assert from 'node:assert/strict';
import { SCAN_PHOTO_KEY, clearScanPhoto, loadScanPhoto, saveScanPhoto } from '../src/photoStore.ts';
import type { PhotoStore } from '../src/photoStore.ts';

const PHOTO_A = 'data:image/jpeg;base64,AAAA';
const PHOTO_B = 'data:image/png;base64,BBBB';

function memoryStore(): PhotoStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key)! : null),
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

test('a scan photo is saved, loaded, and cleared for one robot', () => {
  const store = memoryStore();
  assert.equal(loadScanPhoto('r1', store), null);
  assert.equal(saveScanPhoto('r1', PHOTO_A, store), true);
  assert.equal(SCAN_PHOTO_KEY, 'vexlab.scanPhoto.v1');
  assert.ok(store.data.has(SCAN_PHOTO_KEY));
  assert.equal(loadScanPhoto('r1', store), PHOTO_A);
  clearScanPhoto('r1', store);
  assert.equal(loadScanPhoto('r1', store), null);
  assert.equal(store.data.has(SCAN_PHOTO_KEY), false);
});

test('a kept photo never shows for another robot', () => {
  const store = memoryStore();
  assert.equal(saveScanPhoto('r1', PHOTO_A, store), true);
  assert.equal(loadScanPhoto('r2', store), null, 'Robot 2 must not get the photo of Robot 1');
  // Removing for another robot leaves this robot's photo alone.
  clearScanPhoto('r2', store);
  assert.equal(loadScanPhoto('r1', store), PHOTO_A);
  // Saving for Robot 2 keeps just one photo in the tab, so Robot 1 no longer has one.
  assert.equal(saveScanPhoto('r2', PHOTO_B, store), true);
  assert.equal(loadScanPhoto('r2', store), PHOTO_B);
  assert.equal(loadScanPhoto('r1', store), null);
  clearScanPhoto('r1', store);
  assert.equal(loadScanPhoto('r2', store), PHOTO_B);
  // A robot id is required.
  assert.equal(saveScanPhoto('', PHOTO_A, store), false);
  assert.equal(loadScanPhoto('', store), null);
});

test('the photo store ignores saved values that are not robot photos', () => {
  const store = memoryStore();
  for (const junk of [
    'https://example.com/photo.jpg',
    'not json',
    '{"robotId":"r1","image":"javascript:alert(1)"}',
    '{"image":"data:image/jpeg;base64,AAAA"}',
    '{"robotId":"r1"}',
    'null',
    '[]',
    '{"robotId":5,"image":"data:image/jpeg;base64,AAAA"}',
  ]) {
    store.setItem(SCAN_PHOTO_KEY, junk);
    assert.equal(loadScanPhoto('r1', store), null, junk);
  }
  const clean = memoryStore();
  assert.equal(saveScanPhoto('r1', 'not a photo', clean), false);
  assert.equal(clean.data.has(SCAN_PHOTO_KEY), false);
  // Removing clears a junk value too.
  clearScanPhoto('r1', store);
  assert.equal(store.data.has(SCAN_PHOTO_KEY), false);
});

test('a full or blocked browser storage does not throw', () => {
  const blocked: PhotoStore = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('quota');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  assert.equal(loadScanPhoto('r1', blocked), null);
  assert.equal(saveScanPhoto('r1', PHOTO_A, blocked), false);
  assert.doesNotThrow(() => clearScanPhoto('r1', blocked));
  assert.equal(loadScanPhoto('r1', null), null);
  assert.equal(saveScanPhoto('r1', PHOTO_A, null), false);
  assert.doesNotThrow(() => clearScanPhoto('r1', null));
});
