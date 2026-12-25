import { useEffect, useState } from 'react';
import type { AppliedAiFix, Robot } from '../types';
import { platformName } from '../codegen';
import { checkCode } from '../codeCheck';
import { downloadText, safeFilename } from '../backup';
import { PROGRAM_MAX_CHARS } from '../programEdit';
import { loadSelectedProgram, saveSelectedProgram } from '../storage';
import { CodeBlock } from './CodeBlock';
import { ProgramDryRun } from './ProgramDryRun';
import { WiringSheetButton } from './WiringSheetButton';
import './programEditor.css';

interface Props {
  robot: Robot;
  onRename: (programId: string, name: string) => void;
  onDelete: (programId: string) => void;
  onPreview: (code: string) => void;
  onGoAi: () => void;
  onApplyProgramFix: (programId: string, fixed: string, fix: AppliedAiFix) => void;
  onUndoProgramFix: (programId: string, fix: AppliedAiFix) => void;
  /** Save manual edits to a program. Return false to keep the editor open. */
  onSaveCode?: (programId: string, code: string) => boolean | void;
  /** Make a copy of a saved program. Return the new program id to select it. */
  onDuplicate?: (programId: string) => string | void;
}

function when(ts: number): string {
  const date = new Date(ts);
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ProgramsView({
  robot,
  onRename,
  onDelete,
  onPreview,
  onGoAi,
  onApplyProgramFix,
  onUndoProgramFix,
  onSaveCode,
  onDuplicate,
}: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(() => loadSelectedProgram(robot.id));
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [confirmDownload, setConfirmDownload] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [dryRunOpen, setDryRunOpen] = useState(false);
  const programs = robot.programs ?? [];
  const active = programs.find((p) => p.id === selectedId) ?? programs[0] ?? null;
  const check = active && !editing ? checkCode(robot, active.code) : null;
  const problemCount = check && check.applicable ? check.warnings.length : 0;
  const draftCheck = editing ? checkCode(robot, draft) : null;
  const draftProblemCount = draftCheck && draftCheck.applicable ? draftCheck.warnings.length : 0;
  const draftHasError = Boolean(draftCheck?.warnings.some((w) => w.level === 'error'));

  useEffect(() => {
    setSelectedId(loadSelectedProgram(robot.id));
  }, [robot.id]);

  // Switching programs or changing the saved code closes the editor and holds fresh code.
  useEffect(() => {
    setConfirmDownload(false);
    setConfirmId(null);
    setEditing(false);
    setDraft(active?.code ?? '');
    setEditError(null);
  }, [active?.id, active?.code]);

  // A different program or robot closes the step dry run.
  useEffect(() => {
    setDryRunOpen(false);
  }, [active?.id, robot.id]);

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

  function startEdit() {
    if (!active || !onSaveCode) return;
    setDraft(active.code);
    setEditError(null);
    setEditing(true);
    setDryRunOpen(false);
    setConfirmId(null);
    setConfirmDownload(false);
  }

  function cancelEdit() {
    setEditing(false);
    setDraft(active?.code ?? '');
    setEditError(null);
  }

  function saveEdit() {
    if (!active || !onSaveCode) return;
    if (!draft.trim()) {
      setEditError('Program code cannot be empty.');
      return;
    }
    if (draft.length > PROGRAM_MAX_CHARS) {
      setEditError('That program is too long. Keep it under 30,000 characters.');
      return;
    }
    const ok = onSaveCode(active.id, draft);
    if (ok === false) {
      setEditError('The program could not be saved. Try again.');
      return;
    }
    setEditError(null);
    setEditing(false);
  }

  const draftCheckText = !draft.trim()
    ? 'Program code cannot be empty.'
    : draftCheck?.applicable
      ? draftProblemCount === 0
        ? 'Code check: no problems found.'
        : `Code check: ${draftProblemCount} ${draftProblemCount === 1 ? 'problem' : 'problems'} in this draft. You can still save it.`
      : 'Code check: add VEXcode Python (from vex import *) to check ports and devices.';

  return (
    <main className="programs-view">
      <div className="programs-head">
        <div>
          <h1>Programs</h1>
          <p>
            Saved code for <strong>{robot.name || 'Untitled Robot'}</strong>. Edit or duplicate a program, download a .py
            file for VEXcode, or dry run it on the Builder grid.
          </p>
        </div>
        <div className="programs-head-actions">
          <WiringSheetButton robot={robot} />
          <button type="button" className="btn" onClick={onGoAi}>
            Make code in AI
          </button>
        </div>
      </div>

      {programs.length === 0 || !active ? (
        <section className="panel programs-empty">
          <h2>No saved programs yet</h2>
          <p>
            Ask for code in Code Mode or Blend. Then press <strong>Save</strong> on the code block to keep it here. You can
            rename, edit, or duplicate it, download it as a .py file, and dry run it.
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
                {editing ? (
                  <>
                    <button type="button" className="btn accent" onClick={saveEdit}>
                      Save code
                    </button>
                    <button type="button" className="btn" onClick={cancelEdit}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn accent" onClick={() => onPreview(active.code)}>
                      Dry run on grid
                    </button>
                    <button
                      type="button"
                      className={dryRunOpen ? 'btn accent' : 'btn'}
                      aria-pressed={dryRunOpen}
                      onClick={() => setDryRunOpen((open) => !open)}
                    >
                      {dryRunOpen ? 'Hide step dry run' : 'Step dry run'}
                    </button>
                    {onSaveCode && (
                      <button type="button" className="btn" onClick={startEdit}>
                        Edit code
                      </button>
                    )}
                    {onDuplicate && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          const copyId = onDuplicate(active.id);
                          if (typeof copyId === 'string' && copyId) {
                            setSelectedId(copyId);
                            saveSelectedProgram(robot.id, copyId);
                          }
                        }}
                        title="Make a copy of this program"
                      >
                        Duplicate
                      </button>
                    )}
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
                          Yes, move to trash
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
                  </>
                )}
              </div>
            </div>

            {confirmDownload && !editing && (
              <p className="program-confirm" role="status">
                Code check found {problemCount} {problemCount === 1 ? 'problem' : 'problems'}. Press “Download anyway” to
                download the code as it is, or use Fix with AI first.
              </p>
            )}

            <p className="program-meta-line">
              {platformName(active.platform)} · Saved {when(active.createdAt)}
            </p>
            {active.request && <p className="program-request">Request: {active.request}</p>}

            {editing ? (
              <div className="program-edit-panel">
                <label className="field-label" htmlFor={`program-editor-${active.id}`}>
                  Program code
                </label>
                <textarea
                  id={`program-editor-${active.id}`}
                  className="program-editor-textarea"
                  value={draft}
                  rows={16}
                  maxLength={PROGRAM_MAX_CHARS}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  wrap="off"
                  aria-describedby={`program-editor-check-${active.id}`}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    if (editError) setEditError(null);
                  }}
                  onKeyDown={(e) => {
                    // Ctrl+Enter or Cmd+Enter saves the draft from the keyboard.
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      saveEdit();
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      cancelEdit();
                    }
                  }}
                />
                <p
                  id={`program-editor-check-${active.id}`}
                  className={
                    !draft.trim()
                      ? 'program-edit-check bad'
                      : draftCheck?.applicable
                        ? draftProblemCount === 0
                          ? 'program-edit-check'
                          : draftHasError
                            ? 'program-edit-check bad'
                            : 'program-edit-check warn'
                        : 'program-edit-check'
                  }
                >
                  {draftCheckText}
                </p>
                {editError && (
                  <p className="program-edit-error" role="alert">
                    {editError}
                  </p>
                )}
                <p className="program-edit-hint">
                  Press Save code to keep your changes. Ctrl+Enter saves and Esc cancels. Manual edits replace the old AI
                  fix undo record.
                </p>
              </div>
            ) : (
              <>
                <CodeBlock
                  key={active.id}
                  code={active.code}
                  lang="python"
                  robot={robot}
                  undoFix={active.undoFix ?? null}
                  onApplyFix={(fixed, fix) => onApplyProgramFix(active.id, fixed, fix)}
                  onUndoFix={(fix) => onUndoProgramFix(active.id, fix)}
                />
                {dryRunOpen && <ProgramDryRun robot={robot} code={active.code} onClose={() => setDryRunOpen(false)} />}
              </>
            )}

            {confirmId === active.id && !editing && (
              <p className="program-confirm">Move this program to the trash? You can restore it soon.</p>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
