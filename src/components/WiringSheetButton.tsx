import { useState } from 'react';
import type { Robot } from '../types';
import { openWiringSheet } from '../wiringSheetHtml';

interface Props {
  robot: Robot;
  /** Short button for the top bar: no full-width wrapper and a compact label. */
  compact?: boolean;
}

const BLOCKED_MESSAGE = 'The design sheet did not open. Allow pop-ups for this page and try again.';
const SHEET_TITLE = 'Print design sheet: robot picture, build list, Brain ports, motor roles, and robot check';

/** Opens the printable design sheet, build list, and first-test sheet for the current robot. */
export function WiringSheetButton({ robot, compact = false }: Props) {
  // Store the robot id so the pop-up error clears when the user switches robots.
  const [blockedRobotId, setBlockedRobotId] = useState<string | null>(null);
  if (robot.parts.length === 0) return null;
  const blocked = blockedRobotId === robot.id;

  if (compact) {
    return (
      <>
        <button
          type="button"
          className={blocked ? 'btn wiring-sheet-compact blocked' : 'btn wiring-sheet-compact'}
          onClick={() => setBlockedRobotId(openWiringSheet(robot) ? null : robot.id)}
          title={blocked ? BLOCKED_MESSAGE : SHEET_TITLE}
          aria-label={blocked ? `Print design sheet. ${BLOCKED_MESSAGE}` : 'Print design sheet'}
        >
          Design sheet
        </button>
        {blocked && (
          <span className="wiring-sheet-compact-error" role="alert">
            {BLOCKED_MESSAGE}
          </span>
        )}
      </>
    );
  }

  return (
    <div className="wiring-sheet-tools">
      <button
        type="button"
        className="btn"
        onClick={() => setBlockedRobotId(openWiringSheet(robot) ? null : robot.id)}
        title={SHEET_TITLE}
      >
        Print design sheet
      </button>
      {blocked && (
        <p className="wiring-sheet-error" role="alert">
          {BLOCKED_MESSAGE}
        </p>
      )}
    </div>
  );
}
