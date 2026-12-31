import { useEffect, useRef, useState } from 'react';
import type { AiMode, AiStatus, ChatTurn } from '../api';
import { aiChat } from '../api';
import type { ChatMsg } from '../clipboard';
import { splitCodeBlocks } from '../clipboard';
import { localGenerateCode, platformName, robotContext, robotPlatform } from '../codegen';
import { newId } from '../storage';
import { OFFLINE_AI_CODE_NOTE, OFFLINE_NOTE } from '../offline';
import type { AppliedAiFix, Robot } from '../types';
import { CodeBlock } from './CodeBlock';

interface Props {
  robot: Robot;
  status: AiStatus | null;
  statusChecked: boolean;
  /** True when the device has no internet connection. */
  offline: boolean;
  onRefreshStatus: () => void;
  messages: ChatMsg[];
  setMessages: (updater: (prev: ChatMsg[]) => ChatMsg[]) => void;
  onClearChat: () => void;
  onSaveProgram: (code: string, request: string, undoFix?: AppliedAiFix) => boolean;
  onPreviewCode: (code: string) => void;
  onApplyChatFix: (msgId: string, codeIndex: number, fixed: string, fix: AppliedAiFix) => void;
  onUndoChatFix: (msgId: string, codeIndex: number, fix: AppliedAiFix) => void;
}

interface ModeInfo {
  id: AiMode;
  label: string;
  short: string;
  badge: string;
  role: string;
  desc: string;
  placeholder: string;
  emptyTitle: string;
  chips: string[];
}

const MODES: ModeInfo[] = [
  {
    id: 'code',
    label: 'Code Mode',
    short: 'Coding AI',
    badge: 'PY',
    role: 'Code Mode',
    desc: 'Coding AI. Turns the parts and ports on your grid into VEXcode Python.',
    placeholder: 'Describe what the robot should do. For example: drive forward 2 tiles, turn right 90 degrees, then stop.',
    emptyTitle: 'Ask for code for this robot',
    chips: [
      'Drive forward 2 tiles, turn right 90 degrees, then drive forward 1 tile',
      'Drive until the distance sensor sees an object, then stop',
      'Lift the arm, wait 1 second, then lower it',
      'Repeat forever: drive forward 1 tile, then turn right 90 degrees',
    ],
  },
  {
    id: 'vex',
    label: 'VEX Chat',
    short: 'VEX expert',
    badge: 'VX',
    role: 'VEX Coach',
    desc: 'VEX expert. Build, wiring, gearing, rules, and strategy help for your robot.',
    placeholder: 'Ask VEX Coach a question about your robot, parts, wiring, or the game.',
    emptyTitle: 'Ask VEX Coach',
    chips: [
      'What is missing from my robot? Check my parts and ports.',
      'How do I wire and calibrate the gyro sensor?',
      'Give me three tips to make my robot drive straighter.',
      'Which gear ratio should I use for an arm?',
    ],
  },
  {
    id: 'blend',
    label: 'Blend',
    short: 'Coach + Code',
    badge: 'VX+PY',
    role: 'VEX Coach + Code Mode',
    desc: 'Merged mode. VEX Coach plans the answer, then Code Mode writes the VEXcode Python.',
    placeholder: 'Describe the job. For example: plan and write an autonomous routine that scores one game piece.',
    emptyTitle: 'Coach and Code Mode work as one',
    chips: [
      'Check my robot, then write code to test every motor on the grid',
      'Plan and write a simple autonomous routine that scores one game piece',
      'Plan and write code that drives to a wall, stops, turns around, and comes back',
    ],
  },
  {
    id: 'search',
    label: 'Search',
    short: 'Web Q&A',
    badge: 'WEB',
    role: 'Search',
    desc: 'General-purpose Q&A with live web results and sources. Uses Google Search when your Gemini key has it. Otherwise it uses Exa when EXA_API_KEY is set, then free web search. Gemini or any chat key writes the answer.',
    placeholder: 'Ask a question that needs current information from the web.',
    emptyTitle: 'Ask anything with web search',
    chips: [
      'What is the current VEX V5 Robotics Competition season?',
      'How do VEX IQ Robotics Competition team matches work?',
      'What are the newest VEXcode features this year?',
    ],
  },
];

