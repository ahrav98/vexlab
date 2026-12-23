import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { MotorRole, PlacedPart, Robot } from '../types';
import { TEMPLATES } from '../templates';
import { Library } from './Library';
import { BuilderGrid } from './BuilderGrid';
import { Scene3D } from './Scene3D';
import { Inspector } from './Inspector';
import { DryRunBar } from './DryRunBar';

export type BuilderView = '2d' | '3d';

export interface DryRunBarInfo {
  label: string;
  index: number;
  steps: number;
  playing: boolean;
  atEnd: boolean;
}

export interface SimMarker {
  x: number;
  y: number;
  heading: number;
  duration: number;
}

interface Props {
  robot: Robot;
  selectedId: string | null;
  gridRef: RefObject<HTMLDivElement | null>;
  view: BuilderView;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onSetView: (view: BuilderView) => void;
  dryRun: DryRunBarInfo | null;
  marker: SimMarker | null;
  onTogglePlay: () => void;
  onRestartDryRun: () => void;
  onCloseDryRun: () => void;
  onStartDrag: (partId: string, e: ReactPointerEvent<HTMLElement>) => void;
  onPlace: (partId: string) => void;
  onPartPointerDown: (instanceId: string, e: ReactPointerEvent<HTMLElement>) => void;
  onSelectPart: (id: string | null) => void;
  onUseTemplate: (templateId: string) => void;
  onMove: (instanceId: string, x: number, y: number) => void;
  onUpdatePlaced: (instanceId: string, patch: Partial<PlacedPart>, opts?: { mergeKey?: string }) => void;
  onRotatePlaced: (instanceId: string) => void;
  onDeletePlaced: (instanceId: string) => void;
}

export function BuilderWorkspace({
  robot,
  selectedId,
  gridRef,
  view,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onSetView,
  dryRun,
  marker,
  onTogglePlay,
  onRestartDryRun,
  onCloseDryRun,
  onStartDrag,
  onPlace,
  onPartPointerDown,
  onSelectPart,
  onUseTemplate,
  onMove,
  onUpdatePlaced,
  onRotatePlaced,
  onDeletePlaced,
}: Props) {
  const selected = robot.parts.find((p) => p.id === selectedId) ?? null;

  return (
    <main className="workspace">
      <Library onStartDrag={onStartDrag} onPlace={onPlace} />
      <section className="panel canvas-panel" aria-label="Robot builder">
        <div className="canvas-top">
          <span className="canvas-title">
            Build area <span className="muted">· 16 × 12 grid</span>
          </span>
          <div className="canvas-tools">
            <div className="history-btns" role="group" aria-label="Undo and redo">
              <button type="button" className="vs-btn" onClick={onUndo} disabled={!canUndo} title="Undo (Ctrl+Z)">
                Undo
              </button>
              <button
                type="button"
                className="vs-btn"
                onClick={onRedo}
                disabled={!canRedo}
                title="Redo (Ctrl+Shift+Z or Ctrl+Y)"
              >
                Redo
              </button>
            </div>
            <div className="view-switch" role="group" aria-label="Builder view">
              <button
                type="button"
                className={view === '2d' ? 'vs-btn active' : 'vs-btn'}
                aria-pressed={view === '2d'}
                onClick={() => onSetView('2d')}
              >
                2D
              </button>
              <button
                type="button"
                className={view === '3d' ? 'vs-btn active' : 'vs-btn'}
                aria-pressed={view === '3d'}
                onClick={() => {
                  onSetView('3d');
                  onCloseDryRun();
                }}
              >
                3D
              </button>
            </div>
          </div>
        </div>

        {view === '2d' && dryRun && marker && (
          <DryRunBar
            label={dryRun.label}
            index={dryRun.index}
            steps={dryRun.steps}
            playing={dryRun.playing}
            atEnd={dryRun.atEnd}
            onTogglePlay={onTogglePlay}
            onRestart={onRestartDryRun}
            onClose={onCloseDryRun}
          />
        )}

        {view === '2d' ? (
          <BuilderGrid
            gridRef={gridRef}
            robot={robot}
            selectedId={selectedId}
            marker={marker}
            templates={TEMPLATES.map((t) => ({ id: t.id, short: t.short }))}
            onUseTemplate={onUseTemplate}
            onBackdropPointerDown={() => onSelectPart(null)}
            onPartPointerDown={onPartPointerDown}
            onSelectPart={onSelectPart}
          />
        ) : (
          <Scene3D robot={robot} selectedId={selectedId} onSelect={onSelectPart} onMove={onMove} />
        )}
        <p className="canvas-foot">
          {view === '2d'
            ? 'Drag a part to move it, or select it to edit its name, port, role, or rotation. Arrow keys move it, R turns it, Delete removes it, and Ctrl+Z undoes.'
            : '3D view: tap or drag a library part to add it, drag a part to move it on the grid, and drag empty space to orbit.'}
        </p>
      </section>
      <Inspector
        robot={robot}
        selected={selected}
        onSelect={onSelectPart}
        onRename={(label) => selected && onUpdatePlaced(selected.id, { label }, { mergeKey: `label:${selected.id}` })}
        onPort={(port) => selected && onUpdatePlaced(selected.id, { port })}
        onRole={(role: MotorRole | '') =>
          selected && onUpdatePlaced(selected.id, { role: role === '' ? undefined : role })
        }
        onRotate={() => selected && onRotatePlaced(selected.id)}
        onDelete={() => selected && onDeletePlaced(selected.id)}
      />
    </main>
  );
}
