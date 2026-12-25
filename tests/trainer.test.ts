import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleChat } from '../server/ai.ts';
import {
  parseTrainingExamples,
  selectTrainingExample,
  trainingBlock,
} from '../server/training.ts';
import { TRAINING_CASES, coachReplyProblem, missingCodeRequirement, runTrainer } from '../server/trainer.ts';
import type { TrainingCase } from '../server/trainer.ts';
import { checkCode } from '../src/codeCheck.ts';
import { localGenerateCode, robotContext, robotPlatform } from '../src/codegen.ts';
import { buildRobotFromTemplate, getTemplate } from '../src/templates.ts';

function tempDir(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'vex-trainer-'));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

interface MockCall {
  url: string;
  system: string;
  body: any;
}

/** Replace fetch with a fake AI provider. Groq/OpenRouter get OpenAI-shaped text; Gemini gets candidates. */
function mockAi(reply: (call: MockCall, index: number) => string | null): { calls: MockCall[]; restore: () => void } {
  const original = globalThis.fetch;
  const calls: MockCall[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body || '{}'));
    const system = body.messages?.[0]?.content || body.system_instruction?.parts?.[0]?.text || '';
    const call: MockCall = { url, system, body };
    calls.push(call);
    const text = reply(call, calls.length - 1);
    if (text === null) return new Response('mock provider error', { status: 500 });
    if (url.includes('generativelanguage.googleapis.com')) {
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

function driveCode(robot = buildRobotFromTemplate(getTemplate('v5-drive')!, 'V5 test drive')): string {
  const result = localGenerateCode(robot, 'Drive forward 2 tiles, then turn right 90 degrees and stop.');
  assert.deepEqual(checkCode(robot, result.code).warnings, []);
  return result.code;
}

test('training examples are cleaned, selected by mode/platform/keywords, and formatted for prompts', () => {
  const raw = {
    version: 1,
    examples: [
      {
        id: 'code-v5-drive',
        mode: 'code',
        platform: 'v5',
        templateId: 'v5-drive',
        request: 'Drive forward 2 tiles.',
        code: 'from vex import *\nbrain = Brain()',
        tags: ['Drive', 'turn', 'drive'],
        verifiedAt: 200,
        provider: ' groq ',
        model: ' m ',
      },
      {
        id: 'vex-v5-drive',
        mode: 'vex',
        platform: 'v5',
        templateId: 'v5-drive',
        request: 'Which gear cartridge?',
        reply: 'Use the green cartridge.',
        tags: ['gear'],
        verifiedAt: 100,
      },
      { id: 'code-v5-drive', mode: 'code', platform: 'v5', request: 'Duplicate id', code: 'x', tags: [] },
      { id: 'bad-mode', mode: 'blend', platform: 'v5', request: 'x', code: 'x' },
      { id: 'bad-platform', mode: 'code', platform: 'vex', request: 'x', code: 'x' },
      { id: 'missing-code', mode: 'code', platform: 'v5', request: 'x' },
      { id: 'missing-reply', mode: 'vex', platform: 'iq', request: 'x' },
      { id: 'Bad Id', mode: 'code', platform: 'v5', request: 'x', code: 'x' },
      'junk',
      null,
    ],
  };
  const examples = parseTrainingExamples(raw);
  assert.deepEqual(examples.map((e) => e.id), ['code-v5-drive', 'vex-v5-drive']);
  assert.deepEqual(examples[0].tags, ['drive', 'turn']);
  assert.equal(examples[0].provider, 'groq');
  assert.equal(examples[0].model, 'm');
  assert.equal(parseTrainingExamples(null).length, 0);
  assert.equal(parseTrainingExamples({ examples: 'no' }).length, 0);

  // Oversized code or replies are dropped, not cut in the middle; long requests and tag lists are clipped.
  const clipped = parseTrainingExamples([
    { id: 'too-long-code', mode: 'code', platform: 'v5', request: 'x', code: 'b'.repeat(6001), tags: [] },
    { id: 'too-long-reply', mode: 'vex', platform: 'v5', request: 'x', reply: 'r'.repeat(4001), tags: [] },
    {
      id: 'long',
      mode: 'code',
      platform: 'v5',
      request: 'a'.repeat(600),
      code: 'from vex import *\nbrain = Brain()',
      tags: Array.from({ length: 20 }, (_, i) => `tag${i}`),
    },
  ]);
  assert.deepEqual(clipped.map((e) => e.id), ['long']);
  assert.equal(clipped[0].request.length, 400);
  assert.equal(clipped[0].tags.length, 12);

  assert.equal(
    selectTrainingExample(examples, { mode: 'code', platform: 'v5', request: 'Please drive forward 3 tiles and turn.' })?.id,
    'code-v5-drive',
  );
  assert.equal(selectTrainingExample(examples, { mode: 'code', platform: 'iq', request: 'drive forward 3 tiles' }), null);
  assert.equal(selectTrainingExample(examples, { mode: 'code', platform: 'v5', request: 'paint the robot red' }), null);
  assert.equal(
    selectTrainingExample(examples, { mode: 'vex', platform: 'v5', request: 'Which gear cartridge is best?' })?.id,
    'vex-v5-drive',
  );

  const codePrompt = trainingBlock(examples, { mode: 'code', platform: 'v5', request: 'drive forward' });
  assert.match(codePrompt, /VERIFIED CODE EXAMPLE \(V5\)/);
  assert.match(codePrompt, /Request: Drive forward 2 tiles\./);
  assert.ok(codePrompt.includes('```python\nfrom vex import *\nbrain = Brain()\n```'));
  assert.match(codePrompt, /different robot/);
  const vexPrompt = trainingBlock(examples, { mode: 'vex', platform: 'v5', request: 'Which gear cartridge?' });
  assert.match(vexPrompt, /VERIFIED VEX COACH EXAMPLE \(V5\)/);
  assert.match(vexPrompt, /Use the green cartridge\./);
  assert.equal(trainingBlock(examples, { mode: 'vex', platform: 'iq', request: 'gear cartridge' }), '');
});

test('VEX Coach and Code Mode add a matching verified example to their system prompt', async () => {
  const { dir, cleanup } = tempDir();
  const file = join(dir, 'training.json');
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      examples: [
        {
          id: 'code-v5-drive',
          mode: 'code',
          platform: 'v5',
          templateId: 'v5-drive',
          request: 'Drive forward 2 tiles, then turn right 90 degrees.',
          code: 'from vex import *\nbrain = Brain()',
          tags: ['drive', 'forward', 'turn'],
          verifiedAt: 1000,
        },
        {
          id: 'code-iq-drive',
          mode: 'code',
          platform: 'iq',
          templateId: 'iq-arm',
          request: 'Drive forward 2 tiles, then turn right 90 degrees.',
          code: '# IQ program\nfrom vex import *\nbrain = Brain()',
          tags: ['drive', 'forward', 'turn'],
          verifiedAt: 2000,
        },
        {
          id: 'vex-v5-gear',
          mode: 'vex',
          platform: 'v5',
          templateId: 'v5-drive',
          request: 'Which gear cartridge should I use for a fast drive?',
          reply: 'Use the green 18:1 cartridge for more speed.',
          tags: ['gear', 'cartridge', 'drive'],
          verifiedAt: 1000,
        },
      ],
    }),
  );
  const old = process.env.VEXLAB_TRAINING_FILE;
  process.env.VEXLAB_TRAINING_FILE = file;
  const template = getTemplate('v5-drive')!;
  // A V5 robot whose name mentions "VEXcode IQ" must still use the V5 example.
  const v5Robot = buildRobotFromTemplate(template, 'VEXcode IQ demo');
  const robotText = robotContext(v5Robot);
  assert.match(robotText, /Target platform: VEXcode V5 Python/);
  try {
    let mock = mockAi(() => '```python\nfrom vex import *\nbrain = Brain()\n```');
    try {
      const res = (await handleChat(
        { groq: 'test', groqModel: 'mock-model' },
        {
          mode: 'code',
          messages: [{ role: 'user', content: 'drive forward 2 tiles then turn right' }],
          robotText,
        },
      )) as { ok: boolean };
      assert.equal(res.ok, true);
      assert.equal(mock.calls.length, 1);
      assert.match(mock.calls[0].system, /VERIFIED CODE EXAMPLE \(V5\)/);
      assert.doesNotMatch(mock.calls[0].system, /VERIFIED CODE EXAMPLE \(IQ\)/);
      assert.match(mock.calls[0].system, /Drive forward 2 tiles/);
      assert.doesNotMatch(mock.calls[0].system, /# IQ program/);
    } finally {
      mock.restore();
    }

    mock = mockAi(() => 'Use the green 18:1 cartridge...');
    try {
      const res = (await handleChat(
        { gemini: 'test', geminiModel: 'mock-model' },
        {
          mode: 'vex',
          messages: [{ role: 'user', content: 'Which gear cartridge is best for a fast drive?' }],
          robotText,
        },
      )) as { ok: boolean };
      assert.equal(res.ok, true);
      assert.match(mock.calls[0].system, /VERIFIED VEX COACH EXAMPLE \(V5\)/);
      assert.match(mock.calls[0].system, /green 18:1/);
    } finally {
      mock.restore();
    }

    mock = mockAi(() => '```python\nfrom vex import *\nbrain = Brain()\n```');
    try {
      await handleChat(
        { groq: 'test', groqModel: 'mock-model' },
        {
          mode: 'code',
          messages: [{ role: 'user', content: 'paint the robot purple' }],
          robotText,
        },
      );
      assert.doesNotMatch(mock.calls[0].system, /VERIFIED CODE EXAMPLE/);
    } finally {
      mock.restore();
    }
  } finally {
    if (old === undefined) delete process.env.VEXLAB_TRAINING_FILE;
    else process.env.VEXLAB_TRAINING_FILE = old;
    cleanup();
  }
});