const MODE: Record<AiMode, ModeInfo> = Object.fromEntries(MODES.map((m) => [m.id, m])) as Record<AiMode, ModeInfo>;

const PROVIDER_NAMES: Record<string, string> = {
  gemini: 'Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  exa: 'Exa',
};

const SETUP_ROWS: { id: 'gemini' | 'groq' | 'openrouter' | 'exa'; env: string; use: string }[] = [
  { id: 'gemini', env: 'GEMINI_API_KEY', use: 'Code, VEX Chat, photo scan, Search (Google Search if your key has it)' },
  { id: 'groq', env: 'GROQ_API_KEY', use: 'Code, VEX Chat, photo scan, Search' },
  { id: 'openrouter', env: 'OPENROUTER_API_KEY', use: 'Fallback for the above' },
  { id: 'exa', env: 'EXA_API_KEY', use: 'Search: Exa web search when Google Search is not available' },
];

function hasLlm(status: AiStatus | null): boolean {
  return Boolean(status && (status.providers.gemini || status.providers.groq || status.providers.openrouter));
}

function providerLabel(provider?: string): string {
  if (!provider) return '';
  return provider
    .split('+')
    .map((s) => s.trim())
    .map((s) => PROVIDER_NAMES[s] || s)
    .join(' + ');
}

function modeStatus(
  mode: AiMode,
  status: AiStatus | null,
  checked: boolean,
  offline: boolean,
): { text: string; tone: 'ok' | 'warn' | 'muted' } {
  if (offline) return { text: OFFLINE_NOTE, tone: 'warn' };
  if (!checked) return { text: 'Checking AI', tone: 'muted' };
  const llm = hasLlm(status);
  if (mode === 'code' || mode === 'blend') {
    return llm ? { text: 'AI ready', tone: 'ok' } : { text: 'Built-in generator', tone: 'ok' };
  }
  if (mode === 'search') {
    if (status && status.modes.search) {
      const text =
        status.searchWith === 'gemini'
          ? status.providers.exa
            ? 'Web search ready: Gemini + Exa + free web'
            : 'Web search ready: Gemini + free web'
          : status.searchWith === 'exa'
            ? 'Web search ready: Exa + free web'
            : 'Free web search ready';
      return { text, tone: 'ok' };
    }
    return { text: status ? 'Needs a key' : 'AI server offline', tone: 'warn' };
  }
  if (llm) return { text: 'AI ready', tone: 'ok' };
  return { text: status ? 'Needs a key' : 'AI server offline', tone: 'warn' };
}

function helpText(
  mode: AiMode,
  err: string | undefined,
  code: string | undefined,
  status: AiStatus | null,
  offline: boolean,
): string {
  if (offline) {
    const modeName = mode === 'search' ? 'Search Mode' : 'VEX Chat';
    return `**${OFFLINE_NOTE}**\nYou are offline. Reconnect to use ${modeName}. Code Mode and Blend still make code with the built-in generator.`;
  }
  if (!status || code === 'network') {
    return `**AI server not reachable**\nThe app could not reach its AI server. Check that the dev server is still running, then try again.${
      err ? `\n\nDetails: ${err}` : ''
    }`;
  }
  if (code === 'no_provider') {
    if (mode === 'search') {
      return `**Search Mode needs a chat key**\nAdd a free chat key on the server: **GROQ_API_KEY**, **OPENROUTER_API_KEY**, or **GEMINI_API_KEY**. Search then uses free web search by itself. **GEMINI_API_KEY** adds Gemini answers, and Google Search if your key has it. Put the key in a \`.env\` file or in your project secrets, then restart the dev server. The AI setup list on the right shows which keys are set.${
        err ? `\n\nDetails: ${err}` : ''
      }`;
    }
    return `**VEX Chat needs an AI key**\nAdd a free key on the server: **GEMINI_API_KEY**, **GROQ_API_KEY**, or **OPENROUTER_API_KEY**. Put it in a \`.env\` file or in your project secrets, then restart the dev server. The AI setup list on the right shows which keys are set.${
      err ? `\n\nDetails: ${err}` : ''
    }`;
  }
  if (mode === 'search') {
    return `**Web search failed**\n${err || 'The web search did not answer.'}\n\nFree web search can be busy or rate limited. Wait a minute and try again.`;
  }
  // A key is set, but the request itself failed (limit used up, bad key, model error).
  return `**The AI request failed**\n${err || 'The AI service did not answer.'}\n\nTry again in a moment. If the free daily limit is used up, wait for it to reset or add another provider key. Code Mode and Blend fall back to the built-in generator when this happens.`;
}

