import type { CSSProperties } from 'react';
import type { MotorRole, PlacedPart, Robot, RobotHardware, ThreeWirePort } from '../types';
import { CATEGORY_META, V5_THREE_WIRE_PORTS, bumperWirePort, getPart, isThreeWirePart, maxPorts, robotCounts, threeWirePortLabel } from '../parts';
import { robotPlatform } from '../codegen';
import { MOTOR_ROLES, motorRoleLabel, resolveMotorRoles } from '../robotCheck';
import { PartArt } from './PartArt';
import { RobotCheck } from './RobotCheck';
import { HardwareSettings } from './HardwareSettings';
import { WiringSheetButton } from './WiringSheetButton';

interface Props {
  robot: Robot;
  selected: PlacedPart | null;
  onSelect: (id: string) => void;
  onRename: (label: string) => void;
  onPort: (port: string) => void;
  onWirePort: (port: ThreeWirePort) => void;
  onRole: (role: MotorRole | '') => void;
  onRotate: () => void;
  onDelete: () => void;
  onHardware: (patch: Partial<RobotHardware>, mergeKey?: string) => void;
}

export function Inspector({ robot, selected, onSelect, onRename, onPort, onWirePort, onRole, onRotate, onDelete, onHardware }: Props) {
  const part = selected ? getPart(selected.partId) : undefined;

  if (selected && part) {
    const color = CATEGORY_META[part.category].color;
    const resolved = part.category === 'motor' ? resolveMotorRoles(robot).find((a) => a.placed.id === selected.id) : undefined;
    return (
      <aside className="panel inspector" aria-label="Selected part">
        <div className="panel-head">
          <h2>Selected part</h2>
          <p>{part.note}</p>
        </div>

        <div className="selected-card">
          <span className="part-pic big" style={{ '--part-accent': color } as CSSProperties}>
            <PartArt partId={part.id} />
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
              {Array.from({ length: maxPorts(part) }, (_, i) => String(i + 1)).map((n) => (
                <option key={n} value={n}>
                  Port {n}
                </option>
              ))}
            </select>
          </label>
        )}

        {isThreeWirePart(part) && robotPlatform(robot) === 'v5' && (
          <label className="field">
            <span className="field-label">3-wire port</span>
            <select
              className="select-input"
              value={bumperWirePort(selected)}
              onChange={(e) => onWirePort(e.target.value as ThreeWirePort)}
            >
              {V5_THREE_WIRE_PORTS.map((wire) => (
                <option key={wire} value={wire}>
                  {threeWirePortLabel(wire)}
                </option>
              ))}
            </select>
            <span className="field-hint">
              {part.id === 'bumper'
                ? `VEXcode uses this port in Bumper(brain.three_wire_port.${bumperWirePort(selected)}). Plug the Bumper Switch into the same 3-wire port on the V5 Brain.`
                : `VEXcode uses this port as brain.three_wire_port.${bumperWirePort(selected)}. Plug the ${part.name} into the same 3-wire port on the V5 Brain.`}
            </span>
          </label>
        )}

        {part.category === 'motor' && (
          <label className="field">
            <span className="field-label">Motor role</span>
            <select
              className="select-input"
              value={selected.role ?? ''}
              onChange={(e) => onRole(e.target.value as MotorRole | '')}
            >
              <option value="">Auto</option>
              {MOTOR_ROLES.filter((r) => r !== 'unused').map((r) => (
                <option key={r} value={r}>
                  {motorRoleLabel(r)}
                </option>
              ))}
              <option value="unused">Unused</option>
            </select>
            <span className="field-hint">
              {resolved
                ? `Used as: ${motorRoleLabel(resolved.role).toLowerCase()}${resolved.auto ? ' (auto)' : ''}. Auto fills left, right, arm, then intake by port order.`
                : 'Auto fills left, right, arm, then intake by port order.'}
            </span>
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

        <RobotCheck robot={robot} onSelect={onSelect} />
        <WiringSheetButton robot={robot} />
      </aside>
    );
  }

  const placed = robot.parts
    .map((p) => ({ placed: p, part: getPart(p.partId) }))
    .filter((x) => x.part);
  const counts = robotCounts(robot);

  return (
    <aside className="panel inspector" aria-label="Robot summary">
      <div className="panel-head">
        <h2>Robot summary</h2>
        <p>Select a part on the grid to edit it.</p>
      </div>

      <div className="stats">
        <div className="stat">
          <span className="stat-num">{counts.parts}</span>
          <span className="stat-label">Parts</span>
        </div>
        <div className="stat">
          <span className="stat-num">{counts.motors}</span>
          <span className="stat-label">Motors</span>
        </div>
        <div className="stat">
          <span className="stat-num">{counts.sensors}</span>
          <span className="stat-label">Sensors</span>
        </div>
      </div>

      <RobotCheck robot={robot} onSelect={onSelect} />

      <WiringSheetButton robot={robot} />

      <HardwareSettings robot={robot} onHardware={onHardware} />

      {placed.length === 0 ? (
        <p className="empty-note">No parts yet. Your placed parts will show up here as a list.</p>
      ) : (
        <ul className="part-list">
          {placed.map(({ placed: p, part: pt }) => (
            <li key={p.id}>
              <button type="button" className="part-row" onClick={() => onSelect(p.id)}>
                <span
                  className="part-pic small"
                  style={{ '--part-accent': CATEGORY_META[pt!.category].color } as CSSProperties}
                >
                  <PartArt partId={pt!.id} />
                </span>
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