test('the trainer saves verified Code Mode and VEX Coach examples', async () => {
  const { dir, cleanup } = tempDir();
  const outFile = join(dir, 'training.json');
  const bot = buildRobotFromTemplate(getTemplate('v5-drive')!, 'V5 test drive');
  const codeCase: TrainingCase = {
    id: 'code-test-drive',
    mode: 'code',
    platform: 'v5',
    templateId: 'v5-drive',
    request: 'Drive forward 2 tiles, then turn right 90 degrees and stop.',
    tags: ['drive', 'forward', 'turn'],
  };
  const vexCase: TrainingCase = {
    id: 'vex-test-gear',
    mode: 'vex',
    platform: 'v5',
    templateId: 'v5-drive',
    request: 'Which motor gear cartridge should I use for a fast drive?',
    tags: ['gear', 'cartridge', 'drive'],
  };
  const goodCode = driveCode(bot);
  const replies = {
    code: `Here is the program:\n\`\`\`python\n${goodCode}\`\`\`\nThis drives forward and turns right.`,
    vex: 'Use the green 18:1 cartridge for speed. In code, pass GearSetting.RATIO_18_1 when you create the motor.',
  };
  const mock = mockAi((call) => (call.url.includes('generativelanguage.googleapis.com') ? replies.vex : replies.code));
  try {
    const report = await runTrainer(
      { groq: 'test-groq', groqModel: 'groq-test', gemini: 'test-gemini', geminiModel: 'gemini-test' },
      { outFile, cases: [codeCase, vexCase], now: () => 1700000000000 },
    );
    assert.equal(report.total, 2);
    assert.equal(report.trained, 2);
    assert.equal(report.failed, 0);
    assert.equal(report.repaired, 0);
    assert.equal(report.saved, 2);
    assert.deepEqual(report.outcomes.map((o) => o.ok), [true, true]);
    assert.equal(mock.calls.length, 2);
    assert.match(mock.calls[0].url, /api\.groq\.com/);
    assert.match(mock.calls[1].url, /generativelanguage\.googleapis\.com/);

    const saved = JSON.parse(readFileSync(outFile, 'utf8'));
    assert.equal(saved.version, 1);
    assert.equal(saved.examples.length, 2);
    const codeExample = saved.examples.find((e: any) => e.id === 'code-test-drive');
    assert.equal(codeExample.code, goodCode.trim());
    assert.equal(codeExample.platform, 'v5');
    assert.equal(codeExample.templateId, 'v5-drive');
    assert.deepEqual(codeExample.tags, ['drive', 'forward', 'turn']);
    assert.equal(codeExample.verifiedAt, 1700000000000);
    const vexExample = saved.examples.find((e: any) => e.id === 'vex-test-gear');
    assert.match(vexExample.reply, /green 18:1/);
  } finally {
    mock.restore();
    cleanup();
  }
});

