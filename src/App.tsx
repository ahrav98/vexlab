import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { MotorRole, PlacedPart, Robot, Rotation } from './types';
import { CELL, dims, firstFree, getPart, nearestFree, nextFreePort, nextRotation } from './parts';
import { cloneRobot, createRobot, loadState, newId, saveState, uniqueRobotName } from './storage';
import type { AppState } from './storage';
import { createHistory, recordHistory, redoHistory, undoHistory } from './history';
import type { RobotHistory } from './history';
import { fetchAiStatus } from './api';
import type { AiStatus } from './api';
import { cleanChatList, copyText, loadChats, saveChats } from './clipboard';
import type { ChatMsg } from './clipboard';
import { robotPlatform } from './codegen';
import { TEMPLATES, buildRobotFromTemplate, getTemplate } from './templates';
import { buildBackup, buildShareLink, downloadText, parseBackup, parseShareHash } from './backup';
import { buildTimeline, parseProgramPlan } from './simulator';
import type { SimFrame } from './simulator';
import { Library } from './components/Library';
import { BuilderGrid } from './components/BuilderGrid';
import { Scene3D } from './components/Scene3D';
import { Inspector } from './components/Inspector';
import { RobotsView } from './components/RobotsView';
import { AiView } from './components/AiView';
import { PhotoScan } from './components/PhotoScan';
import { ProgramsView } from './components/ProgramsView';

type DragKind = 'new' | 'move';

interface DragInfo {
  kind: DragKind;
  partId: string;
  instanceId?: string;
  rotation: Rotation;
  /** Pointer distance from the top-left corner of the part, in pixels. */
  offsetX: number;
  offsetY: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  moved: boolean;
}

interface Ghost {
  kind: DragKind;
  partId: string;
  rotation: Rotation;
  x: number;
  y: number;
  offsetX: number;
  offsetY: number;
  w: number;
  h: number;
}

type View = 'builder' | 'photo' | 'ai' | 'programs' | 'robots';
type BuilderView = '2d' | '3d';

interface ChangeOptions {
  /** Typing changes with the same key in a short time undo as one step. */
  mergeKey?: string;
  /** Set false for changes that should not be in Undo (saved programs, chats). */
  history?: boolean;
}

interface DryRunState {
  frames: SimFrame[];
  index: number;
  playing: boolean;
}

