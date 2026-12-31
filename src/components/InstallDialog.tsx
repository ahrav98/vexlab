import { useEffect, useRef, useState } from 'react';
import {
  INSTALLED_NOTE,
  INSTALL_LABEL,
  INSTALL_TITLE,
  IPHONE_INSTALL_STEPS,
  installSteps,
  readPlatform,
} from '../install';
import type { InstallPlatform } from '../install';
import { OFFLINE_NEEDS_TEXT, OFFLINE_NOTE, OFFLINE_WORKS_TEXT } from '../offline';
import { useInstall } from '../useInstall';
import './install.css';

interface Props {
  onClose: () => void;
}

/** Window with the install button, short iPhone steps, and what works offline. */
export function InstallDialog({ onClose }: Props) {
  const install = useInstall();
  const [platform] = useState<InstallPlatform>(() => readPlatform());
  const dialogRef = useRef<HTMLDivElement>(null);
  const installBtnRef = useRef<HTMLButtonElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  // Focus the main action (or Close when there is no install prompt) and put focus back on the opener when done.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const target = installBtnRef.current ?? closeBtnRef.current;
    target?.focus();
    return () => {
      if (previous && previous.isConnected) previous.focus();
    };
  }, []);

  // The Install app button goes away after the choice. Keep focus inside the window.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) closeBtnRef.current?.focus();
  }, [install.canInstall, install.installed, install.busy]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled])'));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && dialog.contains(active);
      if (e.shiftKey) {
        if (!inside || active === first) {
          e.preventDefault();
          last.focus();
        }
      } else if (!inside || active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const primary = installSteps(platform);
  const showInstallButton = !install.installed && install.canInstall;
  // Other browsers show how to install by hand when there is no install prompt.
  const showPromptSteps = !install.installed && !install.canInstall && platform !== 'ios';
  // iPhone has no install prompt. Its steps show on every phone, and on computers for students' phones.
  const showIphoneSteps = !install.installed;

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        ref={dialogRef}
        className="modal install-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="install-head">
          <div>
            <h2 id="install-title">{INSTALL_TITLE}</h2>
            <p>Add VEX Lab to your home screen or desktop. It opens in its own window and keeps working without internet.</p>
          </div>
          <button type="button" className="icon-btn install-close" onClick={onClose} aria-label="Close install">
            ×
          </button>
        </div>

        {install.installed && (
          <p className="install-installed" role="status">
            {INSTALLED_NOTE}
          </p>
        )}

        {showInstallButton && (
          <div className="install-action">
            <button
              ref={installBtnRef}
              type="button"
              className="btn primary install-install-btn"
              onClick={() => void install.promptInstall()}
              disabled={install.busy}
            >
              {install.busy ? 'Opening install prompt…' : INSTALL_LABEL}
            </button>
            <p className="install-hint">Your browser shows a short prompt. VEX Lab then opens like an app.</p>
          </div>
        )}

        {install.message && !install.installed && (
          <p className="install-message" role="status">
            {install.message}
          </p>
        )}

        {showPromptSteps && (
          <section className="install-section" aria-labelledby="install-steps-title">
            <h3 id="install-steps-title">{primary.title}</h3>
            <ol className="install-steps">
              {primary.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </section>
        )}

        {showIphoneSteps && (
          <section className="install-section" aria-labelledby="install-iphone-title">
            <h3 id="install-iphone-title">On iPhone and iPad</h3>
            <ol className="install-steps">
              {IPHONE_INSTALL_STEPS.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="install-hint">Open this page in Safari on iPhone or iPad to add VEX Lab to the home screen.</p>
          </section>
        )}

        <section className="install-section install-offline" aria-labelledby="install-offline-title">
          <h3 id="install-offline-title">Use it offline</h3>
          <p className="install-offline-note">
            <strong>{OFFLINE_NOTE}</strong>
          </p>
          <p>
            {OFFLINE_WORKS_TEXT} {OFFLINE_NEEDS_TEXT}
          </p>
        </section>

        <div className="modal-actions">
          <button ref={closeBtnRef} type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
