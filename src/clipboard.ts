import type { AiMode, Source } from './api';

/** Copy text to the clipboard. Works on https, localhost, and as a fallback in older browsers. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Use the fallback below.
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  mode: AiMode;
  content: string;
  ts: number;
  provider?: string;
  model?: string;
  local?: boolean;
  error?: boolean;
  sources?: Source[];
}

const CHAT_KEY = 'vexlab.chats.v1';

function isMsg(value: unknown): value is ChatMsg {
  if (!value || typeof value !== 'object') return false;
  const m = value as Partial<ChatMsg>;
  return typeof m.id === 'string' && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string';
}

export function loadChats(): Record<string, ChatMsg[]> {
  try {
    const raw = localStorage.getItem(CHAT_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, ChatMsg[]> = {};
    if (data && typeof data === 'object') {
      for (const [robotId, list] of Object.entries(data)) {
        if (Array.isArray(list)) out[robotId] = list.filter(isMsg).slice(-80);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveChats(chats: Record<string, ChatMsg[]>): void {
  try {
    localStorage.setItem(CHAT_KEY, JSON.stringify(chats));
  } catch {
    // Storage may be full or blocked.
  }
}

type ContentPart = { type: 'text'; text: string } | { type: 'code'; lang: string; code: string };

/** Split a message into plain text and fenced code blocks. Handles LF and CRLF line endings. */
export function splitCodeBlocks(content: string): ContentPart[] {
  const clean = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const parts: ContentPart[] = [];
  // Allow spaces before and after the language name, for example "``` python".
  const re = /```[ \t]*([a-zA-Z0-9_+-]*)[ \t]*\n([\s\S]*?)```/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    if (m.index > last) {
      const text = clean.slice(last, m.index);
      if (text.trim()) parts.push({ type: 'text', text: text.replace(/^\n+|\n+$/g, '') });
    }
    parts.push({ type: 'code', lang: (m[1] || '').toLowerCase(), code: m[2].replace(/\n+$/, '') });
    last = re.lastIndex;
  }
  if (last < clean.length) {
    const text = clean.slice(last);
    if (text.trim()) parts.push({ type: 'text', text: text.replace(/^\n+|\n+$/g, '') });
  }
  if (parts.length === 0) parts.push({ type: 'text', text: clean });
  return parts;
}
