import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { AiStatus } from '../api';
import { aiDesign } from '../api';
import type { DesignLayout } from '../design';
import { designCatalog, designMotorRoles, designPreviewRobot, localDesignLayout, sanitizeDesignLayout } from '../design';
import { robotContext } from '../codegen';
import { CATEGORY_META, getPart, robotCounts } from '../parts';
import { motorRoleLabel } from '../robotCheck';
import type { Robot } from '../types';
import { OFFLINE_NOTE } from '../offline';
import { DesignPreview } from './DesignPreview';
import { PartArt } from './PartArt';

interface Props {
  robot: Robot;
  status: AiStatus | null;
  statusChecked: boolean;
  /** True when the device has no internet connection. */
  offline: boolean;
  onRefreshStatus: () => void;
  onApply: (layout: DesignLayout) => void;
}

interface DesignResult {
  layout: DesignLayout;
  source: 'ai' | 'builtin';
  provider?: string;
  model?: string;
  note?: string;
}

const EXAMPLES = [
  'A V5 robot with two drive motors, an arm, an intake, a gyro, and a distance sensor',
  'A simple V5 test robot with two drive motors and a gyro',
  'An IQ robot with two drive motors, an arm, a gyro, and a distance sensor',
  'A V5 robot with mecanum wheels, a claw, a color sensor, and a bumper',
];

const PROVIDER_NAMES: Record<string, string> = {
  gemini: 'Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  exa: 'Exa',
};

function providerLabel(provider?: string): string {
  if (!provider) return 'AI';
  return provider
    .split('+')
    .map((s) => s.trim())
    .map((s) => PROVIDER_NAMES[s] || s)
    .join(' + ');
}

function hasLlm(status: AiStatus | null): boolean {
  return Boolean(status && (status.providers.gemini || status.providers.groq || status.providers.openrouter));
}

