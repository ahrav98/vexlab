import type { AiMode, Source } from './api';
import { cleanChatCodeUndo, cloneFix, popFix, sameFix } from './fixUndo';
import type { AppliedAiFix } from './types';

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
  /** Undo records for code blocks in this message, keyed by code block index. */
  codeUndo?: Record<string, AppliedAiFix>;
}

const CHAT_KEY = 'vexlab.chats.v1';
const MODES: AiMode[] = ['code', 'vex', 'blend', 'search'];
const MAX_CHAT_CONTENT = 20000;
const MAX_CHAT_SOURCES = 8;
const MAX_SOURCE_URL = 600;

function cleanSources(value: unknown): Source[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: Source[] = [];
  for (const item of value) {
    if (out.length >= MAX_CHAT_SOURCES) break;
    if (!item || typeof item !== 'object') continue;
    const s = item as Partial<Source>;
    if (typeof s.title === 'string' && typeof s.url === 'string' && /^https?:\/\//.test(s.url)) {
      out.push({ title: s.title.slice(0, 200), url: s.url.slice(0, MAX_SOURCE_URL) });
    }
  }
  return out.length ? out : undefined;
}

/** Check one stored chat message and return a safe copy, or null when it is not valid. */
export function cleanChatMsg(value: unknown): ChatMsg | null {
  if (!value || typeof value !== 'object') return null;
  const m = value as Partial<ChatMsg>;
  if (typeof m.id !== 'string' || !m.id) return null;
  if (m.role !== 'user' && m.role !== 'assistant') return null;
  if (typeof m.content !== 'string') return null;
  const mode: AiMode = typeof m.mode === 'string' && MODES.includes(m.mode) ? m.mode : 'vex';
  const msg: ChatMsg = {
    id: m.id.slice(0, 120),
    role: m.role,
    mode,
    content: m.content.slice(0, MAX_CHAT_CONTENT),
    ts: typeof m.ts === 'number' && Number.isFinite(m.ts) ? m.ts : Date.now(),
  };
  if (typeof m.provider === 'string' && m.provider) msg.provider = m.provider.slice(0, 40);
  if (typeof m.model === 'string' && m.model) msg.model = m.model.slice(0, 80);
  if (m.local === true) msg.local = true;
  if (m.error === true) msg.error = true;
  const sources = cleanSources(m.sources);
  if (sources) msg.sources = sources;
  const codeBlocks = splitCodeBlocks(msg.content).flatMap((part) => (part.type === 'code' ? [part.code] : []));
  const codeUndo = cleanChatCodeUndo(m.codeUndo, codeBlocks);
  if (codeUndo) msg.codeUndo = codeUndo;
  return msg;
}

/** Keep only valid chat messages, newest last, with a cap of 80 messages. */
export function cleanChatList(list: unknown): ChatMsg[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((m) => cleanChatMsg(m))
    .filter((m): m is ChatMsg => Boolean(m))
    .slice(-80);
}

export function loadChats(): Record<string, ChatMsg[]> {
  try {
    const raw = localStorage.getItem(CHAT_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, ChatMsg[]> = {};
    if (data && typeof data === 'object') {
      for (const [robotId, list] of Object.entries(data)) {
        if (Array.isArray(list)) out[robotId] = cleanChatList(list);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveChats(chats: Record<string, ChatMsg[]>): boolean {
  try {
    localStorage.setItem(CHAT_KEY, JSON.stringify(chats));
    return true;
  } catch {
    // Storage may be full or blocked.
    return false;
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

/** Replace one fenced code block (counted from 0) and keep the text and language tag around it. */
export function replaceCodeBlock(content: string, index: number, newCode: string): string {
  const clean = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const re = /```[ \t]*([a-zA-Z0-9_+-]*)[ \t]*\n([\s\S]*?)```/g;
  let n = 0;
  let found = false;
  const body = newCode.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  const out = clean.replace(re, (full, lang: string) => {
    if (n !== index) {
      n += 1;
      return full;
    }
    n += 1;
    found = true;
    return '```' + lang + '\n' + body + '\n```';
  });
  return found ? out : content;
}

function codeBlockCodes(content: string): string[] {
  return splitCodeBlocks(content).flatMap((part) => (part.type === 'code' ? [part.code] : []));
}

/** Replace one code block in a chat message and update its AI fix undo record. */
export function setChatCodeFix(msg: ChatMsg, codeIndex: number, newCode: string, undoFix: AppliedAiFix | null): ChatMsg {
  const content = replaceCodeBlock(msg.content, codeIndex, newCode);
  const nextUndo = { ...(msg.codeUndo ?? {}) };
  if (undoFix) nextUndo[String(codeIndex)] = cloneFix(undoFix);
  else delete nextUndo[String(codeIndex)];
  const next: ChatMsg = { ...msg, content };
  if (Object.keys(nextUndo).length > 0) next.codeUndo = nextUndo;
  else delete next.codeUndo;
  return next;
}

/** Restore one chat code block from its own AI fix undo record. */
export function restoreChatCodeBlock(msg: ChatMsg, codeIndex: number, fix: AppliedAiFix): ChatMsg {
  const recorded = msg.codeUndo?.[String(codeIndex)];
  if (!recorded || !sameFix(recorded, fix)) return msg;
  if (codeBlockCodes(msg.content)[codeIndex] !== fix.fixed) return msg;
  const popped = popFix(recorded, fix);
  return setChatCodeFix(msg, codeIndex, popped.code, popped.undoFix ?? null);
}

/** Step every chat code block linked to this AI fix back by one fix. */
export function restoreChatFix(
  chats: Record<string, ChatMsg[]>,
  robotId: string,
  fix: AppliedAiFix,
): Record<string, ChatMsg[]> {
  const list = chats[robotId];
  if (!list) return chats;
  let changed = false;
  const nextList = list.map((msg) => {
    if (!msg.codeUndo) return msg;
    let next = msg;
    for (const key of Object.keys(msg.codeUndo)) {
      const index = Number(key);
      if (!Number.isInteger(index) || index < 0) continue;
      const restored = restoreChatCodeBlock(next, index, fix);
      if (restored !== next) {
        next = restored;
        changed = true;
      }
    }
    return next;
  });
  return changed ? { ...chats, [robotId]: nextList } : chats;
}
