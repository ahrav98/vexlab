import { checkRobot } from '../robotCheck';
import type { Robot } from '../types';

interface Props {
  robot: Robot;
  onSelect: (id: string) => void;
}

/** Build problems found by the robot check. Press an item to select its part. */
export function RobotCheck({ robot, onSelect }: Props) {
  const items = checkRobot(robot);
  if (robot.parts.length === 0) return null;

  const errors = items.filter((i) => i.level === 'error').length;
  const warns = items.length - errors;
  const pill =
    items.length === 0
      ? 'All good'
      : [errors ? `${errors} error${errors === 1 ? '' : 's'}` : '', warns ? `${warns} warning${warns === 1 ? '' : 's'}` : '']
          .filter(Boolean)
          .join(' · ');

  return (
    <section className="robot-check" aria-label="Robot check">
      <div className="check-head">
        <h3>Robot check</h3>
        <span className={errors ? 'check-pill bad' : warns ? 'check-pill warn' : 'check-pill ok'}>{pill}</span>
      </div>
      {items.length === 0 ? (
        <p className="check-empty">No problems found. Parts, ports, power, and motor roles look good.</p>
      ) : (
        <ul className="check-list">
          {items.map((item) => {
            const pid = item.partId;
            const body = (
              <>
                <span className="check-dot" aria-hidden="true" />
                <span className="check-text">
                  <strong>{item.title}</strong>
                  <span>{item.detail}</span>
                </span>
              </>
            );
            return (
              <li key={item.id} className={`check-item ${item.level}`}>
                {pid ? (
                  <button type="button" className="check-btn" onClick={() => onSelect(pid)} title="Show this part">
                    {body}
                  </button>
                ) : (
                  <div className="check-btn static">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
