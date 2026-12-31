import { useEffect, useMemo, useState } from 'react';
import {
  GUIDE_MISSIONS,
  GUIDE_STOP_SENSOR_IDS,
  GUIDE_WHEEL_IDS,
  brokenExampleProgram,
  dismissGuide,
  getGuideMission,
  guideDistanceSensors,
  guideFacts,
  guideKit,
  guidePlanFacts,
  guideStopSensors,
  loadGuideMission,
  missionProgress,
  saveGuideMission,
} from '../guide';
import type { MissionId } from '../guide';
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
  /** Id of the saved program that was dry run in this session for this robot. */
  dryRunProgramId?: string | null;
  /** Id of the saved program fixed in this session for this robot, by a hand edit or by a fix. */
  fixedProgramId?: string | null;
  /** True after a route dry run started in Path planner for this robot in this session. */
  routeDryRun?: boolean;
  /** Add a part to the grid (first free spot). */
  onPlacePart: (partId: string) => void;
  /** Set the first two motors to free Brain ports and the Left/Right drive roles. */
  onAutoSetupDrive: () => void;
  /** Select a placed part in the Builder. */
  onSelectPart: (id: string | null) => void;
  /** Switch to the Builder or AI view. */
  onOpenView: (view: 'ai' | 'builder') => void;
  /** Optional shortcut to open the Programs view for the dry run step. */
  onOpenPrograms?: () => void;
  /** Optional shortcut to open the Path planner view. */
  onOpenPlan?: () => void;
  /** Optional shortcut to save the broken example program for the Fix a program mission. */
  onAddExampleProgram?: () => void;
  /** Optional shortcut to start a dry run for the saved program that fits the mission. */
  onDryRun?: (mission: MissionId) => void;
  /** Optional shortcut to start a robot from a template (Match program mission). */
  onUseTemplate?: (templateId: string) => void;
  /** Close the panel for now. */
  onClose: () => void;
  /** Optional extra callback for Skip. Skip also remembers the dismissal. */
  onSkip?: () => void;
}

const MISSION_DONE_TEXT: Record<MissionId, string> = {
  first: 'Mission complete! You built a robot, asked for code, and tried a dry run.',
  sensor: 'Mission complete! Your robot drives until its sensor triggers.',
  distance: 'Mission complete! Your robot drives until the Distance Sensor sees an object.',
  iq: 'Mission complete! You built an IQ robot and dry ran IQ code.',
  match: 'Mission complete! Your match program has auto and driver control.',
  plan: 'Mission complete! You drew a route, saved its code, and tried a dry run.',
  fix: 'Mission complete! You found code problems, fixed them, and dry ran the fixed program.',
};

/**
 * Floating, skippable guide for the first robot and other guided missions.
 * Finish and Close call onClose. Skip also calls dismissGuide() so the guide
 * does not open by itself on the next visit; pass onSkip only for extra work.
 */
