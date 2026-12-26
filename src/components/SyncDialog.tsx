import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { copyText } from '../clipboard';
import type { WorkspaceSync } from '../useWorkspaceSync';

interface Props {
  sync: WorkspaceSync;
  onClose: () => void;
}

type Mode = 'login' | 'register';

function statusLine(sync: WorkspaceSync): string {
  if (sync.status === 'live') {
    return sync.devices >= 2 ? `Live · ${sync.devices} connected` : 'Live · this device';
  }
  if (sync.status === 'offline') return 'Offline. Trying to reconnect…';
  return 'Connecting…';
}

export function SyncDialog({ sync, onClose }: Props) {
  const [mode, setMode] = useState<Mode>('login');
  const [name, setName] = useState(sync.user?.name ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const signedIn = Boolean(sync.user);
  const appUrl = typeof window === 'undefined' ? '' : window.location.origin + window.location.pathname;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function pickMode(next: Mode) {
    setMode(next);
    setError(null);
    setPassword('');
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Type a name for your account.');
      return;
    }
    if (!password) {
      setError('Type your password.');
      return;
    }
    setError(null);
    setBusy(true);
    const message = mode === 'login' ? await sync.signIn(cleanName, password) : await sync.register(cleanName, password);
    setBusy(false);
    if (message) {
      setError(message);
      return;
    }
    setPassword('');
    onClose();
  }

  async function copyLink() {
    const ok = await copyText(appUrl);
    setCopied(ok);
    if (ok) {
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      setError('Could not copy the link. Select the address bar and copy it by hand.');
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal sync-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sync-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="sync-title">{signedIn ? 'Live sync' : 'Sync your phone and computer'}</h2>

        {signedIn && sync.user ? (
          <>
            <div className="sync-who">
              <span className="sync-avatar" aria-hidden="true">
                {sync.user.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="sync-who-text">
                <strong>{sync.user.name}</strong>
                <span className={`sync-state sync-state-${sync.status}`} role="status">
                  <span className={`sync-dot sync-dot-${sync.status}`} aria-hidden="true" />
                  {statusLine(sync)}
                </span>
              </div>
            </div>
            <p>
              Your robots, parts, programs, and routes save to this account. Changes show on your other open devices.
            </p>
            <label className="sync-check">
              <input
                type="checkbox"
                checked={sync.extrasEnabled}
                onChange={(e) => sync.setSyncExtras(e.currentTarget.checked)}
              />
              <span>Sync AI chats and restore points</span>
            </label>
            <p className="sync-tip">
              Off by default. When on, this device also keeps its AI chats and robot restore points in the account. If
              they are too large to upload, robots and routes still sync.
            </p>
            {sync.extrasBlocked && (
              <p className="sync-error" role="status">
                Chats and restore points are too large to sync, so this device syncs robots and routes only. Turn this
                option off and on to try again.
              </p>
            )}
            <div className="sync-link-row">
              <input
                className="text-input sync-url"
                readOnly
                value={appUrl}
                aria-label="App link"
                onFocus={(e) => e.currentTarget.select()}
              />
              <button type="button" className="btn primary" onClick={() => void copyLink()}>
                {copied ? 'Copied' : 'Copy link'}
              </button>
            </div>
            <p className="sync-tip">
              Open this link on your phone and sign in with the same account. Keep the Builder open on the phone to
              watch the parts change while you work on the computer.
            </p>
            {sync.status === 'offline' && (
              <p className="sync-offline">This device is offline. Changes save here and upload when the connection returns.</p>
            )}
            <div className="modal-actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void sync.signOut().then((ok) => {
                    if (ok) onClose();
                  });
                }}
              >
                Sign out
              </button>
              <button type="button" className="btn primary" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        ) : (
          <form className="sync-form" onSubmit={(e) => void submit(e)}>
            <p>
              Use the same account on your phone and computer. Sign in on a new device to load the robots saved to this
              account.
            </p>
            <div className="sync-modes" role="group" aria-label="Account action">
              <button
                type="button"
                className={mode === 'login' ? 'sync-mode active' : 'sync-mode'}
                aria-pressed={mode === 'login'}
                onClick={() => pickMode('login')}
              >
                Sign in
              </button>
              <button
                type="button"
                className={mode === 'register' ? 'sync-mode active' : 'sync-mode'}
                aria-pressed={mode === 'register'}
                onClick={() => pickMode('register')}
              >
                Create account
              </button>
            </div>
            <label className="sync-field">
              <span className="field-label">Name</span>
              <input
                className="text-input"
                name="username"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={24}
                placeholder="3 to 24 letters or numbers"
              />
            </label>
            <label className="sync-field">
              <span className="field-label">Password</span>
              <input
                className="text-input"
                type="password"
                name="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                maxLength={128}
                placeholder={mode === 'login' ? 'Your password' : 'At least 8 characters'}
              />
            </label>
            {error && (
              <p className="sync-error" role="alert">
                {error}
              </p>
            )}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={busy}>
                {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
              </button>
            </div>
            <p className="sync-tip">
              The name and password stay on your own VEX Lab server. Do not use a password you use on other sites.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
