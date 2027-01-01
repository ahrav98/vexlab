import { useRef, useState } from 'react';
import type { Robot } from '../types';
import { robotCounts } from '../parts';
import { blueprintPlacements } from '../blueprintLayout';
import type { BlueprintSource } from '../blueprintLayout';
import { TEMPLATES } from '../templates';
import { PartArt } from './PartArt';

interface Props {
  robots: Robot[];
  currentId: string;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
  onUseTemplate: (templateId: string) => void;
  onBackup: () => void;
  onRestore: (file: File) => void;
  onSaveRobotFile?: (id: string) => void;
  onLoadRobotFile?: (file: File) => void;
  /** Time of the last backup file saved on this device, or null when none was saved. */
  lastBackupAt?: number | null;
  /** True when this browser saved the latest changes. */
  storageOk?: boolean;
  /** True when changes in this tab do not save (another tab is the editor, or a team viewer). */
  readOnly?: boolean;
  /** Note from the top bar that says why saving is off, when it is known. */
  readOnlyTitle?: string;
}

function summary(robot: Robot): string {
  const { parts, motors, sensors } = robotCounts(robot);
  const partsLabel = parts === 1 ? '1 part' : `${parts} parts`;
  const programCount = robot.programs?.length ?? 0;
  const programsLabel = programCount > 0 ? ` · ${programCount} ${programCount === 1 ? 'program' : 'programs'}` : '';
  const approxLabel = robot.layoutApproximate ? ' · Approx. photo layout' : '';
  return `${partsLabel} · ${motors} ${motors === 1 ? 'motor' : 'motors'} · ${sensors} ${sensors === 1 ? 'sensor' : 'sensors'}${programsLabel}${approxLabel}`;
}

