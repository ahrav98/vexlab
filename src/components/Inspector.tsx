import type { PlacedPart, Robot } from '../types';
import { CATEGORY_META, PORT_COUNT, getPart } from '../parts';

interface Props {
  robot: Robot;
  selected: PlacedPart | null;
  onSelect: (id: string) => void;
  onRename: (label: string) => void;
  onPort: (port: string) => void;
  onRotate: () => void;
  onDelete: () => void;
}

export function Inspector({ robot, selected, onSelect, onRename, onPort, onRotate, onDelete }: Props) {
  const part = selected ? getPart(selected.partId) : undefined;

  if (selected && part) {
    const color = CATEGORY_META[part.category].color;
    return (
      <aside className="panel inspector" aria-label="Selected part">
        <div className="panel-head">
          <h2>Selected part</h2>
          <p>{part.note}</p>
        </div>

        <div className="selected-card">
          <span className="badge big" style={{ background: color }}>
            {part.short}
          </span>
          <div>
            <div className="selected-name">{part.name}</div>
            <div className="selected-meta">
              {part.kit} · {part.w}×{part.h} cells
            </div>
          </div>
        </div>

        <label className="field">
          <span className="field-label">Name</span>
          <input
            className="text-input"
            value={selected.label}
            maxLength={40}
            onChange={(e) => onRename(e.target.value)}
            onBlur={(e) => {
              if (!e.target.value.trim()) onRename(part.name);
            }}
          />
        </label>

        {part.port && (
          <label className="field">
            <span className="field-label">Brain port</span>
            <select className="select-input" value={selected.port} onChange={(e) => onPort(e.target.value)}>
              <option value="">Not connected</option>
              {Array.from({ length: PORT_COUNT }, (_, i) => String(i + 1)).map((n) => (
                <option key={n} value={n}>
                  Port {n}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="field">
          <span className="field-label">Rotation</span>
          <div className="row">
            <button type="button" className="btn" onClick={onRotate}>
              Turn 90° <span className="muted">({selected.rotation}°)</span>
            </button>
          </div>
        </div>

        <button type="button" className="btn danger" onClick={onDelete}>
          Remove part
        </button>
      </aside>
    );
  }

  const placed = robot.parts
    .map((p) => ({ placed: p, part: getPart(p.partId) }))
    .filter((x) => x.part);
  const motors = placed.filter((x) => x.part!.category === 'motor').length;
  const sensors = placed.filter((x) => x.part!.category === 'sensor').length;

  return (
    <aside className="panel inspector" aria-label="Robot summary">
      <div className="panel-head">
        <h2>Robot summary</h2>
        <p>Select a part on the grid to edit it.</p>
      </div>

      <div className="stats">
        <div className="stat">
          <span className="stat-num">{placed.length}</span>
          <span className="stat-label">Parts</span>
        </div>
        <div className="stat">
          <span className="stat-num">{motors}</span>
          <span className="stat-label">Motors</span>
        </div>
        <div className="stat">
          <span className="stat-num">{sensors}</span>
          <span className="stat-label">Sensors</span>
        </div>
      </div>

      {placed.length === 0 ? (
        <p className="empty-note">No parts yet. Your placed parts will show up here as a list.</p>
      ) : (
        <ul className="part-list">
          {placed.map(({ placed: p, part: pt }) => (
            <li key={p.id}>
              <button type="button" className="part-row" onClick={() => onSelect(p.id)}>
                <span className="dot" style={{ background: CATEGORY_META[pt!.category].color }} aria-hidden="true" />
                <span className="part-row-name">{p.label}</span>
                {pt!.port && <span className="part-row-port">{p.port ? `Port ${p.port}` : 'No port'}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