test('the trainer repairs code that fails the checker and saves the fixed program', async () => {
  const { dir, cleanup } = tempDir();
  const outFile = join(dir, 'training.json');
  const bot = buildRobotFromTemplate(getTemplate('v5-drive')!, 'V5 test drive');
  const goodCode = driveCode(bot);
  const badCode =
    'left_drive = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)\nright_drive = Motor(Ports.PORT2, GearSetting.RATIO_18_1, False)\n';
  const caseItem: TrainingCase = {
    id: 'code-test-repair',
    mode: 'code',
    platform: 'v5',
    templateId: 'v5-drive',
    request: 'Drive forward 2 tiles, then turn right 90 degrees and stop.',
    tags: ['drive', 'forward', 'turn'],
  };
  const mock = mockAi((call) => {
    if (call.system.includes('Code Fixer')) return `\`\`\`python\n${goodCode}\`\`\``;
    return `\`\`\`python\n${badCode}\`\`\`\nThis needs a fix.`;
  });
  try {
    const report = await runTrainer(
      { groq: 'test-groq', groqModel: 'groq-test' },
      { outFile, cases: [caseItem], now: () => 1234 },
    );
    assert.equal(report.trained, 1);
    assert.equal(report.failed, 0);
    assert.equal(report.repaired, 1);
    assert.equal(report.outcomes[0].ok, true);
    assert.equal(report.outcomes[0].repaired, true);
    assert.equal(mock.calls.length, 2);
    assert.match(mock.calls[1].system, /VEX Lab Code Fixer/);
    const saved = JSON.parse(readFileSync(outFile, 'utf8'));
    assert.equal(saved.examples[0].code, goodCode.trim());
    assert.match(String(saved.examples[0].provider), /groq \+ groq/);
  } finally {
    mock.restore();
    cleanup();
  }
});

