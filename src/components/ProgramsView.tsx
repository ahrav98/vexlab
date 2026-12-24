import { useEffect, useState } from 'react';
import type { AppliedAiFix, Robot } from '../types';
import { platformName } from '../codegen';
import { checkCode } from '../codeCheck';
import { downloadText, safeFilename } from '../backup';
import { loadSelectedProgram, saveSelectedProgram } from '../storage';
import { CodeBlock } from './CodeBlock';

interface Props {
  robot: Robot;
  onRename: (programId: string, name: string) => void;
  onDelete: (programId: string) => void;
  onPreview: (code: string) => void;
  onGoAi: () => void;
  onApplyProgramFix: (programId: string, fixed: string, fix: AppliedAiFix) => void;
  onUndoProgramFix: (programId: string, fix: AppliedAiFix) => void;
}

function when(ts: number): string {
  const date = new Date(ts);
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ProgramsView({ robot, onRename, onDelete, onPreview, onGoAi, onApplyProgramFix, onUndoProgramFix }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(() => loadSelectedProgram(robot.id));
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [confirmDownload, setConfirmDownload] = useState(false);
  const programs = robot.programs ?? [];
  const active = programs.find((p) => p.id === selectedId) ?? programs[0] ?? null;
  const check = active ? checkCode(robot, active.code) : null;
  const problemCount = check && check.applicable ? check.warnings.length : 0;

  useEffect(() => {
    setSelectedId(loadSelectedProgram(robot.id));
  }, [robot.id]);

  useEffect(() => {
    setConfirmDownload(false);
  }, [active?.id, active?.code]);

  function download(code: string, name: string) {
    downloadText(`${safeFilename(name, 'vex-program')}.py`, code, 'text/x-python');
  }

  function onDownloadClick() {
    if (!active) return;
    if (problemCount > 0 && !confirmDownload) {
      setConfirmDownload(true);
      return;
    }
    setConfirmDownload(false);
    download(active.code, active.name);
  }

  return (
    <main className="programs-view">
      <div className="programs-head">
        <div>
          <h1>Programs</h1>
          <p>
            Saved code for <strong>{robot.name || 'Untitled Robot'}</strong>. Download a .py file for VEXcode, or dry run it on
            the Builder grid.
          </p>
        </div>
        <button type="button" className="btn" onClick={onGoAi}>
          Make code in AI
        </button>
      </div>

      {programs.length === 0 || !active ? (
        <section className="panel programs-empty">
          <h2>No saved programs yet</h2>
          <p>
            Ask for code in Code Mode or Blend. Then press <strong>Save</strong> on the code block to keep it here. You can
            rename it, download it as a .py file, and dry run it.
          </p>
          <button type="button" className="btn primary" onClick={onGoAi}>
            Go to AI
          </button>
        </section>
      ) : (
        <div className="programs-layout">
          <aside className="panel program-list" aria-label="Saved programs">
            {programs.map((p) => (
              <button
                key={p.id}
                type="button"
                className={p.id === active.id ? 'program-row active' : 'program-row'}
                aria-current={p.id === active.id ? 'true' : undefined}
                onClick={() => {
                  setSelectedId(p.id);
                  saveSelectedProgram(robot.id, p.id);
                  setConfirmId(null);
                }}
              >
                <span className="program-row-name">{p.name || 'Program'}</span>
                <span className="program-row-meta">
                  {platformName(p.platform)} · {when(p.createdAt)}
                </span>
              </button>
            ))}
          </aside>

          <section className="panel program-detail" aria-label="Program details">
            <div className="program-toolbar">
              <label className="field program-name-field">
                <span className="field-label">Program name</span>
                <input
                  className="text-input"
                  value={active.name}
                  maxLength={60}
                  onChange={(e) => onRename(active.id, e.target.value)}
                  onBlur={(e) => {
                    if (!e.target.value.trim()) onRename(active.id, 'Program');
                  }}
                />
              </label>
              <div className="program-actions">
                <button type="button" className="btn accent" onClick={() => onPreview(active.code)}>
                  Dry run
                </button>
                <button
                  type="button"
                  className={confirmDownload ? 'btn warn' : 'btn'}
                  onClick={onDownloadClick}
                  title={confirmDownload ? 'Press again to download the code with code check problems.' : 'Download a .py file for VEXcode'}
                >
                  {confirmDownload ? 'Download anyway' : 'Download .py'}
                </button>
                {confirmId === active.id ? (
                  <>
                    <button
                      type="button"
                      className="btn danger solid"
                      onClick={() => {
                        setConfirmId(null);
                        onDelete(active.id);
                      }}
                    >
                      Yes, delete
                    </button>
                    <button type="button" className="btn" onClick={() => setConfirmId(null)}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn danger" onClick={() => setConfirmId(active.id)}>
                    Delete
                  </button>
                )}
              </div>
            </div>

            {confirmDownload && (
              <p className="program-confirm" role="status">
                Code check found {problemCount} {problemCount === 1 ? 'problem' : 'problems'}. Press “Download anyway” to
                download the code as it is, or use Fix with AI first.
              </p>
            )}

            <p className="program-meta-line">
              {platformName(active.platform)} · Saved {when(active.createdAt)}
            </p>
            {active.request && <p className="program-request">Request: {active.request}</p>}

            <CodeBlock
              key={active.id}
              code={active.code}
              lang="python"
              robot={robot}
              undoFix={active.undoFix ?? null}
              onApplyFix={(fixed, fix) => onApplyProgramFix(active.id, fixed, fix)}
              onUndoFix={(fix) => onUndoProgramFix(active.id, fix)}
            />

            {confirmId === active.id && (
              <p className="program-confirm">Delete this program? This cannot be undone.</p>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
