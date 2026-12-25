import { useEffect, useMemo, useState } from 'react';
import {
  GUIDE_STEPS,
  GUIDE_WHEEL_IDS,
  dismissGuide,
  guideKit,
  guideProgress,
} from '../guide';
import { getPart } from '../parts';
import { motorRoleLabel, portNumber, resolveMotorRoles } from '../robotCheck';
import type { Robot } from '../types';
import './guide.css';

export interface FirstRobotGuideProps {
  robot: Robot;
  /** Show or hide the guide panel. The parent owns this state. */
  open: boolean;
  /** True when this robot already has chat messages in AI. */
  hasChat?: boolean;
  /** True after a dry run has started for this robot in this session. */
  dryRunDone?: boolean;
  /** Add a part to the grid (first free spot). */
  onPlacePart: (partId: string) => void;
  /** Set the first two motors to Ports 1 and 2 and the Left/Right drive roles. */
  onAutoSetupDrive: () => void;
  /** Select a placed part in the Builder. */
  onSelectPart: (id: string | null) => void;
  /** Switch to the Builder or AI view. */
  onOpenView: (view: 'ai' | 'builder') => void;
  /** Optional shortcut to open the Programs view for the dry run step. */
  onOpenPrograms?: () => void;
  /** Optional shortcut to start a dry run for a saved program. */
  onDryRun?: () => void;
  /** Close the panel for now. */
  onClose: () => void;
  /** Optional extra callback for Skip. Skip also remembers the dismissal. */
  onSkip?: () => void;
}

/**
 * Floating, skippable guide for the first robot.
 * Finish and Close call onClose. Skip also calls dismissGuide() so the guide
 * does not open by itself on the next visit; pass onSkip only for extra work.
 */
