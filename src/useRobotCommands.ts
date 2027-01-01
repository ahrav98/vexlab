import { useEffect, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { AppState } from './storage';
import { cloneRobot, createRobot, forgetSelectedProgram, newId, saveSelectedProgram, uniqueRobotName } from './storage';
import type { ChangeOptions } from './history';
import type { AppliedAiFix, AppView, Robot, RobotRef, SavedProgram } from './types';
import { robotPlatform } from './codegen';
import { buildRobotFromTemplate, getTemplate } from './templates';
import {
  BACKUP_MAX_BYTES,
  LAST_BACKUP_KEY,
  ROBOT_FILE_MAX_BYTES,
  buildBackup,
  buildRobotFile,
  buildShareLink,
  downloadText,
  loadLastBackupAt,
  mergeBackupChats,
  mergeBackupRobots,
  parseBackup,
  parseRobotFile,
  parseShareHash,
  prepareBackupRestore,
  recordBackupSaved,
  safeFilename,
} from './backup';
import { buildTimeline, parseProgramPlan } from './simulator';
import { hardwareNote, resolveHardware } from './hardware';
import { copyText, restoreChatCodeBlock, restoreChatFix, setChatCodeFix } from './clipboard';
import type { ChatMsg } from './clipboard';
import { cleanFixUndo, restoreProgramsByFix } from './fixUndo';
import { placeScannedParts } from './photoBuild';
import type { ScannedPart } from './photoBuild';
import { addAutoVersion, importVersions, loadVersionMap } from './versionStore';
import { addProgramTrash, addRobotTrash, loadTrash, takeProgramFromTrash, takeRobotFromTrash } from './trash';
import { PROGRAM_MAX_CHARS, duplicateProgram, editProgramCode } from './programEdit';
import { autoSetupDriveRobot } from './guide';
import { tabWritesAllowed } from './tabSync';
import { designToPlacedParts } from './design';
import type { DesignLayout } from './design';
import { deletePathPlan, loadPathBooksForBackup, pathFieldForRobot, savePathBook } from './pathStore';
import { planVexcodeRobot } from './vexcodeRobot';
import type { UseBuilderResult } from './builder/types';

interface Options {
  state: AppState;
  setState: Dispatch<SetStateAction<AppState>>;
  robotRef: RobotRef;
  changeCurrent: (fn: (r: Robot) => Robot, opts?: ChangeOptions) => void;
  forgetHistory: (robotId: string) => void;
  builder: Pick<UseBuilderResult, 'closeDryRun' | 'selectPart' | 'setView' | 'startDryRun'>;
  /** Show a view. The app also writes the view to the URL. */
  setView: (view: AppView) => void;
  shareUrl: string | null;
  setShareUrl: Dispatch<SetStateAction<string | null>>;
  chats: Record<string, ChatMsg[]>;
  setChats: Dispatch<SetStateAction<Record<string, ChatMsg[]>>>;
  showToast: (text: string) => void;
}

interface ResetOptions {
  /** Go back to the Builder screen. */
  openBuilder?: boolean;
  /** Use the 2D grid view. */
  grid2d?: boolean;
  /** Close the share dialog. */
  clearShare?: boolean;
}

/** Robot-level commands that also reset or switch the builder, plus share links and backups. */
export function useRobotCommands({
  state,
  setState,
  robotRef,
  changeCurrent,
  forgetHistory,
  builder,
  setView,
  shareUrl,
  setShareUrl,
  chats,
  setChats,
  showToast,
}: Options) {
  /** Time of the last backup file saved on this device, for My robots. */
  const [lastBackupAt, setLastBackupAt] = useState<number | null>(() => loadLastBackupAt());

  // Keep the time in step with backup files saved from another open tab.
  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.key !== LAST_BACKUP_KEY && e.key !== null) return;
      setLastBackupAt(loadLastBackupAt());
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  function resetBuilder({ openBuilder = false, grid2d = false, clearShare = false }: ResetOptions = {}) {
    builder.selectPart(null);
    builder.closeDryRun();
    if (clearShare) setShareUrl(null);
    if (openBuilder) {
      setView('builder');
      window.scrollTo(0, 0);
    }
    if (grid2d) builder.setView('2d');
  }

  /** Save an automatic restore point before a change that can replace the current build. */
  function snapshotBefore(label: string) {
    const cur = robotRef.current;
    if (!cur || (cur.parts.length === 0 && (cur.programs?.length ?? 0) === 0)) return;
    addAutoVersion(cur, label);
  }

  // ----- Templates -----

  function applyTemplate(templateId: string) {
    const template = getTemplate(templateId);
    if (!template) return;
    // Starting a template opens a new robot, but keep a restore point of the current one first.
    snapshotBefore(`Before template: ${template.short}`);
    setState((s) => {
      const name = uniqueRobotName(template.name, s.robots.map((r) => r.name));
      const fresh = buildRobotFromTemplate(template, name);
      return { robots: [...s.robots, fresh], currentId: fresh.id };
    });
    resetBuilder({ openBuilder: true, grid2d: true, clearShare: true });
    showToast(`Started "${template.name}" from a template.`);
  }

  // ----- Programs -----

  /** Save code as a new program. Returns the new program id, or null when it was not saved. */
  function saveProgram(code: string, request: string, undoFix?: AppliedAiFix): string | null {
    const cur = robotRef.current;
    const programs = cur.programs ?? [];
    const clean = code.trim();
    if (!clean) return null;
    if (programs.some((p) => p.code.trim() === clean)) {
      showToast('This code is already in Programs.');
      return null;
    }
    if (programs.length >= 30) {
      showToast('Programs is full (30). Delete one in Programs first.');
      return null;
    }
    const names = new Set(programs.map((p) => p.name.trim().toLowerCase()));
    let n = 1;
    while (names.has(`program ${n}`)) n += 1;
    const fix = cleanFixUndo(undoFix);
    const program: SavedProgram = {
      id: newId(),
      name: `Program ${n}`,
      code,
      platform: robotPlatform(cur),
      request: (request || '').replace(/\s+/g, ' ').trim().slice(0, 500),
      createdAt: Date.now(),
      ...(fix && fix.fixed === code ? { undoFix: fix } : {}),
    };
    changeCurrent((r) => ({ ...r, programs: [...(r.programs ?? []), program] }), { history: false });
    showToast(`Saved to Programs as "${program.name}".`);
    return program.id;
  }

  /**
   * Save pasted or imported code as a new program under the given name. Returns the new program id.
   * With `rebuildRobot`, the Builder robot is rebuilt from the VEXcode V5 device lines in the code.
   */
  function importProgram(name: string, code: string, options: { rebuildRobot?: boolean } = {}): string | null {
    const cur = robotRef.current;
    const programs = cur.programs ?? [];
    const clean = code.trim();
    if (!clean) {
      showToast('Paste or load some code first.');
      return null;
    }
    if (code.length > PROGRAM_MAX_CHARS) {
      showToast('That program is too long. Keep it under 30,000 characters.');
      return null;
    }
    if (programs.some((p) => p.code.trim() === clean)) {
      showToast('This code is already in Programs.');
      return null;
    }
    if (programs.length >= 30) {
      showToast('Programs is full (30). Delete one in Programs first.');
      return null;
    }
    const base = (name || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Imported program';
    const names = new Set(programs.map((p) => p.name.trim().toLowerCase()));
    let finalName = base;
    let n = 2;
    while (names.has(finalName.toLowerCase())) {
      const suffix = ` (${n})`;
      finalName = `${base.slice(0, 60 - suffix.length).trimEnd()}${suffix}`;
      n += 1;
    }
    const plan = options.rebuildRobot ? planVexcodeRobot(code) : null;
    const rebuild = plan && plan.usable ? plan : null;
    const program: SavedProgram = {
      id: newId(),
      name: finalName,
      code,
      platform: robotPlatform(cur),
      request: '',
      createdAt: Date.now(),
    };
    changeCurrent(
      (r) => ({
        ...r,
        programs: [...(r.programs ?? []), program],
        ...(rebuild
          ? {
              parts: rebuild.parts,
              hardware: rebuild.hardware,
              layoutApproximate: undefined,
              updatedAt: Date.now(),
            }
          : {}),
      }),
      // A robot rebuild is a Builder change, so Undo can restore the old robot layout. Saved programs stay.
      { history: Boolean(rebuild) },
    );
    if (rebuild) builder.selectPart(null);
    showToast(
      rebuild
        ? `Saved to Programs as "${program.name}" and rebuilt the robot: ${rebuild.summary}.`
        : `Saved to Programs as "${program.name}".`,
    );
    return program.id;
  }

  function renameProgram(programId: string, name: string) {
    changeCurrent(
      (r) => ({ ...r, programs: (r.programs ?? []).map((p) => (p.id === programId ? { ...p, name: name.slice(0, 60) } : p)) }),
      { history: false },
    );
  }

  function saveEditedProgram(programId: string, code: string): boolean {
    const cur = robotRef.current;
    const result = editProgramCode(cur.programs ?? [], programId, code);
    if (!result.ok) {
      showToast(result.reason);
      return false;
    }
    if (!result.changed) {
      showToast('No changes to save.');
      return true;
    }
    changeCurrent((r) => ({ ...r, programs: result.programs }), { history: false });
    showToast(`Saved changes to "${result.program.name}".`);
    return true;
  }

  function duplicateSavedProgram(programId: string): string | undefined {
    const cur = robotRef.current;
    const result = duplicateProgram(cur.programs ?? [], programId);
    if (!result.ok) {
      showToast(result.reason);
      return undefined;
    }
    changeCurrent((r) => ({ ...r, programs: result.programs }), { history: false });
    saveSelectedProgram(cur.id, result.program.id);
    showToast(`Saved a copy as "${result.program.name}".`);
    return result.program.id;
  }

  function deleteProgram(programId: string) {
    const cur = robotRef.current;
    const program = (cur.programs ?? []).find((p) => p.id === programId);
    if (!program) return;
    const entry = addProgramTrash(cur.id, cur.name, program);
    changeCurrent((r) => ({ ...r, programs: (r.programs ?? []).filter((p) => p.id !== programId) }), { history: false });
    showToast(
      entry
        ? `Moved "${program.name}" to Trash. Restore it from Trash for 7 days.`
        : 'Program could not be moved to Trash.',
    );
  }

  function applyProgramFix(programId: string, fixed: string, fix: AppliedAiFix) {
    const safe = cleanFixUndo(fix);
    if (!safe || safe.fixed !== fixed) return;
    changeCurrent(
      (r) => ({
        ...r,
        programs: (r.programs ?? []).map((p) => (p.id === programId ? { ...p, code: fixed, undoFix: safe } : p)),
      }),
      { history: false },
    );
  }

  function undoProgramFix(programId: string, fixArg: AppliedAiFix) {
    const cur = robotRef.current;
    const program = (cur.programs ?? []).find((p) => p.id === programId);
    const fix = cleanFixUndo(program?.undoFix) ?? cleanFixUndo(fixArg);
    if (!program || !fix || program.code !== fix.fixed) return;
    changeCurrent((r) => ({ ...r, programs: restoreProgramsByFix(r.programs ?? [], fix) }), { history: false });
    setChats((prev) => restoreChatFix(prev, cur.id, fix));
  }

  function restoreProgramsFromFix(fixArg: AppliedAiFix) {
    const cur = robotRef.current;
    const fix = cleanFixUndo(fixArg);
    if (!fix || !cur.programs || restoreProgramsByFix(cur.programs, fix) === cur.programs) return;
    changeCurrent((r) => ({ ...r, programs: restoreProgramsByFix(r.programs ?? [], fix) }), { history: false });
  }

  function applyChatFix(msgId: string, codeIndex: number, fixed: string, fixArg: AppliedAiFix) {
    const safe = cleanFixUndo(fixArg);
    if (!safe || safe.fixed !== fixed) return;
    const robotId = robotRef.current.id;
    setChats((prev) => {
      const list = prev[robotId];
      if (!list) return prev;
      let changed = false;
      const next = list.map((m) => {
        if (m.id !== msgId) return m;
        const updated = setChatCodeFix(m, codeIndex, fixed, safe);
        if (updated !== m) changed = true;
        return updated;
      });
      return changed ? { ...prev, [robotId]: next } : prev;
    });
  }

  function undoChatFix(msgId: string, codeIndex: number, fixArg: AppliedAiFix) {
    const safe = cleanFixUndo(fixArg);
    if (!safe) return;
    const robotId = robotRef.current.id;
    setChats((prev) => {
      const list = prev[robotId];
      if (!list) return prev;
      let changed = false;
      const next = list.map((m) => {
        if (m.id !== msgId) return m;
        const updated = restoreChatCodeBlock(m, codeIndex, safe);
        if (updated !== m) changed = true;
        return updated;
      });
      if (!changed) return prev;
      return restoreChatFix({ ...prev, [robotId]: next }, robotId, safe);
    });
    restoreProgramsFromFix(safe);
  }

  function previewCode(code: string): boolean {
    const current = robotRef.current;
    const platform = robotPlatform(current);
    const hardware = resolveHardware(current.hardware, platform);
    const plan = parseProgramPlan(code);
    const frames = buildTimeline(plan, { hardware: current.hardware, platform });
    if (frames.length === 0) {
      showToast('No drive, turn, motor, sensor, or driver steps to dry run. Joystick moves are not simulated.');
      return false;
    }
    setShareUrl(null);
    builder.setView('2d');
    setView('builder');
    builder.startDryRun(frames, `${hardwareNote(hardware, platform)} · 6 in. per cell`);
    return true;
  }

  // ----- Photo scan -> grid -----

  function buildFromPhoto(items: ScannedPart[], replace: boolean) {
    const current = robotRef.current;
    if (replace) snapshotBefore('Before photo build');
    const result = placeScannedParts(current.parts, items, replace);
    if (result.added > 0) {
      changeCurrent((r) => {
        const next: Robot = { ...r, parts: result.parts };
        if (result.approximate || (!replace && r.layoutApproximate)) next.layoutApproximate = true;
        else delete next.layoutApproximate;
        return next;
      });
      builder.selectPart(null);
      const placedNote = result.approximate
        ? ' near their photo positions (approximate layout). Drag parts to adjust.'
        : ' on the grid.';
      showToast(
        result.skipped > 0
          ? `Built ${result.added} part(s)${placedNote} ${result.skipped} part(s) did not fit.`
          : `Built ${result.added} part(s)${placedNote}`,
      );
      setView('builder');
    } else if (replace) {
      showToast('No parts fit on the grid.');
    } else {
      showToast('No space left on the grid. Remove some parts first.');
    }
  }

  // ----- AI design -> grid -----

  function applyDesign(layout: DesignLayout) {
    const parts = designToPlacedParts(layout);
    if (parts.length === 0) {
      showToast('This design has no parts to apply.');
      return;
    }
    // Replacing the grid is risky: save an automatic restore point first.
    snapshotBefore('Before AI design');
    // Normal builder change: recorded in history, so one Undo brings the old grid back.
    changeCurrent((r) => {
      const next: Robot = { ...r, parts };
      delete next.layoutApproximate;
      return next;
    });
    resetBuilder({ openBuilder: true, grid2d: true, clearShare: true });
    showToast(`Applied design: ${parts.length} part${parts.length === 1 ? '' : 's'} on the grid. Undo brings back the old grid.`);
  }

  // ----- Robot file actions -----

  function newRobot() {
    const existing = new Set(state.robots.map((r) => r.name));
    let n = state.robots.length + 1;
    let name = `Robot ${n}`;
    while (existing.has(name)) {
      n += 1;
      name = `Robot ${n}`;
    }
    const fresh = createRobot(name);
    setState((s) => ({ robots: [...s.robots, fresh], currentId: fresh.id }));
    resetBuilder({ openBuilder: true });
  }

  function openRobot(id: string) {
    setState((s) => ({ ...s, currentId: id }));
    resetBuilder({ openBuilder: true });
  }

  function deleteRobot(id: string) {
    const target = state.robots.find((r) => r.id === id) ?? (robotRef.current.id === id ? robotRef.current : null);
    // Keep the saved routes in Trash so Restore brings them back with the robot.
    const pathBook = target ? loadPathBooksForBackup([target])[target.id] ?? null : null;
    if (target) addRobotTrash(target, chats[id] ?? [], Date.now(), undefined, pathBook);
    forgetHistory(id);
    deletePathPlan(id);
    forgetSelectedProgram(id);
    setChats((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setState((s) => {
      const remaining = s.robots.filter((r) => r.id !== id);
      if (remaining.length === 0) {
        const fresh = createRobot('My First Robot');
        return { robots: [fresh], currentId: fresh.id };
      }
      const currentId = s.currentId === id ? remaining[0].id : s.currentId;
      return { robots: remaining, currentId };
    });
    resetBuilder();
    showToast(
      target
        ? `Moved "${target.name || 'Untitled Robot'}" to Trash. Restore it from Trash for 7 days.`
        : 'Robot deleted.',
    );
  }

  /** Put a robot from the Trash back into the workspace and open it. */
  function restoreTrashedRobot(entryId: string): boolean {
    const entry = takeRobotFromTrash(entryId);
    if (!entry) {
      showToast('That robot is no longer in the Trash.');
      return false;
    }
    const now = Date.now();
    const idTaken = state.robots.some((r) => r.id === entry.robot.id);
    const id = idTaken ? newId() : entry.robot.id;
    const name = uniqueRobotName(entry.robot.name, state.robots.map((r) => r.name));
    const restored: Robot = { ...cloneRobot(entry.robot), id, name, updatedAt: now };
    let routesFailed = false;
    if (entry.pathBook) {
      routesFailed = !savePathBook(restored.id, entry.pathBook, pathFieldForRobot(restored));
    }
    setState((s) => ({ robots: [...s.robots, restored], currentId: restored.id }));
    if (entry.chats.length > 0) {
      setChats((prev) => ({ ...prev, [restored.id]: entry.chats }));
    }
    resetBuilder({ openBuilder: true, grid2d: true, clearShare: true });
    showToast(
      routesFailed
        ? `Restored "${restored.name}" from the Trash. Routes could not be saved.`
        : `Restored "${restored.name}" from the Trash.`,
    );
    return true;
  }

  /** Put a program from the Trash back on its robot. */
  function restoreTrashedProgram(entryId: string): boolean {
    const entry = loadTrash().find((item) => item.kind === 'program' && item.id === entryId);
    if (!entry || entry.kind !== 'program') {
      showToast('That program is no longer in the Trash.');
      return false;
    }
    const target = state.robots.find((r) => r.id === entry.robotId);
    if (!target) {
      showToast('Restore the robot first, then restore this program.');
      return false;
    }
    if ((target.programs?.length ?? 0) >= 30) {
      showToast(`${target.name || 'That robot'} already has 30 programs. Delete one before you restore this program.`);
      return false;
    }
    const taken = takeProgramFromTrash(entryId);
    if (!taken) {
      showToast('That program is no longer in the Trash.');
      return false;
    }
    const program: SavedProgram = (target.programs ?? []).some((p) => p.id === taken.program.id)
      ? { ...taken.program, id: newId() }
      : taken.program;
    setState((s) => ({
      ...s,
      robots: s.robots.map((r) =>
        r.id === entry.robotId ? { ...r, programs: [...(r.programs ?? []), program], updatedAt: Date.now() } : r,
      ),
    }));
    showToast(`Restored "${program.name}" to ${target.name || 'the robot'}.`);
    return true;
  }

  /** Set free ports and Left/Right drive roles for the first two motors. */
  function autoSetupDrive() {
    const result = autoSetupDriveRobot(robotRef.current);
    if (!result.changed) {
      showToast(result.message || 'The drive ports and roles are already set.');
      return;
    }
    changeCurrent(() => result.robot);
    const ports = result.robot.parts
      .filter((part) => part.role === 'left' || part.role === 'right')
      .map((part) => part.port.trim())
      .filter(Boolean);
    const where = ports.length === 2 ? `Ports ${ports[0]} and ${ports[1]}` : 'free Brain ports';
    showToast(`Set the drive motors to ${where} with Left/Right drive roles.`);
  }

  // ----- Backup and share -----

  function saveBackup() {
    const paths = loadPathBooksForBackup(state.robots);
    const versions = loadVersionMap(state.robots.map((robot) => robot.id));
    const data = buildBackup({ robots: state.robots, currentId: robotRef.current.id }, chats, paths, versions);
    const now = Date.now();
    const stamp = new Date(now).toISOString().slice(0, 10);
    downloadText(`vexlab-backup-${stamp}.json`, data, 'application/json');
    setLastBackupAt(recordBackupSaved(now));
    const pointCount = Object.values(versions).reduce((sum, list) => sum + list.length, 0);
    const savedNote = `Saved all robots to a file (${state.robots.length} robot${state.robots.length === 1 ? '' : 's'}${
      pointCount > 0 ? ` and ${pointCount} restore point${pointCount === 1 ? '' : 's'}` : ''
    }). Keep the file safe.`;
    // Restore points can make a backup large. Say so now if the app may not load it back.
    const bytes = new TextEncoder().encode(data).length;
    showToast(
      bytes > BACKUP_MAX_BYTES
        ? `${savedNote} It is over ${Math.round(BACKUP_MAX_BYTES / 1_000_000)} MB and may be too large to load back into the app.`
        : savedNote,
    );
  }

  async function restoreBackup(file: File) {
    if (file.size > BACKUP_MAX_BYTES) {
      showToast(`That backup file is too large. Use a VEX Lab backup under ${Math.round(BACKUP_MAX_BYTES / 1_000_000)} MB.`);
      return;
    }
    let text = '';
    try {
      text = await file.text();
    } catch {
      showToast('The app could not read that file.');
      return;
    }
    const parsed = parseBackup(text);
    if (!parsed.ok) {
      showToast(parsed.error);
      return;
    }
    const pending = prepareBackupRestore(parsed);
    if (pending.length === 0) {
      showToast('This backup has no usable robots in it.');
      return;
    }
    const now = Date.now();
    // Use updaters so edits made while the backup file loads are not overwritten.
    setChats((prev) => mergeBackupChats(prev, pending));
    setState((s) => ({
      robots: mergeBackupRobots(s.robots, pending, now),
      currentId: pending[0].id,
    }));
    let pathsFailed = false;
    let versionsFailed = false;
    for (const item of pending) {
      if (item.pathBook && !savePathBook(item.id, item.pathBook, pathFieldForRobot(item.robot))) pathsFailed = true;
      if (item.versions && item.versions.length > 0 && importVersions(item.id, item.versions) < item.versions.length) {
        versionsFailed = true;
      }
    }
    resetBuilder({ openBuilder: true });
    const added = `Added ${pending.length} robot${pending.length === 1 ? '' : 's'} from the file.`;
    const warnings: string[] = [];
    if (pathsFailed) warnings.push('Some routes could not be saved because this tab is read-only, or browser storage is full or blocked.');
    if (versionsFailed) warnings.push('Some restore points could not be saved. The tab may be read-only, browser storage may be full or blocked, or the robot may have its limit of named restore points.');
    showToast(warnings.length > 0 ? `${added} ${warnings.join(' ')}` : added);
  }

  /** Save one robot, with its programs and routes, to a file that opens on another device. */
  function saveRobotFile(robotId?: string) {
    const target = robotId ? state.robots.find((r) => r.id === robotId) : robotRef.current;
    if (!target) return;
    const book = loadPathBooksForBackup([target])[target.id];
    const data = buildRobotFile(target, book);
    downloadText(`${safeFilename(target.name, 'vex-robot')}.json`, data, 'application/json');
    const name = target.name.trim() || 'Untitled Robot';
    showToast(`Saved "${name}" to a robot file.`);
  }

  /** Add one robot from a robot file as a new copy, with its programs and routes. */
  async function importRobotFile(file: File) {
    if (file.size > ROBOT_FILE_MAX_BYTES) {
      showToast('That robot file is too large. Use a VEX Lab robot file under 4 MB.');
      return;
    }
    let text = '';
    try {
      text = await file.text();
    } catch {
      showToast('The app could not read that file.');
      return;
    }
    const parsed = parseRobotFile(text);
    if (!parsed.ok) {
      showToast(parsed.error);
      return;
    }
    const now = Date.now();
    const id = newId();
    const name = uniqueRobotName(parsed.robot.name, state.robots.map((r) => r.name));
    // Use an updater so edits made while the robot file loads are not overwritten.
    setState((s) => {
      const latestName = uniqueRobotName(parsed.robot.name, s.robots.map((r) => r.name));
      const fresh: Robot = { ...cloneRobot(parsed.robot), id, name: latestName, createdAt: now, updatedAt: now };
      return { robots: [...s.robots, fresh], currentId: id };
    });
    let pathsFailed = false;
    if (parsed.pathBook) {
      const fresh: Robot = { ...parsed.robot, id, name };
      if (!savePathBook(id, parsed.pathBook, pathFieldForRobot(fresh))) pathsFailed = true;
    }
    resetBuilder({ openBuilder: true, grid2d: true, clearShare: true });
    const added = `Added "${name}" from the robot file.`;
    showToast(
      pathsFailed ? `${added} Some routes could not be saved because this tab is read-only, or browser storage is full or blocked.` : added,
    );
  }

  function openShare(includePrograms = false) {
    const url = buildShareLink(robotRef.current, window.location.href, { includePrograms });
    setShareUrl(url);
  }

  async function copyShareLink() {
    if (!shareUrl) return;
    const ok = await copyText(shareUrl);
    showToast(ok ? 'Share link copied.' : 'Could not copy. Select the link and copy it by hand.');
  }

  // Open a robot from a share link (#share=...) once, then clean the address bar.
  // Also listen for hash changes, so pasting a share link in the same tab works.
  useEffect(() => {
    function openShared() {
      const hash = window.location.hash;
      if (!hash.startsWith('#share=')) return;
      const shared = parseShareHash(hash);
      // A read-only tab reloads as the editor first (see useTabSync). Keep the share link in
      // the URL so the reloaded page opens the copy on the latest saved data.
      if (shared && !tabWritesAllowed()) return;
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      if (!shared) {
        showToast('That share link is not valid or is incomplete. Ask for a new link.');
        return;
      }
      const sharedPrograms = shared.programs ?? [];
      setState((s) => {
        const name = uniqueRobotName(shared.name, s.robots.map((r) => r.name));
        const fresh: Robot = {
          ...shared,
          id: newId(),
          name,
          programs: sharedPrograms.map((p) => ({ ...p })),
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        return { robots: [...s.robots, fresh], currentId: fresh.id };
      });
      resetBuilder({ openBuilder: true, grid2d: true, clearShare: true });
      showToast(
        sharedPrograms.length > 0
          ? `Opened the shared robot with ${sharedPrograms.length} saved program${sharedPrograms.length === 1 ? '' : 's'} as a new copy.`
          : 'Opened the shared robot as a new copy.',
      );
    }
    openShared();
    window.addEventListener('hashchange', openShared);
    return () => window.removeEventListener('hashchange', openShared);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    applyTemplate,
    saveProgram,
    importProgram,
    saveEditedProgram,
    duplicateSavedProgram,
    renameProgram,
    deleteProgram,
    applyProgramFix,
    undoProgramFix,
    applyChatFix,
    undoChatFix,
    previewCode,
    buildFromPhoto,
    applyDesign,
    newRobot,
    openRobot,
    deleteRobot,
    restoreTrashedRobot,
    restoreTrashedProgram,
    autoSetupDrive,
    lastBackupAt,
    saveBackup,
    restoreBackup,
    saveRobotFile,
    importRobotFile,
    openShare,
    copyShareLink,
  };
}
