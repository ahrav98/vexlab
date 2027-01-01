import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { Robot } from '../types';
import type { SimMarker } from '../builder/types';
import { CATEGORY_META, CELL, COLS, ROWS, dims, getPart } from '../parts';
import { partAriaLabel } from '../builder/keyboardMove';
import { PartArt } from './PartArt';

interface Props {
  gridRef: RefObject<HTMLDivElement | null>;
  robot: Robot;
  selectedId: string | null;
  marker?: SimMarker | null;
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
  const colLabels = Array.from({ length: COLS }, (_, i) => String.fromCharCode(65 + i));
  const rowLabels = Array.from({ length: ROWS }, (_, i) => String(i + 1));

  return (
    <div className="canvas-scroll">
      <div className="grid-stage">
        <div className="ruler ruler-top" aria-hidden="true" style={{ width: COLS * CELL }}>
          {colLabels.map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
        <div className="ruler ruler-left" aria-hidden="true" style={{ height: ROWS * CELL }}>
          {rowLabels.map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
        <span className="grid-corner" aria-hidden="true" />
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
              aria-label={partAriaLabel(p)}
              aria-pressed={selected}
              aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown R Delete"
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

      {/* Outside the grid so the message stays in the visible part of a phone screen. */}
      {robot.parts.length === 0 && (
        <div className="grid-hint">
          <div className="grid-hint-card">
            <span className="grid-hint-kicker">16 × 12 grid · V5 and IQ parts</span>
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
        </div>
      )}
    </div>
  );
}
