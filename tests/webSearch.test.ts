import test from 'node:test';
import assert from 'node:assert/strict';
import { EXA_SEARCH_OBJECTIVE, createExaClient, exaSearchWith } from '../server/webSearch.ts';
import { AiError } from '../server/providers.ts';

interface CapturedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
}

/** Fake fetch for the Exa SDK that records each request and returns one JSON response. */
function fakeExaFetch(responseBody: unknown, status = 200): { fetch: typeof fetch; calls: CapturedCall[] } {
  const calls: CapturedCall[] = [];
  const fakeFetch = async (input: any, init: any = {}): Promise<Response> => {
    const headers: Record<string, string> = {};
    const rawHeaders = init.headers instanceof Headers ? Object.fromEntries(init.headers.entries()) : init.headers || {};
    for (const [name, value] of Object.entries(rawHeaders)) headers[name.toLowerCase()] = String(value);
    calls.push({
      url: typeof input === 'string' ? input : String(input?.url || input),
      method: String(init.method || 'GET').toUpperCase(),
      headers,
      body: typeof init.body === 'string' && init.body ? JSON.parse(init.body) : undefined,
    });
    return new Response(JSON.stringify(responseBody), { status, headers: { 'content-type': 'application/json' } });
  };
  return { fetch: fakeFetch as unknown as typeof fetch, calls };
}

function searchWith(fetchImpl: typeof fetch, query: string, objective?: string) {
  return exaSearchWith(createExaClient('exa-test-key', { fetch: fetchImpl }), query, objective);
}

test('Exa search sends the recommended request with highlights and an objective', async () => {
  const { fetch, calls } = fakeExaFetch({
    requestId: 'req-1',
    results: [
      {
        title: 'VEX V5 Robotics Competition Game Manual',
        url: 'https://content.vexrobotics.com/docs/2026-game-manual.pdf',
        highlights: ['Rule <SG1> limits each robot to one game piece.', 'Teams may preload one game piece.'],
      },
      {
        title: null,
        url: 'https://www.vexrobotics.com/',
        highlights: ['Official VEX Robotics site.'],
      },
      {
        title: 'Not a web page',
        url: 'ftp://example.com/file',
        highlights: ['Drop this result.'],
      },
      {
        title: 'Duplicate',
        url: 'https://www.vexrobotics.com/',
        highlights: ['Drop this duplicate URL.'],
      },
      {
        title: 'No highlights',
        url: 'https://example.com/empty',
        highlights: [],
      },
    ],
  });

  const results = await searchWith(fetch, 'What is the VEX V5 game for 2026?');

  assert.equal(calls.length, 1);
  const call = calls[0];
  assert.equal(call.url, 'https://api.exa.ai/search');
  assert.equal(call.method, 'POST');
  assert.equal(call.headers['x-api-key'], 'exa-test-key');
  // Exact body: no numResults, domain filters, freshness, or character budget.
  assert.deepEqual(call.body, {
    query: 'What is the VEX V5 game for 2026?',
    type: 'auto',
    contents: { highlights: true },
    objective: EXA_SEARCH_OBJECTIVE,
  });
  assert.ok(EXA_SEARCH_OBJECTIVE.length <= 4096);

  // Non-web URLs, duplicate URLs, and results without highlights are dropped.
  assert.equal(results.length, 2);
  assert.equal(results[0].title, 'VEX V5 Robotics Competition Game Manual');
  assert.equal(results[0].snippet, 'Rule <SG1> limits each robot to one game piece. … Teams may preload one game piece.');
  assert.equal(results[1].title, 'https://www.vexrobotics.com/');
  assert.equal(results[1].snippet, 'Official VEX Robotics site.');
});

test('Exa search passes a custom objective and keeps API errors friendly', async () => {
  const { fetch, calls } = fakeExaFetch({ error: 'Invalid API key' }, 401);
  await assert.rejects(
    searchWith(fetch, 'VEX IQ parts', 'Rank official VEX IQ documentation first.'),
    (err: unknown) => {
      assert.ok(err instanceof AiError);
      assert.equal(err.code, 'provider_error');
      assert.equal(err.status, 401);
      assert.match(err.message, /Exa rejected the API key/);
      return true;
    },
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.objective, 'Rank official VEX IQ documentation first.');
});

test('Exa search explains a rate limit error', async () => {
  const { fetch } = fakeExaFetch({ error: 'Rate limit exceeded' }, 429);
  await assert.rejects(searchWith(fetch, 'VEX event results'), (err: unknown) => {
    assert.ok(err instanceof AiError);
    assert.equal(err.status, 429);
    assert.match(err.message, /rate limit or free daily limit/);
    return true;
  });
});

test('Exa search reports a timeout clearly', async () => {
  const stall = ((_input: any, init: any = {}) =>
    new Promise<Response>((_resolve, reject) => {
      const signal: AbortSignal | undefined = init.signal;
      const stop = () => reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
      if (signal?.aborted) stop();
      else signal?.addEventListener('abort', stop, { once: true });
    })) as unknown as typeof fetch;
  const client = createExaClient('exa-test-key', { fetch: stall, timeoutMs: 30 });
  await assert.rejects(exaSearchWith(client, 'slow query'), (err: unknown) => {
    assert.ok(err instanceof AiError);
    assert.equal(err.code, 'provider_error');
    assert.equal(err.status, 408);
    assert.match(err.message, /Exa search timed out/);
    return true;
  });
});

test('Exa search returns an empty list when Exa has no results', async () => {
  const { fetch } = fakeExaFetch({ requestId: 'req-empty', results: [] });
  assert.deepEqual(await searchWith(fetch, 'unlikely query'), []);
});

test('web results drop HTML tags but keep VEX rule codes in angle brackets', async () => {
  const { fetch } = fakeExaFetch({
    results: [
      {
        title: 'Rules <b>2026</b>',
        url: 'https://example.com/rules',
        highlights: ['<p>See <SG1> and <R5>.</p><br/>Also a &lt; b and 1 < 2.<!-- note --><NOTE>'],
      },
    ],
  });
  const results = await searchWith(fetch, 'VEX rules');
  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'Rules 2026');
  assert.equal(results[0].snippet, 'See <SG1> and <R5>. Also a < b and 1 < 2.');
});
