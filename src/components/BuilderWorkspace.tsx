import type { Robot } from '../types';
import type { BuilderApi } from '../builder/types';
import { CELL } from '../parts';
import { TEMPLATES } from '../templates';
import { Library } from './Library';
import { BuilderGrid } from './BuilderGrid';
import { LazyScene3D } from './LazyScene3D';
import { Inspector } from './Inspector';
import { DryRunBar } from './DryRunBar';
import { PartArt } from './PartArt';

interface Props {
  robot: Robot;
  applyTemplate: (templateId: string) => void;
  builder: BuilderApi;
}

/** The 2D/3D builder, part library, and inspector. */
export function BuilderWorkspace({ robot, applyTemplate, builder }: Props) {
  const {
    selectedId,
    selectPart,
    announcement,
    gridRef,
    view,
    setView,
    canUndo,
    canRedo,
    undo,
    redo,
    ghost,
    dryRunBar,
    marker,
    toggleDryRunPlay,
    restartDryRun,
    closeDryRun,
    driveMove,
    pressDriverAction,
    triggerDriverSensor,
    endDriverLoop,
    startNewDrag,
    placeFromLibrary,
    startMoveDrag,
    movePlaced,
    updatePlaced,
    rotatePlaced,
    deletePlaced,
    updateHardware,
  } = builder;
  const selected = robot.parts.find((p) => p.id === selectedId) ?? null;

  return (
    <main className="workspace">
      <Library onStartDrag={startNewDrag} onPlace={placeFromLibrary} />
      <section className="panel canvas-panel" aria-label="Robot builder">
        <span className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
          {announcement}
        </span>
        <div className="canvas-top">
          <span className="canvas-title">
            Build area <span className="muted">· 16 × 12 grid</span>
            {selected && (
              <span className="canvas-coord" title="Selected part grid cell and rotation">
                {String.fromCharCode(65 + selected.x)}
                {selected.y + 1} · {selected.rotation}°
              </span>
            )}
            {robot.layoutApproximate && (
              <span
                className="pill approx-pill"
                title="Parts are placed near their photo boxes. Drag them to match your robot."
              >
                Approx. layout from photo
              </span>
            )}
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
                className={view === '2d' ? 'vs-btn active' : 'vs-btn'}
                aria-pressed={view === '2d'}
                onClick={() => setView('2d')}
              >
                2D
              </button>
              <button
                type="button"
                className={view === '3d' ? 'vs-btn active' : 'vs-btn'}
                aria-pressed={view === '3d'}
                onClick={() => {
                  setView('3d');
                  closeDryRun();
                }}
              >
                3D
              </button>
            </div>
          </div>
        </div>

        {view === '2d' && dryRunBar && marker && (
          <DryRunBar
            label={dryRunBar.label}
            index={dryRunBar.index}
            steps={dryRunBar.steps}
            playing={dryRunBar.playing}
            atEnd={dryRunBar.atEnd}
            note={dryRunBar.note}
            driver={dryRunBar.driver}
            onDrive={driveMove}
            onDriverAction={pressDriverAction}
            onDriverSensor={triggerDriverSensor}
            onEndDriver={endDriverLoop}
            onTogglePlay={toggleDryRunPlay}
            onRestart={restartDryRun}
            onClose={closeDryRun}
          />
        )}

        {view === '2d' ? (
          <BuilderGrid
            gridRef={gridRef}
            robot={robot}
            selectedId={selectedId}
            marker={marker}
            templates={TEMPLATES.map((t) => ({ id: t.id, short: t.short }))}
            onUseTemplate={applyTemplate}
            onBackdropPointerDown={() => selectPart(null)}
            onPartPointerDown={startMoveDrag}
            onSelectPart={selectPart}
          />
        ) : (
          <LazyScene3D robot={robot} selectedId={selectedId} onSelect={selectPart} onMove={movePlaced} />
        )}
        <p className="canvas-foot">
          {view === '2d' ? (
            <>
              <span className="foot-wide">
                <span>Drag a part to move it, or select it to edit its name, port, role, or rotation.</span>{" "}
                <span className="key-hint">
                  <kbd>←</kbd>
                  <kbd>→</kbd>
                  <kbd>↑</kbd>
                  <kbd>↓</kbd> move it
                </span>{" "}
                <span className="key-hint">
                  <kbd>R</kbd> turns it
                </span>{" "}
                <span className="key-hint">
                  <kbd>Delete</kbd> removes it
                </span>{" "}
                <span className="key-hint">
                  <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes
                </span>
              </span>
              <span className="foot-phone">
                Swipe empty grid space to see more columns. Drag a part to move it, or tap it to edit its name, port,
                role, or rotation.
              </span>
            </>
          ) : (
            '3D view: tap or drag a library part to add it, drag a part to move it on the grid, and drag empty space to orbit.'
          )}
        </p>
      </section>
      <Inspector
        robot={robot}
        selected={selected}
        onSelect={selectPart}
        onRename={(label) => selected && updatePlaced(selected.id, { label }, { mergeKey: `label:${selected.id}` })}
        onPort={(port) => selected && updatePlaced(selected.id, { port })}
        onWirePort={(wire) => selected && updatePlaced(selected.id, { threeWirePort: wire })}
        onRole={(role) => selected && updatePlaced(selected.id, { role: role === '' ? undefined : role })}
        onRotate={() => selected && rotatePlaced(selected.id)}
        onDelete={() => selected && deletePlaced(selected.id)}
        onHardware={updateHardware}
      />
      {ghost && (
        <div
          className="drag-ghost"
          style={{
            left: ghost.x - ghost.offsetX + (ghost.w * CELL) / 2,
            top: ghost.y - ghost.offsetY + (ghost.h * CELL) / 2,
            transform: 'translate(-50%, -50%)',
            width: ghost.w * CELL - 4,
            height: ghost.h * CELL - 4,
          }}
        >
          <PartArt partId={ghost.partId} rotation={ghost.rotation} />
        </div>
      )}
    </main>
  );
}
