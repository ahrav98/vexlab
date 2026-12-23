import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanCitations, extractJson, handleChat, mergeScanParts, parseScanBox, readAiEnv } from '../server/ai.ts';

test('readAiEnv reads keys from the first source that has a value', () => {
  const env = readAiEnv(
    { GEMINI_API_KEY: '  env-key  ' },
    { GEMINI_API_KEY: 'file-key', GROQ_API_KEY: 'groq-file', EXA_API_KEY: 'exa-file' },
  );
  assert.equal(env.gemini, 'env-key');
  assert.equal(env.groq, 'groq-file');
  assert.equal(env.exa, 'exa-file');
  assert.equal(env.openrouter, undefined);
});

test('an empty env value does not hide a real key in the file', () => {
  const env = readAiEnv(
    { GEMINI_API_KEY: '', GROQ_API_KEY: '   ', OPENROUTER_API_KEY: undefined },
    { GEMINI_API_KEY: 'file-gemini', GROQ_API_KEY: 'file-groq', OPENROUTER_API_KEY: 'file-openrouter' },
  );
  assert.equal(env.gemini, 'file-gemini');
  assert.equal(env.groq, 'file-groq');
  assert.equal(env.openrouter, 'file-openrouter');
});

test('readAiEnv supports GOOGLE_API_KEY as a Gemini alias', () => {
  assert.equal(readAiEnv({ GOOGLE_API_KEY: ' alias-key ' }).gemini, 'alias-key');
  assert.equal(readAiEnv({ GEMINI_API_KEY: 'primary', GOOGLE_API_KEY: 'alias' }).gemini, 'primary');
  // GEMINI_API_KEY is checked before the alias across all sources.
  assert.equal(readAiEnv({ GOOGLE_API_KEY: 'alias-env' }, { GEMINI_API_KEY: 'real-file' }).gemini, 'real-file');
  assert.equal(readAiEnv({ GEMINI_API_KEY: '  ' }, { GOOGLE_API_KEY: 'alias-file' }).gemini, 'alias-file');
});

test('readAiEnv maps model overrides and ignores missing values', () => {
  const env = readAiEnv(
    {
      GEMINI_MODEL: ' gemini-custom ',
      GROQ_MODEL: 'groq-text',
      GROQ_VISION_MODEL: 'groq-vision',
      OPENROUTER_MODEL: 'openrouter-model',
    },
    {},
  );
  assert.equal(env.geminiModel, 'gemini-custom');
  assert.equal(env.groqModel, 'groq-text');
  assert.equal(env.groqVisionModel, 'groq-vision');
  assert.equal(env.openrouterModel, 'openrouter-model');
  assert.equal(env.gemini, undefined);
  assert.equal(env.groq, undefined);
  assert.equal(env.openrouter, undefined);
  assert.equal(env.exa, undefined);

  const empty = readAiEnv();
  for (const value of Object.values(empty)) assert.equal(value, undefined);
});

test('readAiEnv does not treat whitespace-only values as keys', () => {
  const env = readAiEnv({ GROQ_API_KEY: '   ', EXA_API_KEY: '\t\n' }, { GROQ_API_KEY: 'real' });
  assert.equal(env.groq, 'real');
  assert.equal(env.exa, undefined);
});

test('cleanCitations turns search-tool markers into [n] and keeps spaces', () => {
  assert.equal(cleanCitations('One 【1†L1-L7】 and two 【2】.'), 'One [1] and two [2].');
  assert.equal(cleanCitations('See [2†L3-L4] and [ 3 † source].'), 'See [2] and [3].');
  assert.equal(
    cleanCitations('A 【10†L1-L2】【11†L3】 and [12†notes].'),
    'A [10][11] and [12].',
  );
  assert.equal(cleanCitations('No cites here.'), 'No cites here.');
  assert.equal(cleanCitations('Remove 【note】 mark.'), 'Remove  mark.');
  assert.ok(!cleanCitations('A 【1†L1】 B 【note】 C [2†L2]').includes('【'));
  assert.ok(!cleanCitations('A 【1†L1】 B 【note】 C [2†L2]').includes('†'));
});

test('cleanCitations keeps code indentation and line breaks', () => {
  const code = 'Example:\n\n    if x:\n        y = 1 【1†L2】\n        z = 2  # keep spaces\n';
  const cleaned = cleanCitations(code);
  assert.equal(cleaned, 'Example:\n\n    if x:\n        y = 1 [1]\n        z = 2  # keep spaces\n');
});

