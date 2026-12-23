import { useEffect, useRef, useState } from 'react';
import { copyText } from '../clipboard';

interface Props {
  code: string;
  lang?: string;
  /** Save this code to the robot's Programs list. Return false when it was not saved. */
  onSave?: (code: string) => boolean | void;
  /** Dry run this code on the Builder grid. */
  onPreview?: (code: string) => void;
}

export function CodeBlock({ code, lang = 'python', onSave, onPreview }: Props) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState(false);
  const copyTimer = useRef<number | null>(null);
  const saveTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    };
  }, []);

  async function onCopy() {
    const ok = await copyText(code);
    setFailed(!ok);
    if (!ok) return;
    setCopied(true);
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
  }

  function onSaveClick() {
    if (!onSave) return;
    const ok = onSave(code);
    if (ok === false) {
      setSaved(false);
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      return;
    }
    setSaved(true);
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => setSaved(false), 1800);
  }

  const isPython = !lang || lang === 'python' || lang === 'py';
  const langLabel = isPython ? 'VEXcode Python' : lang ? lang.toUpperCase() : 'Code';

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
              className={saved ? 'copy-btn done' : 'copy-btn ghost'}
              onClick={onSaveClick}
              aria-label={saved ? 'Saved to Programs' : 'Save code to Programs'}
            >
              {saved ? 'Saved!' : 'Save'}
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
      <pre className="code-pre" tabIndex={0} aria-label={`${langLabel} code`}>
        <code>{code}</code>
      </pre>
    </div>
  );
}
