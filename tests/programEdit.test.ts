import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROGRAM_LIMIT,
  PROGRAM_MAX_CHARS,
  duplicateProgram,
  editProgramCode,
} from '../src/programEdit.ts';
import type { AppliedAiFix, SavedProgram } from '../src/types.ts';

function program(id: string, name: string, code = 'from vex import *\nbrain = Brain()\n'): SavedProgram {
  return {
    id,
    name,
    code,
    platform: 'v5',
    request: 'Drive forward 2 tiles.',
    createdAt: 1000,
  };
}

const oldFix: AppliedAiFix = {
  before: 'old',
  fixed: 'from vex import *\nbrain = Brain()\n',
};

test('editProgramCode changes only the code and clears the old AI fix undo record', () => {
  const first = { ...program('p1', 'Program 1'), undoFix: oldFix };
  const second = program('p2', 'Program 2');
  const list = [first, second];
  const result = editProgramCode(list, 'p1', 'from vex import *\nbrain = Brain()\nwait(1, SECONDS)\n', 5000);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.changed, true);
  assert.equal(result.programs.length, 2);
  assert.equal(result.program.id, 'p1');
  assert.equal(result.program.name, 'Program 1');
  assert.equal(result.program.platform, 'v5');
  assert.equal(result.program.request, 'Drive forward 2 tiles.');
  assert.equal(result.program.createdAt, 1000);
  assert.equal(result.program.code, 'from vex import *\nbrain = Brain()\nwait(1, SECONDS)\n');
  assert.equal('undoFix' in result.program, false, 'manual edits drop the old AI fix undo record');
  assert.equal(result.programs[0], result.program);
  assert.equal(result.programs[1], second, 'other programs are not changed');
  assert.equal(first.undoFix, oldFix, 'the input program list is not changed');
});

test('editProgramCode rejects empty code, missing programs, and code that is too long', () => {
  const list = [program('p1', 'Program 1')];

  const empty = editProgramCode(list, 'p1', '   \n\t');
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.match(empty.reason, /cannot be empty/i);

  const missing = editProgramCode(list, 'nope', 'from vex import *');
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.match(missing.reason, /not found/i);

  const atLimit = editProgramCode(list, 'p1', 'a'.repeat(PROGRAM_MAX_CHARS));
  assert.equal(atLimit.ok, true, 'code at the 30,000 character limit is allowed');

  const tooLong = editProgramCode(list, 'p1', 'a'.repeat(PROGRAM_MAX_CHARS + 1));
  assert.equal(tooLong.ok, false);
  if (!tooLong.ok) assert.match(tooLong.reason, /30,000/);
  assert.equal(list[0].code, 'from vex import *\nbrain = Brain()\n', 'failed edits do not change the input');
});

test('editProgramCode keeps the code as typed and keeps undoFix when nothing changed', () => {
  const source = { ...program('p1', 'Program 1'), undoFix: oldFix };
  const same = editProgramCode([source], 'p1', source.code);
  assert.equal(same.ok, true);
  if (!same.ok) return;
  assert.equal(same.changed, false);
  assert.equal(same.program, source, 'an unchanged edit returns the same program object');
  assert.equal(same.program.undoFix, oldFix);

  const typed = 'from vex import *\r\nbrain = Brain()\r\n';
  const changed = editProgramCode([source], 'p1', typed);
  assert.equal(changed.ok, true);
  if (changed.ok) assert.equal(changed.program.code, typed, 'the editor stores the exact text the user saved');
});

test('duplicateProgram makes a new program with a unique copy name and no old undo record', () => {
  const source = { ...program('p1', 'Program 1'), undoFix: oldFix };
  const result = duplicateProgram([source], 'p1', 9000);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.programs.length, 2);
  assert.notEqual(result.program.id, 'p1');
  assert.equal(result.program.name, 'Program 1 copy');
  assert.equal(result.program.code, source.code);
  assert.equal(result.program.platform, source.platform);
  assert.equal(result.program.request, source.request);
  assert.equal(result.program.createdAt, 9000);
  assert.equal('undoFix' in result.program, false);
  assert.equal(result.programs[0], source, 'the source program is not changed');
  assert.equal(result.programs[1], result.program);

  const again = duplicateProgram(result.programs, 'p1', 9100);
  assert.equal(again.ok, true);
  if (again.ok) assert.equal(again.program.name, 'Program 1 copy 2');

  // Names are matched without case and long names stay within 60 characters.
  const longName = 'A very long program name that is close to the sixty character limit';
  const long = duplicateProgram([program('p2', longName)], 'p2', 9200);
  assert.equal(long.ok, true);
  if (long.ok) {
    assert.ok(long.program.name.length <= 60, `copy name length is ${long.program.name.length}`);
    assert.match(long.program.name, / copy$/);
  }
  const blank = duplicateProgram([program('p3', '   ')], 'p3', 9300);
  assert.equal(blank.ok, true);
  if (blank.ok) assert.equal(blank.program.name, 'Program copy');
});

test('duplicateProgram reports a missing program and the 30 program limit', () => {
  const missing = duplicateProgram([program('p1', 'Program 1')], 'nope');
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.match(missing.reason, /not found/i);

  const full = Array.from({ length: PROGRAM_LIMIT }, (_, i) => program(`p${i}`, `Program ${i + 1}`));
  const result = duplicateProgram(full, 'p0');
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.reason, /full \(30\)/i);
  assert.equal(full.length, PROGRAM_LIMIT);
});
