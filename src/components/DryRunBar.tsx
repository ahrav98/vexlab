import { useEffect } from 'react';
import type { DriverInput } from '../simulator';
import type { DryRunDriverInfo } from '../builder/types';
import './dryrun.css';

interface Props {
  label: string;
  index: number;
  steps: number;
  playing: boolean;
  atEnd: boolean;
  onTogglePlay: () => void;
  onRestart: () => void;
  onClose: () => void;
  /** Small note about the preview scale. */
  note?: string;
  /** Controls for an interactive driver-control loop, when one is on screen. */
  driver?: DryRunDriverInfo | null;
  onDrive?: (input: DriverInput) => void;
  onDriverAction?: (actionId: string) => void;
  onDriverSensor?: (stopId: string) => void;
  onEndDriver?: () => void;
}

const DRIVE_KEYS: Record<string, DriverInput> = {
  ArrowUp: 'forward',
  ArrowDown: 'backward',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

export function DryRunBar({
  label,
  index,
  steps,
  playing,
  atEnd,
  onTogglePlay,
  onRestart,
  onClose,
  note,
  driver,
  onDrive,
  onDriverAction,
  onDriverSensor,
  onEndDriver,
}: Props) {
  const driverOnScreen = Boolean(driver);
  const driverActive = Boolean(driver && !driver.ended);

  // Arrow keys drive while an interactive driver loop waits for input, so a selected part does not move instead.
  useEffect(() => {
    if (!driverActive || !onDrive) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable),
      );
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      const input = DRIVE_KEYS[e.key];
      if (!input) return;
      e.preventDefault();
      onDrive(input);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [driverActive, onDrive]);

  return (
    <div className={driver ? 'dryrun-bar dryrun-bar-driver' : 'dryrun-bar'} role="status" aria-live="polite">
      <div className="dryrun-info">
        <span className="dryrun-tag">Dry run</span>
        <span className="dryrun-step">{label}</span>
        <span className="dryrun-count">
          {index === 0 ? 'Start' : `Step ${index} of ${steps}`} · {note ?? 'rough preview, 6 in. per cell'}
        </span>
      </div>
      <div className="dryrun-actions">
        <button
          type="button"
          className="btn"
          onClick={onTogglePlay}
          disabled={atEnd || driverOnScreen}
          title={driverActive ? 'Use the driver controls below.' : undefined}
        >
          {playing ? 'Pause' : 'Play'}
        </button>
        <button type="button" className="btn" onClick={onRestart}>
          Restart
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      </div>

      {driver && (
        <div className="dryrun-driver" role="group" aria-label="Driver controls">
          <div className="dryrun-driver-head">
            <span className="dryrun-driver-title">{driver.ended ? 'Driver loop ended' : 'Driver control'}</span>
            <span className="dryrun-driver-status">{driver.status}</span>
          </div>
          {!driver.ended && (
            <>
              {driver.mapping.length > 0 && <p className="dryrun-driver-map">Code map: {driver.mapping.join(' · ')}</p>}
              <div className="dryrun-driver-groups">
                {driver.hasDrive && (
                  <div className="dryrun-group" role="group" aria-label="Drive controls">
                    <span className="dryrun-group-label" aria-hidden="true">
                      Drive
                    </span>
                    <div className="dryrun-pad">
                      <button
                        type="button"
                        className="btn dryrun-drive-btn dryrun-drive-up"
                        onClick={() => onDrive?.('forward')}
                        aria-label="Drive forward"
                      >
                        ▲ Forward
                      </button>
                      <button
                        type="button"
                        className="btn dryrun-drive-btn dryrun-drive-left"
                        onClick={() => onDrive?.('left')}
                        aria-label="Turn left"
                      >
                        ◀ Left
                      </button>
                      <button
                        type="button"
                        className="btn dryrun-drive-btn dryrun-drive-right"
                        onClick={() => onDrive?.('right')}
                        aria-label="Turn right"
                      >
                        Right ▶
                      </button>
                      <button
                        type="button"
                        className="btn dryrun-drive-btn dryrun-drive-down"
                        onClick={() => onDrive?.('backward')}
                        aria-label="Drive backward"
                      >
                        ▼ Backward
                      </button>
                    </div>
                  </div>
                )}
                {driver.actions.length > 0 && (
                  <div className="dryrun-group" role="group" aria-label="Controller buttons">
                    <span className="dryrun-group-label" aria-hidden="true">
                      Controller buttons
                    </span>
                    <div className="dryrun-driver-list">
                      {driver.actions.map((action) => (
                        <button
                          key={action.id}
                          type="button"
                          className="btn dryrun-action-btn"
                          onClick={() => onDriverAction?.(action.id)}
                          aria-label={action.label}
                        >
                          {action.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {driver.stops.length > 0 && (
                  <div className="dryrun-group" role="group" aria-label="Simulated sensors">
                    <span className="dryrun-group-label" aria-hidden="true">
                      Simulated sensors
                    </span>
                    <div className="dryrun-driver-list">
                      {driver.stops.map((stop) => (
                        <button
                          key={stop.id}
                          type="button"
                          className="btn dryrun-sensor-btn"
                          onClick={() => onDriverSensor?.(stop.id)}
                          aria-label={stop.label}
                        >
                          {stop.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              <div className="dryrun-driver-foot">
                <span className="dryrun-driver-hint">
                  Arrow keys also drive. Each press is one rough step (3 in. or 90°).
                </span>
                <button type="button" className="btn" onClick={() => onEndDriver?.()}>
                  End driver loop
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