export function FirstRobotGuide({
  robot,
  open,
  hasChat = false,
  dryRunDone = false,
  onPlacePart,
  onAutoSetupDrive,
  onSelectPart,
  onOpenView,
  onOpenPrograms,
  onDryRun,
  onClose,
  onSkip,
}: FirstRobotGuideProps) {
  const progress = useMemo(
    () => guideProgress(robot, { hasChat, dryRunDone }),
    [robot, hasChat, dryRunDone],
  );
  const [step, setStep] = useState(0);

  // Start at the first unfinished step whenever the panel opens or the robot changes.
  useEffect(() => {
    if (!open) return;
    setStep(progress.current < GUIDE_STEPS.length ? progress.current : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, robot.id]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const active = Math.max(0, Math.min(GUIDE_STEPS.length - 1, step));
  const info = GUIDE_STEPS[active];
  const stepDone = Boolean(progress.done[active]);
  const kit = guideKit(robot);
  const kitName = kit === 'iq' ? 'IQ' : 'V5';
  const motorPartId = kit === 'iq' ? 'iq-motor' : 'v5-motor';

  const motors = robot.parts
    .map((placed) => ({ placed, part: getPart(placed.partId) }))
    .filter((entry) => entry.part?.category === 'motor');
  const wheels = robot.parts.filter((placed) => GUIDE_WHEEL_IDS.includes(placed.partId));
  const motorsWithPorts = motors.filter((entry) => portNumber(entry.placed.port) > 0).length;
  const assignments = resolveMotorRoles(robot);
  const roleById = new Map(assignments.map((assignment) => [assignment.placed.id, assignment]));
  const hasLeft = assignments.some((assignment) => assignment.role === 'left');
  const hasRight = assignments.some((assignment) => assignment.role === 'right');
  const programCount = robot.programs?.length ?? 0;

  function skip() {
    dismissGuide();
    if (onSkip) onSkip();
    else onClose();
  }

  return (
    <aside className="guide-panel" role="dialog" aria-labelledby="guide-title">
      <header className="guide-head">
        <div>
          <span className="guide-eyebrow">First robot guide</span>
          <h2 id="guide-title" className="guide-title">
            Step {active + 1} of {GUIDE_STEPS.length}
          </h2>
        </div>
        <button type="button" className="guide-close" onClick={onClose} aria-label="Close guide">
          ×
        </button>
      </header>

      <p className="guide-progress-text" aria-live="polite">
        {progress.completed} of {progress.total} steps done
      </p>

      <ol className="guide-steps" aria-label="Guide steps">
        {GUIDE_STEPS.map((item, index) => {
          const done = Boolean(progress.done[index]);
          const current = index === active;
          const className = `guide-step-btn${done ? ' done' : ''}${current ? ' active' : ''}`;
          return (
            <li key={item.id}>
              <button
                type="button"
                className={className}
                aria-current={current ? 'step' : undefined}
                aria-label={`Step ${index + 1}: ${item.title}${done ? ' (done)' : ''}`}
                title={item.title}
                onClick={() => setStep(index)}
              >
                <span className="guide-step-dot" aria-hidden="true">
                  {done ? '✓' : index + 1}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="guide-body">
        <h3 className="guide-step-title">{info.title}</h3>
        <p className="guide-summary">{info.summary}</p>

        {active === 0 && (
          <>
            {stepDone ? (
              <p className="guide-done">Brain added. Good start!</p>
            ) : (
              <>
                <p className="guide-tip">Pick the kit you have. You can add an IQ Brain if you use VEX IQ.</p>
                <div className="guide-actions">
                  <button
                    type="button"
                    className={kit === 'v5' ? 'btn primary' : 'btn'}
                    onClick={() => onPlacePart('v5-brain')}
                  >
                    Add V5 Robot Brain
                  </button>
                  <button
                    type="button"
                    className={kit === 'iq' ? 'btn primary' : 'btn'}
                    onClick={() => onPlacePart('iq-brain')}
                  >
                    Add IQ Robot Brain
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {active === 1 && (
          <>
            <p className="guide-counts">
              Motors: <strong>{Math.min(motors.length, 2)}</strong> of 2 · Wheels:{' '}
              <strong>{Math.min(wheels.length, 2)}</strong> of 2
            </p>
            {stepDone ? (
              <p className="guide-done">Two motors and two wheels are on the grid.</p>
            ) : (
              <div className="guide-actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => onPlacePart(motorPartId)}
                  disabled={motors.length >= 2}
                >
                  Add {kitName} motor
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => onPlacePart('wheel')}
                  disabled={wheels.length >= 2}
                >
                  Add wheel
                </button>
              </div>
            )}
          </>
        )}

        {active === 2 && (
          <>
            <p className="guide-counts">
              Motors with a Brain port: <strong>{motorsWithPorts}</strong> of 2 · Drive roles:{' '}
              <strong>{hasLeft && hasRight ? 'ready' : 'not set'}</strong>
            </p>
            {motors.length > 0 ? (
              <div className="guide-motor-list">
                {motors.map(({ placed, part }) => {
                  const assignment = roleById.get(placed.id);
                  const roleText = assignment
                    ? `${motorRoleLabel(assignment.role)}${assignment.auto && assignment.role !== 'unused' ? ' (auto)' : ''}`
                    : '';
                  return (
                    <button
                      key={placed.id}
                      type="button"
                      className="guide-motor-btn"
                      onClick={() => {
                        onSelectPart(placed.id);
                        onOpenView('builder');
                      }}
                      title="Select this motor in the Builder"
                    >
                      <strong>{placed.label || part?.name || 'Motor'}</strong>
                      <span>
                        {portNumber(placed.port) > 0 ? `Port ${placed.port}` : 'No Brain port'}
                        {roleText ? ` · ${roleText}` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="guide-tip">Add two motors first. Then set their ports and roles here.</p>
            )}
            {stepDone ? (
              <p className="guide-done">Ports and drive roles are ready.</p>
            ) : (
              <div className="guide-actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={onAutoSetupDrive}
                  disabled={motors.length < 2}
                  title={motors.length < 2 ? 'Add two motors first.' : 'Set Ports 1 and 2 and Left/Right drive roles'}
                >
                  Set Ports 1 &amp; 2 and Left/Right roles
                </button>
                <button type="button" className="btn" onClick={() => onOpenView('builder')}>
                  Show Builder
                </button>
              </div>
            )}
          </>
        )}

        {active === 3 && (
          <>
            <p className="guide-counts">
              Saved programs: <strong>{programCount}</strong>
              {hasChat ? ' · Chat started' : ''}
            </p>
            {stepDone ? (
              <p className="guide-done">You have code to try. Next, dry run it.</p>
            ) : (
              <p className="guide-tip">
                In Code Mode, try: “Drive forward 2 tiles, then stop.” Then press Save on the code block.
              </p>
            )}
            <div className="guide-actions">
              <button type="button" className={stepDone ? 'btn' : 'btn primary'} onClick={() => onOpenView('ai')}>
                Open AI
              </button>
            </div>
          </>
        )}

        {active === 4 && (
          <>
            <p className="guide-counts">
              Programs: <strong>{programCount}</strong> · Dry run: <strong>{stepDone ? 'done' : 'not yet'}</strong>
            </p>
            {stepDone ? (
              <p className="guide-done">Dry run done. You can run it again any time.</p>
            ) : (
              <p className="guide-tip">
                Open Programs, pick a saved program, and press Dry run. The marker shows each move on the grid.
              </p>
            )}
            <div className="guide-actions">
              {onDryRun && (
                <button type="button" className="btn primary" onClick={onDryRun} disabled={programCount === 0}>
                  Dry run a saved program
                </button>
              )}
              {onOpenPrograms && (
                <button type="button" className={onDryRun ? 'btn' : 'btn primary'} onClick={onOpenPrograms}>
                  Open Programs
                </button>
              )}
              {!onDryRun && !onOpenPrograms && (
                <button type="button" className="btn" onClick={() => onOpenView('builder')}>
                  Back to Builder
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {progress.allDone && (
        <p className="guide-complete" role="status">
          Mission complete! You built a robot, asked for code, and tried a dry run.
        </p>
      )}

      <footer className="guide-footer">
        <button type="button" className="btn" onClick={() => setStep(Math.max(0, active - 1))} disabled={active === 0}>
          Back
        </button>
        {active < GUIDE_STEPS.length - 1 ? (
          <button type="button" className="btn primary" onClick={() => setStep(active + 1)}>
            Next
          </button>
        ) : (
          <button type="button" className="btn primary" onClick={onClose}>
            Finish
          </button>
        )}
        <button type="button" className="btn guide-skip" onClick={skip}>
          Skip guide
        </button>
      </footer>
    </aside>
  );
}
