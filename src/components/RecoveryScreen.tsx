import { useEffect, useRef } from 'react';
import { RECOVERY_HEADING, RECOVERY_HINT, RECOVERY_MESSAGE, RECOVERY_RELOAD_LABEL } from '../recovery';

interface Props {
  onReload: () => void;
}

/**
 * Full-screen note shown when VEX Lab cannot load or crashes.
 * Its styles are in index.html, so the same screen works with only the page HTML.
 */
export function RecoveryScreen({ onReload }: Props) {
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // Hide the static recovery screen in index.html when React shows this one.
    window.__vexlabLoadGuard?.ready();
    buttonRef.current?.focus();
  }, []);

  return (
    <div className="vex-recovery" role="alert">
      <div className="vex-recovery-card">
        <h1>{RECOVERY_HEADING}</h1>
        <p className="vex-recovery-text">{RECOVERY_MESSAGE}</p>
        <p className="vex-recovery-hint">{RECOVERY_HINT}</p>
        <button ref={buttonRef} type="button" className="vex-recovery-btn" onClick={onReload}>
          {RECOVERY_RELOAD_LABEL}
        </button>
      </div>
    </div>
  );
}