export function DesignView({ robot, status, statusChecked, offline, onRefreshStatus, onApply }: Props) {
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DesignResult | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const llmReady = hasLlm(status);
  const pill = offline
    ? { text: OFFLINE_NOTE, tone: 'warn' as const }
    : !statusChecked
      ? { text: 'Checking AI', tone: 'muted' as const }
      : llmReady
        ? { text: 'AI ready', tone: 'ok' as const }
        : { text: 'Built-in design partner', tone: 'ok' as const };

  async function generate(textOverride?: string) {
    const text = (textOverride ?? input).trim();
    if (!text || busy) return;
    if (textOverride !== undefined) setInput(textOverride);
    setBusy(true);
    let next: DesignResult;

    if (offline || (!llmReady && statusChecked)) {
      // No connection, no key, or no AI server: the built-in partner needs no network.
      next = {
        layout: localDesignLayout(text),
        source: 'builtin',
        ...(offline
          ? { note: 'You are offline, so AI needs internet. The built-in design partner made this layout.' }
          : status
            ? {}
            : { note: 'The AI server is not reachable, so the built-in design partner made this layout.' }),
      };
    } else {
      const controller = new AbortController();
      abortRef.current = controller;
      const res = await aiDesign(
        { description: text, robotText: robotContext(robot), catalog: designCatalog() },
        controller.signal,
      );
      if (controller.signal.aborted) {
        abortRef.current = null;
        if (aliveRef.current) setBusy(false);
        return;
      }
      if (!aliveRef.current) return;
      abortRef.current = null;
      const aiLayout = res.ok && res.layout ? sanitizeDesignLayout(res.layout) : null;
      if (aiLayout) {
        next = { layout: aiLayout, source: 'ai', provider: res.provider, model: res.model };
      } else {
        let note: string;
        if (res.code === 'no_provider') {
          note = 'No AI key is set, so the built-in design partner made this layout.';
        } else if (res.ok) {
          note = 'The AI layout was not usable, so the built-in design partner made this one.';
        } else {
          const reason = (res.error || '').replace(/[.\s]+$/, '');
          note = `The AI request failed${reason ? `: ${reason}` : ''}. The built-in design partner made this layout instead.`;
        }
        next = { layout: localDesignLayout(text), source: 'builtin', note };
      }
    }

    if (!aliveRef.current) return;
    setBusy(false);
    setResult(next);
    inputRef.current?.focus();
  }

  function stop() {
    abortRef.current?.abort();
  }

  const preview = result ? designPreviewRobot(result.layout) : null;
  const roles = result ? designMotorRoles(result.layout) : null;
  const counts = preview ? robotCounts(preview) : null;
  const chips = (
    <div className="chip-grid design-chips">
      {EXAMPLES.map((ex) => (
        <button key={ex} type="button" className="chip" onClick={() => void generate(ex)} disabled={busy}>
          {ex}
        </button>
      ))}
    </div>
  );
  const sourceLabel = result
    ? result.source === 'ai'
      ? `AI layout · ${providerLabel(result.provider)}`
      : 'Built-in design partner'
    : '';

  return (
    <main className="design-view">
      <section className="panel design-left" aria-label="AI design partner">
        <div className="panel-head">
          <h2>AI design partner</h2>
          <p>
            Describe the robot you want in your own words. You get a layout that fits the 16 × 12 grid, with Brain ports
            and motor roles set. Apply it in one click; Undo brings your old grid back.
          </p>
        </div>

        <form
          className="design-form"
          onSubmit={(e) => {
            e.preventDefault();
            void generate();
          }}
        >
          <label className="field-label" htmlFor="design-prompt">
            Describe your robot
          </label>
          <textarea
            id="design-prompt"
            ref={inputRef}
            className="ai-input design-input"
            rows={3}
            maxLength={600}
            value={input}
            placeholder="For example: A V5 robot with two drive motors, an arm, an intake, a gyro, and a distance sensor."
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void generate();
              }
            }}
          />
          <div className="design-form-row">
            <span className={`status-pill tone-${pill.tone}`}>{pill.text}</span>
            <div className="design-form-actions">
              {busy ? (
                <button
                  key="design-stop"
                  type="button"
                  className="btn design-submit"
                  onClick={(e) => {
                    e.preventDefault();
                    stop();
                  }}
                >
                  Stop
                </button>
              ) : (
                <button key="design-submit" type="submit" className="btn primary design-submit" disabled={!input.trim()}>
                  Design robot
                </button>
              )}
            </div>
          </div>
        </form>

        {!result && chips}

        <div className="design-stage">
          {result ? (
            <DesignPreview layout={result.layout} />
          ) : (
            <div className="design-empty">
              <div className="design-empty-art" aria-hidden="true" />
              <strong>No layout yet</strong>
              <span>
                Type what you want, then press Design robot. Your preview shows parts on the grid, with ports and motor
                roles.
              </span>
            </div>
          )}
          {busy && (
            <div className="design-busy" role="status">
              <span className="spinner" aria-hidden="true" />
              Designing your robot…
            </div>
          )}
        </div>

        {result && (
          <div className="design-apply">
            <button type="button" className="btn primary" onClick={() => onApply(result.layout)} disabled={busy}>
              Apply to grid
            </button>
            <p className="design-apply-hint">
              Replaces the parts on <strong>{robot.name || 'Untitled Robot'}</strong>. Press Undo (Ctrl+Z) to bring the old
              grid back.
            </p>
          </div>
        )}
        {result && chips}

        <p className="canvas-foot design-foot">
          Every layout is checked before it shows: one kit, one Brain, parts inside the grid with no overlaps, unique Brain
          ports, and clear motor roles.
        </p>
      </section>

      <aside className="panel design-right" aria-label="Design details">
        {result && preview && counts && roles ? (
          <>
            <div className="panel-head">
              <h2>{result.layout.title}</h2>
              <p>{result.layout.summary}</p>
            </div>
            <p className="design-source">
              {result.layout.platform === 'v5' ? 'VEX V5' : 'VEX IQ (2nd gen)'} layout · {sourceLabel}
            </p>
            {result.note && <div className="notice">{result.note}</div>}
            <div className="design-check">
              <span className="design-check-dot" aria-hidden="true" />
              Layout check passed: grid fit, unique ports, and motor roles.
            </div>
            <div className="design-counts">
              <span>
                <strong>{counts.parts}</strong> parts
              </span>
              <span>
                <strong>{counts.motors}</strong> motors
              </span>
              <span>
                <strong>{counts.sensors}</strong> sensors
              </span>
            </div>
            <ul className="design-list">
              {result.layout.parts.map((p, i) => {
                const part = getPart(p.partId);
                if (!part) return null;
                const roleInfo = part.category === 'motor' ? roles?.get(i) : undefined;
                return (
                  <li key={i} className="design-row">
                    <span
                      className="part-pic small"
                      style={{ '--part-accent': CATEGORY_META[part.category].color } as CSSProperties}
                    >
                      <PartArt partId={part.id} rotation={p.rotation} />
                    </span>
                    <div className="design-row-info">
                      <span className="design-row-name">{p.label}</span>
                      <span className="design-row-meta">
                        {part.name} · {part.kit}
                      </span>
                    </div>
                    <div className="design-row-tags">
                      {p.port && <span className="design-tag port">Port {p.port}</span>}
                      {roleInfo && (
                        <span className={`design-tag role role-${roleInfo.role}`}>
                          Role: {motorRoleLabel(roleInfo.role)}
                          {roleInfo.auto ? ' (auto)' : ''}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            {result.layout.notes.length > 0 && (
              <div className="design-notes">
                <h3>Design notes</h3>
                <ul>
                  {result.layout.notes.map((note, i) => (
                    <li key={i}>{note}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="panel-head">
              <h2>What applying does</h2>
              <p>Describe the robot in words. The design partner turns it into a plan you can check before you apply it.</p>
            </div>
            <div className="design-result-empty">
              <strong>Layout preview details show here.</strong>
              <ul>
                <li>A layout that fits on the 16 × 12 grid with no overlaps.</li>
                <li>Brain ports for every motor and sensor (V5: 1 to 21, IQ: 1 to 12).</li>
                <li>Motor roles set: left drive, right drive, arm, and intake.</li>
                <li>Apply puts the parts on the grid in one click. Undo brings the old grid back.</li>
              </ul>
            </div>
            {offline && (
              <p className="design-setup-note">
                {OFFLINE_NOTE}. The built-in design partner still works, with no connection.
              </p>
            )}
            {!offline && statusChecked && !status && (
              <p className="design-setup-note">
                The AI server is not reachable. The built-in design partner still works.
                <button type="button" className="link-btn" onClick={onRefreshStatus}>
                  Refresh status
                </button>
              </p>
            )}
            {!offline && statusChecked && status && !llmReady && (
              <p className="design-setup-note">
                No AI key is set, so the built-in design partner makes the layouts. Add a key on the server (like{' '}
                <code className="inline-code">GEMINI_API_KEY</code>) to let the AI write them.
                <button type="button" className="link-btn" onClick={onRefreshStatus}>
                  Refresh status
                </button>
              </p>
            )}
          </>
        )}
      </aside>
    </main>
  );
}
