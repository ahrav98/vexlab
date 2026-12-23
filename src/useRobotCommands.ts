import { useEffect } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { AppState } from './storage';
import { cloneRobot, createRobot, newId, uniqueRobotName } from './storage';
import type { ChangeOptions } from './history';
import type { AppView, Robot } from './types';
import { robotPlatform } from './codegen';
import { buildRobotFromTemplate, getTemplate } from './templates';
import { buildBackup, buildShareLink, downloadText, parseBackup, parseShareHash } from './backup';
import { buildTimeline, parseProgramPlan } from './simulator';
import { hardwareNote, resolveHardware } from './hardware';
import { cleanChatList, copyText } from './clipboard';
import type { ChatMsg } from './clipboard';
import { placeScannedParts } from './photoBuild';
import type { UseBuilderResult } from './builder/useBuilder';

interface Options {
  state: AppState;
  setState: Dispatch<SetStateAction<AppState>>;
  robotRef: { current: Robot };
  changeCurrent: (fn: (r: Robot) => Robot, opts?: ChangeOptions) => void;
  forgetHistory: (robotId: string) => void;
  builder: UseBuilderResult;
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
    if (openBuilder) setView('builder');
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

  function saveProgram(code: string, request: string): boolean {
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
    const program = {
      id: newId(),
      name: `Program ${n}`,
      code,
      platform: robotPlatform(cur),
      request: (request || '').replace(/\s+/g, ' ').trim().slice(0, 500),
      createdAt: Date.now(),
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

  function replaceProgramCode(programId: string, code: string) {
    if (!code.trim()) return;
    changeCurrent(
      (r) => ({ ...r, programs: (r.programs ?? []).map((p) => (p.id === programId ? { ...p, code } : p)) }),
      { history: false },
    );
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
    const data = buildBackup({ robots: state.robots, currentId: robotRef.current.id }, chats);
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
    const names = state.robots.map((r) => r.name);
    const nextChats: Record<string, ChatMsg[]> = { ...chats };
    const added: Robot[] = [];
    const now = Date.now();
    for (const oldRobot of parsed.robots) {
      const freshId = newId();
      const name = uniqueRobotName(oldRobot.name, names);
      names.push(name);
      added.push({ ...cloneRobot(oldRobot), id: freshId, name, createdAt: now, updatedAt: now });
      const oldChats = parsed.chats[oldRobot.id];
      if (oldChats && oldChats.length > 0) nextChats[freshId] = cleanChatList(oldChats);
    }
    if (added.length === 0) {
      showToast('This backup has no usable robots in it.');
      return;
    }
    setChats(nextChats);
    setState((s) => ({ robots: [...s.robots, ...added], currentId: added[0].id }));
    resetBuilder({ openBuilder: true });
    showToast(`Added ${added.length} robot${added.length === 1 ? '' : 's'} from the backup.`);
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
    replaceProgramCode,
    previewCode,
    buildFromPhoto,
    newRobot,
    openRobot,
    deleteRobot,
    saveBackup,
    restoreBackup,
    openShare,
    copyShareLink,
  };
}