export default function App() {
  const [state, setState] = useState<AppState>(() => loadState());
  const [view, setView] = useState<View>('builder');
  const [builderView, setBuilderView] = useState<BuilderView>('2d');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number>(() => Date.now());
  const [saveOk, setSaveOk] = useState(true);
  const [chatOk, setChatOk] = useState(true);
  const [chats, setChats] = useState<Record<string, ChatMsg[]>>(() => loadChats());
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [aiChecked, setAiChecked] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [dryRun, setDryRun] = useState<DryRunState | null>(null);
  const [, setHistoryTick] = useState(0);

  const dragRef = useRef<DragInfo | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const toastTimer = useRef<number | null>(null);
  const firstSave = useRef(true);
  const historiesRef = useRef<Map<string, RobotHistory>>(new Map());

  const robot = state.robots.find((r) => r.id === state.currentId) ?? state.robots[0];
  const robotRef = useRef(robot);
  robotRef.current = robot;

  // Save every change to this browser.
  useEffect(() => {
    const ok = saveState(state);
    setSaveOk(ok);
    if (firstSave.current) {
      firstSave.current = false;
      if (ok) return;
    } else if (ok) {
      setSavedAt(Date.now());
    }
  }, [state]);

  useEffect(() => {
    setChatOk(saveChats(chats));
  }, [chats]);

  useEffect(() => {
    return () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    };
  }, []);

  async function refreshAi() {
    const s = await fetchAiStatus();
    setAiStatus(s);
    setAiChecked(true);
  }

  useEffect(() => {
    void refreshAi();
  }, []);

  function openView(next: View) {
    setView(next);
    if (next !== 'builder') setDryRun(null);
    if (next === 'ai' || next === 'photo') void refreshAi();
  }

  function showToast(text: string) {
    setToast(text);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }

  // ----- History (undo and redo for the open robot) -----

  function bumpHistory() {
    setHistoryTick((t) => t + 1);
  }

  function historyFor(robotId: string): RobotHistory {
    let h = historiesRef.current.get(robotId);
    if (!h) {
      h = createHistory();
      historiesRef.current.set(robotId, h);
    }
    return h;
  }

  function pushHistory(before: Robot, opts?: ChangeOptions) {
    if (opts?.history === false) return;
    const h = historyFor(before.id);
    recordHistory(h, before, { mergeKey: opts?.mergeKey });
    bumpHistory();
  }

  function changeCurrent(fn: (r: Robot) => Robot, opts?: ChangeOptions) {
    const before = robotRef.current;
    pushHistory(before, opts);
    const next = { ...fn(cloneRobot(before)), updatedAt: Date.now() };
    robotRef.current = next;
    setState((s) => ({
      ...s,
      robots: s.robots.map((r) => (r.id === before.id ? next : r)),
    }));
  }

  function undo() {
    const current = robotRef.current;
    const h = historiesRef.current.get(current.id);
    const restored = h ? undoHistory(h, current) : null;
    if (!h || !restored) return;
    robotRef.current = restored;
    setState((s) => ({ ...s, currentId: current.id, robots: s.robots.map((r) => (r.id === current.id ? restored : r)) }));
    setSelectedId((cur) => (cur && restored.parts.some((p) => p.id === cur) ? cur : null));
    setDryRun(null);
    bumpHistory();
  }

  function redo() {
    const current = robotRef.current;
    const h = historiesRef.current.get(current.id);
    const restored = h ? redoHistory(h, current) : null;
    if (!h || !restored) return;
    robotRef.current = restored;
    setState((s) => ({ ...s, robots: s.robots.map((r) => (r.id === current.id ? restored : r)) }));
    setSelectedId((cur) => (cur && restored.parts.some((p) => p.id === cur) ? cur : null));
    setDryRun(null);
    bumpHistory();
  }

  // ----- Builder actions -----

  function addPlaced(partId: string, x: number, y: number, rotation: Rotation): string | null {
    const part = getPart(partId);
    if (!part) return null;
    const current = robotRef.current;
    if (!nearestFree(current.parts, partId, rotation, x, y)) {
      showToast('No free space there. Try a nearby spot.');
      return null;
    }
    const id = newId();
    changeCurrent((r) => {
      const sameCount = r.parts.filter((p) => p.partId === partId).length;
      const placed: PlacedPart = {
        id,
        partId,
        x,
        y,
        rotation,
        label: sameCount === 0 ? part.name : `${part.name} ${sameCount + 1}`,
        port: part.port ? nextFreePort(r.parts) : '',
      };
      return { ...r, parts: [...r.parts, placed] };
    });
    setSelectedId(id);
    return id;
  }

  function movePlaced(instanceId: string, x: number, y: number) {
    changeCurrent((r) => ({
      ...r,
      parts: r.parts.map((p) => (p.id === instanceId ? { ...p, x, y } : p)),
    }));
  }

  function updatePlaced(instanceId: string, patch: Partial<PlacedPart>, opts?: ChangeOptions) {
    changeCurrent(
      (r) => ({
        ...r,
        parts: r.parts.map((p) => (p.id === instanceId ? { ...p, ...patch } : p)),
      }),
      opts,
    );
  }

  function rotatePlaced(instanceId: string) {
    const current = robotRef.current;
    const p = current.parts.find((q) => q.id === instanceId);
    if (!p) return;
    const next = nextRotation(p.rotation);
    const pos = nearestFree(current.parts, p.partId, next, p.x, p.y, p.id);
    if (!pos) {
      showToast('No free space to turn this part.');
      return;
    }
    changeCurrent((r) => ({
      ...r,
      parts: r.parts.map((q) => (q.id === instanceId ? { ...q, rotation: next, x: pos.x, y: pos.y } : q)),
    }));
  }

  function deletePlaced(instanceId: string) {
    changeCurrent((r) => ({ ...r, parts: r.parts.filter((p) => p.id !== instanceId) }));
    setSelectedId((cur) => (cur === instanceId ? null : cur));
  }

  // ----- Drag and drop -----

  function beginDrag(info: DragInfo) {
    dragRef.current = info;
    setGhost(toGhost(info));
  }

  function toGhost(info: DragInfo): Ghost | null {
    const part = getPart(info.partId);
    if (!part) return null;
    const { w, h } = dims(part, info.rotation);
    return {
      kind: info.kind,
      partId: info.partId,
      rotation: info.rotation,
      x: info.x,
      y: info.y,
      offsetX: info.offsetX,
      offsetY: info.offsetY,
      w,
      h,
    };
  }

  function startNewDrag(partId: string, e: ReactPointerEvent<HTMLElement>) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const part = getPart(partId);
    if (!part) return;
    const { w, h } = dims(part, 0);
    setSelectedId(null);
    beginDrag({
      kind: 'new',
      partId,
      rotation: 0,
      offsetX: (w * CELL) / 2,
      offsetY: (h * CELL) / 2,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      moved: false,
    });
  }

  /** Keyboard or programmatic "tap to place". Also used in the 3D view. */
  function placeFromLibrary(partId: string) {
    const current = robotRef.current;
    const pos = firstFree(current.parts, partId, 0);
    if (!pos) {
      showToast('No free space. Remove a part first.');
      return;
    }
    addPlaced(partId, pos.x, pos.y, 0);
  }

  function startMoveDrag(instanceId: string, e: ReactPointerEvent<HTMLElement>) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const p = robotRef.current.parts.find((q) => q.id === instanceId);
    if (!p) return;
    setSelectedId(instanceId);
    const rect = e.currentTarget.getBoundingClientRect();
    beginDrag({
      kind: 'move',
      partId: p.partId,
      instanceId,
      rotation: p.rotation,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      moved: false,
    });
  }

  function finishDrag(d: DragInfo, e: PointerEvent) {
    // Tap (no movement) on a library part: place it at the first free spot.
    // This must work in the 3D view too, where there is no 2D grid element.
    if (d.kind === 'new' && !d.moved) {
      placeFromLibrary(d.partId);
      return;
    }
    // Tap on a placed part: it is only selected, not moved.
    if (!d.moved) return;
    const grid = gridRef.current?.getBoundingClientRect();
    if (!grid) {
      // 3D view: there is no 2D grid under the pointer, so a library drag adds the part at the first free spot.
      if (d.kind === 'new') placeFromLibrary(d.partId);
      return;
    }
    const current = robotRef.current;

    const pad = 28;
    if (
      e.clientX < grid.left - pad ||
      e.clientX > grid.right + pad ||
      e.clientY < grid.top - pad ||
      e.clientY > grid.bottom + pad
    ) {
      return;
    }

    const wantX = Math.round((e.clientX - d.offsetX - grid.left) / CELL);
    const wantY = Math.round((e.clientY - d.offsetY - grid.top) / CELL);
    const pos = nearestFree(current.parts, d.partId, d.rotation, wantX, wantY, d.instanceId);
    if (!pos) {
      showToast('No free space there. Try a nearby spot.');
      return;
    }
    if (d.kind === 'new') {
      addPlaced(d.partId, pos.x, pos.y, d.rotation);
    } else if (d.instanceId) {
      movePlaced(d.instanceId, pos.x, pos.y);
    }
  }

  const hasGhost = ghost !== null;
  useEffect(() => {
    if (!hasGhost) return;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      d.x = e.clientX;
      d.y = e.clientY;
      if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 6) d.moved = true;
      setGhost((g) => (g ? { ...g, x: d.x, y: d.y } : g));
    };
    const onUp = (e: PointerEvent) => {
      const d = dragRef.current;
      dragRef.current = null;
      setGhost(null);
      if (d) finishDrag(d, e);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasGhost]);

  // ----- Keyboard shortcuts -----

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable),
      );
      if (typing || shareUrl || view !== 'builder') return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && !e.altKey && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && !e.altKey && key === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (mod || e.altKey) return;
      if (e.key === 'Escape') {
        setSelectedId(null);
        return;
      }
      if (!selectedId) return;
      const current = robotRef.current;
      const sel = current.parts.find((p) => p.id === selectedId);
      if (!sel) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deletePlaced(selectedId);
        return;
      }
      if (key === 'r') {
        e.preventDefault();
        rotatePlaced(selectedId);
        return;
      }
      const arrows: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const step = arrows[e.key];
      if (step) {
        e.preventDefault();
        const wantX = sel.x + step[0];
        const wantY = sel.y + step[1];
        const pos = nearestFree(current.parts, sel.partId, sel.rotation, wantX, wantY, sel.id);
        if (pos && pos.x === wantX && pos.y === wantY) {
          movePlaced(sel.id, wantX, wantY);
        } else {
          showToast('No free space that way.');
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, selectedId, shareUrl]);

  // ----- Dry run playback -----

  useEffect(() => {
    if (!dryRun || !dryRun.playing) return;
    const frame = dryRun.frames[dryRun.index];
    if (!frame) return;
    if (dryRun.index >= dryRun.frames.length - 1) {
      setDryRun((d) => (d ? { ...d, playing: false } : d));
      return;
    }
    const id = window.setTimeout(() => {
      setDryRun((d) => {
        if (!d || !d.playing) return d;
        const next = Math.min(d.index + 1, d.frames.length - 1);
        return { ...d, index: next, playing: next < d.frames.length - 1 };
      });
    }, frame.duration);
    return () => window.clearTimeout(id);
  }, [dryRun]);

  // ----- Templates -----

  function applyTemplate(templateId: string) {
    const template = getTemplate(templateId);
    if (!template) return;
    setState((s) => {
      const name = uniqueRobotName(template.name, s.robots.map((r) => r.name));
      const fresh = buildRobotFromTemplate(template, name);
      return { robots: [...s.robots, fresh], currentId: fresh.id };
    });
    setSelectedId(null);
    setDryRun(null);
    setShareUrl(null);
    setView('builder');
    setBuilderView('2d');
    bumpHistory();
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

  function previewCode(code: string) {
    const plan = parseProgramPlan(code);
    const frames = buildTimeline(plan);
    if (frames.length === 0) {
      showToast('No fixed drive, turn, or motor steps to dry run. Sensor loops and joystick code are not simulated.');
      return;
    }
    setShareUrl(null);
    setBuilderView('2d');
    setView('builder');
    setDryRun({ frames, index: 0, playing: true });
  }

  // ----- Photo scan -> grid -----

  function buildFromPhoto(items: { partId: string; count: number }[], replace: boolean): { added: number; skipped: number } {
    const current = robotRef.current;
    const working: PlacedPart[] = replace ? [] : current.parts.map((p) => ({ ...p }));
    let added = 0;
    let skipped = 0;
    for (const item of items) {
      const part = getPart(item.partId);
      if (!part) {
        skipped += item.count;
        continue;
      }
      const n = Math.max(1, Math.min(20, Math.floor(item.count)));
      for (let i = 0; i < n; i += 1) {
        const pos = firstFree(working, item.partId, 0);
        if (!pos) {
          skipped += 1;
          continue;
        }
        const sameCount = working.filter((p) => p.partId === item.partId).length;
        working.push({
          id: newId(),
          partId: item.partId,
          x: pos.x,
          y: pos.y,
          rotation: 0,
          label: sameCount === 0 ? part.name : `${part.name} ${sameCount + 1}`,
          port: part.port ? nextFreePort(working) : '',
        });
        added += 1;
      }
    }
    if (added > 0) {
      changeCurrent((r) => ({ ...r, parts: working }));
      setSelectedId(null);
      showToast(
        skipped > 0
          ? `Built ${added} part(s) on the grid. ${skipped} part(s) did not fit.`
          : `Built ${added} part(s) on the grid.`,
      );
      setView('builder');
    } else if (replace) {
      showToast('No parts fit on the grid.');
    } else {
      showToast('No space left on the grid. Remove some parts first.');
    }
    return { added, skipped };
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
    setSelectedId(null);
    setDryRun(null);
    setView('builder');
    bumpHistory();
  }

  function openRobot(id: string) {
    setState((s) => ({ ...s, currentId: id }));
    setSelectedId(null);
    setDryRun(null);
    setView('builder');
    bumpHistory();
  }

  function deleteRobot(id: string) {
    historiesRef.current.delete(id);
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
    setSelectedId(null);
    setDryRun(null);
    bumpHistory();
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
    setSelectedId(null);
    setDryRun(null);
    setView('builder');
    bumpHistory();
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

  useEffect(() => {
    if (!shareUrl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShareUrl(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shareUrl]);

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
      setSelectedId(null);
      setDryRun(null);
      setShareUrl(null);
      setView('builder');
      setBuilderView('2d');
      bumpHistory();
      showToast('Opened the shared robot as a new copy.');
    }
    openShared();
    window.addEventListener('hashchange', openShared);
    return () => window.removeEventListener('hashchange', openShared);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected = robot.parts.find((p) => p.id === selectedId) ?? null;
  const savedLabel = `Saved ${new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  const storageOk = saveOk && chatOk;
  const ghostPart = ghost ? getPart(ghost.partId) : undefined;
  const robotChats = chats[robot.id] ?? [];
  const currentHistory = historiesRef.current.get(robot.id);
  const canUndo = Boolean(currentHistory && currentHistory.past.length > 0);
  const canRedo = Boolean(currentHistory && currentHistory.future.length > 0);
  const programCount = robot.programs?.length ?? 0;
  const simFrame = dryRun ? dryRun.frames[dryRun.index] : null;
  const simLast = dryRun ? dryRun.index >= dryRun.frames.length - 1 : false;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            VX
          </span>
          <div>
            <div className="brand-name">VEX Lab</div>
            <div className="brand-sub">Plan, code, and build your robot</div>
          </div>
        </div>

        <div className="topbar-mid">
          <input
            className="robot-name"
            value={robot.name}
            maxLength={40}
            aria-label="Robot name"
            onChange={(e) => changeCurrent((r) => ({ ...r, name: e.target.value }), { mergeKey: 'robot-name' })}
            onBlur={(e) => {
              if (!e.target.value.trim()) changeCurrent((r) => ({ ...r, name: 'Untitled Robot' }), { mergeKey: 'robot-name' });
            }}
          />
          <span
            className={storageOk ? 'saved' : 'saved saved-error'}
            role="status"
            title={
              storageOk
                ? 'Your work is saved in this browser'
                : 'Browser storage is full or blocked. Save a backup file in My robots.'
            }
          >
            <span className="saved-dot" aria-hidden="true" />
            {storageOk ? savedLabel : 'Not saved · storage full'}
          </span>
        </div>

        <div className="topbar-actions">
          <nav className="tabs" aria-label="Views">
            <button type="button" className={view === 'builder' ? 'tab active' : 'tab'} onClick={() => openView('builder')}>
              Builder
            </button>
            <button type="button" className={view === 'photo' ? 'tab active' : 'tab'} onClick={() => openView('photo')}>
              Photo scan
            </button>
            <button type="button" className={view === 'ai' ? 'tab active' : 'tab'} onClick={() => openView('ai')}>
              AI
            </button>
            <button
              type="button"
              className={view === 'programs' ? 'tab active' : 'tab'}
              onClick={() => openView('programs')}
            >
              Programs <span className="tab-count">{programCount}</span>
            </button>
            <button type="button" className={view === 'robots' ? 'tab active' : 'tab'} onClick={() => openView('robots')}>
              My robots <span className="tab-count">{state.robots.length}</span>
            </button>
          </nav>
          <button type="button" className="btn" onClick={openShare} title="Make a link that opens a copy of this robot">
            Share
          </button>
          <button type="button" className="btn primary" onClick={newRobot}>
            + New robot
          </button>
        </div>
      </header>

      {view === 'builder' && (
        <main className="workspace">
          <Library onStartDrag={startNewDrag} onPlace={placeFromLibrary} />
          <section className="panel canvas-panel" aria-label="Robot builder">
            <div className="canvas-top">
              <span className="canvas-title">
                Build area <span className="muted">· 16 × 12 grid</span>
              </span>
              <div className="canvas-tools">
                <div className="history-btns" role="group" aria-label="Undo and redo">
                  <button type="button" className="vs-btn" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)">
                    Undo
                  </button>
                  <button
                    type="button"
                    className="vs-btn"
                    onClick={redo}
                    disabled={!canRedo}
                    title="Redo (Ctrl+Shift+Z or Ctrl+Y)"
                  >
                    Redo
                  </button>
                </div>
                <div className="view-switch" role="group" aria-label="Builder view">
                  <button
                    type="button"
                    className={builderView === '2d' ? 'vs-btn active' : 'vs-btn'}
                    aria-pressed={builderView === '2d'}
                    onClick={() => setBuilderView('2d')}
                  >
                    2D
                  </button>
                  <button
                    type="button"
                    className={builderView === '3d' ? 'vs-btn active' : 'vs-btn'}
                    aria-pressed={builderView === '3d'}
                    onClick={() => {
                      setBuilderView('3d');
                      setDryRun(null);
                    }}
                  >
                    3D
                  </button>
                </div>
              </div>
            </div>

            {dryRun && builderView === '2d' && simFrame && (
              <div className="dryrun-bar" role="status" aria-live="polite">
                <div className="dryrun-info">
                  <span className="dryrun-tag">Dry run</span>
                  <span className="dryrun-step">{simFrame.label}</span>
                  <span className="dryrun-count">
                    {dryRun.index === 0 ? 'Start' : `Step ${dryRun.index} of ${dryRun.frames.length - 1}`} · rough preview, 6
                    in. per cell
                  </span>
                </div>
                <div className="dryrun-actions">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setDryRun((d) => (d ? { ...d, playing: !d.playing } : d))}
                    disabled={simLast}
                  >
                    {dryRun.playing ? 'Pause' : 'Play'}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setDryRun((d) => (d ? { ...d, index: 0, playing: true } : d))}
                  >
                    Restart
                  </button>
                  <button type="button" className="btn" onClick={() => setDryRun(null)}>
                    Close
                  </button>
                </div>
              </div>
            )}

            {builderView === '2d' ? (
              <BuilderGrid
                gridRef={gridRef}
                robot={robot}
                selectedId={selectedId}
                marker={
                  dryRun && simFrame
                    ? {
                        x: simFrame.x,
                        y: simFrame.y,
                        heading: simFrame.heading,
                        duration: dryRun.index === 0 ? 0 : simFrame.duration,
                      }
                    : null
                }
                templates={TEMPLATES.map((t) => ({ id: t.id, short: t.short }))}
                onUseTemplate={applyTemplate}
                onBackdropPointerDown={() => setSelectedId(null)}
                onPartPointerDown={startMoveDrag}
                onSelectPart={setSelectedId}
              />
            ) : (
              <Scene3D robot={robot} selectedId={selectedId} onSelect={setSelectedId} onMove={movePlaced} />
            )}
            <p className="canvas-foot">
              {builderView === '2d'
                ? 'Drag a part to move it, or select it to edit its name, port, role, or rotation. Arrow keys move it, R turns it, Delete removes it, and Ctrl+Z undoes.'
                : '3D view: tap or drag a library part to add it, drag a part to move it on the grid, and drag empty space to orbit.'}
            </p>
          </section>
          <Inspector
            robot={robot}
            selected={selected}
            onSelect={setSelectedId}
            onRename={(label) => selected && updatePlaced(selected.id, { label }, { mergeKey: `label:${selected.id}` })}
            onPort={(port) => selected && updatePlaced(selected.id, { port })}
            onRole={(role: MotorRole | '') =>
              selected && updatePlaced(selected.id, { role: role === '' ? undefined : role })
            }
            onRotate={() => selected && rotatePlaced(selected.id)}
            onDelete={() => selected && deletePlaced(selected.id)}
          />
        </main>
      )}

      {view === 'photo' && (
        <PhotoScan
          robotName={robot.name}
          status={aiStatus}
          statusChecked={aiChecked}
          onRefreshStatus={() => void refreshAi()}
          onBuild={buildFromPhoto}
        />
      )}

      {view === 'ai' && (
        <AiView
          robot={robot}
          status={aiStatus}
          statusChecked={aiChecked}
          onRefreshStatus={() => {
            void refreshAi();
            showToast('AI status refreshed.');
          }}
          messages={robotChats}
          setMessages={(updater) =>
            setChats((prev) => ({ ...prev, [robot.id]: updater(prev[robot.id] ?? []).slice(-80) }))
          }
          onClearChat={() => setChats((prev) => ({ ...prev, [robot.id]: [] }))}
          onSaveProgram={saveProgram}
          onPreviewCode={previewCode}
        />
      )}

      {view === 'programs' && (
        <ProgramsView
          robot={robot}
          onRename={renameProgram}
          onDelete={deleteProgram}
          onPreview={previewCode}
          onGoAi={() => openView('ai')}
        />
      )}

      {view === 'robots' && (
        <RobotsView
          robots={state.robots}
          currentId={robot.id}
          onOpen={openRobot}
          onDelete={deleteRobot}
          onNew={newRobot}
          onUseTemplate={applyTemplate}
          onBackup={saveBackup}
          onRestore={(file) => void restoreBackup(file)}
        />
      )}

      {ghost && ghostPart && (
        <div
          className="drag-ghost"
          style={{
            left: ghost.x - ghost.offsetX + (ghost.w * CELL) / 2,
            top: ghost.y - ghost.offsetY + (ghost.h * CELL) / 2,
            transform: 'translate(-50%, -50%)',
            width: ghost.w * CELL - 4,
            height: ghost.h * CELL - 4,
            borderColor: 'var(--blue-2)',
          }}
        >
          {ghostPart.short}
        </div>
      )}

      {shareUrl && (
        <div className="modal-backdrop" role="presentation" onClick={() => setShareUrl(null)}>
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="share-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="share-title">Share this robot</h2>
            <p>
              Anyone with this link can open a copy of <strong>{robot.name || 'Untitled Robot'}</strong>. The link stores the
              build only. Chat and saved programs stay on this device. Nothing is uploaded.
            </p>
            <input
              className="text-input share-input"
              readOnly
              value={shareUrl}
              aria-label="Share link"
              onFocus={(e) => e.currentTarget.select()}
            />
            <div className="modal-actions">
              <button type="button" className="btn primary" onClick={() => void copyShareLink()}>
                Copy link
              </button>
              <button type="button" className="btn" onClick={() => setShareUrl(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