test('the trainer keeps an older verified example when retraining fails', async () => {
  const { dir, cleanup } = tempDir();
  const outFile = join(dir, 'training.json');
  writeFileSync(
    outFile,
    JSON.stringify({
      version: 1,
      updatedAt: 'old',
      examples: [
        {
          id: 'code-v5-drive',
          mode: 'code',
          platform: 'v5',
          templateId: 'v5-drive',
          request: 'old request',
          code: 'from vex import *\nbrain = Brain()',
          tags: ['drive'],
          verifiedAt: 100,
        },
      ],
    }),
  );
  const existingCase = TRAINING_CASES.find((item) => item.id === 'code-v5-drive')!;
  const mock = mockAi(() => 'I cannot write code right now.');
  try {
    const report = await runTrainer(
      { groq: 'test-groq', groqModel: 'groq-test' },
      { outFile, cases: [existingCase], now: () => 500 },
    );
    assert.equal(report.trained, 0);
    assert.equal(report.failed, 1);
    assert.equal(report.outcomes[0].keptExisting, true);
    assert.equal(mock.calls.length, 2, 'Code Mode gets two tries to return a code block');
    const saved = JSON.parse(readFileSync(outFile, 'utf8'));
    assert.equal(saved.examples[0].request, 'old request');
    assert.equal(saved.examples[0].verifiedAt, 100);
  } finally {
    mock.restore();
    cleanup();
  }
});

test('the trainer rejects overlong VEX Coach answers', async () => {
  const { dir, cleanup } = tempDir();
  const outFile = join(dir, 'training.json');
  const caseItem: TrainingCase = {
    id: 'vex-test-long',
    mode: 'vex',
    platform: 'v5',
    templateId: 'v5-drive',
    request: 'Which motor gear cartridge should I use for a fast drive?',
    tags: ['gear', 'cartridge', 'drive'],
  };
  const mock = mockAi(() => 'word '.repeat(300));
  try {
    const report = await runTrainer(
      { gemini: 'test-gemini', geminiModel: 'gemini-test' },
      { outFile, cases: [caseItem], now: () => 1000 },
    );
    assert.equal(report.trained, 0);
    assert.equal(report.failed, 1);
    assert.match(report.outcomes[0].error || '', /too long/);
    assert.equal(mock.calls.length, 2);
    assert.equal(report.saved, 0);
  } finally {
    mock.restore();
    cleanup();
  }
});

