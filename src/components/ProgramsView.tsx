import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { AppliedAiFix, Platform, Robot } from '../types';
import { platformName, robotPlatform } from '../codegen';
import { checkCode } from '../codeCheck';
import { downloadText, safeFilename } from '../backup';
import { PROGRAM_MAX_CHARS } from '../programEdit';
import {
  PROGRAM_FILE_ACCEPT,
  VEXCODE_APP_NAMES,
  VEXCODE_EXTENSIONS,
  buildVexcodeProject,
  vexcodeProjectFilename,
} from '../vexcodeProject';
import {
  PROGRAM_NAME_MAX,
  cleanImportedCode,
  cleanImportedName,
  describeImportCheck,
  importedCodeProblem,
  readProgramFile,
  uniqueProgramName,
} from '../programImport';
import { loadSelectedProgram, saveSelectedProgram } from '../storage';
import { planVexcodeRobot } from '../vexcodeRobot';
import { CodeBlock } from './CodeBlock';
import { ProgramDryRun } from './ProgramDryRun';
import { WiringSheetButton } from './WiringSheetButton';
import './programEditor.css';

interface Props {
  robot: Robot;
  onRename: (programId: string, name: string) => void;
  onDelete: (programId: string) => void;
  onPreview: (code: string, programId?: string) => void;
  onGoAi: () => void;
  onApplyProgramFix: (programId: string, fixed: string, fix: AppliedAiFix) => void;
  onUndoProgramFix: (programId: string, fix: AppliedAiFix) => void;
  /** Save manual edits to a program. Return false to keep the editor open. */
  onSaveCode?: (programId: string, code: string) => boolean | void;
  /** Make a copy of a saved program. Return the new program id to select it. */
  onDuplicate?: (programId: string) => string | void;
  /**
   * Save pasted or loaded code as a new program. Return the new program id, or null when it was not saved.
   * When `rebuildRobot` is true, the Builder robot is rebuilt from the VEXcode device lines in the code.
   */
  onImportProgram?: (name: string, code: string, options?: { rebuildRobot?: boolean }) => string | null;
  /**
   * Called after a manual edit is saved and the program counts as fixed with a clean code check:
   * it had problems and is now clean, or it was already fixed and stays clean after the edit.
   */
  onCodeFixed?: (programId: string) => void;
  /** Id of the program fixed by hand in this session for this robot. */
  fixedProgramId?: string | null;
  /** Select this saved program when it exists, such as a new broken example from the guide. */
  focusProgramId?: string | null;
  /** Called after a focus request has been handled. */
  onFocusApplied?: () => void;
}

