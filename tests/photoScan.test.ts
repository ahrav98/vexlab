import test from 'node:test';
import assert from 'node:assert/strict';
import type { ScanReply } from '../src/api.ts';
import {
  READ_PHOTO_TEXT,
  SCAN_NETWORK_ERROR,
  SCAN_PHOTO_KEPT_NOTE,
  SCAN_PROGRESS_STEPS,
  SCAN_RETRY_DELAY_MS,
  SCAN_RETRY_TEXT,
  SCAN_TIMEOUT_ERROR,
  SCAN_TRIES,
  abortableSleep,
  runScanWithRetry,
  scanErrorMessage,
  scanProgressText,
  shouldRetryScan,
} from '../src/photoScan.ts';

const scanned = (partId = 'v5-motor'): ScanReply => ({
  ok: true,
  parts: [{ partId, count: 1, confidence: 'high' }],
  provider: 'test',
});

const hangUntilAbort = (signal: AbortSignal): Promise<ScanReply> =>
  new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve({ ok: false, code: 'aborted', error: 'The request was stopped.' }));
  });

test('photo progress text moves from sending to looking to a long-wait note', () => {
  assert.equal(READ_PHOTO_TEXT, 'Reading photo…');
  assert.equal(SCAN_RETRY_TEXT, 'The AI did not answer. Trying again…');
  assert.equal(scanProgressText(0), 'Sending the photo to the AI…');
  assert.equal(scanProgressText(-100), 'Sending the photo to the AI…');
  assert.equal(scanProgressText(Number.NaN), 'Sending the photo to the AI…');
  assert.equal(scanProgressText(3999), 'Sending the photo to the AI…');
  assert.equal(scanProgressText(4000), 'Looking for VEX parts…');
  assert.equal(scanProgressText(11_999), 'Looking for VEX parts…');
  assert.equal(scanProgressText(12_000), 'Still looking. A full photo can take about 20 seconds.');
  assert.equal(scanProgressText(29_999), 'Still looking. A full photo can take about 20 seconds.');
  assert.equal(scanProgressText(30_000), 'This is taking longer than usual. Hold on…');
  assert.equal(scanProgressText(10 * 60_000), 'This is taking longer than usual. Hold on…');
  for (let i = 1; i < SCAN_PROGRESS_STEPS.length; i += 1) {
    assert.ok(SCAN_PROGRESS_STEPS[i].at > SCAN_PROGRESS_STEPS[i - 1].at, 'steps go in time order');
  }
  assert.ok(SCAN_PROGRESS_STEPS.every((step) => step.text.trim().length > 0));
});

test('only temporary scan failures get the automatic retry', () => {
  for (const code of ['network', 'timeout', 'server_error', 'provider_error']) {
    assert.equal(shouldRetryScan({ ok: false, code, error: 'Something went wrong.' }), true, code);
  }
  assert.equal(
    shouldRetryScan({
      ok: false,
      code: 'provider_error',
      error: 'Google Gemini gave an empty answer (STOP). Try again or reword the request.',
    }),
    true,
  );
  assert.equal(shouldRetryScan({ ok: true }), false, 'a good scan is never retried');
  for (const code of ['bad_request', 'no_provider', 'rate_limited', 'aborted', 'not_found']) {
    assert.equal(shouldRetryScan({ ok: false, code, error: 'Nope.' }), false, code);
  }
  assert.equal(shouldRetryScan({ ok: false }), false, 'a failure without a code is not retried');

  // Setup problems that arrive as provider errors need the student, not a second try.
  for (const error of [
    'Google Gemini rejected the API key. Check that the key is correct and active.',
    'Groq says the rate limit or free daily limit is used up. Try again later, or add another provider key.',
    'OpenRouter has no usable free model quota.',
  ]) {
    assert.equal(shouldRetryScan({ ok: false, code: 'provider_error', error }), false, error);
  }
});

