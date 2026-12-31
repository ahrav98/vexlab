import type { ScanReply } from './api';

/** One try plus one automatic retry. */
export const SCAN_TRIES = 2;

/** Short pause before the automatic retry, so a network hiccup can pass. */
export const SCAN_RETRY_DELAY_MS = 1500;

/**
 * Last-resort limit for one try when the AI server does not answer at all. The retry then gets
 * a fresh limit. The server's own scan deadline is 40 seconds (SCAN_DEADLINE_MS in server/ai.ts),
 * so a normal scan reply arrives before this browser timer fires.
 */
export const SCAN_ATTEMPT_TIMEOUT_MS = 45_000;

/** How often the progress line checks for a new step. */
export const SCAN_PROGRESS_TICK_MS = 500;

/** Text for the file read and shrink step before a scan starts. */
export const READ_PHOTO_TEXT = 'Reading photo…';

/** Progress line while one scan try runs. The last step at or before the elapsed time wins. */
export const SCAN_PROGRESS_STEPS: { at: number; text: string }[] = [
  { at: 0, text: 'Sending the photo to the AI…' },
  { at: 4000, text: 'Looking for VEX parts…' },
  { at: 12_000, text: 'Still looking. A full photo can take about 20 seconds.' },
  { at: 30_000, text: 'This is taking longer than usual. Hold on…' },
];

/** Text during the short pause before the automatic retry. */
export const SCAN_RETRY_TEXT = 'The AI did not answer. Trying again…';

/** Error text when one try hits the time limit. */
export const SCAN_TIMEOUT_ERROR = 'The AI took too long to answer.';

/** Error text when the browser cannot reach the AI server, for example when the connection drops. */
export const SCAN_NETWORK_ERROR = 'The app could not reach the AI server. Check your connection.';

/** Shown beside a failed scan while the photo is still in the scanner. */
export const SCAN_PHOTO_KEPT_NOTE = 'Your photo is still here. Press Try again to scan it again.';

/** Progress text for the time since this try started. */
export function scanProgressText(elapsedMs: number): string {
  const elapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  let text = SCAN_PROGRESS_STEPS[0].text;
  for (const step of SCAN_PROGRESS_STEPS) {
    if (elapsed >= step.at) text = step.text;
  }
  return text;
}

/**
 * True when a failed scan is worth one automatic retry: a dropped connection, a slow or busy
 * AI provider, or a server error. Setup problems (no key, a bad photo, a rate limit) need the user.
 */
export function shouldRetryScan(reply: { ok: boolean; code?: string; error?: string }): boolean {
  if (reply.ok) return false;
  if (!['network', 'timeout', 'server_error', 'provider_error'].includes(reply.code || '')) return false;
  const message = (reply.error || '').toLowerCase();
  if (
    message.includes('api key') ||
    message.includes('rate limit') ||
    message.includes('daily limit') ||
    message.includes('quota')
  ) {
    return false;
  }
  return true;
}

/** Error text shown when a scan fails after its last try. */
export function scanErrorMessage(reply: { code?: string; error?: string }): string {
  if (reply.code === 'timeout') return SCAN_TIMEOUT_ERROR;
  if (reply.code === 'network') return SCAN_NETWORK_ERROR;
  if (reply.error) return reply.error;
  return 'The photo scan failed.';
}

/** Wait for ms, or stop early when the signal aborts. */
export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

export interface ScanRunOptions {
  /** One scan try. It must stop when the signal aborts. */
  scan: (signal: AbortSignal) => Promise<ScanReply>;
  /** Stops the whole run, for example when the user leaves the Photo scan view. */
  signal?: AbortSignal;
  /** Called when a try starts. */
  onAttempt?: (attempt: number, tries: number) => void;
  /** Called before the pause that comes before the next try. */
  onRetry?: (nextAttempt: number, tries: number) => void;
  /** Decides if a failed try gets the retry. Defaults to shouldRetryScan. */
  canRetry?: (reply: ScanReply) => boolean;
  /** Replaces the short pause. Tests use this. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  retryDelayMs?: number;
  timeoutMs?: number;
}

export interface ScanRunResult {
  result: ScanReply;
  attempts: number;
}

const STOPPED: ScanReply = { ok: false, code: 'aborted', error: 'The scan was stopped.' };

/**
 * Runs one scan try. When a try fails with a temporary problem (network, timeout, provider, or
 * server error), runs one more try automatically. Each try has its own time limit.
 */
export async function runScanWithRetry(options: ScanRunOptions): Promise<ScanRunResult> {
  const retryDelayMs = options.retryDelayMs ?? SCAN_RETRY_DELAY_MS;
  const timeoutMs = options.timeoutMs ?? SCAN_ATTEMPT_TIMEOUT_MS;
  const canRetry = options.canRetry ?? shouldRetryScan;
  const sleep = options.sleep ?? abortableSleep;
  let last: ScanReply = STOPPED;

  for (let attempt = 1; attempt <= SCAN_TRIES; attempt += 1) {
    if (options.signal?.aborted) return { result: STOPPED, attempts: attempt - 1 };

    const controller = new AbortController();
    const stop = () => controller.abort();
    options.signal?.addEventListener('abort', stop, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    options.onAttempt?.(attempt, SCAN_TRIES);

    let reply: ScanReply;
    try {
      reply = await options.scan(controller.signal);
    } catch {
      reply = { ok: false, code: 'network', error: SCAN_NETWORK_ERROR };
    }
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', stop);

    if (options.signal?.aborted) return { result: STOPPED, attempts: attempt };
    if (timedOut && !reply.ok) reply = { ok: false, code: 'timeout', error: SCAN_TIMEOUT_ERROR };
    last = reply;
    if (reply.ok) return { result: reply, attempts: attempt };

    const willRetry = attempt < SCAN_TRIES && canRetry(reply);
    if (!willRetry) return { result: reply, attempts: attempt };

    options.onRetry?.(attempt + 1, SCAN_TRIES);
    await sleep(retryDelayMs, options.signal);
    if (options.signal?.aborted) return { result: STOPPED, attempts: attempt };
  }

  return { result: last, attempts: SCAN_TRIES };
}
