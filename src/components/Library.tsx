import { useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { CATEGORIES, CATEGORY_META, PARTS, partFitsKit, partMatchesQuery } from '../parts';
import { PartArt } from './PartArt';
import type { KitFilter } from '../parts';

interface Props {
  onStartDrag: (partId: string, e: ReactPointerEvent<HTMLElement>) => void;
  onPlace: (partId: string) => void;
}

const KIT_FILTERS: { id: KitFilter; label: string }[] = [
  { id: 'all', label: 'All kits' },
  { id: 'v5', label: 'V5' },
  { id: 'iq', label: 'IQ' },
];

export function Library({ onStartDrag, onPlace }: Props) {
  const [kit, setKit] = useState<KitFilter>('all');
  const [query, setQuery] = useState('');
  const shown = PARTS.filter((p) => partFitsKit(p, kit) && partMatchesQuery(p, query));

  return (
    <aside className="panel library" aria-label="Part library">
      <div className="panel-head">
        <h2>Part library</h2>
        <p>Drag a part onto the grid. Or tap a part to place it.</p>
      </div>

      <label className="lib-search">
        <span className="visually-hidden">Search parts</span>
        <input
          type="search"
          className="text-input"
          value={query}
          placeholder="Search parts: motor, gyro"
          aria-label="Search parts"
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>

      <div className="kit-filter" role="group" aria-label="Filter parts by kit">
        {KIT_FILTERS.map((k) => (
          <button
            key={k.id}
            type="button"
            className={kit === k.id ? 'kit-filter-btn active' : 'kit-filter-btn'}
            aria-pressed={kit === k.id}
            onClick={() => setKit(k.id)}
          >
            {k.label}
          </button>
        ))}
      </div>

      {shown.length === 0 && (
        <div className="lib-empty" role="status">
          <p>No parts match “{query.trim()}”.</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setQuery('');
              setKit('all');
            }}
          >
            Clear search
          </button>
        </div>
      )}

      {CATEGORIES.map((cat) => {
        const meta = CATEGORY_META[cat];
        const items = shown.filter((p) => p.category === cat);
        if (items.length === 0) return null;
        return (
          <section className="lib-group" key={cat}>
            <h3>
              <span className="lib-cat-name">
                <span className="lib-mark" aria-hidden="true" />
                {meta.label}
              </span>
              <span className="lib-count">{items.length}</span>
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
                  <span className="part-pic" style={{ '--part-accent': meta.color } as CSSProperties}>
                    <PartArt partId={p.id} />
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
