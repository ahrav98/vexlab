import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { PlacedPart, Robot, Rotation } from './types';
import { CELL, dims, getPart, firstFree, nearestFree, nextFreePort, nextRotation } from './parts';
import { createRobot, loadState, newId, saveState } from './storage';
import type { AppState } from './storage';
import { fetchAiStatus } from './api';
import type { AiStatus } from './api';
import { loadChats, saveChats } from './clipboard';
import type { ChatMsg } from './clipboard';
import { Library } from './components/Library';
import { BuilderGrid } from './components/BuilderGrid';
import { Scene3D } from './components/Scene3D';
import { Inspector } from './components/Inspector';
import { RobotsView } from './components/RobotsView';
import { AiView } from './components/AiView';
import { PhotoScan } from './components/PhotoScan';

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

type View = 'builder' | 'photo' | 'ai' | 'robots';
type BuilderView = '2d' | '3d';

function cloneRobot(robot: Robot): Robot {
  return { ...robot, parts: robot.parts.map((p) => ({ ...p })) };
}

export default function App() {
  const [state, setState] = useState<AppState>(() => loadState());
  const [view, setView] = useState<View>('builder');
  const [builderView, setBuilderView] = useState<BuilderView>('2d');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number>(() => Date.now());
  const [chats, setChats] = useState<Record<string, ChatMsg[]>>(() => loadChats());
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [aiChecked, setAiChecked] = useState(false);

  const dragRef = useRef<DragInfo | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const toastTimer = useRef<number | null>(null);
  const firstSave = useRef(true);

  const robot = state.robots.find((r) => r.id === state.currentId) ?? state.robots[0];
  const robotRef = useRef(robot);
  robotRef.current = robot;

  // Save every change to this browser.
  useEffect(() => {
    saveState(state);
    if (firstSave.current) {
      firstSave.current = false;
      return;
    }
    setSavedAt(Date.now());
  }, [state]);

  useEffect(() => {
    saveChats(chats);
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
    if (next === 'ai' || next === 'photo') void refreshAi();
  }

  function showToast(text: string) {
    setToast(text);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }

  function changeCurrent(fn: (r: Robot) => Robot) {
    setState((s) => ({
      ...s,
      robots: s.robots.map((r) => (r.id === s.currentId ? { ...fn(cloneRobot(r)), updatedAt: Date.now() } : r)),
    }));
  }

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

  function updatePlaced(instanceId: string, patch: Partial<PlacedPart>) {
    changeCurrent((r) => ({
      ...r,
      parts: r.parts.map((p) => (p.id === instanceId ? { ...p, ...patch } : p)),
    }));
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
    }
    if (added > 0) {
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
    setView('builder');
  }

  function openRobot(id: string) {
    setState((s) => ({ ...s, currentId: id }));
    setSelectedId(null);
    setView('builder');
  }

  function deleteRobot(id: string) {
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
  }

  const selected = robot.parts.find((p) => p.id === selectedId) ?? null;
  const savedLabel = `Saved ${new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  const ghostPart = ghost ? getPart(ghost.partId) : undefined;
  const robotChats = chats[robot.id] ?? [];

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
            onChange={(e) => changeCurrent((r) => ({ ...r, name: e.target.value }))}
            onBlur={(e) => {
              if (!e.target.value.trim()) changeCurrent((r) => ({ ...r, name: 'Untitled Robot' }));
            }}
          />
          <span className="saved" title="Your robot is saved in this browser">
            <span className="saved-dot" aria-hidden="true" />
            {savedLabel}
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
            <button type="button" className={view === 'robots' ? 'tab active' : 'tab'} onClick={() => openView('robots')}>
              My robots <span className="tab-count">{state.robots.length}</span>
            </button>
          </nav>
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
                  onClick={() => setBuilderView('3d')}
                >
                  3D
                </button>
              </div>
            </div>
            {builderView === '2d' ? (
              <BuilderGrid
                gridRef={gridRef}
                robot={robot}
                selectedId={selectedId}
                onBackdropPointerDown={() => setSelectedId(null)}
                onPartPointerDown={startMoveDrag}
                onSelectPart={setSelectedId}
              />
            ) : (
              <Scene3D robot={robot} selectedId={selectedId} onSelect={setSelectedId} onMove={movePlaced} />
            )}
            <p className="canvas-foot">
              {builderView === '2d'
                ? 'Drag a part to move it. Select a part to change its name, port, or rotation. Parts cannot overlap.'
                : '3D view: tap or drag a library part to add it, drag a part to move it on the grid, and drag empty space to orbit.'}
            </p>
          </section>
          <Inspector
            robot={robot}
            selected={selected}
            onSelect={setSelectedId}
            onRename={(label) => selected && updatePlaced(selected.id, { label })}
            onPort={(port) => selected && updatePlaced(selected.id, { port })}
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
        />
      )}

      {view === 'robots' && (
        <RobotsView
          robots={state.robots}
          currentId={robot.id}
          onOpen={openRobot}
          onDelete={deleteRobot}
          onNew={newRobot}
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

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