function when(ts: number): string {
  const date = new Date(ts);
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function backupWhen(ts: number): string {
  const date = new Date(ts);
  const day = date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${day} at ${time}`;
}

/** Mini top-down grid map of a robot, drawn with the real part positions. */
function Blueprint({ parts }: { parts: BlueprintSource[] }) {
  const placed = blueprintPlacements(parts);
  return (
    <div className="blueprint" aria-hidden="true">
      <span className="bp-origin" />
      {placed.length === 0 ? (
        <span className="bp-empty">Empty grid</span>
      ) : (
        placed.map((p, i) => (
          <span
            key={`${p.partId}-${i}-${p.x}-${p.y}`}
            className="bp-part"
            style={{
              left: `${p.left}%`,
              top: `${p.top}%`,
              width: `${p.width}%`,
              height: `${p.height}%`,
            }}
          >
            <PartArt partId={p.partId} rotation={p.rotation} />
          </span>
        ))
      )}
    </div>
  );
}

export function RobotsView({
  robots,
  currentId,
  onOpen,
  onDelete,
  onNew,
  onUseTemplate,
  onBackup,
  onRestore,
  onSaveRobotFile,
  onLoadRobotFile,
  lastBackupAt = null,
  storageOk = true,
  readOnly = false,
  readOnlyTitle,
}: Props) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const robotFileRef = useRef<HTMLInputElement | null>(null);
  const sorted = [...robots].sort((a, b) => b.updatedAt - a.updatedAt);
  const totals = robots.reduce(
    (acc, r) => {
      const counts = robotCounts(r);
      acc.parts += counts.parts;
      acc.programs += r.programs?.length ?? 0;
      return acc;
    },
    { parts: 0, programs: 0 },
  );

  return (
    <main className="robots-view">
      <div className="robots-head">
        <div>
          <h1>My robots</h1>
          <p>Open a robot to keep building it. Start from a template or make a new robot. To share just one robot, use Save file on its card.</p>
          <p className="robots-facts">
            <span>
              <strong>{robots.length}</strong> {robots.length === 1 ? 'robot' : 'robots'}
            </span>
            <span>
              <strong>{totals.parts}</strong> {totals.parts === 1 ? 'part' : 'parts'}
            </span>
            <span>
              <strong>{totals.programs}</strong> {totals.programs === 1 ? 'program' : 'programs'}
            </span>
            <span>{readOnly ? 'Read-only tab' : storageOk ? 'Saved on this device' : 'Storage full'}</span>
          </p>
        </div>
        <div className="robots-head-actions">
          <button
            type="button"
            className="btn"
            onClick={onBackup}
            title="Save a backup file with all robots, programs, chats, routes, and restore points"
          >
            Save all robots to a file
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => fileRef.current?.click()}
            title="Add robots from a backup file. Your current robots stay as they are."
          >
            Add robots from a file
          </button>
          {onLoadRobotFile && (
            <button type="button" className="btn" onClick={() => robotFileRef.current?.click()}>
              Load robot file
            </button>
          )}
          <button type="button" className="btn primary" onClick={onNew}>
            + New robot
          </button>
          <input
            ref={fileRef}
            className="visually-hidden"
            type="file"
            accept=".json,application/json"
            aria-label="Choose a file with robots to add"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) onRestore(file);
            }}
          />
          {onLoadRobotFile && (
            <input
              ref={robotFileRef}
              className="visually-hidden"
              type="file"
              accept=".json,application/json"
              aria-label="Load robot file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) onLoadRobotFile(file);
              }}
            />
          )}
        </div>
      </div>

      <section
        className={readOnly || !storageOk ? 'robots-save-note saving-off' : 'robots-save-note'}
        aria-labelledby="robots-save-title"
      >
        <div className="robots-save-text">
          <h2 id="robots-save-title">Where is my work saved?</h2>
          {readOnly ? (
            <p>
              {readOnlyTitle ?? 'This tab is read-only. Use the editor tab to save changes here.'} A backup file is
              your own copy that you can keep.
            </p>
          ) : !storageOk ? (
            <p>
              Browser storage is full or blocked, so changes here do not save. Use Save all robots to a file to keep a
              copy of your work.
            </p>
          ) : (
            <p>
              Your work is saved in this browser on this device. If you sign in to Sync, your robots also save to your
              account. A backup file is your own copy that you can keep.
            </p>
          )}
        </div>
        <p
          className={lastBackupAt !== null ? 'robots-backup-status has-backup' : 'robots-backup-status'}
          role="status"
        >
          {lastBackupAt !== null
            ? `Last backup file saved on this device: ${backupWhen(lastBackupAt)}`
            : 'Last backup file saved on this device: Not yet'}
        </p>
      </section>

      <section className="robots-saved" aria-label="Your robots">
        <div className="section-head">
          <h2>Your robots</h2>
          <span className="section-note">
            {robots.length} {robots.length === 1 ? 'robot' : 'robots'} in this browser
          </span>
        </div>
        {sorted.length === 0 ? (
          <p className="robots-empty">No robots yet. Open a template below or make a new robot.</p>
        ) : (
          <div className="robot-grid">
            {sorted.map((r) => {
              const isCurrent = r.id === currentId;
              return (
                <article key={r.id} className={isCurrent ? 'robot-card current' : 'robot-card'}>
                  <div className="robot-card-top">
                    <h3>{r.name || 'Untitled Robot'}</h3>
                    {isCurrent && <span className="pill">Open now</span>}
                  </div>
                  <p className="robot-summary">{summary(r)}</p>
                  <p className="robot-time">Last change: {when(r.updatedAt)}</p>

                  <Blueprint parts={r.parts} />

                  {confirmId === r.id ? (
                    <div className="robot-confirm">
                      <p>Move this robot to the Trash? You can restore it for 7 days.</p>
                      <div className="robot-actions">
                        <button
                          type="button"
                          className="btn danger solid"
                          onClick={() => {
                            setConfirmId(null);
                            onDelete(r.id);
                          }}
                        >
                          Yes, move to trash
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
                      {onSaveRobotFile && (
                        <button
                          type="button"
                          className="btn"
                          onClick={() => onSaveRobotFile(r.id)}
                          title="Save this robot with its programs and routes to a file"
                        >
                          Save file
                        </button>
                      )}
                      <button type="button" className="btn danger" onClick={() => setConfirmId(r.id)}>
                        Delete
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="templates-section" aria-label="Starter templates">
        <div className="templates-head">
          <h2>Start from a template</h2>
          <p>Each template opens as a new robot in the Builder. Your robots stay as they are.</p>
        </div>
        <div className="template-grid">
          {TEMPLATES.map((t) => (
            <article key={t.id} className="template-card">
              <div className="template-top">
                <h3>{t.name}</h3>
                <span className="template-count">{t.parts.length} parts</span>
              </div>
              <p>{t.description}</p>
              <Blueprint parts={t.parts} />
              <button type="button" className="btn accent" onClick={() => onUseTemplate(t.id)}>
                Use template
              </button>
            </article>
          ))}
        </div>
      </section>
    </main>
  );

}