function when(ts: number): string {
  const date = new Date(ts);
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** What the download buttons make: a ready VEXcode project file, or a plain .py file. */
type DownloadKind = 'project' | 'py';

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
  onImportProgram,
  onCodeFixed,
  fixedProgramId = null,
  focusProgramId = null,
  onFocusApplied,
}: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(() => loadSelectedProgram(robot.id));
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [confirmDownload, setConfirmDownload] = useState<DownloadKind | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [dryRunOpen, setDryRunOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importName, setImportName] = useState('');
  const [importCode, setImportCode] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [importFromProject, setImportFromProject] = useState(false);
  const importFileRef = useRef<HTMLInputElement | null>(null);
  const programs = robot.programs ?? [];
  const active = programs.find((p) => p.id === selectedId) ?? programs[0] ?? null;
  const check = active && !editing ? checkCode(robot, active.code) : null;
  const problemCount = check && check.applicable ? check.warnings.length : 0;
  const draftCheck = editing ? checkCode(robot, draft) : null;
  const draftProblemCount = draftCheck && draftCheck.applicable ? draftCheck.warnings.length : 0;
  const draftHasError = Boolean(draftCheck?.warnings.some((w) => w.level === 'error'));
  // Live code check for the import / paste panel.
  const importClean = importOpen ? cleanImportedCode(importCode) : '';
  const importProblem = importClean ? importedCodeProblem(importClean) : null;
  const importCheck = importOpen && importClean && !importProblem ? checkCode(robot, importClean) : null;
  const importWarnings = importCheck && importCheck.applicable ? importCheck.warnings : [];
  const importHasError = Boolean(importCheck?.warnings.some((w) => w.level === 'error'));
  const importCheckText = importOpen ? describeImportCheck(importCheck, importClean) : '';
  // A loaded V5 project shows how saving will rebuild the Builder robot.
  const robotPlan = useMemo(
    () =>
      importOpen && importFromProject && robotPlatform(robot) === 'v5' && importClean && !importProblem
        ? planVexcodeRobot(importClean)
        : null,
    [importOpen, importFromProject, robot, importClean, importProblem],
  );
  const importCheckClass = !importClean
    ? 'program-edit-check'
    : importProblem
      ? 'program-edit-check bad'
      : importCheck?.applicable
        ? importWarnings.length === 0
          ? 'program-edit-check'
          : importHasError
            ? 'program-edit-check bad'
            : 'program-edit-check warn'
        : 'program-edit-check';

  useEffect(() => {
    setSelectedId(loadSelectedProgram(robot.id));
    // A different robot starts with the import panel closed and empty.
    setImportOpen(false);
    setImportName('');
    setImportCode('');
    setImportError(null);
    setImportNotice(null);
    setImportFromProject(false);
  }, [robot.id]);

  // A guide shortcut asks for one saved program to be selected (for example, a new broken example).
  useEffect(() => {
    if (!focusProgramId) return;
    if (programs.some((p) => p.id === focusProgramId)) {
      setSelectedId(focusProgramId);
      saveSelectedProgram(robot.id, focusProgramId);
    }
    onFocusApplied?.();
    // Only a new focus request should change the selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusProgramId]);

  // Switching programs or changing the saved code closes the editor and holds fresh code.
  useEffect(() => {
    setConfirmDownload(null);
    setConfirmId(null);
    setEditing(false);
    setDraft(active?.code ?? '');
    setEditError(null);
  }, [active?.id, active?.code]);

  // A different program or robot closes the step dry run.
  useEffect(() => {
    setDryRunOpen(false);
  }, [active?.id, robot.id]);

  function download(code: string, name: string, platform: Platform, kind: DownloadKind) {
    if (kind === 'project') {
      downloadText(vexcodeProjectFilename(name, platform), buildVexcodeProject(code, platform), 'application/json');
      return;
    }
    downloadText(`${safeFilename(name, 'vex-program')}.py`, code, 'text/x-python');
  }

  function onDownloadClick(kind: DownloadKind) {
    if (!active) return;
    if (problemCount > 0 && confirmDownload !== kind) {
      setConfirmDownload(kind);
      return;
    }
    setConfirmDownload(null);
    download(active.code, active.name, active.platform, kind);
  }

  function startEdit() {
    if (!active || !onSaveCode) return;
    closeImport();
    setDraft(active.code);
    setEditError(null);
    setEditing(true);
    setDryRunOpen(false);
    setConfirmId(null);
    setConfirmDownload(null);
  }

  function openImport() {
    setEditing(false);
    setDraft(active?.code ?? '');
    setEditError(null);
    setImportError(null);
    setImportNotice(null);
    setDryRunOpen(false);
    setConfirmId(null);
    setConfirmDownload(null);
    setImportOpen(true);
  }

  function closeImport() {
    setImportOpen(false);
    setImportName('');
    setImportCode('');
    setImportError(null);
    setImportNotice(null);
    setImportFromProject(false);
  }

  async function onImportFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError(null);
    setImportNotice(null);
    const result = await readProgramFile(file, { platform: robotPlatform(robot) });
    if (!result.ok) {
      setImportError(result.error);
      return;
    }
    setImportCode(result.code);
    setImportFromProject(result.projectPlatform === 'v5');
    // Use the file name only when the name box is empty, so a typed name is never lost.
    setImportName((current) => (current.trim() ? current : result.name));
    setImportNotice(`Loaded "${file.name}". Check the code, then save it to Programs.`);
  }

  function saveImport() {
    if (!onImportProgram) return;
    const code = cleanImportedCode(importCode);
    const problem = importedCodeProblem(code);
    if (problem) {
      setImportError(problem);
      return;
    }
    const name = uniqueProgramName(cleanImportedName(importName), programs.map((p) => p.name));
    const id = onImportProgram(name, code, { rebuildRobot: importFromProject && robotPlatform(robot) === 'v5' });
    if (typeof id !== 'string' || !id) {
      setImportError('The program could not be saved. It may already be in Programs, or Programs may be full (30).');
      return;
    }
    setImportError(null);
    setImportNotice(null);
    setImportOpen(false);
    setImportName('');
    setImportCode('');
    setImportFromProject(false);
    setSelectedId(id);
    saveSelectedProgram(robot.id, id);
    setConfirmId(null);
    setConfirmDownload(null);
    setEditing(false);
    setDryRunOpen(false);
  }

  function dryRunImport() {
    const code = cleanImportedCode(importCode);
    const problem = importedCodeProblem(code);
    if (problem) {
      setImportError(problem);
      return;
    }
    setImportError(null);
    onPreview(code);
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
    // The saved code is not checked by `check` while the editor is open, so check it here.
    const before = checkCode(robot, active.code);
    const after = checkCode(robot, draft);
    const beforeBroken = before.applicable && before.warnings.length > 0;
    const afterClean = after.applicable && after.warnings.length === 0;
    const wasFixed = Boolean(active.undoFix && active.undoFix.fixed === active.code) || fixedProgramId === active.id;
    const ok = onSaveCode(active.id, draft);
    if (ok === false) {
      setEditError('The program could not be saved. Try again.');
      return;
    }
    setEditError(null);
    setEditing(false);
    // A broken program that is now clean counts as fixed, and a fixed program stays fixed after a later clean edit.
    if (onCodeFixed && afterClean && (beforeBroken || wasFixed)) onCodeFixed(active.id);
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
            Saved code for <strong>{robot.name || 'Untitled Robot'}</strong>. Paste or import VEXcode Python, edit or
            duplicate a program, download a ready VEXcode project file, or dry run it on the Builder grid.
          </p>
        </div>
        <div className="programs-head-actions">
          <WiringSheetButton robot={robot} />
          {(importOpen || programs.length > 0) && (
            <button
              type="button"
              className={importOpen ? 'btn accent' : 'btn'}
              aria-expanded={importOpen}
              aria-controls={importOpen ? 'program-import-panel' : undefined}
              onClick={() => (importOpen ? closeImport() : openImport())}
            >
              {importOpen ? 'Close import' : 'Import or paste code'}
            </button>
          )}
          <button type="button" className="btn" onClick={onGoAi}>
            Make code in AI
          </button>
        </div>
      </div>

      {importOpen && (
        <section id="program-import-panel" className="panel program-import-panel" aria-label="Import or paste code">
          <div className="program-import-head">
            <div>
              <h2>Import or paste code</h2>
              <p className="program-import-tip">
                Paste VEXcode Python, or load a .py file or a VEXcode project file (.v5python or .iqpython). Check it
                against this robot, dry run it, then save it to Programs. A V5 project also rebuilds the Builder robot from
                its device lines.
              </p>
            </div>
            <div className="program-import-file">
              <button type="button" className="btn" onClick={() => importFileRef.current?.click()}>
                Load .py or VEXcode file
              </button>
              <input
                ref={importFileRef}
                className="visually-hidden"
                type="file"
                accept={PROGRAM_FILE_ACCEPT}
                aria-label="Load .py or VEXcode project file"
                onChange={(e) => void onImportFile(e)}
              />
            </div>
          </div>

          {importNotice && (
            <p className="program-import-notice" role="status">
              {importNotice}
            </p>
          )}

          {robotPlan && (
            <p className="program-import-robot" role="status">
              {robotPlan.usable
                ? robotPlan.preview
                : 'No VEXcode device lines were found. Saving keeps the Builder robot as it is.'}
            </p>
          )}

          <label className="field program-import-name">
            <span className="field-label">Program name</span>
            <input
              className="text-input"
              value={importName}
              maxLength={PROGRAM_NAME_MAX}
              placeholder="Imported program"
              onChange={(e) => {
                setImportName(e.target.value);
                if (importError) setImportError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  closeImport();
                }
              }}
            />
          </label>

          <label className="field-label" htmlFor="program-import-code">
            VEXcode Python
          </label>
          <textarea
            id="program-import-code"
            className="program-editor-textarea program-import-textarea"
            value={importCode}
            rows={14}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            wrap="off"
            placeholder={'from vex import *\n\nbrain = Brain()\n'}
            aria-describedby="program-import-check"
            onChange={(e) => {
              setImportCode(e.target.value);
              if (importError) setImportError(null);
            }}
            onKeyDown={(e) => {
              // Ctrl+Enter or Cmd+Enter saves pasted code from the keyboard.
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                saveImport();
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                closeImport();
              }
            }}
          />
          <p id="program-import-check" className={importCheckClass}>
            {importCheckText}
          </p>
          {importWarnings.length > 0 && (
            <ul className="program-import-warnings" aria-label="Code check problems">
              {importWarnings.slice(0, 8).map((w, i) => (
                <li key={`${w.line}-${i}`} className={`program-import-warning ${w.level}`}>
                  <span className="program-import-warning-line">Line {w.line}</span>
                  <span>{w.message}</span>
                </li>
              ))}
              {importWarnings.length > 8 && (
                <li className="program-import-warning more">
                  and {importWarnings.length - 8} more. Save the program to see all problems.
                </li>
              )}
            </ul>
          )}
          {importError && (
            <p className="program-import-error" role="alert">
              {importError}
            </p>
          )}
          <div className="program-import-actions">
            <button
              type="button"
              className="btn primary"
              onClick={saveImport}
              disabled={!onImportProgram}
              title={onImportProgram ? 'Save this code as a new program' : 'Saving is not available here'}
            >
              Save to Programs
            </button>
            <button type="button" className="btn" onClick={dryRunImport} disabled={!importClean}>
              Dry run on grid
            </button>
            <button type="button" className="btn" onClick={closeImport}>
              Cancel
            </button>
          </div>
          <p className="program-edit-hint">
            Ctrl+Enter saves and Esc closes the import panel. Code check compares this code with the parts and ports on
            this robot. You can save it and fix problems later.
          </p>
        </section>
      )}

      {programs.length === 0 || !active ? (
        <section className="panel programs-empty">
          <h2>No saved programs yet</h2>
          <p>
            Ask for code in Code Mode or Blend. Then press <strong>Save</strong> on the code block to keep it here. You can
            also paste code or load a .py or VEXcode project file you already have. Rename, edit, or duplicate a
            program, download it as a ready VEXcode project file, and dry run it.
          </p>
          <div className="programs-empty-actions">
            <button type="button" className="btn primary" onClick={onGoAi}>
              Go to AI
            </button>
            {!importOpen && (
              <button type="button" className="btn" onClick={openImport}>
                Import or paste code
              </button>
            )}
          </div>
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
                    <button type="button" className="btn accent" onClick={() => onPreview(active.code, active.id)}>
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
                      className={confirmDownload === 'project' ? 'btn warn' : 'btn'}
                      onClick={() => onDownloadClick('project')}
                      title={
                        confirmDownload === 'project'
                          ? 'Press again to download the VEXcode project with code check problems.'
                          : 'Download a ready VEXcode project file. Open it in VEXcode with File > Open.'
                      }
                    >
                      {confirmDownload === 'project' ? 'Download anyway' : 'Download VEXcode project'}
                    </button>
                    <button
                      type="button"
                      className={confirmDownload === 'py' ? 'btn warn' : 'btn'}
                      onClick={() => onDownloadClick('py')}
                      title={
                        confirmDownload === 'py'
                          ? 'Press again to download the .py code with code check problems.'
                          : 'Download the code as a plain .py file'
                      }
                    >
                      {confirmDownload === 'py' ? 'Download anyway' : 'Download .py'}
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

            {!editing && (
              <p className="program-vexcode-hint">
                <strong>Download VEXcode project</strong> saves a .{VEXCODE_EXTENSIONS[active.platform]} file. In{' '}
                {VEXCODE_APP_NAMES[active.platform]}, select <strong>File &gt; Open</strong> and pick the file. To bring a
                VEXcode project back, press Import or paste code and load its .{VEXCODE_EXTENSIONS[active.platform]} file.
                Download .py saves the code only.
              </p>
            )}

            {confirmDownload && !editing && (
              <p className="program-confirm" role="status">
                Code check found {problemCount} {problemCount === 1 ? 'problem' : 'problems'}. Press “Download anyway” to
                download the {confirmDownload === 'project' ? 'VEXcode project' : '.py file'} as it is, or use Fix with AI
                first.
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
