export type AiMode = 'code' | 'vex' | 'blend' | 'search';

export interface AiStatus {
  providers: { gemini: boolean; groq: boolean; openrouter: boolean; exa: boolean };
  modes: { code: boolean; vex: boolean; blend: boolean; search: boolean; scan: boolean; design: boolean };
  searchWith: 'gemini' | 'exa' | 'web' | null;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface Source {
  title: string;
  url: string;
}

export interface ScanItem {
  partId: string;
  count: number;
  confidence: string;
  /** Rough box around the part in the photo: [x, y, width, height] on a 0 to 1000 scale. */
  region?: [number, number, number, number];
}

export interface ScanReply {
  ok: boolean;
  parts?: ScanItem[];
  provider?: string;
  note?: string;
  error?: string;
  code?: string;
}

export interface FixReply {
  ok: boolean;
  fixed?: string;
  provider?: string;
  model?: string;
  error?: string;
  code?: string;
}

export interface DesignReply {
  ok: boolean;
  layout?: unknown;
  provider?: string;
  model?: string;
  error?: string;
  code?: string;
}

interface ChatReply {
  ok: boolean;
  reply?: string;
  provider?: string;
  model?: string;
  sources?: Source[];
  error?: string;
  code?: string;
}

const NETWORK_ERROR = 'The app could not reach the AI server. Check that the dev server is running, then try again.';
const ABORTED_REPLY = { ok: false, code: 'aborted', error: 'The request was stopped.' };

function isAbort(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError');
}

/** POST JSON and return the fallback reply when the AI server cannot be reached (for example on static hosting). */
async function postJson<T>(url: string, body: unknown, networkFallback: T, abortedFallback: T, signal?: AbortSignal): Promise<T> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    return (await res.json()) as T;
  } catch (err) {
    return isAbort(err) ? abortedFallback : networkFallback;
  }
}

/** Returns null when the AI server is not reachable (for example on static hosting). */
export async function fetchAiStatus(): Promise<AiStatus | null> {
  try {
    const res = await fetch('/api/ai/status', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<AiStatus>;
    if (!data || !data.providers || !data.modes) return null;
    return data as AiStatus;
  } catch {
    return null;
  }
}

export function aiChat(
  payload: {
    mode: AiMode;
    messages: ChatTurn[];
    robotText: string;
    /** Ask for a VEX V5 competition program (autonomous + driver control). */
    match?: boolean;
  },
  signal?: AbortSignal,
): Promise<ChatReply> {
  return postJson<ChatReply>(
    '/api/ai/chat',
    payload,
    { ok: false, code: 'network', error: NETWORK_ERROR },
    ABORTED_REPLY as ChatReply,
    signal,
  );
}

export function aiFix(
  payload: {
    code: string;
    robotText: string;
    warnings: { line: number; level: string; message: string }[];
  },
  signal?: AbortSignal,
): Promise<FixReply> {
  return postJson<FixReply>(
    '/api/ai/fix',
    payload,
    { ok: false, code: 'network', error: NETWORK_ERROR },
    ABORTED_REPLY as FixReply,
    signal,
  );
}

export function aiDesign(
  payload: {
    description: string;
    robotText: string;
    catalog: { id: string; name: string; kit: string; w: number; h: number; port: boolean; category: string }[];
  },
  signal?: AbortSignal,
): Promise<DesignReply> {
  return postJson<DesignReply>(
    '/api/ai/design',
    payload,
    { ok: false, code: 'network', error: NETWORK_ERROR },
    { ok: false, code: 'aborted', error: 'The request was stopped.' },
    signal,
  );
}

export function aiScan(
  payload: {
    image: string;
    catalog: { id: string; name: string; kit: string; note: string }[];
  },
  signal?: AbortSignal,
): Promise<ScanReply> {
  return postJson<ScanReply>(
    '/api/ai/scan',
    payload,
    { ok: false, code: 'network', error: NETWORK_ERROR },
    { ok: false, code: 'aborted', error: 'The request was stopped.' },
    signal,
  );
}
