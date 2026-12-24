import { useState } from 'react';
import type { Robot } from '../types';
import { openWiringSheet } from '../wiringSheetHtml';

interface Props {
  robot: Robot;
}

/** Opens the printable wiring map and first-test sheet for the current robot. */
export function WiringSheetButton({ robot }: Props) {
  // Store the robot id so the pop-up error clears when the user switches robots.
  const [blockedRobotId, setBlockedRobotId] = useState<string | null>(null);
  if (robot.parts.length === 0) return null;
  const blocked = blockedRobotId === robot.id;

  return (
    <div className="wiring-sheet-tools">
      <button
        type="button"
        className="btn"
        onClick={() => setBlockedRobotId(openWiringSheet(robot) ? null : robot.id)}
        title="Open a printable wiring map and first-test steps"
      >
        Print wiring sheet
      </button>
      {blocked && (
        <p className="wiring-sheet-error" role="alert">
          The sheet did not open. Allow pop-ups for this page and try again.
        </p>
      )}
    </div>
  );
}
