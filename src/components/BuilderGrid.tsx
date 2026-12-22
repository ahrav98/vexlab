import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { Robot } from '../types';
import { CATEGORY_META, CELL, COLS, ROWS, dims, getPart } from '../parts';

interface Props {
  gridRef: RefObject<HTMLDivElement | null>;
  robot: Robot;
  selectedId: string | null;
  onBackdropPointerDown: () => void;
  onPartPointerDown: (instanceId: string, e: ReactPointerEvent<HTMLElement>) => void;
  onSelectPart: (instanceId: string) => void;
}

export function BuilderGrid({ gridRef, robot, selectedId, onBackdropPointerDown, onPartPointerDown, onSelectPart }: Props) {
  return (
    <div className="canvas-scroll">
      <div
        ref={gridRef}
        className="grid"
        style={{
          width: COLS * CELL,
          height: ROWS * CELL,
          ['--cell' as string]: `${CELL}px`,
        }}
        onPointerDown={onBackdropPointerDown}
      >
        {robot.parts.length === 0 && (
          <div className="grid-hint">
            <strong>Empty build area</strong>
            <span>Drag a part from the library and drop it here. On a phone, tap a part.</span>
          </div>
        )}

        {robot.parts.map((p) => {
          const part = getPart(p.partId);
          if (!part) return null;
          const { w, h } = dims(part, p.rotation);
          const selected = p.id === selectedId;
          const color = CATEGORY_META[part.category].color;
          return (
            <div
              key={p.id}
              role="button"
              tabIndex={0}
              aria-label={`${p.label}${p.port ? `, port ${p.port}` : ''}`}
              aria-pressed={selected}
              className={selected ? 'placed selected' : 'placed'}
              style={{
                left: p.x * CELL + 2,
                top: p.y * CELL + 2,
                width: w * CELL - 4,
                height: h * CELL - 4,
                ['--accent' as string]: color,
              }}
              onPointerDown={(e) => onPartPointerDown(p.id, e)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectPart(p.id);
                }
              }}
            >
              <span className="placed-short">{part.short}</span>
              {w >= 3 && <span className="placed-label">{p.label}</span>}
              {p.port && <span className="placed-port">P{p.port}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