test('scan errors use plain words and keep the dev-server note out of the photo view', () => {
  assert.equal(scanErrorMessage({ code: 'timeout', error: 'The request was stopped.' }), SCAN_TIMEOUT_ERROR);
  assert.equal(
    scanErrorMessage({
      code: 'network',
      error: 'The app could not reach the AI server. Check that the dev server is running, then try again.',
    }),
    SCAN_NETWORK_ERROR,
  );
  assert.ok(!SCAN_NETWORK_ERROR.includes('dev server'));
  assert.equal(
    scanErrorMessage({ code: 'provider_error', error: 'Google Gemini returned an error (503). Busy.' }),
    'Google Gemini returned an error (503). Busy.',
  );
  assert.equal(scanErrorMessage({}), 'The photo scan failed.');
  assert.equal(scanErrorMessage({ error: '' }), 'The photo scan failed.');
  assert.match(SCAN_PHOTO_KEPT_NOTE, /photo is still here/i);
  assert.match(SCAN_PHOTO_KEPT_NOTE, /Try again/);
});

test('a good scan runs once with no retry pause', async () => {
  const attempts: string[] = [];
  const retries: string[] = [];
  const outcome = await runScanWithRetry({
    scan: async () => scanned(),
    onAttempt: (n, tries) => attempts.push(`${n}/${tries}`),
    onRetry: (n, tries) => retries.push(`${n}/${tries}`),
    sleep: async () => {
      throw new Error('a good scan must not wait for a retry');
    },
  });
  assert.equal(outcome.result.ok, true);
  assert.equal(outcome.attempts, 1);
  assert.deepEqual(attempts, ['1/2']);
  assert.deepEqual(retries, []);
  assert.equal(SCAN_TRIES, 2, 'one try plus one automatic retry');
});

