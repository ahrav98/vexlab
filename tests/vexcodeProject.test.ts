import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VEXCODE_APP_NAMES,
  VEXCODE_EXTENSIONS,
  VEXCODE_FILE_FORMAT,
  buildVexcodeProject,
  vexcodeProjectFilename,
} from '../src/vexcodeProject.ts';

const CODE = 'from vex import *\n\nbrain = Brain()\nprint("hello")\n';

function readProject(text: string): Record<string, any> {
  return JSON.parse(text) as Record<string, any>;
}

test('V5 project file has the fields of a real VEXcode V5 .v5python file', () => {
  const text = buildVexcodeProject(CODE, 'v5');
  // Real VEXcode project files are one line of JSON.
  assert.equal(text.includes('\n'), false);
  const data = readProject(text);
  assert.equal(data.mode, 'Text');
  assert.equal(data.hardwareTarget, 'brain');
  assert.equal(data.textContent, CODE);
  assert.equal(data.textLanguage, 'python');
  assert.deepEqual(data.robotConfig, []);
  assert.equal(data.slot, 0);
  assert.equal(data.platform, 'V5');
  assert.equal(data.targetBrainGen, 'First');
  assert.equal(data.fileFormat, VEXCODE_FILE_FORMAT);
  assert.equal(typeof data.sdkVersion, 'string');
  assert.equal(typeof data.appVersion, 'string');
  assert.equal(data.v5SoundsEnabled, false);
  assert.deepEqual(data.v5Sounds, []);
  assert.deepEqual(data.aiVisionSettings, {
    colors: [],
    codes: [],
    tags: true,
    AIObjects: true,
    AIObjectModel: [],
    aiModelDropDownValue: null,
  });
  // Key set and order of a saved VEXcode V5 project file with no configured devices.
  assert.deepEqual(Object.keys(data), [
    'mode',
    'hardwareTarget',
    'textContent',
    'textLanguage',
    'robotConfig',
    'slot',
    'platform',
    'sdkVersion',
    'appVersion',
    'fileFormat',
    'targetBrainGen',
    'v5Sounds',
    'v5SoundsEnabled',
    'aiVisionSettings',
  ]);
});

test('IQ project file has the fields of a real VEXcode IQ .iqpython file', () => {
  const text = buildVexcodeProject(CODE, 'iq');
  assert.equal(text.includes('\n'), false);
  const data = readProject(text);
  assert.equal(data.mode, 'Text');
  assert.equal(data.hardwareTarget, 'brain');
  assert.equal(data.textContent, CODE);
  assert.equal(data.textLanguage, 'python');
  assert.deepEqual(data.robotConfig, []);
  assert.equal(data.slot, 0);
  assert.equal(data.platform, 'IQ');
  // VEXcode IQ Python needs the IQ (2nd gen) Brain.
  assert.equal(data.targetBrainGen, 'Second');
  assert.equal(data.fileFormat, VEXCODE_FILE_FORMAT);
  assert.equal(typeof data.sdkVersion, 'string');
  assert.equal(typeof data.appVersion, 'string');
  assert.equal(data.v5SoundsEnabled, false);
  assert.equal('v5Sounds' in data, false);
  assert.equal('aiVisionSettings' in data, false);
  assert.deepEqual(Object.keys(data), [
    'mode',
    'hardwareTarget',
    'textContent',
    'textLanguage',
    'robotConfig',
    'slot',
    'platform',
    'sdkVersion',
    'appVersion',
    'fileFormat',
    'targetBrainGen',
    'v5SoundsEnabled',
  ]);
});

test('project file keeps the code exactly and turns Windows line breaks into Unix line breaks', () => {
  const code = 'from vex import *\r\n\r\nbrain = Brain()\r\nprint("a \\"quote\\" and a \\\\ slash")\r\n';
  const data = readProject(buildVexcodeProject(code, 'v5'));
  assert.equal(data.textContent, 'from vex import *\n\nbrain = Brain()\nprint("a \\"quote\\" and a \\\\ slash")\n');
  // An empty program still makes a valid project file.
  assert.equal(readProject(buildVexcodeProject('', 'iq')).textContent, '');
});

test('project file names use the VEXcode extension for the platform', () => {
  assert.deepEqual(VEXCODE_EXTENSIONS, { v5: 'v5python', iq: 'iqpython' });
  assert.deepEqual(VEXCODE_APP_NAMES, { v5: 'VEXcode V5', iq: 'VEXcode IQ' });
  assert.equal(vexcodeProjectFilename('Line Follower', 'v5'), 'Line-Follower.v5python');
  assert.equal(vexcodeProjectFilename('Line Follower', 'iq'), 'Line-Follower.iqpython');
  assert.equal(vexcodeProjectFilename('  ', 'v5'), 'vex-program.v5python');
  assert.equal(vexcodeProjectFilename('my/auto: v2', 'iq'), 'my-auto-v2.iqpython');
  assert.equal(vexcodeProjectFilename('x'.repeat(90), 'v5').length, 60 + '.v5python'.length);
});
