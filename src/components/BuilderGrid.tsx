import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { Robot } from '../types';
import { CATEGORY_META, CELL, COLS, ROWS, dims, getPart } from '../parts';
import { PartArt } from './PartArt';

export interface GridMarker {
  /** Center in grid cells. */
  x: number;
  y: number;
  /** Degrees. 0 points up, positive turns right. */
  heading: number;
  /** CSS move time in milliseconds. */
  duration: number;
}

interface Props {
  gridRef: RefObject<HTMLDivElement | null>;
  robot: Robot;
  selectedId: string | null;
  marker?: GridMarker | null;
  templates?: { id: string; short: string }[];
  onUseTemplate?: (id: string) => void;
  onBackdropPointerDown: () => void;
  onPartPointerDown: (instanceId: string, e: ReactPointerEvent<HTMLElement>) => void;
  onSelectPart: (instanceId: string) => void;
}

export function BuilderGrid({
  gridRef,
  robot,
  selectedId,
  marker,
  templates,
  onUseTemplate,
  onBackdropPointerDown,
  onPartPointerDown,
  onSelectPart,
}: Props) {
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
            {templates && templates.length > 0 && onUseTemplate && (
              <div className="grid-templates">
                <span className="grid-templates-label">Or start from a template:</span>
                <div className="grid-template-btns">
                  {templates.map((t) => (
                    <button key={t.id} type="button" className="chip" onClick={() => onUseTemplate(t.id)}>
                      {t.short}
                    </button>
                  ))}
                </div>
              </div>
            )}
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
              <PartArt partId={p.partId} rotation={p.rotation} className="placed-art" />
              {w >= 3 && h >= 2 && <span className="placed-label">{p.label}</span>}
              {p.port && <span className="placed-port">P{p.port}</span>}
            </div>
          );
        })}

        {marker && (
          <div
            className="sim-marker"
            aria-hidden="true"
            style={{
              left: marker.x * CELL,
              top: marker.y * CELL,
              transform: `translate(-50%, -50%) rotate(${marker.heading}deg)`,
              transitionDuration: `${marker.duration}ms`,
            }}
          >
            <span className="sim-heading" />
          </div>
        )}
      </div>
    </div>
  );
}
