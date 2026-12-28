import test from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAM_MAX_CHARS } from '../src/programEdit.ts';
import {
  DEFAULT_IMPORT_NAME,
  PROGRAM_FILE_MAX_BYTES,
  PROGRAM_NAME_MAX,
  cleanImportedCode,
  cleanImportedName,
  describeImportCheck,
  importedCodeProblem,
  programNameFromFile,
  readProgramFile,
  uniqueProgramName,
} from '../src/programImport.ts';

test('cleanImportedCode strips a BOM, uses Unix line breaks, and drops blank edge lines', () => {
  const raw = '\uFEFF\r\n  \r\nfrom vex import *\r\n\r\nbrain = Brain()\r\n    wait(1, SECONDS)   \r\n\r\n';
  assert.equal(cleanImportedCode(raw), 'from vex import *\n\nbrain = Brain()\n    wait(1, SECONDS)');
  assert.equal(cleanImportedCode(''), '');
  assert.equal(cleanImportedCode('  \n\t\n'), '');
  assert.equal(cleanImportedCode('from vex import *\r'), 'from vex import *');
});

test('cleanImportedCode keeps the first line indentation when the code starts with a space', () => {
  assert.equal(cleanImportedCode('\n    indented = 1\n    more = 2\n'), '    indented = 1\n    more = 2');
});

test('programNameFromFile makes a short readable name from a .py file path', () => {
  assert.equal(programNameFromFile('robot.py'), 'robot');
  assert.equal(programNameFromFile('C:\\Users\\me\\Projects\\Line_Follower.PY'), 'Line Follower');
  assert.equal(programNameFromFile('/home/me/my_auto__v2.txt'), 'my auto v2');
  assert.equal(programNameFromFile('.py'), DEFAULT_IMPORT_NAME);
  assert.equal(programNameFromFile('   '), DEFAULT_IMPORT_NAME);
  assert.equal(programNameFromFile(''), DEFAULT_IMPORT_NAME);
  const long = programNameFromFile('x'.repeat(90) + '.py');
  assert.ok(long.length <= PROGRAM_NAME_MAX, `file name result length is ${long.length}`);
});

test('cleanImportedName keeps one clean line and falls back when empty', () => {
  assert.equal(cleanImportedName('  My   Auto  '), 'My Auto');
  assert.equal(cleanImportedName('Auto\n\tline'), 'Auto line');
  assert.equal(cleanImportedName('   '), DEFAULT_IMPORT_NAME);
  assert.equal(cleanImportedName('', 'Fallback name'), 'Fallback name');
  const long = cleanImportedName('a'.repeat(PROGRAM_NAME_MAX + 20));
  assert.equal(long.length, PROGRAM_NAME_MAX);
});

test('uniqueProgramName adds a number when the name is taken and stays under 60 characters', () => {
  const existing = ['Program 1', 'My auto', 'my auto (2)'];
  assert.equal(uniqueProgramName('My auto', existing), 'My auto (3)');
  assert.equal(uniqueProgramName('Fresh name', existing), 'Fresh name');
  assert.equal(uniqueProgramName('  MY AUTO ', existing), 'MY AUTO (3)');
  const long = 'b'.repeat(PROGRAM_NAME_MAX);
  const result = uniqueProgramName(long, [long]);
  assert.ok(result.length <= PROGRAM_NAME_MAX, `unique name length is ${result.length}`);
  assert.match(result, / \(2\)$/);
});

test('importedCodeProblem accepts code up to the limit and rejects empty or too-long code', () => {
  assert.match(importedCodeProblem('') ?? '', /Paste or load some code first/);
  assert.match(importedCodeProblem('  \n\t ') ?? '', /Paste or load some code first/);
  assert.equal(importedCodeProblem('from vex import *\n'), null);
  assert.equal(importedCodeProblem('a'.repeat(PROGRAM_MAX_CHARS)), null);
  assert.match(importedCodeProblem('a'.repeat(PROGRAM_MAX_CHARS + 1)) ?? '', /30,000/);
});

test('describeImportCheck gives short text for each check state', () => {
  assert.match(describeImportCheck(null, ''), /Paste code or load a \.py file/);
  assert.match(describeImportCheck(null, 'a'.repeat(PROGRAM_MAX_CHARS + 1)), /30,000/);
  assert.equal(
    describeImportCheck({ applicable: false, warnings: [] }, 'print("hi")'),
    'Code check: add VEXcode Python (from vex import *) to check ports and devices.',
  );
  assert.equal(describeImportCheck({ applicable: true, warnings: [] }, 'from vex import *'), 'Code check: no problems found.');
  assert.equal(
    describeImportCheck({ applicable: true, warnings: [{ line: 2 }] }, 'from vex import *'),
    'Code check: 1 problem in this code. You can still save it.',
  );
  assert.equal(
    describeImportCheck({ applicable: true, warnings: [{ line: 2 }, { line: 3 }, { line: 4 }] }, 'from vex import *'),
    'Code check: 3 problems in this code. You can still save it.',
  );
});

test('readProgramFile loads valid files and reports bad files without throwing', async () => {
  const file = (name: string, text: string, size = text.length, fail = false) => ({
    name,
    size,
    text: async () => {
      if (fail) throw new Error('read failed');
      return text;
    },
  });

  const ok = await readProgramFile(file('skills_auto.py', '\uFEFFfrom vex import *\r\n\r\nbrain = Brain()\r\n\r\n'));
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.name, 'skills auto');
    assert.equal(ok.code, 'from vex import *\n\nbrain = Brain()');
  }

  const empty = await readProgramFile(file('empty.py', '\n  \n'));
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.match(empty.error, /no code/i);

  const tooLarge = await readProgramFile(file('big.py', 'x', PROGRAM_FILE_MAX_BYTES + 1));
  assert.equal(tooLarge.ok, false);
  if (!tooLarge.ok) assert.match(tooLarge.error, /too large/i);

  const failed = await readProgramFile(file('bad.py', 'x', 10, true));
  assert.equal(failed.ok, false);
  if (!failed.ok) assert.match(failed.error, /could not read/i);
});
