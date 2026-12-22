import { useEffect, useRef, useState } from 'react';
import { copyText } from '../clipboard';

interface Props {
  code: string;
  lang?: string;
  label?: string;
}

export function CodeBlock({ code, lang = 'python', label }: Props) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  async function onCopy() {
    const ok = await copyText(code);
    setFailed(!ok);
    if (!ok) return;
    setCopied(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1800);
  }

  const langLabel =
    lang === 'python' || lang === 'py' ? 'VEXcode Python' : label || (lang ? lang.toUpperCase() : 'Code');

  return (
    <div className="code-block">
      <div className="code-head">
        <span className="code-lang">{langLabel}</span>
        <button
          type="button"
          className={copied ? 'copy-btn done' : 'copy-btn'}
          onClick={onCopy}
          aria-label={copied ? 'Code copied' : 'Copy code'}
        >
          {copied ? 'Copied!' : failed ? 'Press Ctrl+C' : 'Copy code'}
        </button>
      </div>
      <pre className="code-pre" tabIndex={0} aria-label={`${langLabel} code`}>
        <code>{code}</code>
      </pre>
    </div>
  );
}
