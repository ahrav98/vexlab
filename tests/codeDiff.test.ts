import test from 'node:test';
import assert from 'node:assert/strict';
import { diffCodeLines } from '../src/codeDiff.ts';

test('diff of the same code marks every line as unchanged', () => {
  const diff = diffCodeLines('a = 1\nb = 2\nc = 3', 'a = 1\nb = 2\nc = 3');
  assert.equal(diff.changed, false);
  assert.equal(diff.added, 0);
  assert.equal(diff.removed, 0);
  assert.deepEqual(
    diff.rows.map((r) => [r.kind, r.text, r.oldLine, r.newLine]),
    [
      ['same', 'a = 1', 1, 1],
      ['same', 'b = 2', 2, 2],
      ['same', 'c = 3', 3, 3],
    ],
  );
});

test('diff finds an added line and its line numbers', () => {
  const diff = diffCodeLines('a\nb', 'a\nx\nb');
  assert.equal(diff.changed, true);
  assert.equal(diff.added, 1);
  assert.equal(diff.removed, 0);
  assert.deepEqual(
    diff.rows.map((r) => [r.kind, r.text, r.oldLine, r.newLine]),
    [
      ['same', 'a', 1, 1],
      ['add', 'x', null, 2],
      ['same', 'b', 2, 3],
    ],
  );
});

test('diff finds a removed line and its line numbers', () => {
  const diff = diffCodeLines('a\nb\nc', 'a\nc');
  assert.equal(diff.changed, true);
  assert.equal(diff.added, 0);
  assert.equal(diff.removed, 1);
  assert.deepEqual(
    diff.rows.map((r) => [r.kind, r.text, r.oldLine, r.newLine]),
    [
      ['same', 'a', 1, 1],
      ['remove', 'b', 2, null],
      ['same', 'c', 3, 2],
    ],
  );
});

test('diff shows a replaced line as a remove and an add', () => {
  const diff = diffCodeLines('a\nold\nz', 'a\nnew\nz');
  assert.equal(diff.changed, true);
  assert.equal(diff.added, 1);
  assert.equal(diff.removed, 1);
  assert.deepEqual(
    diff.rows.map((r) => [r.kind, r.text, r.oldLine, r.newLine]),
    [
      ['same', 'a', 1, 1],
      ['remove', 'old', 2, null],
      ['add', 'new', null, 2],
      ['same', 'z', 3, 3],
    ],
  );
});

test('diff handles empty and trailing newline input', () => {
  const empty = diffCodeLines('', '');
  assert.deepEqual(empty, { rows: [], added: 0, removed: 0, changed: false });

  const added = diffCodeLines('', 'x');
  assert.equal(added.added, 1);
  assert.equal(added.rows[0].oldLine, null);
  assert.equal(added.rows[0].newLine, 1);

  const removed = diffCodeLines('x', '');
  assert.equal(removed.removed, 1);
  assert.equal(removed.rows[0].oldLine, 1);
  assert.equal(removed.rows[0].newLine, null);

  assert.equal(diffCodeLines('x\n', 'x').changed, false);
  assert.equal(diffCodeLines('x', 'x\n').changed, false);
});

test('diff ignores CRLF line endings', () => {
  const diff = diffCodeLines('a\r\nb\r\nc', 'a\nB\nc');
  assert.equal(diff.added, 1);
  assert.equal(diff.removed, 1);
  assert.deepEqual(
    diff.rows.map((r) => [r.kind, r.text]),
    [
      ['same', 'a'],
      ['remove', 'b'],
      ['add', 'B'],
      ['same', 'c'],
    ],
  );
});

test('diff handles a larger multi-line change and keeps every line', () => {
  const before = ['# start', 'from vex import *', 'brain = Brain()', 'left = Motor(Ports.PORT1)', 'right = Motor(Ports.PORT2)', 'left.spin(FORWARD, 50, PERCENT)', 'wait(1, SECONDS)', '# end'].join('\n');
  const after = ['# start', 'from vex import *', 'brain = Brain()', 'left = Motor(Ports.PORT1)', 'right = Motor(Ports.PORT2)', 'wait(1, SECONDS)', 'left.spin(FORWARD, 50, PERCENT)', '# end'].join('\n');
  const diff = diffCodeLines(before, after);
  assert.equal(diff.changed, true);
  assert.equal(diff.added, 1);
  assert.equal(diff.removed, 1);
  const oldText = diff.rows
    .filter((r) => r.kind !== 'add')
    .map((r) => r.text)
    .join('\n');
  const newText = diff.rows
    .filter((r) => r.kind !== 'remove')
    .map((r) => r.text)
    .join('\n');
  assert.equal(oldText, before);
  assert.equal(newText, after);
  for (const row of diff.rows) {
    if (row.kind === 'same') {
      assert.equal(typeof row.oldLine, 'number');
      assert.equal(typeof row.newLine, 'number');
    } else if (row.kind === 'add') {
      assert.equal(row.oldLine, null);
      assert.equal(typeof row.newLine, 'number');
    } else {
      assert.equal(typeof row.oldLine, 'number');
      assert.equal(row.newLine, null);
    }
  }
});

test('diff falls back to remove all and add all for very large changed blocks', () => {
  const before = Array.from({ length: 1500 }, (_, i) => `old_${i} = ${i}`).join('\n');
  const after = Array.from({ length: 1500 }, (_, i) => `new_${i} = ${i}`).join('\n');
  const diff = diffCodeLines(before, after);
  assert.equal(diff.removed, 1500);
  assert.equal(diff.added, 1500);
  assert.equal(diff.rows.length, 3000);
  assert.equal(diff.changed, true);
});
