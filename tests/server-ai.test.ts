import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  cleanCitations,
  cleanDesignCatalog,
  createAiHandler,
  extractCodeBlock,
  extractJson,
  handleChat,
  handleDesign,
  handleFix,
  handleScan,
  isUsableDesignLayout,
  SCAN_TIMEOUT_MESSAGE,
  mergeScanParts,
  parseScanBox,
  readAiEnv,
} from '../server/ai.ts';
import type { AiEnv } from '../server/ai.ts';

async function withFixRoute(env: AiEnv, run: (baseUrl: string) => Promise<void>): Promise<void> {
  const server = createServer(createAiHandler(() => env));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

function postJson(
  url: string,
  rawBody: string,
): Promise<{ status: number | undefined; headers: IncomingHttpHeaders; text: string; json: any }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      url,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(rawBody),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: any = null;
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.on('error', reject);
    req.end(rawBody);
  });
}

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

const scanBody = {
  image: `data:image/jpeg;base64,${'A'.repeat(120)}`,
  catalog: [{ id: 'gear', name: 'Gear', kit: 'V5', note: 'Changes speed and force.' }],
};

test('handleScan returns parts from a vision provider and merges them', async () => {
  const realFetch = globalThis.fetch;
  const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    if (url.endsWith('/models')) return reply({ data: [{ id: 'meta-llama/llama-4-scout-17b-16e-instruct' }] });
    if (url.includes('/chat/completions')) {
      return reply({
        choices: [
          {
            message: {
              content: JSON.stringify({
                parts: [
                  { partId: 'gear', count: 2, confidence: 'high', box: [100, 100, 100, 100] },
                  { partId: 'not-a-part', count: 1 },
                ],
              }),
            },
          },
        ],
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as unknown as typeof fetch;
  try {
    const res = (await handleScan({ groq: 'test-key' }, scanBody, 2000)) as {
      ok: boolean;
      parts?: { partId: string; count: number; region?: number[] }[];
      provider?: string;
    };
    assert.equal(res.ok, true);
    assert.equal(res.parts?.length, 1);
    assert.equal(res.parts?.[0].partId, 'gear');
    assert.equal(res.parts?.[0].count, 2);
    assert.deepEqual(res.parts?.[0].region, [100, 100, 100, 100]);
    assert.match(res.provider || '', /groq/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('handleScan stops waiting for a stuck vision provider at its deadline', async () => {
  const realFetch = globalThis.fetch;
  const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const calls: string[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('/models')) return reply({ data: [{ id: 'meta-llama/llama-4-scout-17b-16e-instruct' }] });
    if (url.includes('/chat/completions')) {
      // A provider that never answers. The hanging fetch stops later when its own signal aborts.
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as unknown as typeof fetch;
  try {
    const started = Date.now();
    const res = (await handleScan({ groq: 'test-key' }, scanBody, 40)) as { ok: boolean; code?: string; error?: string };
    assert.equal(res.ok, false);
    assert.equal(res.code, 'provider_error');
    assert.equal(res.error, SCAN_TIMEOUT_MESSAGE);
    assert.ok(Date.now() - started < 1000, 'the scan gives up at its deadline, not at the provider timeout');
    assert.ok(calls.some((url) => url.includes('/chat/completions')));
  } finally {
    globalThis.fetch = realFetch;
  }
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

test('extractCodeBlock returns the Python code from an AI reply', () => {
  assert.equal(
    extractCodeBlock('Here is the fix:\n```python\nfrom vex import *\nbrain = Brain()\n```\nDone.'),
    'from vex import *\nbrain = Brain()',
  );
  assert.equal(
    extractCodeBlock('```js\nlet a = 1;\n```\n```py\nx = 2\n```'),
    'x = 2',
  );
  assert.equal(
    extractCodeBlock('```python\nI cannot fix this program.\n```\n```python\nfrom vex import *\nbrain = Brain()\n```'),
    'from vex import *\nbrain = Brain()',
  );
  assert.equal(extractCodeBlock('```\nfrom vex import *\nbrain = Brain()\n```'), 'from vex import *\nbrain = Brain()');
  assert.equal(extractCodeBlock('from vex import *\nbrain = Brain()'), 'from vex import *\nbrain = Brain()');
  assert.equal(extractCodeBlock('```python\n\n```'), null);
  assert.equal(extractCodeBlock('```javascript\nlet x = 1;\n```'), null);
  assert.equal(extractCodeBlock('```python\nI cannot fix this program.\n```'), null);
  assert.equal(extractCodeBlock('```python\n# I cannot fix this program.\n```'), null);
  assert.equal(extractCodeBlock('I could not fix this program.'), null);
  assert.equal(extractCodeBlock(''), null);
});

test('handleFix validates the code and warning list before it needs a provider', async () => {
  const noCode = (await handleFix({}, { code: '   ', warnings: [{ line: 1, message: 'x' }] })) as { ok: boolean; code?: string; error?: string };
  assert.equal(noCode.ok, false);
  assert.equal(noCode.code, 'bad_request');
  assert.equal(noCode.error, 'There is no code to fix.');

  const noProblems = (await handleFix({}, { code: 'from vex import *', warnings: [] })) as { ok: boolean; code?: string; error?: string };
  assert.equal(noProblems.ok, false);
  assert.equal(noProblems.code, 'bad_request');
  assert.equal(noProblems.error, 'The code has no problems to fix.');

  const blankMessages = (await handleFix({}, { code: 'from vex import *', warnings: [{ line: 1, message: '  ' }] })) as { ok: boolean; code?: string };
  assert.equal(blankMessages.ok, false);
  assert.equal(blankMessages.code, 'bad_request');

  const noProvider = (await handleFix({}, {
    code: 'from vex import *\nbrain = Brain()',
    warnings: [{ line: 3, level: 'error', message: 'Port 1 has no part.' }],
  })) as { ok: boolean; code?: string; error?: string };
  assert.equal(noProvider.ok, false);
  assert.equal(noProvider.code, 'no_provider');
  assert.match(noProvider.error || '', /AI fix needs an AI key/);
});

test('handleFix returns the fixed code block from the AI provider', async () => {
  const requests: { url: string; body: any }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body || '{}'));
    requests.push({ url, body });
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: 'Here is the fixed program:\n```python\nfrom vex import *\nbrain = Brain()\nwait(10, MSEC)\n```\n',
            },
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;
  try {
    const code = 'from vex import *\nbrain = Brain()\nwait(10)';
    const robotText = 'Target platform: VEXcode V5 Python\nPort 2: Motor';
    const res = (await handleFix(
      { groq: 'test-groq', groqModel: 'groq-fix-test' },
      {
        code,
        robotText,
        warnings: [{ line: 3, level: 'error', message: 'Port 1 has no part.' }],
      },
    )) as { ok: boolean; fixed?: string; provider?: string; model?: string };

    assert.equal(res.ok, true);
    assert.equal(res.fixed, 'from vex import *\nbrain = Brain()\nwait(10, MSEC)');
    assert.equal(res.provider, 'groq');
    assert.equal(res.model, 'groq-fix-test');
    assert.equal(requests.length, 1);
    assert.match(requests[0].url, /api\.groq\.com\/openai\/v1\/chat\/completions/);
    assert.equal(requests[0].body.model, 'groq-fix-test');
    assert.equal(requests[0].body.temperature, 0.1);
    const [system, user] = requests[0].body.messages;
    assert.equal(requests[0].body.messages.length, 2);
    assert.equal(system.role, 'system');
    assert.match(system.content, /VEX Lab Code Fixer/);
    assert.equal(user.role, 'user');
    assert.match(user.content, /Target platform: VEXcode V5 Python/);
    assert.ok(user.content.includes('- Line 3 (error): Port 1 has no part.'));
    assert.ok(user.content.includes('CURRENT CODE:\n```python\n' + code + '\n```'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('handleFix returns provider_error for malformed AI replies', async () => {
  const originalFetch = globalThis.fetch;
  let reply = '';
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(
      JSON.stringify({ choices: [{ message: { content: reply } }] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;
  const env = { groq: 'test-groq', groqModel: 'groq-fix-test' };
  const body = {
    code: 'from vex import *\nbrain = Brain()',
    warnings: [{ line: 2, level: 'error', message: 'Brain is not connected.' }],
  };
  try {
    const cases = [
      {
        label: 'prose without a code block',
        reply: 'I could not fix this program.',
        error: /did not contain a complete Python code block/,
      },
      {
        label: 'unclosed Python code fence',
        reply: '```python\nfrom vex import *\nbrain = Brain()',
        error: /did not contain a complete Python code block/,
      },
      {
        label: 'closed JavaScript fence',
        reply: '```javascript\nlet x = 1;\n```',
        error: /did not contain a complete Python code block/,
      },
      {
        label: 'refusal inside a Python fence',
        reply: '```python\nI cannot fix this program.\n```',
        error: /did not contain a complete Python code block/,
      },
      {
        label: 'comment-only Python fence',
        reply: '```python\n# I cannot fix this program.\n```',
        error: /did not contain a complete Python code block/,
      },
      {
        label: 'empty answer',
        reply: '   ',
        error: /Groq gave an empty answer/,
      },
    ];
    for (const item of cases) {
      reply = item.reply;
      const res = (await handleFix(env, body)) as { ok: boolean; code?: string; error?: string; fixed?: string };
      assert.equal(res.ok, false, item.label);
      assert.equal(res.code, 'provider_error', item.label);
      assert.match(res.error || '', item.error, item.label);
      assert.equal(res.fixed, undefined, item.label);
    }
    assert.equal(calls, cases.length);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('/fix route returns the fixed code from the AI provider', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: '```python\nfrom vex import *\nbrain = Brain()\n```' } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as typeof fetch;
  try {
    await withFixRoute({ groq: 'test-groq', groqModel: 'groq-fix-test' }, async (baseUrl) => {
      const res = await postJson(
        baseUrl + '/fix',
        JSON.stringify({
          code: 'from vex import *\nbrain = Brain()',
          warnings: [{ line: 2, level: 'error', message: 'Brain is not connected.' }],
          robotText: 'Target platform: VEXcode V5 Python',
        }),
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
      assert.equal(res.headers['cache-control'], 'no-store');
      assert.deepEqual(res.json, {
        ok: true,
        fixed: 'from vex import *\nbrain = Brain()',
        provider: 'groq',
        model: 'groq-fix-test',
      });
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('/fix route returns provider_error when the AI reply is malformed', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: '```python\nI cannot fix this program.\n```' } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as typeof fetch;
  try {
    await withFixRoute({ groq: 'test-groq', groqModel: 'groq-fix-test' }, async (baseUrl) => {
      const res = await postJson(
        baseUrl + '/fix',
        JSON.stringify({
          code: 'from vex import *\nbrain = Brain()',
          warnings: [{ line: 2, level: 'error', message: 'Brain is not connected.' }],
        }),
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
      assert.deepEqual(res.json, {
        ok: false,
        code: 'provider_error',
        error: 'The AI reply did not contain a complete Python code block. Try again.',
      });
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('cleanDesignCatalog keeps only safe catalog entries', () => {
  const catalog = cleanDesignCatalog([
    { id: 'v5-brain', name: 'V5 Robot Brain', kit: 'V5', w: 4, h: 3, port: false, category: 'control' },
    { id: 'v5-motor', name: 'Motor', kit: 'V5', w: 99, h: -2, port: true, category: 'motor' },
    { id: 'Bad Id', name: 'Nope', kit: 'V5', w: 1, h: 1, port: true, category: 'sensor' },
    'junk',
    { id: 'v5-brain', name: 'Repeat', kit: 'V5', w: 4, h: 3, port: false, category: 'control' },
  ]);
  assert.equal(catalog.length, 2);
  assert.deepEqual(catalog[1], {
    id: 'v5-motor',
    name: 'Motor',
    kit: 'V5',
    w: 8,
    h: 1,
    port: true,
    category: 'motor',
  });
  assert.deepEqual(cleanDesignCatalog('bad'), []);
});

test('handleDesign validates the description and catalog before it needs a provider', async () => {
  const catalog = [{ id: 'v5-brain', name: 'V5 Robot Brain', kit: 'V5', w: 4, h: 3, port: false, category: 'control' }];
  const noDesc = (await handleDesign({}, { description: '   ', catalog })) as { ok: boolean; code?: string; error?: string };
  assert.equal(noDesc.ok, false);
  assert.equal(noDesc.code, 'bad_request');
  assert.match(noDesc.error || '', /Describe the robot first/);

  const noCatalog = (await handleDesign({}, { description: 'A V5 robot with two motors' })) as {
    ok: boolean;
    code?: string;
    error?: string;
  };
  assert.equal(noCatalog.ok, false);
  assert.equal(noCatalog.code, 'bad_request');
  assert.match(noCatalog.error || '', /No part catalog/);

  const noProvider = (await handleDesign({}, { description: 'A V5 robot with two motors', catalog })) as {
    ok: boolean;
    code?: string;
    error?: string;
  };
  assert.equal(noProvider.ok, false);
  assert.equal(noProvider.code, 'no_provider');
  assert.match(noProvider.error || '', /Design partner needs an AI key/);
});

test('isUsableDesignLayout requires at least one part from the catalog', () => {
  const allowed = new Set(['v5-brain', 'v5-motor']);
  assert.equal(isUsableDesignLayout({ parts: [{ partId: 'v5-brain' }] }, allowed), true);
  assert.equal(isUsableDesignLayout({ parts: [null, { partId: 42 }, { partId: ' v5-motor ' }] }, allowed), true);
  assert.equal(isUsableDesignLayout({ parts: [{ partId: 'invented-part' }] }, allowed), false);
  assert.equal(isUsableDesignLayout({ parts: [] }, allowed), false);
  assert.equal(isUsableDesignLayout({ title: 'No parts' }, allowed), false);
  assert.equal(isUsableDesignLayout(null, allowed), false);
});

test('handleDesign tries the next provider when a layout has no real parts', async () => {
  const catalog = [
    { id: 'v5-brain', name: 'V5 Robot Brain', kit: 'V5', w: 4, h: 3, port: false, category: 'control' },
    { id: 'v5-motor', name: 'V5 Smart Motor', kit: 'V5', w: 2, h: 2, port: true, category: 'motor' },
  ];
  const calls: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('generativelanguage.googleapis.com')) {
      const layout = {
        title: 'Bad layout',
        summary: 'Uses a part that does not exist.',
        platform: 'v5',
        parts: [{ partId: 'invented-part', x: 0, y: 0, rotation: 0, port: '', role: '', label: 'Ghost' }],
      };
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(layout) }] } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (url.includes('api.groq.com')) {
      const layout = {
        title: 'Good layout',
        summary: 'Uses the real catalog.',
        platform: 'v5',
        parts: [
          { partId: 'v5-brain', x: 1, y: 0, rotation: 0, port: '', role: '', label: 'Brain' },
          { partId: 'v5-motor', x: 3, y: 4, rotation: 0, port: '1', role: 'left', label: 'Left drive' },
        ],
      };
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(layout) } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }) as typeof fetch;
  try {
    const res = (await handleDesign(
      { gemini: 'test-gemini', geminiModel: 'gemini-test', groq: 'test-groq', groqModel: 'groq-test' },
      { description: 'A V5 robot with two drive motors', catalog },
    )) as { ok: boolean; provider?: string; model?: string; layout?: { title?: string } };
    assert.equal(res.ok, true);
    assert.equal(res.provider, 'groq');
    assert.equal(res.model, 'groq-test');
    assert.equal(res.layout?.title, 'Good layout');
    assert.equal(calls.filter((u) => u.includes('generativelanguage.googleapis.com')).length, 1);
    assert.equal(calls.filter((u) => u.includes('api.groq.com')).length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
