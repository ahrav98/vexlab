import test from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAM_MAX_CHARS } from '../src/programEdit.ts';
import { buildVexcodeProject } from '../src/vexcodeProject.ts';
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

const programFile = (name: string, text: string, size = text.length, fail = false) => ({
  name,
  size,
  text: async () => {
    if (fail) throw new Error('read failed');
    return text;
  },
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
  assert.match(describeImportCheck(null, ''), /Paste code or load a \.py or VEXcode file/);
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

test('programNameFromFile drops VEXcode project extensions', () => {
  assert.equal(programNameFromFile('Square-Drive.v5python'), 'Square-Drive');
  assert.equal(programNameFromFile('C:\\Team\\Skills_Auto.v5python'), 'Skills Auto');
  assert.equal(programNameFromFile('IQ_Drive.iqpython'), 'IQ Drive');
  assert.equal(programNameFromFile('Blocks.v5blocks'), 'Blocks');
  assert.equal(programNameFromFile('Code.v5cpp'), 'Code');
  assert.equal(programNameFromFile('Legacy.v5code'), 'Legacy');
  assert.equal(programNameFromFile('Exp.iqblocks'), 'Exp');
});

test('readProgramFile loads valid files and reports bad files without throwing', async () => {
  const ok = await readProgramFile(programFile('skills_auto.py', '\uFEFFfrom vex import *\r\n\r\nbrain = Brain()\r\n\r\n'));
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.name, 'skills auto');
    assert.equal(ok.code, 'from vex import *\n\nbrain = Brain()');
    assert.equal(ok.projectPlatform, undefined);
  }

  const empty = await readProgramFile(programFile('empty.py', '\n  \n'));
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.match(empty.error, /no code/i);

  const tooLarge = await readProgramFile(programFile('big.py', 'x', PROGRAM_FILE_MAX_BYTES + 1));
  assert.equal(tooLarge.ok, false);
  if (!tooLarge.ok) assert.match(tooLarge.error, /too large/i);

  const failed = await readProgramFile(programFile('bad.py', 'x', 10, true));
  assert.equal(failed.ok, false);
  if (!failed.ok) assert.match(failed.error, /could not read/i);
});

test('a valid long VEXcode project with escaped non-ASCII text still fits under the file size cap', async () => {
  const code = `from vex import *\n# ${'\u00e9'.repeat(29900)}\n`;
  assert.ok(code.length <= PROGRAM_MAX_CHARS);
  // VEXcode can write non-ASCII characters as \uXXXX escapes, which makes the JSON wrapper much larger.
  const project = buildVexcodeProject(code, 'v5').replace(/é/g, '\\u00e9');
  assert.ok(project.length > 100_000);
  const res = await readProgramFile(programFile('long.v5python', project), { platform: 'v5' });
  assert.equal(res.ok, true);
  if (res.ok) assert.ok(res.code.length <= PROGRAM_MAX_CHARS);
});

test('readProgramFile reads VEXcode V5 and IQ Python project files', async () => {
  const code = 'from vex import *\n\nbrain = Brain()\nprint("hello")\n';
  const v5 = await readProgramFile(programFile('skills_auto.v5python', buildVexcodeProject(code, 'v5')), { platform: 'v5' });
  assert.equal(v5.ok, true);
  if (v5.ok) {
    assert.equal(v5.name, 'skills auto');
    assert.equal(v5.code, 'from vex import *\n\nbrain = Brain()\nprint("hello")');
    assert.equal(v5.projectPlatform, 'v5');
  }
  const iq = await readProgramFile(programFile('IQ Drive.iqpython', buildVexcodeProject(code, 'iq')), { platform: 'iq' });
  assert.equal(iq.ok, true);
  if (iq.ok) {
    assert.equal(iq.name, 'IQ Drive');
    assert.equal(iq.projectPlatform, 'iq');
  }
});

test('readProgramFile accepts older VEXcode projects and projects with another extension', async () => {
  const old = JSON.stringify({ mode: 'Text', textContent: 'from vex import *\r\n\r\nbrain = Brain()\r\n' });
  const res = await readProgramFile(programFile('Old_Project.v5python', old));
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.name, 'Old Project');
    assert.equal(res.code, 'from vex import *\n\nbrain = Brain()');
    // A .v5python file with no platform field still counts as a V5 project.
    assert.equal(res.projectPlatform, 'v5');
  }
  // A VEXcode project saved with a .txt name still loads its Python text.
  const renamed = await readProgramFile(programFile('Saved copy.txt', buildVexcodeProject('print("hi")', 'v5')));
  assert.equal(renamed.ok, true);
  if (renamed.ok) {
    assert.equal(renamed.name, 'Saved copy');
    assert.equal(renamed.code, 'print("hi")');
    assert.equal(renamed.projectPlatform, 'v5');
  }
});

test('readProgramFile refuses a VEXcode project for the other platform', async () => {
  const onIq = await readProgramFile(programFile('auto.v5python', buildVexcodeProject('from vex import *\n', 'v5')), { platform: 'iq' });
  assert.equal(onIq.ok, false);
  if (!onIq.ok) assert.match(onIq.error, /VEXcode V5 project.*Use a V5 robot/);
  const onV5 = await readProgramFile(programFile('auto.iqpython', buildVexcodeProject('from vex import *\n', 'iq')), { platform: 'v5' });
  assert.equal(onV5.ok, false);
  if (!onV5.ok) assert.match(onV5.error, /VEXcode IQ project.*Use an IQ robot/);
});

test('readProgramFile explains why Blocks, C++, and broken project files cannot load', async () => {
  const blocks = await readProgramFile(programFile('Drive.v5blocks', JSON.stringify({ mode: 'Blocks', cpp: 'int main(){}' })));
  assert.equal(blocks.ok, false);
  if (!blocks.ok) assert.match(blocks.error, /Blocks project.*Convert to Text Project/);
  const blocksText = await readProgramFile(programFile('Drive.txt', JSON.stringify({ mode: 'Blocks', cpp: 'int main(){}' })));
  assert.equal(blocksText.ok, false);
  if (!blocksText.ok) assert.match(blocksText.error, /Blocks project/);
  const cpp = await readProgramFile(programFile('Auto.v5cpp', '{}'));
  assert.equal(cpp.ok, false);
  if (!cpp.ok) assert.match(cpp.error, /VEXcode Python/);
  const cppText = await readProgramFile(
    programFile('Auto.txt', JSON.stringify({ mode: 'Text', textLanguage: 'cpp', textContent: 'int main(){}' })),
  );
  assert.equal(cppText.ok, false);
  if (!cppText.ok) assert.match(cppText.error, /VEXcode Python/);
  const broken = await readProgramFile(programFile('Broken.v5python', '{"mode":"Text","textContent":'));
  assert.equal(broken.ok, false);
  if (!broken.ok) assert.match(broken.error, /could not be read/);
  const wrongShape = await readProgramFile(programFile('Wrong.v5python', JSON.stringify({ mode: 'Text' })));
  assert.equal(wrongShape.ok, false);
  if (!wrongShape.ok) assert.match(wrongShape.error, /not a VEXcode Python text project/);
  const empty = await readProgramFile(programFile('Empty.v5python', buildVexcodeProject('  \n', 'v5')));
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.match(empty.error, /no code/i);
});
