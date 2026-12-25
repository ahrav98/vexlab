import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { MAX_VERSION_NAME, versionSummary } from '../versionStore';
import type { RobotVersion } from '../versionStore';
import type { Robot } from '../types';
import './versions.css';

interface Props {
  robot: Robot;
  /** Restore points for this robot, newest first. */
  versions: RobotVersion[];
  onClose: () => void;
  onCreate: (name: string) => void;
  onRestore: (versionId: string) => void;
  onDelete: (versionId: string) => void;
}

function when(ts: number): string {
  if (!ts) return 'Saved earlier';
  const date = new Date(ts);
  return (
    date.toLocaleDateString([], { month: 'short', day: 'numeric' }) +
    ' ' +
    date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  );
}

/** Modal with named restore points for the current robot. */
export function VersionsDialog({ robot, versions, onClose, onCreate, onRestore, onDelete }: Props) {
  const [name, setName] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const sorted = [...versions].sort((a, b) => b.createdAt - a.createdAt);
  const robotLabel = robot.name.trim() || 'Untitled Robot';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    setConfirmId(null);
  }, [robot.id, versions.length]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    onCreate(clean);
    setName('');
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal versions-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="versions-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="versions-head">
          <div>
            <h2 id="versions-title">Restore points</h2>
            <p>
              Saved copies for <strong>{robotLabel}</strong>. Restore one to bring back its parts, ports, hardware, and
              programs. A restore point of the current robot is saved first.
            </p>
          </div>
          <button type="button" className="icon-btn versions-close" onClick={onClose} aria-label="Close restore points">
            ×
          </button>
        </div>

        <form className="versions-form" onSubmit={submit}>
          <label className="field-label" htmlFor="version-name">
            Name this restore point
          </label>
          <div className="versions-form-row">
            <input
              id="version-name"
              className="text-input"
              value={name}
              maxLength={MAX_VERSION_NAME}
              placeholder="For example: Before adding the arm"
              autoFocus
              onChange={(e) => setName(e.target.value)}
            />
            <button type="submit" className="btn primary" disabled={!name.trim()}>
              Save restore point
            </button>
          </div>
          <p className="versions-hint">The app also saves automatic points before it replaces parts, like a photo build.</p>
        </form>

        {sorted.length === 0 ? (
          <div className="versions-empty">
            <strong>No restore points yet</strong>
            <span>Give this copy a name and press Save restore point. You can come back to it at any time.</span>
          </div>
        ) : (
          <ul className="versions-list" aria-label="Saved restore points">
            {sorted.map((version) => {
              const summary = versionSummary(version.robot);
              const partsLabel = `${summary.parts} ${summary.parts === 1 ? 'part' : 'parts'}`;
              const programsLabel = `${summary.programs} ${summary.programs === 1 ? 'program' : 'programs'}`;
              return (
                <li key={version.id} className="versions-row">
                  <div className="versions-row-info">
                    <div className="versions-row-title">
                      <strong>{version.name}</strong>
                      <span className={version.auto ? 'versions-badge auto' : 'versions-badge'}>{version.auto ? 'Auto' : 'Saved'}</span>
                    </div>
                    <span className="versions-row-meta">
                      {when(version.createdAt)} · {partsLabel} · {programsLabel}
                      {version.robot.name && version.robot.name !== robot.name ? ` · ${version.robot.name}` : ''}
                    </span>
                  </div>
                  <div className="versions-row-actions">
                    {confirmId === version.id ? (
                      <>
                        <button
                          type="button"
                          className="btn danger solid"
                          onClick={() => {
                            setConfirmId(null);
                            onDelete(version.id);
                          }}
                        >
                          Yes, delete
                        </button>
                        <button type="button" className="btn" onClick={() => setConfirmId(null)}>
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn accent"
                          onClick={() => onRestore(version.id)}
                          aria-label={`Restore ${version.name}`}
                        >
                          Restore
                        </button>
                        <button
                          type="button"
                          className="btn danger"
                          onClick={() => setConfirmId(version.id)}
                          aria-label={`Delete ${version.name}`}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="modal-actions versions-foot">
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
