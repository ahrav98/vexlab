import { useEffect, useMemo, useRef, useState } from 'react';
import { robotPlatform } from '../codegen';
import { buildTimeline, parseProgramPlan } from '../simulator';
import type { Robot } from '../types';
import './dryrun.css';

interface Props {
  robot: Robot;
  code: string;
  onClose: () => void;
}

const EMPTY_MESSAGE = 'No drive, turn, motor, sensor, or driver steps to dry run. Sensor loops show a rough marker move as one step.';

/**
 * Step-linked dry run for a saved program. It plays the same rough timeline as the Builder
 * grid preview, highlights the current step, and highlights the code line that made it.
 * An interactive driver-control loop waits: the student drives it on the Builder grid or skips it here.
 */
export function ProgramDryRun({ robot, code, onClose }: Props) {
  const plan = useMemo(() => parseProgramPlan(code), [code]);
  const platform = robotPlatform(robot);
  const frames = useMemo(
    () => buildTimeline(plan, { hardware: robot.hardware, platform }),
    [plan, robot.hardware, platform],
  );
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [driverDone, setDriverDone] = useState(false);
  const codeRef = useRef<HTMLDivElement | null>(null);

  const lastIndex = Math.max(0, frames.length - 1);
  const atEnd = frames.length === 0 || index >= lastIndex;
  const stepIndex = index > 0 && index - 1 < plan.length ? index - 1 : -1;
  const activeStep = stepIndex >= 0 ? plan[stepIndex] : null;
  const activeLine = activeStep?.line ?? null;
  const currentFrame = frames[index] ?? null;
  const interactiveDriver = Boolean(currentFrame?.driver?.interactive) && !driverDone;

  // A new code body or a new robot starts the preview again from the beginning.
  useEffect(() => {
    setIndex(0);
    setPlaying(true);
    setDriverDone(false);
  }, [code, robot.id]);

  useEffect(() => {
    if (!playing || frames.length === 0) return;
    if (index >= frames.length - 1) {
      setPlaying(false);
      return;
    }
    const frame = frames[index];
    if (!frame) return;
    // An interactive driver loop waits for the student instead of the timer.
    if (frame.driver?.interactive && !driverDone) return;
    const id = window.setTimeout(() => {
      setIndex((cur) => Math.min(cur + 1, frames.length - 1));
    }, frame.duration);
    return () => window.clearTimeout(id);
  }, [playing, index, frames, driverDone]);

  useEffect(() => {
    if (activeLine === null) return;
    codeRef.current?.querySelector('.program-dry-line.active')?.scrollIntoView({ block: 'nearest' });
  }, [activeLine]);

  function restart() {
    setIndex(0);
    setPlaying(true);
    setDriverDone(false);
  }

  /** Leave the driver step and continue with the rest of the program. */
  function skipDriver() {
    if (index < frames.length - 1) {
      setDriverDone(false);
      setIndex((cur) => Math.min(cur + 1, frames.length - 1));
      setPlaying(true);
      return;
    }
    // The driver loop is the last step. Mark it finished so the preview ends cleanly.
    setDriverDone(true);
    setPlaying(false);
  }

  const statusText =
    frames.length === 0
      ? 'Nothing to play'
      : driverDone
        ? 'Driver loop ended'
        : interactiveDriver
          ? 'Driver control loop · interactive'
          : index === 0
            ? 'Start position'
            : `Step ${index} of ${plan.length}`;

  return (
    <section className="program-dryrun" aria-label="Step dry run">
      <div className="program-dry-head">
        <div className="program-dry-copy">
          <span className="dryrun-tag">Step dry run</span>
          <strong className="program-dry-step-label">{currentFrame?.label ?? 'Nothing to play'}</strong>
          <span className="program-dry-status" role="status" aria-live="polite">
            {statusText} · rough preview
          </span>
        </div>
        <div className="program-dry-controls">
          {interactiveDriver ? (
            <button type="button" className="btn accent" onClick={skipDriver}>
              {index < frames.length - 1 ? 'Skip driver loop' : 'Finish driver loop'}
            </button>
          ) : (
            <button
              type="button"
              className="btn"
              onClick={() => setPlaying((p) => !p)}
              disabled={frames.length === 0 || atEnd}
            >
              {playing ? 'Pause' : 'Play'}
            </button>
          )}
          <button type="button" className="btn" onClick={restart} disabled={frames.length === 0}>
            Restart
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      {interactiveDriver && (
        <p className="program-dry-note">
          Driver control is interactive. Press “Dry run on grid” to drive it with the on-screen controls, or press
          “{index < frames.length - 1 ? 'Skip driver loop' : 'Finish driver loop'}” to continue here.
        </p>
      )}

      {frames.length === 0 ? (
        <p className="program-dry-empty">{EMPTY_MESSAGE}</p>
      ) : (
        <div className="program-dry-body">
          <ol className="program-dry-steps" aria-label="Program steps">
            {plan.map((step, i) => {
              const active = i === stepIndex;
              return (
                <li
                  key={`${i}-${step.line ?? ''}`}
                  className={active ? 'program-dry-step active' : i < stepIndex ? 'program-dry-step done' : 'program-dry-step'}
                  aria-current={active ? 'step' : undefined}
                >
                  <span className="program-dry-step-num">{i + 1}</span>
                  <span className="program-dry-step-text">{step.label}</span>
                  {step.line !== undefined && <span className="program-dry-step-line">Line {step.line}</span>}
                </li>
              );
            })}
          </ol>

          <div className="program-dry-code" ref={codeRef} aria-label="Code with the current step line highlighted">
            {code
              .replace(/\r\n?/g, '\n')
              .split('\n')
              .map((line, i) => {
                const lineNo = i + 1;
                const active = activeLine === lineNo;
                return (
                  <div
                    key={i}
                    className={active ? 'program-dry-line active' : 'program-dry-line'}
                    aria-current={active ? 'true' : undefined}
                  >
                    <span className="program-dry-num" aria-hidden="true">
                      {lineNo}
                    </span>
                    <code className="program-dry-source">{line || ' '}</code>
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </section>
  );
}