function inlineNodes(s: string) {
  const bits = s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return bits.map((bit, i) => {
    if (bit.startsWith('**') && bit.endsWith('**') && bit.length > 4) return <strong key={i}>{bit.slice(2, -2)}</strong>;
    if (bit.startsWith('`') && bit.endsWith('`') && bit.length > 2) {
      return (
        <code key={i} className="inline-code">
          {bit.slice(1, -1)}
        </code>
      );
    }
    return <span key={i}>{bit}</span>;
  });
}

function RichText({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="rich-text">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="rich-gap" />;
        if (/^\*\*.+\*\*$/.test(trimmed)) {
          return (
            <div key={i} className="rich-heading">
              {inlineNodes(trimmed.slice(2, -2))}
            </div>
          );
        }
        if (/^[-*]\s+/.test(trimmed)) {
          return (
            <div key={i} className="rich-li">
              <span className="rich-dot" aria-hidden="true">
                •
              </span>
              <span>{inlineNodes(trimmed.replace(/^[-*]\s+/, ''))}</span>
            </div>
          );
        }
        if (/^\d+[.)]\s+/.test(trimmed)) {
          return (
            <div key={i} className="rich-li">
              <span>{inlineNodes(trimmed)}</span>
            </div>
          );
        }
        return (
          <div key={i} className="rich-p">
            {inlineNodes(trimmed)}
          </div>
        );
      })}
    </div>
  );
}

interface MessageBodyProps {
  msg: ChatMsg;
  request: string;
  robot: Robot;
  onSave?: (code: string, request: string, undoFix?: AppliedAiFix) => boolean;
  onPreview?: (code: string) => void;
  onApplyFix?: (fixed: string, fix: AppliedAiFix, codeIndex: number) => void;
  onUndoFix?: (fix: AppliedAiFix, codeIndex: number) => void;
  onRetry?: () => void;
}

function MessageBody({ msg, request, robot, onSave, onPreview, onApplyFix, onUndoFix, onRetry }: MessageBodyProps) {
  if (msg.role === 'user') {
    return (
      <article className="msg user">
        <div className="msg-body">{msg.content}</div>
      </article>
    );
  }
  const parts = splitCodeBlocks(msg.content);
  let codeIndex = -1;
  const info = MODE[msg.mode] ?? MODE.code;
  const source = msg.local ? 'Built-in generator' : providerLabel(msg.provider);
  return (
    <article className={msg.error ? 'msg assistant error' : 'msg assistant'}>
      <div className="msg-meta">
        <span className={`mode-badge badge-${msg.mode}`}>{info.badge}</span>
        <span className="msg-who">
          {info.role}
          {source ? ` · ${source}` : ''}
        </span>
      </div>
      <div className="msg-body">
        {parts.map((part, i) => {
          if (part.type !== 'code') return <RichText key={i} text={part.text} />;
          codeIndex += 1;
          const blockIndex = codeIndex;
          const undoFix = msg.codeUndo?.[String(blockIndex)] ?? null;
          return (
            <CodeBlock
              key={i}
              code={part.code}
              lang={part.lang || 'python'}
              robot={robot}
              undoFix={undoFix}
              onSave={
                onSave
                  ? (code) => onSave(code, request, undoFix && undoFix.fixed === code ? undoFix : undefined)
                  : undefined
              }
              onPreview={onPreview}
              onApplyFix={onApplyFix ? (fixed, fix) => onApplyFix(fixed, fix, blockIndex) : undefined}
              onUndoFix={onUndoFix ? (fix) => onUndoFix(fix, blockIndex) : undefined}
            />
          );
        })}
        {msg.sources && msg.sources.length > 0 && (
          <div className="msg-sources">
            <span className="sources-label">Sources</span>
            {msg.sources.map((s, i) => (
              <a key={i} href={s.url} target="_blank" rel="noreferrer noopener">
                {i + 1}. {s.title}
              </a>
            ))}
          </div>
        )}
      </div>
      {msg.error && onRetry && (
        <button type="button" className="btn retry-btn" onClick={onRetry}>
          Try again
        </button>
      )}
    </article>
  );
}

