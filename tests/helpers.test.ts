import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanChatList, cleanChatMsg, replaceCodeBlock, splitCodeBlocks } from '../src/clipboard.ts';

test('splitCodeBlocks keeps indentation and reads a language after a space', () => {
  const parts = splitCodeBlocks('Here is code:\n``` python\nprint(1)\n  x = 2\n```\nDone.');
  assert.equal(parts.length, 3);
  assert.equal(parts[0].type, 'text');
  if (parts[0].type === 'text') assert.equal(parts[0].text, 'Here is code:');
  assert.equal(parts[1].type, 'code');
  if (parts[1].type === 'code') {
    assert.equal(parts[1].lang, 'python');
    assert.equal(parts[1].code, 'print(1)\n  x = 2');
  }
  assert.equal(parts[2].type, 'text');
  if (parts[2].type === 'text') assert.equal(parts[2].text, 'Done.');
});

test('splitCodeBlocks handles CRLF line endings', () => {
  const parts = splitCodeBlocks('```python\r\nx = 1\r\n  y = 2\r\n```');
  assert.equal(parts.length, 1);
  assert.equal(parts[0].type, 'code');
  if (parts[0].type === 'code') {
    assert.equal(parts[0].lang, 'python');
    assert.equal(parts[0].code, 'x = 1\n  y = 2');
  }
});

test('splitCodeBlocks handles multiple code blocks and lowercases the language', () => {
  const parts = splitCodeBlocks('Intro\n```js\nlet a = 1;\n```\nMiddle\n```PY\nprint(2)\n```\nEnd');
  assert.equal(parts.length, 5);
  assert.equal(parts[0].type, 'text');
  assert.equal(parts[1].type, 'code');
  assert.equal(parts[3].type, 'code');
  assert.equal(parts[4].type, 'text');
  if (parts[1].type === 'code') {
    assert.equal(parts[1].lang, 'js');
    assert.equal(parts[1].code, 'let a = 1;');
  }
  if (parts[2].type === 'text') assert.equal(parts[2].text, 'Middle');
  if (parts[3].type === 'code') {
    assert.equal(parts[3].lang, 'py');
    assert.equal(parts[3].code, 'print(2)');
  }
  if (parts[4].type === 'text') assert.equal(parts[4].text, 'End');
});

test('splitCodeBlocks handles no language, extra spaces, and adjacent blocks', () => {
  const noLang = splitCodeBlocks('```\nplain\n```');
  assert.equal(noLang.length, 1);
  assert.equal(noLang[0].type, 'code');
  if (noLang[0].type === 'code') {
    assert.equal(noLang[0].lang, '');
    assert.equal(noLang[0].code, 'plain');
  }

  const spaced = splitCodeBlocks('```  js  \nlet x = 1\n```');
  assert.equal(spaced[0].type, 'code');
  if (spaced[0].type === 'code') assert.equal(spaced[0].lang, 'js');

  const adjacent = splitCodeBlocks('```\na\n```\n```\nb\n```');
  assert.equal(adjacent.length, 2);
  assert.ok(adjacent.every((p) => p.type === 'code'));
});

test('splitCodeBlocks returns plain text unchanged when there are no fences', () => {
  const parts = splitCodeBlocks('just some text\nwith two lines');
  assert.equal(parts.length, 1);
  assert.equal(parts[0].type, 'text');
  if (parts[0].type === 'text') assert.equal(parts[0].text, 'just some text\nwith two lines');
});

test('replaceCodeBlock replaces one block and keeps the text, language, and other blocks', () => {
  const content = 'Intro\n```python\nold = 1\n```\nMiddle\n```js\nlet a = 2;\n```\nEnd';
  const next = replaceCodeBlock(content, 0, 'new = 2\nprint(new)\n');
  assert.equal(next, 'Intro\n```python\nnew = 2\nprint(new)\n```\nMiddle\n```js\nlet a = 2;\n```\nEnd');
  const second = replaceCodeBlock(next, 1, 'let b = 3;');
  assert.equal(second, 'Intro\n```python\nnew = 2\nprint(new)\n```\nMiddle\n```js\nlet b = 3;\n```\nEnd');
});

test('replaceCodeBlock handles CRLF input and keeps the original when the index is missing', () => {
  const next = replaceCodeBlock('Hi\r\n```py\r\nx = 1\r\n```\r\nBye', 0, 'y = 2');
  assert.equal(next, 'Hi\n```py\ny = 2\n```\nBye');
  const same = 'no fences here';
  assert.equal(replaceCodeBlock(same, 0, 'x = 1'), same);
  const one = '```python\na = 1\n```';
  assert.equal(replaceCodeBlock(one, 3, 'b = 2'), one);
});

