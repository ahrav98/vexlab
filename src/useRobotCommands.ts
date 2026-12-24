import { useEffect } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { AppState } from './storage';
import { createRobot, forgetSelectedProgram, newId, uniqueRobotName } from './storage';
import type { ChangeOptions } from './history';
import type { AppliedAiFix, AppView, Robot, RobotRef, SavedProgram } from './types';
import { robotPlatform } from './codegen';
import { buildRobotFromTemplate, getTemplate } from './templates';
import {
  buildBackup,
  buildShareLink,
  downloadText,
  mergeBackupChats,
  mergeBackupRobots,
  parseBackup,
  parseShareHash,
  prepareBackupRestore,
} from './backup';
import { buildTimeline, parseProgramPlan } from './simulator';
import { hardwareNote, resolveHardware } from './hardware';
import { copyText, restoreChatCodeBlock, restoreChatFix, setChatCodeFix } from './clipboard';
import type { ChatMsg } from './clipboard';
import { cleanFixUndo, restoreProgramsByFix } from './fixUndo';
import { placeScannedParts } from './photoBuild';
import { designToPlacedParts } from './design';
import type { DesignLayout } from './design';
import { deletePathPlan, loadPathBooksForBackup, pathFieldForRobot, savePathBook } from './pathStore';
import type { UseBuilderResult } from './builder/types';

interface Options {
  state: AppState;
  setState: Dispatch<SetStateAction<AppState>>;
  robotRef: RobotRef;
  changeCurrent: (fn: (r: Robot) => Robot, opts?: ChangeOptions) => void;
  forgetHistory: (robotId: string) => void;
  builder: Pick<UseBuilderResult, 'closeDryRun' | 'selectPart' | 'setView' | 'startDryRun'>;
  setView: Dispatch<SetStateAction<AppView>>;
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

  // ----- Templates -----

  function applyTemplate(templateId: string) {
    const template = getTemplate(templateId);
    if (!template) return;
    setState((s) => {
      const name = uniqueRobotName(template.name, s.robots.map((r) => r.name));
      const fresh = buildRobotFromTemplate(template, name);
      return { robots: [...s.robots, fresh], currentId: fresh.id };
    });
    resetBuilder({ openBuilder: true, grid2d: true, clearShare: true });
    showToast(`Started "${template.name}" from a template.`);
  }

  // ----- Programs -----

  function saveProgram(code: string, request: string, undoFix?: AppliedAiFix): boolean {
    const cur = robotRef.current;
    const programs = cur.programs ?? [];
    const clean = code.trim();
    if (!clean) return false;
    if (programs.some((p) => p.code.trim() === clean)) {
      showToast('This code is already in Programs.');
      return false;
    }
    if (programs.length >= 30) {
      showToast('Programs is full (30). Delete one in Programs first.');
      return false;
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
    return true;
  }

  function renameProgram(programId: string, name: string) {
    changeCurrent(
      (r) => ({ ...r, programs: (r.programs ?? []).map((p) => (p.id === programId ? { ...p, name: name.slice(0, 60) } : p)) }),
      { history: false },
    );
  }

  function deleteProgram(programId: string) {
    changeCurrent((r) => ({ ...r, programs: (r.programs ?? []).filter((p) => p.id !== programId) }), { history: false });
    showToast('Program deleted.');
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

  function previewCode(code: string) {
    const current = robotRef.current;
    const platform = robotPlatform(current);
    const hardware = resolveHardware(current.hardware, platform);
    const plan = parseProgramPlan(code);
    const frames = buildTimeline(plan, { hardware: current.hardware, platform });
    if (frames.length === 0) {
      showToast('No fixed drive, turn, or motor steps to dry run. Sensor loops and joystick code are not simulated.');
      return;
    }
    setShareUrl(null);
    builder.setView('2d');
    setView('builder');
    builder.startDryRun(frames, `${hardwareNote(hardware, platform)} · 6 in. per cell`);
  }

  // ----- Photo scan -> grid -----

  function buildFromPhoto(items: { partId: string; count: number }[], replace: boolean) {
    const result = placeScannedParts(robotRef.current.parts, items, replace);
    if (result.added > 0) {
      changeCurrent((r) => ({ ...r, parts: result.parts }));
      builder.selectPart(null);
      showToast(
        result.skipped > 0
          ? `Built ${result.added} part(s) on the grid. ${result.skipped} part(s) did not fit.`
          : `Built ${result.added} part(s) on the grid.`,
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
    // Normal builder change: recorded in history, so one Undo brings the old grid back.
    changeCurrent((r) => ({ ...r, parts }));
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
  }

  // ----- Backup and share -----

  function saveBackup() {
    const paths = loadPathBooksForBackup(state.robots);
    const data = buildBackup({ robots: state.robots, currentId: robotRef.current.id }, chats, paths);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadText(`vexlab-backup-${stamp}.json`, data, 'application/json');
    showToast(`Backup saved with ${state.robots.length} robot${state.robots.length === 1 ? '' : 's'}. Keep the file safe.`);
  }

  async function restoreBackup(file: File) {
    if (file.size > 8_000_000) {
      showToast('That backup file is too large. Use a VEX Lab backup under 8 MB.');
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
    for (const item of pending) {
      if (!item.pathBook) continue;
      if (!savePathBook(item.id, item.pathBook, pathFieldForRobot(item.robot))) pathsFailed = true;
    }
    resetBuilder({ openBuilder: true });
    const added = `Added ${pending.length} robot${pending.length === 1 ? '' : 's'} from the backup.`;
    showToast(pathsFailed ? `${added} Some routes could not be saved because browser storage is full or blocked.` : added);
  }

  function openShare() {
    const url = buildShareLink(robotRef.current, window.location.href);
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
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      if (!shared) {
        showToast('That share link is not valid or is incomplete. Ask for a new link.');
        return;
      }
      setState((s) => {
        const name = uniqueRobotName(shared.name, s.robots.map((r) => r.name));
        const fresh: Robot = { ...shared, id: newId(), name, programs: [], createdAt: Date.now(), updatedAt: Date.now() };
        return { robots: [...s.robots, fresh], currentId: fresh.id };
      });
      resetBuilder({ openBuilder: true, grid2d: true, clearShare: true });
      showToast('Opened the shared robot as a new copy.');
    }
    openShared();
    window.addEventListener('hashchange', openShared);
    return () => window.removeEventListener('hashchange', openShared);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    applyTemplate,
    saveProgram,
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
    saveBackup,
    restoreBackup,
    openShare,
    copyShareLink,
  };
}
