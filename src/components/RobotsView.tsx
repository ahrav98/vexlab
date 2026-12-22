import { useState } from 'react';
import type { Robot } from '../types';
import { getPart } from '../parts';

interface Props {
  robots: Robot[];
  currentId: string;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
}

function summary(robot: Robot): string {
  let motors = 0;
  let sensors = 0;
  for (const p of robot.parts) {
    const part = getPart(p.partId);
    if (!part) continue;
    if (part.category === 'motor') motors += 1;
    if (part.category === 'sensor') sensors += 1;
  }
  const partsLabel = robot.parts.length === 1 ? '1 part' : `${robot.parts.length} parts`;
  return `${partsLabel} · ${motors} ${motors === 1 ? 'motor' : 'motors'} · ${sensors} ${sensors === 1 ? 'sensor' : 'sensors'}`;
}

function when(ts: number): string {
  const date = new Date(ts);
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function RobotsView({ robots, currentId, onOpen, onDelete, onNew }: Props) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const sorted = [...robots].sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <main className="robots-view">
      <div className="robots-head">
        <div>
          <h1>My robots</h1>
          <p>Every robot is saved in this browser. Open one to keep building.</p>
        </div>
        <button type="button" className="btn primary" onClick={onNew}>
          + New robot
        </button>
      </div>

      <div className="robot-grid">
        {sorted.map((r) => {
          const isCurrent = r.id === currentId;
          return (
            <article key={r.id} className={isCurrent ? 'robot-card current' : 'robot-card'}>
              <div className="robot-card-top">
                <h2>{r.name || 'Untitled Robot'}</h2>
                {isCurrent && <span className="pill">Open now</span>}
              </div>
              <p className="robot-summary">{summary(r)}</p>
              <p className="robot-time">Last change: {when(r.updatedAt)}</p>

              <div className="preview" aria-hidden="true">
                {r.parts.length === 0 ? (
                  <span className="preview-empty">Empty</span>
                ) : (
                  r.parts.slice(0, 8).map((p) => {
                    const part = getPart(p.partId);
                    if (!part) return null;
                    return (
                      <span key={p.id} className="preview-chip">
                        {part.short}
                      </span>
                    );
                  })
                )}
              </div>

              {confirmId === r.id ? (
                <div className="robot-confirm">
                  <p>Delete this robot? This cannot be undone.</p>
                  <div className="robot-actions">
                    <button
                      type="button"
                      className="btn danger solid"
                      onClick={() => {
                        setConfirmId(null);
                        onDelete(r.id);
                      }}
                    >
                      Yes, delete
                    </button>
                    <button type="button" className="btn" onClick={() => setConfirmId(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="robot-actions">
                  <button type="button" className="btn primary" onClick={() => onOpen(r.id)}>
                    {isCurrent ? 'Keep building' : 'Open'}
                  </button>
                  <button type="button" className="btn danger" onClick={() => setConfirmId(r.id)}>
                    Delete
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </main>
  );
}