test('one temporary failure is retried once and can then succeed', async () => {
  let calls = 0;
  const signals: AbortSignal[] = [];
  const attempts: string[] = [];
  const retries: string[] = [];
  const sleeps: number[] = [];
  const outcome = await runScanWithRetry({
    scan: async (signal) => {
      signals.push(signal);
      calls += 1;
      if (calls === 1) return { ok: false, code: 'provider_error', error: 'Google Gemini returned an error (503). Busy.' };
      return scanned('gear');
    },
    onAttempt: (n, tries) => attempts.push(`${n}/${tries}`),
    onRetry: (n, tries) => retries.push(`${n}/${tries}`),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.equal(outcome.result.ok, true);
  assert.equal(outcome.result.parts?.[0].partId, 'gear');
  assert.equal(outcome.attempts, 2);
  assert.equal(calls, 2);
  assert.notEqual(signals[0], signals[1], 'each try gets its own stop signal');
  assert.deepEqual(attempts, ['1/2', '2/2']);
  assert.deepEqual(retries, ['2/2']);
  assert.deepEqual(sleeps, [SCAN_RETRY_DELAY_MS]);
});

test('two failed tries stop and return the second error', async () => {
  let calls = 0;
  const retries: string[] = [];
  const outcome = await runScanWithRetry({
    scan: async () => {
      calls += 1;
      return calls === 1
        ? { ok: false, code: 'network', error: 'first try failed' }
        : { ok: false, code: 'provider_error', error: 'second try failed' };
    },
    onRetry: (n, tries) => retries.push(`${n}/${tries}`),
    sleep: async () => {},
  });
  assert.equal(calls, 2);
  assert.equal(outcome.attempts, 2);
  assert.equal(outcome.result.ok, false);
  assert.equal(outcome.result.error, 'second try failed');
  assert.deepEqual(retries, ['2/2']);
});

test('a setup failure is not retried', async () => {
  let calls = 0;
  let slept = 0;
  const outcome = await runScanWithRetry({
    scan: async () => {
      calls += 1;
      return { ok: false, code: 'no_provider', error: 'Photo scan needs a vision AI key.' };
    },
    sleep: async () => {
      slept += 1;
    },
  });
  assert.equal(calls, 1);
  assert.equal(slept, 0);
  assert.equal(outcome.attempts, 1);
  assert.equal(outcome.result.code, 'no_provider');
});

test('a custom canRetry rule can stop the retry, such as when the device goes offline', async () => {
  let calls = 0;
  const outcome = await runScanWithRetry({
    scan: async () => {
      calls += 1;
      return { ok: false, code: 'network', error: 'dropped' };
    },
    canRetry: () => false,
    sleep: async () => {
      throw new Error('no retry pause expected');
    },
  });
  assert.equal(calls, 1);
  assert.equal(outcome.attempts, 1);
  assert.equal(outcome.result.code, 'network');
});

test('a thrown scan error counts as a network failure and gets the retry', async () => {
  let calls = 0;
  const outcome = await runScanWithRetry({
    scan: async () => {
      calls += 1;
      if (calls === 1) throw new Error('boom');
      return scanned();
    },
    sleep: async () => {},
  });
  assert.equal(calls, 2);
  assert.equal(outcome.result.ok, true);
});

test('a try that hangs is stopped at the time limit and then retried', async () => {
  let calls = 0;
  const outcome = await runScanWithRetry({
    timeoutMs: 25,
    retryDelayMs: 1,
    scan: async (signal) => {
      calls += 1;
      if (calls === 1) return hangUntilAbort(signal);
      return scanned();
    },
  });
  assert.equal(calls, 2);
  assert.equal(outcome.attempts, 2);
  assert.equal(outcome.result.ok, true);
});

test('a scan that hangs on every try fails with a timeout error after one retry', async () => {
  let calls = 0;
  const outcome = await runScanWithRetry({
    timeoutMs: 20,
    retryDelayMs: 1,
    scan: async (signal) => {
      calls += 1;
      return hangUntilAbort(signal);
    },
  });
  assert.equal(calls, 2);
  assert.equal(outcome.attempts, 2);
  assert.equal(outcome.result.ok, false);
  assert.equal(outcome.result.code, 'timeout');
  assert.equal(outcome.result.error, SCAN_TIMEOUT_ERROR);
});

test('abortableSleep waits, or stops early when the signal aborts', async () => {
  const started = Date.now();
  await abortableSleep(12);
  assert.ok(Date.now() - started >= 8, 'it waits for the full time');

  const ctrl = new AbortController();
  const before = Date.now();
  const waiting = abortableSleep(10_000, ctrl.signal);
  ctrl.abort();
  await waiting;
  assert.ok(Date.now() - before < 1000, 'aborting stops the wait');

  const already = new AbortController();
  already.abort();
  await abortableSleep(10_000, already.signal);
});

test('leaving the view stops the scan and its retry pause', async () => {
  // Already stopped before it starts: no request goes out.
  const pre = new AbortController();
  pre.abort();
  let started = 0;
  const before = await runScanWithRetry({
    signal: pre.signal,
    scan: async () => {
      started += 1;
      return scanned();
    },
  });
  assert.equal(started, 0);
  assert.equal(before.attempts, 0);
  assert.equal(before.result.code, 'aborted');

  // Stopped during a try: the try ends and there is no retry.
  const during = new AbortController();
  let calls = 0;
  const outcome = await runScanWithRetry({
    signal: during.signal,
    scan: (signal) => {
      calls += 1;
      queueMicrotask(() => during.abort());
      return hangUntilAbort(signal);
    },
    sleep: async () => {
      throw new Error('no retry pause expected');
    },
  });
  assert.equal(calls, 1);
  assert.equal(outcome.attempts, 1);
  assert.equal(outcome.result.code, 'aborted');

  // Stopped during the retry pause: no second try.
  const pausing = new AbortController();
  let pauseCalls = 0;
  const stopped = await runScanWithRetry({
    signal: pausing.signal,
    scan: async () => {
      pauseCalls += 1;
      return { ok: false, code: 'network', error: 'dropped' };
    },
    onRetry: () => pausing.abort(),
    retryDelayMs: 5000,
  });
  assert.equal(pauseCalls, 1);
  assert.equal(stopped.attempts, 1);
  assert.equal(stopped.result.code, 'aborted');
});
