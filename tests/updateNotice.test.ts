import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILD_ID_META, UPDATE_POLL_MS, checkForUpdate, currentBuildId, parseVersionReply } from '../src/updateNotice.ts';

function reply(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

test('parseVersionReply accepts only a clean build id string', () => {
  assert.equal(parseVersionReply({ buildId: 'abc123' }), 'abc123');
  assert.equal(parseVersionReply({ buildId: '  build-42  ' }), 'build-42');
  assert.equal(parseVersionReply({ buildId: 'x'.repeat(200) })?.length, 120);
  for (const bad of [null, undefined, 'abc', 42, [], {}, { buildId: '' }, { buildId: '   ' }, { buildId: 42 }, { buildId: null }]) {
    assert.equal(parseVersionReply(bad), null, `bad reply: ${JSON.stringify(bad)}`);
  }
});

test('currentBuildId returns an empty string when no build id is defined (Node)', () => {
  assert.equal(currentBuildId(), '');
  assert.equal(typeof UPDATE_POLL_MS, 'number');
  assert.ok(UPDATE_POLL_MS > 0);
});

test('currentBuildId reads the build id meta tag in the page', () => {
  const holder = globalThis as { document?: unknown };
  const previous = holder.document;
  try {
    holder.document = {
      querySelector: (selector: string) =>
        selector === `meta[name="${BUILD_ID_META}"]`
          ? { getAttribute: (name: string) => (name === 'content' ? '  meta-build  ' : null) }
          : null,
    };
    assert.equal(currentBuildId(), 'meta-build');

    holder.document = { querySelector: () => ({ getAttribute: () => '   ' }) };
    assert.equal(currentBuildId(), '', 'blank meta content falls back safely');

    holder.document = {
      querySelector: () => {
        throw new Error('broken DOM');
      },
    };
    assert.equal(currentBuildId(), '', 'a DOM error returns an empty id');
  } finally {
    if (previous === undefined) delete holder.document;
    else holder.document = previous;
  }
});

test('checkForUpdate returns the new build id and asks the version route without cache', async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return reply(200, { buildId: 'new-build' });
  }) as unknown as typeof fetch;
  const next = await checkForUpdate('old-build', fakeFetch);
  assert.equal(next, 'new-build');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/version');
  assert.equal(calls[0].init?.cache, 'no-store');
});

test('checkForUpdate returns null when the server has the same build', async () => {
  const fakeFetch = (async () => reply(200, { buildId: 'same' })) as unknown as typeof fetch;
  assert.equal(await checkForUpdate('same', fakeFetch), null);
});

test('checkForUpdate returns null for errors, bad replies, and missing build ids', async () => {
  const badReplies: (() => Promise<Response>)[] = [
    async () => reply(500, { buildId: 'new' }),
    async () => reply(404, {}),
    async () => reply(200, {}),
    async () => reply(200, { buildId: '' }),
    async () => reply(200, null),
    async () => {
      throw new Error('offline');
    },
    async () =>
      ({
        ok: true,
        json: async () => {
          throw new Error('bad json');
        },
      }) as unknown as Response,
  ];
  for (const make of badReplies) {
    assert.equal(await checkForUpdate('old', make as unknown as typeof fetch), null);
  }
  let called = false;
  const spy = (async () => {
    called = true;
    return reply(200, { buildId: 'new' });
  }) as unknown as typeof fetch;
  assert.equal(await checkForUpdate('', spy), null);
  assert.equal(called, false, 'no request when the page has no build id');
});