test('cleanChatMsg keeps valid fields and safe http sources only', () => {
  const msg = cleanChatMsg({
    id: 'm1',
    role: 'assistant',
    mode: 'search',
    content: 'Hi',
    ts: 123,
    provider: 'gemini',
    model: 'flash',
    local: true,
    error: true,
    sources: [
      { title: 'VEX', url: 'https://vex.com' },
      { title: 'Bad', url: 'javascript:alert(1)' },
      { title: 'Bad 2', url: 'data:text/html,hi' },
      { title: 5, url: 'https://x.com' },
      'junk',
    ],
  });
  assert.ok(msg);
  assert.deepEqual(msg, {
    id: 'm1',
    role: 'assistant',
    mode: 'search',
    content: 'Hi',
    ts: 123,
    provider: 'gemini',
    model: 'flash',
    local: true,
    error: true,
    sources: [{ title: 'VEX', url: 'https://vex.com' }],
  });

  const longTitle = cleanChatMsg({
    id: 'm2',
    role: 'assistant',
    mode: 'search',
    content: 'x',
    ts: 1,
    sources: [{ title: 'a'.repeat(300), url: 'https://example.com' }],
  });
  assert.ok(longTitle);
  assert.equal(longTitle!.sources?.[0].title.length, 200);
});

test('cleanChatMsg caps content, source count, and URL length', () => {
  const sources = Array.from({ length: 20 }, (_, i) => ({
    title: 'Source ' + i,
    url: 'https://example.com/' + 'u'.repeat(900),
  }));
  const msg = cleanChatMsg({
    id: 'm'.repeat(300),
    role: 'assistant',
    mode: 'search',
    content: 'x'.repeat(50000),
    ts: 1,
    provider: 'p'.repeat(100),
    model: 'm'.repeat(200),
    sources,
  });
  assert.ok(msg);
  assert.equal(msg!.id.length, 120);
  assert.equal(msg!.content.length, 20000);
  assert.equal(msg!.provider!.length, 40);
  assert.equal(msg!.model!.length, 80);
  assert.equal(msg!.sources!.length, 8);
  assert.equal(msg!.sources![0].url.length, 600);
});

test('cleanChatMsg drops invalid messages and invalid sources', () => {
  const invalid = [
    null,
    undefined,
    'text',
    42,
    [],
    {},
    { id: 'x', role: 'system', content: 'a' },
    { id: 'x', role: 'user', content: 5 },
    { id: '', role: 'user', content: 'a' },
    { id: 7, role: 'user', content: 'a' },
  ];
  for (const value of invalid) {
    assert.equal(cleanChatMsg(value), null);
  }
  const msg = cleanChatMsg({
    id: 'm1',
    role: 'assistant',
    mode: 'search',
    content: 'x',
    ts: 1,
    sources: [{ title: 'Bad', url: 'javascript:alert(1)' }],
  });
  assert.ok(msg);
  assert.equal('sources' in msg!, false);
});

test('cleanChatMsg fills defaults for bad mode, time, and provider', () => {
  const msg = cleanChatMsg({ id: 'm1', role: 'user', content: 'Hello', mode: 'unknown-mode', ts: 'soon', provider: 42, model: 7 });
  assert.ok(msg);
  assert.equal(msg!.mode, 'vex');
  assert.equal(typeof msg!.ts, 'number');
  assert.ok(Number.isFinite(msg!.ts));
  assert.equal('provider' in msg!, false);
  assert.equal('model' in msg!, false);

  const missingMode = cleanChatMsg({ id: 'm2', role: 'user', content: 'Hi' });
  assert.ok(missingMode);
  assert.equal(missingMode!.mode, 'vex');
  assert.ok(missingMode!.ts > 0);
});

test('cleanChatList keeps the last 80 valid messages in order', () => {
  const list = Array.from({ length: 100 }, (_, i) => ({
    id: `m${i + 1}`,
    role: i % 2 ? 'assistant' : 'user',
    mode: 'code',
    content: `msg ${i + 1}`,
    ts: i + 1,
  }));
  const clean = cleanChatList(list);
  assert.equal(clean.length, 80);
  assert.equal(clean[0].id, 'm21');
  assert.equal(clean[79].id, 'm100');
  assert.equal(clean[0].content, 'msg 21');

  const mixed = cleanChatList([
    null,
    { id: 'ok', role: 'user', content: 'Hi', ts: 1 },
    'junk',
    { id: 'no', role: 'bot', content: 'x' },
    { id: 'ok2', role: 'assistant', mode: 'vex', content: 'Hello', ts: 2 },
  ]);
  assert.deepEqual(mixed.map((m) => m.id), ['ok', 'ok2']);

  assert.deepEqual(cleanChatList('not a list'), []);
  assert.deepEqual(cleanChatList({}), []);
  assert.deepEqual(cleanChatList([]), []);
});