export function FirstRobotGuide({
  robot,
  open,
  hasChat = false,
  dryRunDone = false,
  dryRunProgramId = null,
  fixedProgramId = null,
  routeDryRun = false,
  onPlacePart,
  onAutoSetupDrive,
  onSelectPart,
  onOpenView,
  onOpenPrograms,
  onOpenPlan,
  onAddExampleProgram,
  onDryRun,
  onUseTemplate,
  onClose,
  onSkip,
}: FirstRobotGuideProps) {
  const [missionId, setMissionId] = useState<MissionId>(() => loadGuideMission());
  const [step, setStep] = useState(0);
  const mission = getGuideMission(missionId);
  // Re-read saved routes when the panel opens, after the Path planner was used.
  const planFacts = useMemo(() => guidePlanFacts(robot), [robot, open]);
  // Scan the robot parts and programs once, then share the facts across all mission checks.
  const facts = useMemo(() => guideFacts(robot, fixedProgramId), [robot, fixedProgramId]);
  const progress = useMemo(
    () =>
      missionProgress(missionId, robot, {
        hasChat,
        dryRunDone,
        dryRunProgramId,
        fixedProgramId,
        routeDryRun,
        plan: planFacts,
        facts,
      }),
    [missionId, robot, hasChat, dryRunDone, dryRunProgramId, fixedProgramId, routeDryRun, planFacts, facts],
  );
  const missionDone = useMemo(() => {
    const opts = { hasChat, dryRunDone, dryRunProgramId, fixedProgramId, routeDryRun, plan: planFacts, facts };
    const out: Partial<Record<MissionId, boolean>> = {};
    for (const item of GUIDE_MISSIONS) {
      out[item.id] = missionProgress(item.id, robot, opts).allDone;
    }
    return out;
  }, [robot, hasChat, dryRunDone, dryRunProgramId, fixedProgramId, routeDryRun, planFacts, facts]);

  // Start at the first unfinished step whenever the panel opens, the robot changes, or the mission changes.
  useEffect(() => {
    if (!open) return;
    setStep(progress.current < mission.steps.length ? progress.current : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, robot.id, missionId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const active = Math.max(0, Math.min(mission.steps.length - 1, step));
  const info = mission.steps[active];
  const stepDone = Boolean(progress.done[active]);
  const kit = guideKit(robot);
  const kitName = kit === 'iq' ? 'IQ' : 'V5';
  const motorPartId = kit === 'iq' ? 'iq-motor' : 'v5-motor';
  const sensorChoices = guideStopSensors(kit);
  const distanceChoices = guideDistanceSensors(kit);
  const exampleCode = brokenExampleProgram(robot);

  const motors = robot.parts
    .map((placed) => ({ placed, part: getPart(placed.partId) }))
    .filter((entry) => entry.part?.category === 'motor');
  const iqMotors = motors.filter((entry) => entry.placed.partId === 'iq-motor');
  const wheels = robot.parts.filter((placed) => GUIDE_WHEEL_IDS.includes(placed.partId));
  const stopSensors = robot.parts.filter((placed) => GUIDE_STOP_SENSOR_IDS.includes(placed.partId));
  const motorsWithPorts = motors.filter((entry) => portNumber(entry.placed.port) > 0).length;
  const iqMotorsWithPorts = iqMotors.filter((entry) => {
    const n = portNumber(entry.placed.port);
    return n > 0 && n <= 12;
  }).length;
  const assignments = resolveMotorRoles(robot);
  const roleById = new Map(assignments.map((assignment) => [assignment.placed.id, assignment]));
  const hasLeft = assignments.some((assignment) => assignment.role === 'left');
  const hasRight = assignments.some((assignment) => assignment.role === 'right');
  const iqAssignments = assignments.filter((assignment) => assignment.placed.partId === 'iq-motor');
  const hasIqLeft = iqAssignments.some((assignment) => assignment.role === 'left');
  const hasIqRight = iqAssignments.some((assignment) => assignment.role === 'right');
  const programCount = facts.programs;
  const nextMission = mission.next ? getGuideMission(mission.next) : null;

  function skip() {
    dismissGuide();
    if (onSkip) onSkip();
    else onClose();
  }

  function switchMission(next: MissionId) {
    if (next === missionId) return;
    setMissionId(next);
    saveGuideMission(next);
  }

  const motorRolesList = (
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
    </>
  );

  const dryRunActions = (
    <div className="guide-actions">
      {onDryRun && (
        <button type="button" className="btn primary" onClick={() => onDryRun?.(missionId)} disabled={programCount === 0}>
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
  );

  return (
    <aside className="guide-panel" role="dialog" aria-labelledby="guide-title">
      <header className="guide-head">
        <div>
          <span className="guide-eyebrow">{mission.id === 'first' ? 'First robot guide' : 'Guided mission'}</span>
          <h2 id="guide-title" className="guide-title">
            Step {active + 1} of {mission.steps.length}
          </h2>
        </div>
        <button type="button" className="guide-close" onClick={onClose} aria-label="Close guide">
          ×
        </button>
      </header>

      <div className="guide-missions" role="group" aria-label="Guided missions">
        {GUIDE_MISSIONS.map((item) => {
          const current = item.id === missionId;
          return (
            <button
              key={item.id}
              type="button"
              className={`guide-mission-btn${current ? ' active' : ''}${missionDone[item.id] ? ' done' : ''}`}
              aria-pressed={current}
              title={item.goal}
              onClick={() => switchMission(item.id)}
            >
              {item.title}
              {missionDone[item.id] && (
                <span aria-hidden="true" className="guide-mission-check">
                  {' '}
                  ✓
                </span>
              )}
            </button>
          );
        })}
      </div>
      <p className="guide-goal">{mission.goal}</p>

      <p className="guide-progress-text" aria-live="polite">
        {progress.completed} of {progress.total} steps done
      </p>

      <ol className="guide-steps" aria-label="Guide steps">
        {mission.steps.map((item, index) => {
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

        {info.id === 'brain' && (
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

        {info.id === 'drive' && (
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

        {(info.id === 'ports' || info.id === 'plan-ports' || info.id === 'fix-ports') && (
          <>
            {motorRolesList}
            {stepDone ? (
              <p className="guide-done">Ports and drive roles are ready.</p>
            ) : (
              <div className="guide-actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={onAutoSetupDrive}
                  disabled={motors.length < 2}
                  title={motors.length < 2 ? 'Add two motors first.' : 'Set free motor ports and Left/Right drive roles'}
                >
                  Set drive ports and Left/Right roles
                </button>
                <button type="button" className="btn" onClick={() => onOpenView('builder')}>
                  Show Builder
                </button>
              </div>
            )}
          </>
        )}

        {info.id === 'code' && (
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

        {info.id === 'dryrun' && (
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
            {dryRunActions}
          </>
        )}

        {info.id === 'sensor-add' && (
          <>
            <p className="guide-counts">
              Stop sensors: <strong>{facts.stopSensors}</strong>
              {facts.stopSensors > 0 && (
                <>
                  {' '}
                  · Sensor port: <strong>{facts.sensorPorts > 0 ? 'ready' : 'not set'}</strong>
                </>
              )}
            </p>
            {stepDone ? (
              <p className="guide-done">Sensor added. Next, build the drive base.</p>
            ) : (
              <>
                <p className="guide-tip">
                  Pick a sensor for your kit. A Distance Sensor or Optical Sensor needs a smart port. The V5 Bumper
                  Switch plugs into 3-wire port A.
                </p>
                <div className="guide-actions">
                  {sensorChoices.map((sensor, index) => (
                    <button
                      key={sensor.partId}
                      type="button"
                      className={index === 0 ? 'btn primary' : 'btn'}
                      onClick={() => onPlacePart(sensor.partId)}
                    >
                      Add {sensor.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </>
        )}

        {(info.id === 'sensor-drive' || info.id === 'distance-drive' || info.id === 'plan-robot') && (
          <>
            <p className="guide-counts">
              Brain: <strong>{facts.hasBrain ? 'added' : 'missing'}</strong> · Motors:{' '}
              <strong>{Math.min(facts.motors, 2)}</strong> of 2 · Wheels:{' '}
              <strong>{Math.min(facts.wheels, 2)}</strong> of 2
            </p>
            {stepDone ? (
              <p className="guide-done">Brain, motors, and wheels are on the grid.</p>
            ) : (
              <div className="guide-actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => onPlacePart(kit === 'iq' ? 'iq-brain' : 'v5-brain')}
                  disabled={facts.hasBrain}
                >
                  Add {kitName} Brain
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => onPlacePart(motorPartId)}
                  disabled={facts.motors >= 2}
                >
                  Add {kitName} motor
                </button>
                <button type="button" className="btn" onClick={() => onPlacePart('wheel')} disabled={facts.wheels >= 2}>
                  Add wheel
                </button>
              </div>
            )}
          </>
        )}

        {info.id === 'sensor-ports' && (
          <>
            {motorRolesList}
            <p className="guide-counts">
              Stop sensors: <strong>{stopSensors.length || 'none'}</strong> · Sensor port:{' '}
              <strong>{facts.sensorPorts > 0 ? 'ready' : 'not set'}</strong>
            </p>
            {stepDone ? (
              <p className="guide-done">Ports, drive roles, and the sensor port are ready.</p>
            ) : (
              <>
                {facts.sensorPorts === 0 && (
                  <p className="guide-tip">
                    Select the sensor in the Builder and pick a free Brain port. A smart-port sensor needs its own port
                    number.
                  </p>
                )}
                <div className="guide-actions">
                  <button
                    type="button"
                    className="btn primary"
                    onClick={onAutoSetupDrive}
                    disabled={motors.length < 2}
                    title={motors.length < 2 ? 'Add two motors first.' : 'Set free motor ports and Left/Right drive roles'}
                  >
                    Set drive ports and Left/Right roles
                  </button>
                  <button type="button" className="btn" onClick={() => onOpenView('builder')}>
                    Show Builder
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {info.id === 'sensor-code' && (
          <>
            <p className="guide-counts">
              Saved programs: <strong>{programCount}</strong> · Sensor stops: <strong>{facts.sensorPrograms}</strong>
              {hasChat ? ' · Chat started' : ''}
            </p>
            {stepDone ? (
              <p className="guide-done">You have a sensor stop program. Next, dry run it.</p>
            ) : (
              <p className="guide-tip">
                In Code Mode, try: “Drive forward until the distance sensor sees an object closer than 100 mm, then
                stop.” Then press Save on the code block.
              </p>
            )}
            <div className="guide-actions">
              <button type="button" className={stepDone ? 'btn' : 'btn primary'} onClick={() => onOpenView('ai')}>
                Open AI
              </button>
              {programCount > 0 && onOpenPrograms && (
                <button type="button" className="btn" onClick={onOpenPrograms}>
                  Open Programs
                </button>
              )}
            </div>
          </>
        )}

        {info.id === 'sensor-dryrun' && (
          <>
            <p className="guide-counts">
              Sensor stops: <strong>{facts.sensorPrograms}</strong> · Dry run:{' '}
              <strong>{stepDone ? 'done' : 'not yet'}</strong>
            </p>
            {stepDone ? (
              <p className="guide-done">Dry run done. The marker stopped at the sensor step.</p>
            ) : (
              <p className="guide-tip">
                Open Programs, pick the sensor stop program, and press Dry run. The marker makes a rough move for the
                sensor loop, and the step list shows where it stops.
              </p>
            )}
            {dryRunActions}
          </>
        )}

        {info.id === 'iq-brain' && (
          <>
            <p className="guide-counts">
              IQ Brain: <strong>{facts.hasIqBrain ? 'added' : 'missing'}</strong>
            </p>
            {stepDone ? (
              <p className="guide-done">IQ Brain added. Good start!</p>
            ) : (
              <>
                <p className="guide-tip">Pick the IQ Robot Brain. It has a built-in battery and 12 smart ports.</p>
                <div className="guide-actions">
                  <button type="button" className="btn primary" onClick={() => onPlacePart('iq-brain')}>
                    Add IQ Robot Brain
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {info.id === 'iq-motors' && (
          <>
            <p className="guide-counts">
              IQ motors: <strong>{Math.min(facts.iqMotors, 2)}</strong> of 2 · Wheels:{' '}
              <strong>{Math.min(facts.wheels, 2)}</strong> of 2
            </p>
            {stepDone ? (
              <p className="guide-done">Two IQ motors and two wheels are on the grid.</p>
            ) : (
              <div className="guide-actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => onPlacePart('iq-motor')}
                  disabled={facts.iqMotors >= 2}
                >
                  Add IQ motor
                </button>
                <button type="button" className="btn" onClick={() => onPlacePart('wheel')} disabled={facts.wheels >= 2}>
                  Add wheel
                </button>
              </div>
            )}
          </>
        )}

        {info.id === 'iq-ports' && (
          <>
            <p className="guide-counts">
              IQ motors with a port: <strong>{iqMotorsWithPorts}</strong> of 2 · Drive roles:{' '}
              <strong>{hasIqLeft && hasIqRight ? 'ready' : 'not set'}</strong>
            </p>
            {iqMotors.length > 0 ? (
              <div className="guide-motor-list">
                {iqMotors.map(({ placed, part }) => {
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
                      title="Select this IQ motor in the Builder"
                    >
                      <strong>{placed.label || part?.name || 'IQ motor'}</strong>
                      <span>
                        {portNumber(placed.port) > 0 ? `Port ${placed.port}` : 'No smart port'}
                        {roleText ? ` · ${roleText}` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="guide-tip">Add two IQ motors first. Then set their ports and roles here.</p>
            )}
            {stepDone ? (
              <p className="guide-done">IQ ports and drive roles are ready.</p>
            ) : (
              <div className="guide-actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={onAutoSetupDrive}
                  disabled={iqMotors.length < 2}
                  title={iqMotors.length < 2 ? 'Add two IQ motors first.' : 'Set free IQ smart ports and Left/Right drive roles'}
                >
                  Set drive ports and Left/Right roles
                </button>
                <button type="button" className="btn" onClick={() => onOpenView('builder')}>
                  Show Builder
                </button>
              </div>
            )}
          </>
        )}

        {info.id === 'iq-code' && (
          <>
            <p className="guide-counts">
              Saved programs: <strong>{programCount}</strong> · IQ programs: <strong>{facts.iqPrograms}</strong>
              {hasChat ? ' · Chat started' : ''}
            </p>
            {stepDone ? (
              <p className="guide-done">You have IQ code to try. Next, dry run it.</p>
            ) : (
              <p className="guide-tip">
                In Code Mode, try: “Drive forward 2 tiles, then turn right 90 degrees.” VEX Lab writes VEXcode IQ
                Python for an IQ robot. Press Save on the code block.
              </p>
            )}
            <div className="guide-actions">
              <button type="button" className={stepDone ? 'btn' : 'btn primary'} onClick={() => onOpenView('ai')}>
                Open AI
              </button>
              {programCount > 0 && onOpenPrograms && (
                <button type="button" className="btn" onClick={onOpenPrograms}>
                  Open Programs
                </button>
              )}
            </div>
          </>
        )}

        {info.id === 'iq-dryrun' && (
          <>
            <p className="guide-counts">
              IQ programs: <strong>{facts.iqPrograms}</strong> · Dry run: <strong>{stepDone ? 'done' : 'not yet'}</strong>
            </p>
            {stepDone ? (
              <p className="guide-done">Dry run done. The IQ program is ready to test on the robot.</p>
            ) : (
              <p className="guide-tip">
                Open Programs, pick the IQ program, and press Dry run. The marker shows each IQ move on the grid.
              </p>
            )}
            {dryRunActions}
          </>
        )}

        {info.id === 'match-robot' && (
          <>
            <p className="guide-counts">
              V5 Brain: <strong>{facts.hasV5Brain ? 'added' : 'missing'}</strong> · V5 motors:{' '}
              <strong>{Math.min(facts.v5Motors, 2)}</strong> of 2 · Wheels:{' '}
              <strong>{Math.min(facts.wheels, 2)}</strong> of 2
            </p>
            {facts.platform === 'iq' && (
              <p className="guide-tip">
                This robot uses IQ parts. VEX IQ has no Competition class, so match programs need a V5 robot. Start a V5
                robot here, or try the IQ robot mission.
              </p>
            )}
            {stepDone ? (
              <p className="guide-done">The V5 drive base is ready.</p>
            ) : (
              <>
                {onUseTemplate ? (
                  <div className="guide-actions">
                    <button type="button" className="btn primary" onClick={() => onUseTemplate('v5-drive')}>
                      Use V5 test drive template
                    </button>
                  </div>
                ) : (
                  <div className="guide-actions">
                    <button
                      type="button"
                      className="btn primary"
                      onClick={() => onPlacePart('v5-brain')}
                      disabled={facts.hasV5Brain}
                    >
                      Add V5 Robot Brain
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => onPlacePart('v5-motor')}
                      disabled={facts.v5Motors >= 2}
                    >
                      Add V5 Smart Motor
                    </button>
                    <button type="button" className="btn" onClick={() => onPlacePart('wheel')} disabled={facts.wheels >= 2}>
                      Add wheel
                    </button>
                  </div>
                )}
                <p className="guide-tip">
                  The V5 test drive template adds a Brain, Battery, two drive motors on Ports 1 and 2, wheels, and a
                  gyro. Building by hand works too: add a V5 Brain, two V5 Smart Motors, and two wheels.
                </p>
              </>
            )}
          </>
        )}

        {info.id === 'match-ports' && (
          <>
            {motorRolesList}
            {stepDone ? (
              <p className="guide-done">Ports and drive roles are ready for a match.</p>
            ) : (
              <div className="guide-actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={onAutoSetupDrive}
                  disabled={motors.length < 2}
                  title={motors.length < 2 ? 'Add two motors first.' : 'Set free motor ports and Left/Right drive roles'}
                >
                  Set drive ports and Left/Right roles
                </button>
                <button type="button" className="btn" onClick={() => onOpenView('builder')}>
                  Show Builder
                </button>
              </div>
            )}
          </>
        )}

        {info.id === 'match-code' && (
          <>
            <p className="guide-counts">
              Saved programs: <strong>{programCount}</strong> · Match programs: <strong>{facts.matchPrograms}</strong>
            </p>
            {stepDone ? (
              <p className="guide-done">You have a match program. Next, dry run it.</p>
            ) : (
              <p className="guide-tip">
                Open AI and turn on Match program. Try: “Drive forward 2 tiles, then stop.” Then press Save on the code
                block. Match programs have autonomous() and driver_control().
              </p>
            )}
            <div className="guide-actions">
              <button type="button" className={stepDone ? 'btn' : 'btn primary'} onClick={() => onOpenView('ai')}>
                Open AI
              </button>
              {programCount > 0 && onOpenPrograms && (
                <button type="button" className="btn" onClick={onOpenPrograms}>
                  Open Programs
                </button>
              )}
            </div>
          </>
        )}

        {info.id === 'match-dryrun' && (
          <>
            <p className="guide-counts">
              Match programs: <strong>{facts.matchPrograms}</strong> · Dry run:{' '}
              <strong>{stepDone ? 'done' : 'not yet'}</strong>
            </p>
            {stepDone ? (
              <p className="guide-done">Dry run done. The match program runs auto, then driver control.</p>
            ) : (
              <p className="guide-tip">
                Open Programs, pick the match program, and press Dry run. The dry run plays the autonomous steps, then
                shows where the driver-control loop starts.
              </p>
            )}
            {dryRunActions}
          </>
        )}

        {info.id === 'distance-add' && (
          <>
            <p className="guide-counts">
              Distance sensors: <strong>{facts.distanceSensors}</strong>
              {facts.distanceSensors > 0 && (
                <>
                  {' '}
                  · Sensor port: <strong>{facts.distancePorts > 0 ? 'ready' : 'not set'}</strong>
                </>
              )}
            </p>
            {stepDone ? (
              <p className="guide-done">Distance Sensor added. Next, build the drive base.</p>
            ) : (
              <>
                <p className="guide-tip">
                  Pick the Distance Sensor for your kit. A smart port on the Brain connects it, and the program reads that
                  port to measure the distance.
                </p>
                <div className="guide-actions">
                  {distanceChoices.map((sensor, index) => (
                    <button
                      key={sensor.partId}
                      type="button"
                      className={index === 0 ? 'btn primary' : 'btn'}
                      onClick={() => onPlacePart(sensor.partId)}
                    >
                      Add {sensor.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </>
        )}

        {info.id === 'distance-ports' && (
          <>
            {motorRolesList}
            <p className="guide-counts">
              Distance sensors: <strong>{facts.distanceSensors || 'none'}</strong> · Sensor port:{' '}
              <strong>{facts.distancePorts > 0 ? 'ready' : 'not set'}</strong>
            </p>
            {stepDone ? (
              <p className="guide-done">Drive ports, drive roles, and the Distance Sensor port are ready.</p>
            ) : (
              <>
                {facts.distancePorts === 0 && (
                  <p className="guide-tip">
                    Select the Distance Sensor in the Builder and pick a free Brain port. No other part can use the same
                    port.
                  </p>
                )}
                <div className="guide-actions">
                  <button
                    type="button"
                    className="btn primary"
                    onClick={onAutoSetupDrive}
                    disabled={motors.length < 2}
                    title={motors.length < 2 ? 'Add two motors first.' : 'Set free motor ports and Left/Right drive roles'}
                  >
                    Set drive ports and Left/Right roles
                  </button>
                  <button type="button" className="btn" onClick={() => onOpenView('builder')}>
                    Show Builder
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {info.id === 'distance-code' && (
          <>
            <p className="guide-counts">
              Saved programs: <strong>{programCount}</strong> · Distance stops: <strong>{facts.distancePrograms}</strong>
              {hasChat ? ' · Chat started' : ''}
            </p>
            {stepDone ? (
              <p className="guide-done">You have a distance stop program. Next, dry run it.</p>
            ) : (
              <p className="guide-tip">
                In Code Mode, try: “Drive forward until the distance sensor sees an object closer than 100 mm, then
                stop.” Change 100 mm to your own stop distance, then press Save on the code block.
              </p>
            )}
            <div className="guide-actions">
              <button type="button" className={stepDone ? 'btn' : 'btn primary'} onClick={() => onOpenView('ai')}>
                Open AI
              </button>
              {programCount > 0 && onOpenPrograms && (
                <button type="button" className="btn" onClick={onOpenPrograms}>
                  Open Programs
                </button>
              )}
            </div>
          </>
        )}

        {info.id === 'distance-dryrun' && (
          <>
            <p className="guide-counts">
              Distance stops: <strong>{facts.distancePrograms}</strong> · Dry run:{' '}
              <strong>{stepDone ? 'done' : 'not yet'}</strong>
            </p>
            {stepDone ? (
              <p className="guide-done">Dry run done. The marker stopped at the distance step.</p>
            ) : (
              <p className="guide-tip">
                Open Programs, pick the distance stop program, and press Dry run. The marker makes a rough move for the
                distance loop, and the step list shows where it stops.
              </p>
            )}
            {dryRunActions}
          </>
        )}

        {info.id === 'plan-route' && (
          <>
            <p className="guide-counts">
              Saved routes: <strong>{planFacts.routes}</strong> · Waypoints on a route:{' '}
              <strong>{planFacts.waypoints}</strong>
            </p>
            {stepDone ? (
              <p className="guide-done">Route saved. Next, save its code to Programs.</p>
            ) : (
              <p className="guide-tip">
                Open Path planner, press + Add waypoint or tap the field, then press Save route. A field mark with no new
                waypoint also counts.
              </p>
            )}
            <div className="guide-actions">
              {onOpenPlan && (
                <button type="button" className={stepDone ? 'btn' : 'btn primary'} onClick={onOpenPlan}>
                  Open Path planner
                </button>
              )}
            </div>
          </>
        )}

        {info.id === 'plan-code' && (
          <>
            <p className="guide-counts">
              Saved programs: <strong>{programCount}</strong> · Route programs: <strong>{facts.pathPrograms}</strong>
            </p>
            {stepDone ? (
              <p className="guide-done">Route code is saved to Programs. Next, dry run it.</p>
            ) : (
              <p className="guide-tip">
                Open Path planner, scroll to VEXcode Python, and press Save. Fix any route issues first, then the code is
                saved to Programs for this robot.
              </p>
            )}
            <div className="guide-actions">
              {onOpenPlan && (
                <button type="button" className={stepDone ? 'btn' : 'btn primary'} onClick={onOpenPlan}>
                  Open Path planner
                </button>
              )}
              {programCount > 0 && onOpenPrograms && (
                <button type="button" className="btn" onClick={onOpenPrograms}>
                  Open Programs
                </button>
              )}
            </div>
          </>
        )}

        {info.id === 'plan-dryrun' && (
          <>
            <p className="guide-counts">
              Route programs: <strong>{facts.pathPrograms}</strong> · Dry run:{' '}
              <strong>{stepDone ? 'done' : 'not yet'}</strong>
            </p>
            {stepDone ? (
              <p className="guide-done">Dry run done. You can run the route again any time.</p>
            ) : (
              <p className="guide-tip">
                Open Path planner and press Dry run route, or open the route program in Programs and press Dry run on
                grid. The marker follows the route on the field.
              </p>
            )}
            <div className="guide-actions">
              {onOpenPlan && (
                <button type="button" className="btn primary" onClick={onOpenPlan}>
                  Open Path planner
                </button>
              )}
              {onDryRun && (
                <button type="button" className="btn" onClick={() => onDryRun?.(missionId)} disabled={programCount === 0}>
                  Dry run a saved program
                </button>
              )}
              {onOpenPrograms && (
                <button type="button" className="btn" onClick={onOpenPrograms}>
                  Open Programs
                </button>
              )}
            </div>
          </>
        )}

        {info.id === 'fix-robot' && (
          <>
            <p className="guide-counts">
              Brain: <strong>{facts.hasBrain ? 'added' : 'missing'}</strong> · Motors:{' '}
              <strong>{Math.min(facts.motors, 2)}</strong> of 2
            </p>
            {stepDone ? (
              <p className="guide-done">Brain and two motors are on the grid.</p>
            ) : (
              <div className="guide-actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => onPlacePart(kit === 'iq' ? 'iq-brain' : 'v5-brain')}
                  disabled={facts.hasBrain}
                >
                  Add {kitName} Brain
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => onPlacePart(motorPartId)}
                  disabled={facts.motors >= 2}
                >
                  Add {kitName} motor
                </button>
              </div>
            )}
          </>
        )}

        {info.id === 'fix-code' && (
          <>
            <p className="guide-counts">
              Saved programs: <strong>{programCount}</strong> · With problems:{' '}
              <strong>{facts.brokenPrograms}</strong>
            </p>
            {stepDone ? (
              <p className="guide-done">Code fixed. The code check finds no problems in the fixed program.</p>
            ) : (
              <>
                <p className="guide-tip">
                  Open Programs and pick a program with code check problems, or press Add broken example. Press Quick fix
                  (no AI needed) or Fix with AI, then press Use this fix. You can also edit the code by hand and save it.
                </p>
                <div className="guide-actions">
                  {onOpenPrograms && (
                    <button type="button" className="btn primary" onClick={onOpenPrograms}>
                      Open Programs
                    </button>
                  )}
                  {onAddExampleProgram && (
                    <button
                      type="button"
                      className="btn"
                      onClick={onAddExampleProgram}
                      disabled={!exampleCode}
                      title={
                        exampleCode
                          ? 'Save a small broken program so you can fix it'
                          : 'Set the drive ports and roles first.'
                      }
                    >
                      Add broken example
                    </button>
                  )}
                </div>
              </>
            )}
          </>
        )}

        {info.id === 'fix-dryrun' && (
          <>
            <p className="guide-counts">
              Programs: <strong>{programCount}</strong> · Dry run: <strong>{stepDone ? 'done' : 'not yet'}</strong>
            </p>
            {stepDone ? (
              <p className="guide-done">Dry run done. The fixed program is ready to try on the robot.</p>
            ) : (
              <p className="guide-tip">
                Open Programs, pick the fixed program, and press Dry run on grid. The marker shows each move the repaired
                code makes.
              </p>
            )}
            {dryRunActions}
          </>
        )}
      </div>

      {progress.allDone && (
        <div className="guide-complete" role="status">
          <p>{MISSION_DONE_TEXT[mission.id]}</p>
          {nextMission && (
            <button
              type="button"
              className="btn guide-next-mission"
              onClick={() => switchMission(nextMission.id)}
            >
              Try next: {nextMission.title}
            </button>
          )}
        </div>
      )}

      <footer className="guide-footer">
        <button type="button" className="btn" onClick={() => setStep(Math.max(0, active - 1))} disabled={active === 0}>
          Back
        </button>
        {active < mission.steps.length - 1 ? (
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
