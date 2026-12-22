import type { PointerEvent as ReactPointerEvent } from 'react';
import { CATEGORIES, CATEGORY_META, PARTS } from '../parts';

interface Props {
  onStartDrag: (partId: string, e: ReactPointerEvent<HTMLElement>) => void;
  onPlace: (partId: string) => void;
}

export function Library({ onStartDrag, onPlace }: Props) {
  return (
    <aside className="panel library" aria-label="Part library">
      <div className="panel-head">
        <h2>Part library</h2>
        <p>Drag a part onto the grid. Or tap a part to place it.</p>
      </div>

      {CATEGORIES.map((cat) => {
        const meta = CATEGORY_META[cat];
        const items = PARTS.filter((p) => p.category === cat);
        if (items.length === 0) return null;
        return (
          <section className="lib-group" key={cat}>
            <h3>
              <span className="dot" style={{ background: meta.color }} aria-hidden="true" />
              {meta.label}
            </h3>
            <div className="lib-items">
              {items.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="lib-item"
                  title={`${p.name} — ${p.note}`}
                  onPointerDown={(e) => onStartDrag(p.id, e)}
                  onClick={(e) => {
                    // Keyboard use only. Pointer taps are handled by the drag logic.
                    if (e.detail === 0) onPlace(p.id);
                  }}
                >
                  <span className="badge" style={{ background: meta.color }}>
                    {p.short}
                  </span>
                  <span className="lib-text">
                    <span className="lib-name">{p.name}</span>
                    <span className="lib-meta">
                      {p.kit} · {p.w}×{p.h} cells
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </aside>
  );
}