test('the trainer rejects code that passes the checker but does not do the requested task', async () => {
  const { dir, cleanup } = tempDir();
  const outFile = join(dir, 'training.json');
  const caseItem = TRAINING_CASES.find((item) => item.id === 'code-v5-drive')!;
  const noOp = '```python\nfrom vex import *\nbrain = Brain()\n```';
  const mock = mockAi(() => noOp);
  try {
    const report = await runTrainer(
      { groq: 'test-groq', groqModel: 'groq-test' },
      { outFile, cases: [caseItem], now: () => 1000 },
    );
    assert.equal(report.trained, 0);
    assert.equal(report.failed, 1);
    assert.match(report.outcomes[0].error || '', /requested action/);
    assert.equal(mock.calls.length, 2);
    assert.equal(existsSync(outFile), false);
  } finally {
    mock.restore();
    cleanup();
  }
});

test('the trainer rejects a VEX Coach answer with a wrong cable fact', async () => {
  const { dir, cleanup } = tempDir();
  const outFile = join(dir, 'training.json');
  const caseItem = TRAINING_CASES.find((item) => item.id === 'vex-v5-bumper-wiring')!;
  const wrong =
    'Connect the 2-wire cable from the Bumper to 3-wire port A. Read it with pressing().\n```python\nfrom vex import *\nbrain = Brain()\nbumper = Bumper(brain.three_wire_port.a)\nprint(bumper.pressing())\n```';
  const mock = mockAi(() => wrong);
  try {
    const report = await runTrainer(
      { gemini: 'test-gemini', geminiModel: 'gemini-test' },
      { outFile, cases: [caseItem], now: () => 1000 },
    );
    assert.equal(report.trained, 0);
    assert.equal(report.failed, 1);
    assert.match(report.outcomes[0].error || '', /wrong fact/);
    assert.equal(mock.calls.length, 2);
  } finally {
    mock.restore();
    cleanup();
  }
});

test('a dry run reports the examples that would be saved without writing', async () => {
  const { dir, cleanup } = tempDir();
  const outFile = join(dir, 'training.json');
  const bot = buildRobotFromTemplate(getTemplate('v5-drive')!, 'V5 test drive');
  const goodCode = driveCode(bot);
  const caseItem: TrainingCase = {
    id: 'code-test-dry-run',
    mode: 'code',
    platform: 'v5',
    templateId: 'v5-drive',
    request: 'Drive forward 2 tiles, then turn right 90 degrees and stop.',
    tags: ['drive', 'forward', 'turn'],
  };
  const mock = mockAi(() => `\`\`\`python\n${goodCode}\`\`\``);
  try {
    const report = await runTrainer(
      { groq: 'test-groq', groqModel: 'groq-test' },
      { outFile, cases: [caseItem], dryRun: true, now: () => 1000 },
    );
    assert.equal(report.trained, 1);
    assert.equal(report.saved, 1, 'dry run reports the count that would be saved');
    assert.equal(existsSync(outFile), false);
  } finally {
    mock.restore();
    cleanup();
  }
});

test('saved training examples pass the checkers and match their template robots', () => {
  const file = fileURLToPath(new URL('../server/vex-training.json', import.meta.url));
  const examples = parseTrainingExamples(JSON.parse(readFileSync(file, 'utf8')));
  assert.ok(examples.length >= 10, `expected a full training set, got ${examples.length}`);
  assert.ok(examples.some((example) => example.mode === 'code'));
  assert.ok(examples.some((example) => example.mode === 'vex'));
  const seen = new Set<string>();
  for (const example of examples) {
    assert.ok(!seen.has(example.id), `duplicate id ${example.id}`);
    seen.add(example.id);
    const item = TRAINING_CASES.find((c) => c.id === example.id);
    assert.ok(item, `missing case for ${example.id}`);
    const template = getTemplate(item.templateId);
    assert.ok(template, `missing template ${item.templateId}`);
    const robot = buildRobotFromTemplate(template, template.name);
    assert.equal(robotPlatform(robot), example.platform, example.id);
    if (example.mode === 'code') {
      assert.ok(example.code);
      const checked = checkCode(robot, example.code);
      assert.equal(checked.applicable, true, `${example.id} is not VEXcode`);
      assert.deepEqual(checked.warnings, [], `${example.id} has checker warnings`);
      assert.equal(missingCodeRequirement(example.code, item), null, `${example.id} misses a requested action`);
    } else {
      assert.ok(example.reply);
      assert.equal(coachReplyProblem(robot, example.reply, item), null, `${example.id} failed coach validation`);
    }
  }
});