test('parseScanBox accepts valid boxes and numeric strings', () => {
  assert.deepEqual(parseScanBox([120, 240, 300, 260]), [120, 240, 300, 260]);
  assert.deepEqual(parseScanBox(['100', '200', '300', '200']), [100, 200, 300, 200]);
  assert.deepEqual(parseScanBox([10.6, 20.2, 30.4, 40.9]), [11, 20, 40, 41]);
});

test('parseScanBox clamps values inside the image and keeps a minimum size', () => {
  assert.deepEqual(parseScanBox([-50, -20, 5000, 5000]), [0, 0, 1000, 1000]);
  assert.deepEqual(parseScanBox([5000, 5000, 400, 400]), [960, 960, 40, 40]);
  assert.deepEqual(parseScanBox([100, 100, 5, 5]), [100, 100, 40, 40]);
  assert.deepEqual(parseScanBox([900, 900, 500, 500]), [900, 900, 100, 100]);

  const cases: unknown[] = [
    [120, 240, 300, 260],
    [-100, 0, 1200, 50],
    [990, 10, 200, 200],
    [0, 0, 0, 0],
    [50, 50, 99999, 99999],
    [960, 960, 40, 40],
    [333.3, 444.4, 55.5, 66.6],
  ];
  for (const value of cases) {
    const box = parseScanBox(value);
    assert.ok(box, `expected a box for ${JSON.stringify(value)}`);
    const [x, y, w, h] = box!;
    assert.ok(x >= 0 && y >= 0 && w >= 40 && h >= 40);
    assert.ok(x + w <= 1000 && y + h <= 1000);
    assert.ok(box!.every((n) => Number.isInteger(n)));
  }
});

test('parseScanBox rejects junk', () => {
  for (const value of [
    undefined,
    null,
    5,
    'box',
    {},
    [],
    [1, 2, 3],
    [1, 'abc', 3, 4],
    [1, 2, 3, NaN],
    [1, 2, 3, Infinity],
    [null, null, null, null],
    ['', '', '', ''],
    ['120', '  ', '300', '200'],
    [true, false, 300, 200],
  ]) {
    assert.equal(parseScanBox(value), undefined, `expected undefined for ${String(value)}`);
  }
});

test('extractJson reads fenced JSON and ignores braces in trailing prose', () => {
  assert.deepEqual(extractJson('```json\n{"parts":[]}\n```'), { parts: [] });
  assert.deepEqual(extractJson('Result: {"parts":[{"partId":"gear"}]} (note: } is a brace)'), {
    parts: [{ partId: 'gear' }],
  });
  assert.deepEqual(extractJson('{"parts":[{"name":"a } b"}]} trailing {'), { parts: [{ name: 'a } b' }] });
  assert.deepEqual(extractJson('Use this shape {x}: {"parts":[]}'), { parts: [] });
  assert.deepEqual(extractJson('Bad {oops} then {"parts":[{"partId":"gear"}]} end'), {
    parts: [{ partId: 'gear' }],
  });
  assert.equal(extractJson('no json here'), null);
  assert.equal(extractJson('{"parts": [ broken ]'), null);
});

test('mergeScanParts keeps the best confidence and caps the count', () => {
  const allowed = new Set(['gear', 'wheel']);
  const parts = mergeScanParts(
    [
      { partId: 'gear', count: 2, confidence: 'low', box: [100, 100, 100, 100] },
      { partId: 'gear', count: 3, confidence: 'high', box: [200, 200, 100, 100] },
      { partId: 'gear', count: 9, confidence: 'medium' },
      { partId: 'wheel', count: 1 },
      { partId: 'not-in-catalog', count: 1, confidence: 'high' },
    ],
    allowed,
  );
  assert.equal(parts.length, 2);
  const gear = parts.find((p) => p.partId === 'gear')!;
  assert.equal(gear.count, 8);
  assert.equal(gear.confidence, 'high');
  assert.deepEqual(gear.region, [100, 100, 100, 100]);
  assert.equal(parts.find((p) => p.partId === 'wheel')!.confidence, 'medium');
});

test('handleChat needs at least one non-empty user message', async () => {
  const assistantOnly = (await handleChat({}, {
    mode: 'code',
    messages: [{ role: 'assistant', content: 'Hello' }],
  })) as { ok: boolean; code?: string; error?: string };
  assert.equal(assistantOnly.ok, false);
  assert.equal(assistantOnly.code, 'bad_request');
  assert.equal(assistantOnly.error, 'Type a message first.');

  const blankUser = (await handleChat({}, {
    mode: 'code',
    messages: [{ role: 'user', content: '   ' }],
  })) as { ok: boolean; code?: string };
  assert.equal(blankUser.ok, false);
  assert.equal(blankUser.code, 'bad_request');
});
