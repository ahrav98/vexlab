import { useEffect, useState } from 'react';
import { robotCounts } from '../parts';
import { TRASH_RETENTION_DAYS, trashDaysLeft } from '../trash';
import type { TrashEntry } from '../trash';
import './trash.css';

interface Props {
  entries: TrashEntry[];
  onRestoreRobot: (entryId: string) => void;
  onRestoreProgram: (entryId: string) => void;
  onEmpty: () => void;
  onClose: () => void;
}

function when(ts: number): string {
  const date = new Date(ts);
  return (
    date.toLocaleDateString([], { month: 'short', day: 'numeric' }) +
    ' ' +
    date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  );
}

function daysLabel(days: number): string {
  if (days <= 0) return 'Removed soon';
  return `${days} ${days === 1 ? 'day' : 'days'} left`;
}

function robotSummary(entry: Extract<TrashEntry, { kind: 'robot' }>): string {
  const { parts, motors, sensors } = robotCounts(entry.robot);
  const programs = entry.robot.programs?.length ?? 0;
  const bits = [
    `${parts} ${parts === 1 ? 'part' : 'parts'}`,
    `${motors} ${motors === 1 ? 'motor' : 'motors'}`,
    `${sensors} ${sensors === 1 ? 'sensor' : 'sensors'}`,
  ];
  if (programs > 0) bits.push(`${programs} ${programs === 1 ? 'program' : 'programs'}`);
  if (entry.chats.length > 0) bits.push(`${entry.chats.length} chat ${entry.chats.length === 1 ? 'message' : 'messages'}`);
  return bits.join(' · ');
}

/** Modal that lists recently deleted robots and programs and lets the user restore them. */
export function TrashDialog({ entries, onRestoreRobot, onRestoreProgram, onEmpty, onClose }: Props) {
  const [confirmEmpty, setConfirmEmpty] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (entries.length === 0) setConfirmEmpty(false);
  }, [entries.length]);

  const robots = entries.filter((entry): entry is Extract<TrashEntry, { kind: 'robot' }> => entry.kind === 'robot');
  const programs = entries.filter((entry): entry is Extract<TrashEntry, { kind: 'program' }> => entry.kind === 'program');

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal trash-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="trash-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="trash-head">
          <h2 id="trash-title">Trash</h2>
          <p>
            Deleted robots and programs stay here for {TRASH_RETENTION_DAYS} days. Restore one before it is removed for
            good.
          </p>
        </div>

        <div className="trash-body">
          {entries.length === 0 ? (
            <p className="trash-empty">No deleted robots or programs. Deleted items stay here for 7 days.</p>
          ) : (
            <>
              {robots.length > 0 && (
                <section className="trash-section" aria-label="Deleted robots">
                  <h3>
                    Robots <span className="trash-count">{robots.length}</span>
                  </h3>
                  <ul className="trash-list">
                    {robots.map((entry) => (
                      <li key={entry.id} className="trash-row">
                        <div className="trash-info">
                          <span className="trash-name">{entry.robot.name || 'Untitled Robot'}</span>
                          <span className="trash-meta">{robotSummary(entry)}</span>
                          <span className="trash-meta">
                            Deleted {when(entry.deletedAt)} · {daysLabel(trashDaysLeft(entry))}
                          </span>
                        </div>
                        <button type="button" className="btn primary" onClick={() => onRestoreRobot(entry.id)}>
                          Restore
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {programs.length > 0 && (
                <section className="trash-section" aria-label="Deleted programs">
                  <h3>
                    Programs <span className="trash-count">{programs.length}</span>
                  </h3>
                  <ul className="trash-list">
                    {programs.map((entry) => (
                      <li key={entry.id} className="trash-row">
                        <div className="trash-info">
                          <span className="trash-name">{entry.program.name || 'Program'}</span>
                          <span className="trash-meta">
                            {entry.robotName} · {entry.program.platform === 'iq' ? 'VEX IQ' : 'VEX V5'} ·{' '}
                            {entry.program.code.split('\n').length} lines
                          </span>
                          <span className="trash-meta">
                            Deleted {when(entry.deletedAt)} · {daysLabel(trashDaysLeft(entry))}
                          </span>
                        </div>
                        <button type="button" className="btn primary" onClick={() => onRestoreProgram(entry.id)}>
                          Restore
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>

        <div className="modal-actions trash-actions">
          {entries.length > 0 &&
            (confirmEmpty ? (
              <>
                <button
                  type="button"
                  className="btn danger solid"
                  onClick={() => {
                    setConfirmEmpty(false);
                    onEmpty();
                  }}
                >
                  Yes, empty trash
                </button>
                <button type="button" className="btn" onClick={() => setConfirmEmpty(false)}>
                  Cancel
                </button>
              </>
            ) : (
              <button type="button" className="btn danger" onClick={() => setConfirmEmpty(true)}>
                Empty trash
              </button>
            ))}
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