export function AiView({
  robot,
  status,
  statusChecked,
  offline,
  onRefreshStatus,
  messages,
  setMessages,
  onClearChat,
  onSaveProgram,
  onPreviewCode,
  onApplyChatFix,
  onUndoChatFix,
}: Props) {
  const [mode, setMode] = useState<AiMode>('code');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [matchMode, setMatchMode] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const aliveRef = useRef(true);

  const platform = robotPlatform(robot);
  const isV5 = platform === 'v5';

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, busy, robot.id]);

  useEffect(() => {
    if (!isV5) setMatchMode(false);
  }, [isV5]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  function localAssistantReply(m: AiMode, text: string, aiNote?: string, match?: boolean): ChatMsg {
    const local = localGenerateCode(robot, text, { match: Boolean(match) });
    const intro = aiNote
      ? m === 'blend'
        ? `**Blend Mode (built-in)**\n${aiNote} The built-in VEX generator made this plan and code instead.`
        : `**Built-in code generator**\n${aiNote} The built-in VEX generator made this code instead.`
      : m === 'blend'
        ? '**Blend Mode (built-in)**\nNo AI key is set. Both the VEX Coach plan and the code come from the built-in VEX generator.'
        : '**Built-in code generator**\nNo AI key is set. This code came from the built-in VEX generator, not an AI model.';
    const content = `${intro}\n\n\`\`\`python\n${local.code.replace(/\n+$/, '')}\n\`\`\`\n\n${local.explanation}`;
    return { id: newId(), role: 'assistant', mode: m, content, ts: Date.now(), provider: 'builtin', local: true };
  }

  async function send(textOverride?: string, base?: ChatMsg[]) {
    const text = (textOverride ?? input).trim();
    if (!text || busy) return;
    setInput('');
    const modeAtSend = mode;
    const matchAtSend = matchMode && isV5 && (modeAtSend === 'code' || modeAtSend === 'blend');
    const userMsg: ChatMsg = { id: newId(), role: 'user', mode: modeAtSend, content: text, ts: Date.now() };
    const history = [...(base ?? messages), userMsg];
    setMessages(() => history);
    setBusy(true);
    if (modeAtSend === 'code' || modeAtSend === 'blend') {
      // Built-in replies need no network. Try the AI server when a key is configured,
      // or while the status is still loading (the server falls back cleanly if it has no key).
      const aiExpected = !offline && (hasLlm(status) || !statusChecked);
      if (!aiExpected) {
        setMessages((prev) => [
          ...prev,
          localAssistantReply(modeAtSend, text, offline ? OFFLINE_AI_CODE_NOTE : undefined, matchAtSend),
        ]);
        setBusy(false);
        inputRef.current?.focus();
        return;
      }
    }
    if (offline) {
      // VEX Chat and Search need the AI server. Tell the user why right away.
      const note: ChatMsg = {
        id: newId(),
        role: 'assistant',
        mode: modeAtSend,
        content: helpText(modeAtSend, undefined, 'network', status, true),
        ts: Date.now(),
        error: true,
      };
      setMessages((prev) => [...prev, note]);
      setBusy(false);
      inputRef.current?.focus();
      return;
    }
    const turns: ChatTurn[] = history.slice(-12).map((m) => ({ role: m.role, content: m.content }));
    const controller = new AbortController();
    abortRef.current = controller;
    const res = await aiChat(
      { mode: modeAtSend, messages: turns, robotText: robotContext(robot), match: matchAtSend || undefined },
      controller.signal,
    );
    abortRef.current = null;
    // Leaving the AI view cancels the request. Do not add a fake "Stopped" reply for that.
    if (!aliveRef.current) return;
    let reply: ChatMsg;
    if (res.ok && res.reply) {
      reply = {
        id: newId(),
        role: 'assistant',
        mode: modeAtSend,
        content: res.reply,
        ts: Date.now(),
        provider: res.provider,
        model: res.model,
        sources: res.sources && res.sources.length ? res.sources : undefined,
      };
    } else if (res.code === 'aborted') {
      reply = {
        id: newId(),
        role: 'assistant',
        mode: modeAtSend,
        content: '**Stopped**\nYou stopped this reply before it finished.',
        ts: Date.now(),
        error: true,
      };
    } else if (modeAtSend === 'code' || modeAtSend === 'blend') {
      // AI failed (limit used up, network, bad key): fall back to the built-in generator.
      const note = res.code !== 'no_provider' && res.error ? `The AI request failed: ${res.error}` : undefined;
      reply = localAssistantReply(modeAtSend, text, note, matchAtSend);
    } else {
      reply = {
        id: newId(),
        role: 'assistant',
        mode: modeAtSend,
        content: helpText(modeAtSend, res.error, res.code, status, false),
        ts: Date.now(),
        error: true,
      };
    }
    setMessages((prev) => [...prev, reply]);
    setBusy(false);
    inputRef.current?.focus();
  }

  function stop() {
    abortRef.current?.abort();
  }

  function retry(msgId: string) {
    if (busy) return;
    const idx = messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const msg = messages[idx];
    if (msg.role !== 'assistant' || !msg.error) return;
    let u = idx - 1;
    while (u >= 0 && messages[u].role !== 'user') u -= 1;
    if (u < 0) return;
    const base = messages.slice(0, u);
    void send(messages[u].content, base);
  }

  const info = MODE[mode];
  const chip = modeStatus(mode, status, statusChecked, offline);

  return (
    <main className="ai-view">
      <section className="panel ai-chat" aria-label="AI chat">
        <div className="ai-modes" role="tablist" aria-label="AI modes">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={mode === m.id}
              className={mode === m.id ? 'ai-mode active' : 'ai-mode'}
              onClick={() => {
                setMode(m.id);
                inputRef.current?.focus();
              }}
            >
              <span className={`mode-badge badge-${m.id}`}>{m.badge}</span>
              <span className="ai-mode-text">
                <span className="ai-mode-label">{m.label}</span>
                <span className="ai-mode-role">{m.short}</span>
              </span>
            </button>
          ))}
        </div>

        <div className="ai-subbar">
          <p className="ai-desc">{info.desc}</p>
          <span className={`status-pill tone-${chip.tone}`}>{chip.text}</span>
        </div>

        <div className="ai-messages" ref={listRef}>
          {messages.length === 0 ? (
            <div className="ai-empty">
              <h3>{info.emptyTitle}</h3>
              <p>
                {robot.parts.length === 0
                  ? 'Your grid is empty. Add parts in the Builder first, or ask a question anyway.'
                  : `I can see your robot: ${robot.parts.length} part(s), ${platformName(platform)}.`}
              </p>
              <div className="chip-grid">
                {info.chips.map((c) => (
                  <button key={c} type="button" className="chip" onClick={() => void send(c)} disabled={busy}>
                    {c}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m, i) => {
              let request = '';
              for (let j = i - 1; j >= 0; j -= 1) {
                if (messages[j].role === 'user') {
                  request = messages[j].content;
                  break;
                }
              }
              const isLast = i === messages.length - 1;
              return (
                <MessageBody
                  key={m.id}
                  msg={m}
                  request={request}
                  robot={robot}
                  onSave={onSaveProgram}
                  onPreview={onPreviewCode}
                  onApplyFix={(fixed, fix, codeIndex) => onApplyChatFix(m.id, codeIndex, fixed, fix)}
                  onUndoFix={(fix, codeIndex) => onUndoChatFix(m.id, codeIndex, fix)}
                  onRetry={m.error && isLast && !busy ? () => retry(m.id) : undefined}
                />
              );
            })
          )}
          {busy && (
            <div className="msg assistant thinking" role="status">
              <span className="thinking-dot" />
              <span className="thinking-dot" />
              <span className="thinking-dot" />
              <span className="thinking-text">
                {mode === 'blend' ? 'VEX Coach is planning, then Code Mode writes it…' : 'Thinking…'}
              </span>
            </div>
          )}
        </div>

        {(mode === 'code' || mode === 'blend') && (
          <div className="ai-options">
            {isV5 ? (
              <label className="toggle-row">
                <input
                  type="checkbox"
                  checked={matchMode}
                  disabled={busy}
                  onChange={(e) => setMatchMode(e.target.checked)}
                />
                <span>Match program: self-driving (autonomous) + driver control (V5 only)</span>
              </label>
            ) : (
              <span className="toggle-note">Match programs need V5. This robot uses IQ, so Code Mode writes a normal IQ program.</span>
            )}
          </div>
        )}

        <form
          className="ai-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            ref={inputRef}
            className="ai-input"
            rows={2}
            value={input}
            placeholder={info.placeholder}
            aria-label="Message"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
          {busy ? (
            <button type="button" className="btn ai-send" onClick={stop}>
              Stop
            </button>
          ) : (
            <button type="submit" className="btn primary ai-send" disabled={!input.trim()}>
              {mode === 'code' || mode === 'blend' ? 'Generate' : 'Send'}
            </button>
          )}
        </form>
        <p className="ai-foot">
          Enter sends · Shift+Enter adds a new line · Stop cancels a reply · The robot context on the right is sent with each
          message.
        </p>
      </section>

      <aside className="panel ai-side" aria-label="AI context and setup">
        <div className="panel-head">
          <h2>Robot context</h2>
          <p>Sent with every message, so answers use your real parts, ports, and motor roles.</p>
        </div>
        <pre className="ctx-box">{robotContext(robot)}</pre>

        <div className="panel-head">
          <h2>AI setup</h2>
          <p>
            Keys stay on the server. Add them to <code className="inline-code">.env</code> or project secrets, then restart.
          </p>
        </div>
        <ul className="key-list">
          {SETUP_ROWS.map((row) => {
            const on = Boolean(status && status.providers[row.id]);
            return (
              <li key={row.id} className="key-row">
                <div className="key-main">
                  <span className="key-env">{row.env}</span>
                  <span className="key-use">{row.use}</span>
                </div>
                <span className={on ? 'key-state on' : 'key-state off'}>{on ? 'Connected' : 'Not set'}</span>
              </li>
            );
          })}
        </ul>
        <p className="side-note">
          {offline
            ? 'You are offline. AI needs internet. Code Mode and Blend still make code with the built-in generator.'
            : status
              ? hasLlm(status)
                ? 'AI keys are connected. Free daily limits can run out; Code Mode then falls back to the built-in generator.'
                : 'No AI key yet. Code Mode and Blend still make VEXcode code with the built-in generator.'
              : 'The AI server is not answering. Code Mode still works with the built-in generator.'}
        </p>
        <div className="side-actions">
          <button type="button" className="btn" onClick={onRefreshStatus}>
            Refresh status
          </button>
          <button type="button" className="btn" onClick={onClearChat} disabled={messages.length === 0 || busy}>
            Clear chat
          </button>
        </div>
      </aside>
    </main>
  );
}
