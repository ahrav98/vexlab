export type AiMode = 'code' | 'vex' | 'blend' | 'search';

export interface AiStatus {
  providers: { gemini: boolean; groq: boolean; openrouter: boolean; exa: boolean };
  modes: { code: boolean; vex: boolean; blend: boolean; search: boolean; scan: boolean };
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
}

export interface ScanReply {
  ok: boolean;
  parts?: ScanItem[];
  provider?: string;
  note?: string;
  error?: string;
  code?: string;
}

export interface ChatReply {
  ok: boolean;
  reply?: string;
  provider?: string;
  model?: string;
  sources?: Source[];
  error?: string;
  code?: string;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return (await res.json()) as T;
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

export async function aiChat(payload: {
  mode: AiMode;
  messages: ChatTurn[];
  robotText: string;
}): Promise<ChatReply> {
  try {
    return await postJson<ChatReply>('/api/ai/chat', payload);
  } catch {
    return {
      ok: false,
      code: 'network',
      error: 'The app could not reach the AI server. Check that the dev server is running, then try again.',
    };
  }
}

export async function aiScan(payload: {
  image: string;
  catalog: { id: string; name: string; kit: string; note: string }[];
}): Promise<ScanReply> {
  try {
    return await postJson<ScanReply>('/api/ai/scan', payload);
  } catch {
    return {
      ok: false,
      code: 'network',
      error: 'The app could not reach the AI server. Check that the dev server is running, then try again.',
    };
  }
}
