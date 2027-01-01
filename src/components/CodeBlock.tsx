import { useEffect, useMemo, useRef, useState } from 'react';
import { aiFix } from '../api';
import { copyText } from '../clipboard';
import { checkCode } from '../codeCheck';
import { robotContext } from '../codegen';
import { makeFix } from '../fixUndo';
import { localFixCode } from '../localFix';
import { newId } from '../storage';
import type { AppliedAiFix, Robot } from '../types';
import { CodeDiff } from './CodeDiff';
import { tokenizePythonLine } from '../pythonHighlight';

interface Props {
  code: string;
  lang?: string;
  /** Run the code checker against this robot's parts and ports. */
  robot?: Robot;
  /** Save this code to the robot's Programs list. Return false when it was not saved. */
  onSave?: (code: string) => boolean | void;
  /** Dry run this code on the Builder grid. */
  onPreview?: (code: string) => void;
  /** Undo record for the last AI fix on this code, kept by the parent. */
  undoFix?: AppliedAiFix | null;
  /** Apply fixed code from AI and save its undo record. */
  onApplyFix?: (fixed: string, fix: AppliedAiFix) => void;
  /** Restore the code from before the AI fix. */
  onUndoFix?: (fix: AppliedAiFix) => void;
}

export function CodeBlock({ code, lang = 'python', robot, onSave, onPreview, undoFix = null, onApplyFix, onUndoFix }: Props) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState(false);
  const [confirmSave, setConfirmSave] = useState(false);
  const [fixBusy, setFixBusy] = useState(false);
  const [fixError, setFixError] = useState<string | null>(null);
  const [fixNote, setFixNote] = useState<string | null>(null);
  const [pendingFix, setPendingFix] = useState<{
    robotId: string;
    fixed: string;
    source: 'ai' | 'quick';
    changes: string[];
  } | null>(null);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const copyTimer = useRef<number | null>(null);
  const saveTimer = useRef<number | null>(null);
  const fixAbort = useRef<AbortController | null>(null);
  /** Code we expect from our own fix or undo action, so its note stays visible on the next render. */
  const expectedCodeRef = useRef<string | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);
  const checkRef = useRef<HTMLDivElement | null>(null);

  const isPython = !lang || lang === 'python' || lang === 'py';
  const langLabel = isPython ? 'VEXcode Python' : lang ? lang.toUpperCase() : 'Code';
  const check = useMemo(() => (robot && isPython ? checkCode(robot, code) : null), [robot, code, isPython]);
  const problems = check && check.applicable ? check.warnings : [];
  const errorCount = problems.filter((w) => w.level === 'error').length;
  const warnCount = problems.length - errorCount;
  const hasProblems = problems.length > 0;
  const canUndoFix = Boolean(onUndoFix && undoFix && code === undoFix.fixed);

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      fixAbort.current?.abort();
    };
  }, []);

  useEffect(() => {
    fixAbort.current?.abort();
    fixAbort.current = null;
    setFixBusy(false);
    setSaved(false);
    setConfirmSave(false);
    setActiveLine(null);
    setFixError(null);
    setPendingFix(null);
    if (expectedCodeRef.current !== code) {
      expectedCodeRef.current = null;
      setFixNote(null);
    }
  }, [code]);

  useEffect(() => {
    if (activeLine === null) return;
    preRef.current?.querySelector('.code-line.active')?.scrollIntoView({ block: 'nearest' });
  }, [activeLine]);

  async function onCopy() {
    const ok = await copyText(code);
    setFailed(!ok);
    if (!ok) return;
    setCopied(true);
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
  }

  async function onFix() {
    if (!robot || !hasProblems || !onApplyFix || fixBusy) return;
    const controller = new AbortController();
    fixAbort.current = controller;
    setFixBusy(true);
    setFixError(null);
    setFixNote(null);
    const res = await aiFix(
      {
        code,
        robotText: robotContext(robot),
        warnings: problems.map((w) => ({ line: w.line, level: w.level, message: w.message })),
      },
      controller.signal,
    );
    if (controller.signal.aborted) return;
    fixAbort.current = null;
    setFixBusy(false);
    if (!res.ok || !res.fixed) {
      setFixError(res.error || 'The AI fix failed. Try again.');
      return;
    }
    const fixed = res.fixed.replace(/\r\n?/g, '\n').trim();
    if (fixed === code.trim()) {
      setFixNote('AI returned the same code. Try again or fix the lines by hand.');
      return;
    }
    setPendingFix({ robotId: robot.id, fixed, source: 'ai', changes: [] });
    setFixNote('Review the AI changes, then use or cancel the fix.');
  }

  function onQuickFix() {
    if (!robot || !hasProblems || !onApplyFix || fixBusy || pendingFix) return;
    setFixError(null);
    setFixNote(null);
    const res = localFixCode(robot, code);
    if (!res.ok) {
      setFixError(res.reason);
      return;
    }
    const fixed = res.code.replace(/\r\n?/g, '\n').trim();
    if (fixed === code.trim()) {
      setFixNote('The simple fix made no change. Use Fix with AI or edit the code by hand.');
      return;
    }
    setPendingFix({ robotId: robot.id, fixed, source: 'quick', changes: res.changes });
    setFixNote('Review the simple fix, then use or cancel it.');
  }

  function acceptPendingFix() {
    const pending = pendingFix;
    if (!pending || !onApplyFix || fixBusy) return;
    if (!robot || robot.id !== pending.robotId) {
      setPendingFix(null);
      setFixError('The robot changed. Run the fix again.');
      return;
    }
    const fix: AppliedAiFix = makeFix(code, pending.fixed, undoFix, newId());
    expectedCodeRef.current = pending.fixed;
    setPendingFix(null);
    setFixError(null);
    onApplyFix(pending.fixed, fix);
    setFixNote(
      pending.source === 'quick'
        ? 'Quick fix updated the code. Review it, then save, download, or dry run.'
        : 'AI updated the code. Review it, then save, download, or dry run.',
    );
    window.requestAnimationFrame(() => preRef.current?.focus({ preventScroll: true }));
  }

  function cancelPendingFix() {
    if (!pendingFix) return;
    setPendingFix(null);
    setFixError(null);
    setFixNote('Fix canceled. The code was not changed.');
    window.requestAnimationFrame(() => preRef.current?.focus({ preventScroll: true }));
  }

  function onUndoFixClick() {
    if (!undoFix || !onUndoFix || fixBusy || code !== undoFix.fixed) return;
    expectedCodeRef.current = undoFix.before;
    setFixError(null);
    setPendingFix(null);
    setFixNote('Restored the code from before the fix.');
    onUndoFix(undoFix);
    preRef.current?.focus({ preventScroll: true });
  }

  function onSaveClick() {
    if (!onSave) return;
    if (hasProblems && !confirmSave) {
      setConfirmSave(true);
      checkRef.current?.scrollIntoView({ block: 'nearest' });
      return;
    }
    const ok = onSave(code);
    setConfirmSave(false);
    if (ok === false) {
      setSaved(false);
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      return;
    }
    setSaved(true);
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => setSaved(false), 1800);
  }

  const summary = hasProblems
    ? `${[
        errorCount > 0 ? `${errorCount} ${errorCount === 1 ? 'error' : 'errors'}` : '',
        warnCount > 0 ? `${warnCount} ${warnCount === 1 ? 'warning' : 'warnings'}` : '',
      ]
        .filter(Boolean)
        .join(' · ')} before you save or download.`
    : 'No problems found. This code matches the robot parts and ports.';

  return (
    <div className="code-block">
      <div className="code-head">
        <span className="code-lang">{langLabel}</span>
        <div className="code-actions">
          {isPython && onPreview && (
            <button
              type="button"
              className="copy-btn ghost"
              onClick={() => onPreview(code)}
              aria-label="Dry run this code on the grid"
            >
              Dry run
            </button>
          )}
          {isPython && onSave && (
            <button
              type="button"
              className={confirmSave ? 'copy-btn warn' : saved ? 'copy-btn done' : 'copy-btn ghost'}
              onClick={onSaveClick}
              aria-label={confirmSave ? 'Save anyway with code check problems' : saved ? 'Saved to Programs' : 'Save code to Programs'}
              title={confirmSave ? 'Press again to save the code with code check problems.' : undefined}
            >
              {confirmSave ? 'Save anyway' : saved ? 'Saved!' : 'Save'}
            </button>
          )}
          <button
            type="button"
            className={copied ? 'copy-btn done' : 'copy-btn'}
            onClick={onCopy}
            aria-label={copied ? 'Code copied' : 'Copy code'}
          >
            {copied ? 'Copied!' : failed ? 'Press Ctrl+C' : 'Copy code'}
          </button>
        </div>
      </div>
      {pendingFix ? (
        <CodeDiff
          before={code}
          after={pendingFix.fixed}
          note={
            pendingFix.source === 'quick'
              ? pendingFix.changes.join(' ')
              : 'AI changed the code to fix the problems.'
          }
          busy={fixBusy}
          onAccept={acceptPendingFix}
          onCancel={cancelPendingFix}
        />
      ) : (
        <pre className="code-pre" tabIndex={0} aria-label={`${langLabel} code`} ref={preRef}>
          <code>
            {code.split('\n').map((line, i) => (
              <span key={i} className={activeLine === i + 1 ? 'code-line active' : 'code-line'}>
                {line ? (
                  isPython ? (
                    tokenizePythonLine(line).map((tok, k) =>
                      tok.kind === 'plain' ? (
                        <span key={k}>{tok.text}</span>
                      ) : (
                        <span key={k} className={`tok-${tok.kind}`}>
                          {tok.text}
                        </span>
                      ),
                    )
                  ) : (
                    line
                  )
                ) : (
                  ' '
                )}
              </span>
            ))}
          </code>
        </pre>
      )}
      {(fixError || fixNote || canUndoFix) && (
        <div className="code-fix-bar">
          <div className="code-fix-copy">
            {fixError && (
              <p className="code-fix-msg error" role="alert">
                {fixError}
              </p>
            )}
            {fixNote && (
              <p className="code-fix-msg ok" role="status">
                {fixNote}
              </p>
            )}
          </div>
          {canUndoFix && (
            <button
              type="button"
              className="copy-btn ghost code-undo-btn"
              onClick={onUndoFixClick}
              disabled={fixBusy || Boolean(pendingFix)}
              title="Restore the code from before this fix"
            >
              Undo fix
            </button>
          )}
        </div>
      )}
      {check && check.applicable && (
        <div ref={checkRef} className={`code-check ${hasProblems ? (errorCount > 0 ? 'bad' : 'warn') : 'ok'}`}>
          <div className="code-check-head">
            <span className="code-check-title">
              <span className="code-check-dot" aria-hidden="true" />
              Code check
            </span>
            <span className="code-check-summary">{summary}</span>
            {hasProblems && onApplyFix && robot && (
              <>
                <button
                  type="button"
                  className="copy-btn ghost quick-fix-btn"
                  onClick={onQuickFix}
                  disabled={fixBusy || Boolean(pendingFix)}
                  title="Fix simple code problems without AI"
                >
                  Quick fix
                </button>
                <button
                  type="button"
                  className="copy-btn ghost ai-fix-btn"
                  onClick={() => void onFix()}
                  disabled={fixBusy || Boolean(pendingFix)}
                  title="Ask AI to fix these problems and update this code"
                >
                  {fixBusy ? 'Fixing…' : 'Fix with AI'}
                </button>
              </>
            )}
          </div>
          {hasProblems && (
            <ul className="code-warnings">
              {problems.map((w, i) => (
                <li key={`${w.line}-${i}`}>
                  <button
                    type="button"
                    className={`code-warning ${w.level}${activeLine === w.line ? ' active' : ''}`}
                    onClick={() => setActiveLine((cur) => (cur === w.line ? null : w.line))}
                    title="Show this line in the code"
                  >
                    <span className="code-warning-line">Line {w.line}</span>
                    <span className="code-warning-text">{w.message}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
