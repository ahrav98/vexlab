import { getPart, maxPorts, partPlatform } from './parts';
import { robotPlatform } from './codegen';
import { portNumber, resolveMotorRoles } from './robotCheck';
import { parseProgramPlan } from './simulator';
import type { MotorAssignment } from './robotCheck';
import type { Part, Platform, PlacedPart, Robot } from './types';

export type GuideStepId = 'brain' | 'drive' | 'ports' | 'code' | 'dryrun';

export interface GuideStep {
  id: GuideStepId;
  title: string;
  summary: string;
}

/** The short first-robot mission, in order. */
export const GUIDE_STEPS: GuideStep[] = [
  {
    id: 'brain',
    title: 'Add a Robot Brain',
    summary: 'The Robot Brain runs your code and connects to the motors, sensors, and wheels. Place one on the grid to start.',
  },
  {
    id: 'drive',
    title: 'Add two motors and wheels',
    summary: 'A driving robot needs two motors and two wheels. Add them from the part library, or use the buttons below.',
  },
  {
    id: 'ports',
    title: 'Set Brain ports and motor roles',
    summary: 'Give each drive motor its own Brain port (Port 1 and Port 2). Then set one motor to Left drive and the other to Right drive.',
  },
  {
    id: 'code',
    title: 'Ask for code in AI',
    summary: 'Open AI, choose Code Mode, and ask for a simple program. Save the code so you can test it in Programs.',
  },
  {
    id: 'dryrun',
    title: 'Dry run the code',
    summary: 'A dry run shows each step on the grid. Watch the marker move so you can check your program before you run the real robot.',
  },
];

/** Wheel parts that count for the guided drive step. */
export const GUIDE_WHEEL_IDS: readonly string[] = ['wheel', 'omni-wheel', 'mecanum-wheel'];

export interface GuideOptions {
  /** True when the robot already has at least one chat message. */
  hasChat?: boolean;
  /** True after the user has started a dry run for this robot in this session. */
  dryRunDone?: boolean;
}

export interface GuideProgress {
  /** Done state for each step, in the same order as GUIDE_STEPS. */
  done: boolean[];
  completed: number;
  total: number;
  /** Zero-based index of the first step that is not done yet, or total when all steps are done. */
  current: number;
  /** Same as current while a step is left, or null when every step is done. */
  next: number | null;
  allDone: boolean;
}

/** Check how far the robot is through the first-robot mission. */
export function guideProgress(robot: Robot, opts: GuideOptions = {}): GuideProgress {
  const entries = robot.parts
    .map((placed) => ({ placed, part: getPart(placed.partId) }))
    .filter((entry): entry is { placed: (typeof robot.parts)[number]; part: NonNullable<ReturnType<typeof getPart>> } =>
      Boolean(entry.part),
    );

  const hasBrain = entries.some((entry) => entry.part.category === 'control');
  const motors = entries.filter((entry) => entry.part.category === 'motor');
  const wheels = entries.filter((entry) => GUIDE_WHEEL_IDS.includes(entry.placed.partId));
  const hasDriveBase = motors.length >= 2 && wheels.length >= 2;

  const motorsWithPorts = motors.filter((entry) => portNumber(entry.placed.port) > 0);
  const validPorts = new Set(motorsWithPorts.map((entry) => portNumber(entry.placed.port)));
  const assignments = resolveMotorRoles(robot);
  // Drive roles must be picked by the user, not filled in from port order, so step 3 is a real task.
  const leftDrive = assignments.find((assignment) => assignment.role === 'left' && !assignment.auto);
  const rightDrive = assignments.find((assignment) => assignment.role === 'right' && !assignment.auto);
  const leftPort = leftDrive ? portNumber(leftDrive.placed.port) : 0;
  const rightPort = rightDrive ? portNumber(rightDrive.placed.port) : 0;
  // Both drive motors need a valid Brain port, and they must not share the same port.
  const drivePortsReady =
    leftPort > 0 && rightPort > 0 && leftPort !== rightPort && leftDrive?.placed.id !== rightDrive?.placed.id;
  const hasPortsAndRoles = motorsWithPorts.length >= 2 && validPorts.size >= 2 && drivePortsReady;

  const hasCode = (robot.programs?.length ?? 0) > 0 || Boolean(opts.hasChat);
  const hasDryRun = Boolean(opts.dryRunDone);

  const done = [hasBrain, hasDriveBase, hasPortsAndRoles, hasCode, hasDryRun];
  const completed = done.filter(Boolean).length;
  const incomplete = done.findIndex((value) => !value);
  const current = incomplete === -1 ? done.length : incomplete;

  return {
    done,
    completed,
    total: done.length,
    current,
    next: incomplete === -1 ? null : incomplete,
    allDone: completed === done.length,
  };
}

/**
 * Set the first two motors to distinct Brain ports (Ports 1 and 2 by default) and give them
 * the Left drive and Right drive roles. Existing different ports are kept when they are valid.
 */
export function autoSetupDriveRobot(
  robot: Robot,
  now = Date.now(),
): { robot: Robot; changed: boolean; message?: string } {
  const motors = robot.parts
    .map((placed, index) => ({ placed, part: getPart(placed.partId), index }))
    .filter((entry): entry is { placed: PlacedPart; part: Part; index: number } =>
      Boolean(entry.part) && entry.part!.category === 'motor',
    )
    .sort(
      (a, b) => (portNumber(a.placed.port) || 99) - (portNumber(b.placed.port) || 99) || a.index - b.index,
    );
  if (motors.length < 2) return { robot, changed: false, message: 'Add two motors first.' };

  // Keep motors that already have another job (arm, intake, unused) out of the drive pair.
  const driveCandidates = motors.filter(
    (m) => !m.placed.role || m.placed.role === 'left' || m.placed.role === 'right',
  );
  const pool = driveCandidates.length >= 2 ? driveCandidates : motors;

  let left = pool.find((m) => m.placed.role === 'left');
  let right = pool.find((m) => m.placed.role === 'right' && m.placed.id !== left?.placed.id);
  if (!left && right) left = pool.find((m) => m.placed.id !== right!.placed.id);
  if (!left) left = pool[0];
  if (!right || right.placed.id === left.placed.id) {
    right = pool.find((m) => m.placed.id !== left.placed.id);
  }
  if (!right || right.placed.id === left.placed.id) {
    return { robot, changed: false, message: 'Add two motors first.' };
  }

  // Pick Ports 1 and 2 when they are free, then the next free Brain port.
  const limit = Math.min(maxPorts(left.part), maxPorts(right.part));
  const used = new Set<number>();
  for (const motor of motors) {
    if (motor.placed.id !== left.placed.id && motor.placed.id !== right.placed.id) {
      const n = portNumber(motor.placed.port);
      if (n > 0) used.add(n);
    }
  }
  const pickPort = (preferred: number): number => {
    if (preferred <= limit && !used.has(preferred)) {
      used.add(preferred);
      return preferred;
    }
    for (let n = 1; n <= limit; n += 1) {
      if (!used.has(n)) {
        used.add(n);
        return n;
      }
    }
    return preferred;
  };
  const leftPort = pickPort(1);
  const rightPort = pickPort(2);

  const updates = new Map<string, { port: string; role: 'left' | 'right' }>([
    [left.placed.id, { port: String(leftPort), role: 'left' }],
    [right.placed.id, { port: String(rightPort), role: 'right' }],
  ]);
  const parts: PlacedPart[] = robot.parts.map((placed) => {
    const patch = updates.get(placed.id);
    return patch ? { ...placed, ...patch } : placed;
  });
  const changed = parts.some(
    (placed, index) => placed.port !== robot.parts[index].port || placed.role !== robot.parts[index].role,
  );
  return { robot: changed ? { ...robot, parts, updatedAt: now } : robot, changed };
}

/** Pick the kit the guide should suggest. V5 is the default for an empty robot. */
export function guideKit(robot: Robot): 'v5' | 'iq' {
  let iq = 0;
  let v5 = 0;
  let iqBrain = false;
  let v5Brain = false;
  for (const placed of robot.parts) {
    const part = getPart(placed.partId);
    if (!part) continue;
    if (part.id === 'iq-brain') iqBrain = true;
    if (part.id === 'v5-brain') v5Brain = true;
    const hasIq = part.kit.includes('IQ');
    const hasV5 = part.kit.includes('V5');
    if (hasIq && !hasV5) iq += 1;
    else if (hasV5 && !hasIq) v5 += 1;
  }
  if (iqBrain && !v5Brain) return 'iq';
  if (v5Brain && !iqBrain) return 'v5';
  return iq > v5 ? 'iq' : 'v5';
}

/** Storage methods needed by the guide helpers. Tests can pass a small fake. */
export type GuideStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const GUIDE_STORAGE_KEY = 'vexlab.firstRobotGuide.v1';

function resolveStorage(storage?: GuideStorage | null): GuideStorage | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** True when the user skipped or finished the guide before. */
export function isGuideDismissed(storage?: GuideStorage | null): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    return store.getItem(GUIDE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Remember that the guide should not open by itself again. Returns false when storage is blocked. */
export function dismissGuide(storage?: GuideStorage | null): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    store.setItem(GUIDE_STORAGE_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

/** Clear the dismissal so the guide can open by itself again. Returns false when storage is blocked. */
export function resetGuide(storage?: GuideStorage | null): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    store.removeItem(GUIDE_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * True when this is a fresh workspace with only the empty starter robot,
 * so the first-robot guide should open by itself.
 */
export function shouldAutoOpenGuide(state: { robots: Robot[] }, storage?: GuideStorage | null): boolean {
  if (isGuideDismissed(storage)) return false;
  if (!state || !Array.isArray(state.robots) || state.robots.length !== 1) return false;
  const robot = state.robots[0];
  if (!robot) return false;
  if (robot.name !== 'My First Robot') return false;
  if (robot.parts.length !== 0) return false;
  if ((robot.programs?.length ?? 0) !== 0) return false;
  if (robot.hardware && Object.keys(robot.hardware).length > 0) return false;
  return true;
}

// ----- Guided missions -----

export type MissionId = 'first' | 'sensor' | 'iq' | 'match';

export interface MissionStep {
  id: string;
  title: string;
  summary: string;
}

export interface GuideMission {
  id: MissionId;
  /** Short name shown in the mission picker. */
  title: string;
  /** One-line goal for the mission. */
  goal: string;
  steps: readonly MissionStep[];
  /** Mission to suggest when this mission is complete. */
  next?: MissionId;
}

export const GUIDE_DEFAULT_MISSION: MissionId = 'first';

/** Guided missions for the guide panel. First robot keeps the original five steps. */
export const GUIDE_MISSIONS: readonly GuideMission[] = [
  {
    id: 'first',
    title: 'First robot',
    goal: 'Build a drive robot, get code, and dry run it.',
    steps: GUIDE_STEPS,
    next: 'sensor',
  },
  {
    id: 'sensor',
    title: 'Sensor stop',
    goal: 'Add a sensor and make a program that drives until it triggers.',
    steps: [
      {
        id: 'sensor-add',
        title: 'Add a sensor that can stop the robot',
        summary:
          'The Distance Sensor, Optical Sensor, and Bumper Switch can stop a robot in code. Add one to the grid.',
      },
      {
        id: 'sensor-drive',
        title: 'Add a Brain, two motors, and two wheels',
        summary: 'The robot needs a Brain, two drive motors, and two wheels before it can drive to the sensor.',
      },
      {
        id: 'sensor-ports',
        title: 'Set Brain ports, drive roles, and the sensor port',
        summary:
          'Give each drive motor its own Brain port and a Left or Right drive role. The sensor also needs a free Brain port. The V5 Bumper Switch uses 3-wire port A.',
      },
      {
        id: 'sensor-code',
        title: 'Save a program that drives until the sensor triggers',
        summary:
          'Open AI, choose Code Mode, and ask for a sensor stop. Example: “Drive forward until the distance sensor sees an object closer than 100 mm, then stop.” Then press Save on the code.',
      },
      {
        id: 'sensor-dryrun',
        title: 'Dry run the program and watch it stop',
        summary:
          'The dry run shows a rough move for the sensor loop and stops the marker at the sensor step. Check that the step list has your sensor stop.',
      },
    ],
    next: 'match',
  },
  {
    id: 'iq',
    title: 'IQ robot',
    goal: 'Build a VEX IQ robot and test your first IQ program.',
    steps: [
      {
        id: 'iq-brain',
        title: 'Add an IQ Robot Brain',
        summary: 'VEX IQ robots use the IQ Robot Brain. It has a built-in battery and 12 smart ports.',
      },
      {
        id: 'iq-motors',
        title: 'Add two IQ motors and two wheels',
        summary: 'Use IQ Smart Motors for the drive base, plus two wheels from the part library.',
      },
      {
        id: 'iq-ports',
        title: 'Set IQ ports and drive roles',
        summary:
          'Give each IQ motor its own smart port (Ports 1 to 12) and set one to Left drive and the other to Right drive.',
      },
      {
        id: 'iq-code',
        title: 'Ask for IQ code in AI',
        summary:
          'Open AI, choose Code Mode, and ask for a simple move. VEX Lab writes VEXcode IQ (2nd gen) Python for this robot. Press Save on the code.',
      },
      {
        id: 'iq-dryrun',
        title: 'Dry run the IQ program',
        summary: 'A dry run shows each step on the grid and uses the IQ motor speed and gear settings.',
      },
    ],
    next: 'sensor',
  },
  {
    id: 'match',
    title: 'Match program',
    goal: 'Set up a V5 robot and a match program with auto and driver control.',
    steps: [
      {
        id: 'match-robot',
        title: 'Build a V5 match robot',
        summary:
          'Match programs use the V5 Competition template. Start from the V5 test drive template, or add a V5 Brain, two V5 Smart Motors, and two wheels.',
      },
      {
        id: 'match-ports',
        title: 'Set Brain ports and drive roles',
        summary:
          'Each drive motor needs its own Brain port and a Left or Right drive role. The V5 test drive template already sets Ports 1 and 2.',
      },
      {
        id: 'match-code',
        title: 'Save a match program',
        summary:
          'Open AI and turn on Match program. Ask for a simple routine, such as “Drive forward 2 tiles, then stop.” A match program has autonomous() and driver_control(). Press Save on the code.',
      },
      {
        id: 'match-dryrun',
        title: 'Dry run the match program',
        summary: 'The dry run plays the autonomous steps, then shows where the driver-control loop starts.',
      },
    ],
    next: 'sensor',
  },
];

const MISSION_IDS: readonly MissionId[] = ['first', 'sensor', 'iq', 'match'];

/** True when the text is a known guided mission id. */
export function isMissionId(value: unknown): value is MissionId {
  return typeof value === 'string' && (MISSION_IDS as readonly string[]).includes(value);
}

/** Mission details for an id. Unknown ids fall back to the first-robot mission. */
export function getGuideMission(id: MissionId): GuideMission {
  return GUIDE_MISSIONS.find((mission) => mission.id === id) ?? GUIDE_MISSIONS[0];
}

/** Sensors that can stop the robot in code. */
export const GUIDE_STOP_SENSOR_IDS: readonly string[] = [
  'bumper',
  'iq-bumper',
  'v5-distance',
  'iq-distance',
  'v5-optical',
  'iq-optical',
];

export interface GuideStopSensor {
  partId: string;
  label: string;
}

/** Sensor buttons for the sensor-stop mission, chosen for the kit. */
export function guideStopSensors(kit: 'v5' | 'iq'): GuideStopSensor[] {
  return kit === 'iq'
    ? [
        { partId: 'iq-distance', label: 'IQ Distance Sensor' },
        { partId: 'iq-optical', label: 'IQ Optical Sensor' },
        { partId: 'iq-bumper', label: 'IQ Bumper Switch' },
      ]
    : [
        { partId: 'v5-distance', label: 'V5 Distance Sensor' },
        { partId: 'v5-optical', label: 'V5 Optical Sensor' },
        { partId: 'bumper', label: 'Bumper Switch' },
      ];
}

/** True when a saved program has a drive-until step, such as driving until a sensor triggers. */
export function programHasSensorStop(code: string): boolean {
  return parseProgramPlan(code).some((step) => step.kind === 'until' && step.direction !== null);
}

/** True when a program has both an autonomous move and a driver-control loop. */
export function programHasMatchShape(code: string): boolean {
  const steps = parseProgramPlan(code);
  const hasAuto = steps.some((step) => step.kind !== 'driver' && step.kind !== 'wait');
  const hasDriver = steps.some((step) => step.kind === 'driver');
  return hasAuto && hasDriver;
}

/** Counts used by the mission steps and the guide panel. */
export interface GuideFacts {
  kit: 'v5' | 'iq';
  platform: Platform;
  hasBrain: boolean;
  hasV5Brain: boolean;
  hasIqBrain: boolean;
  motors: number;
  iqMotors: number;
  v5Motors: number;
  wheels: number;
  /** Sensors on the grid that can stop the robot in code. */
  stopSensors: number;
  /** Stop sensors that are ready to use: a valid smart port, or the V5 Bumper Switch on 3-wire port A. */
  sensorPorts: number;
  programs: number;
  iqPrograms: number;
  sensorPrograms: number;
  matchPrograms: number;
}

function entriesOf(robot: Robot): { placed: PlacedPart; part: Part }[] {
  const out: { placed: PlacedPart; part: Part }[] = [];
  for (const placed of robot.parts) {
    const part = getPart(placed.partId);
    if (part) out.push({ placed, part });
  }
  return out;
}

/** True when a stop sensor is ready for code: a valid smart port, or a 3-wire Bumper Switch (port A by default). */
function stopSensorConnected(placed: PlacedPart, part: Part): boolean {
  if (!part.port) return true;
  const n = portNumber(placed.port);
  return n > 0 && n <= maxPorts(part);
}

/** Read the part and program counts the guided missions use. */
export function guideFacts(robot: Robot): GuideFacts {
  const entries = entriesOf(robot);
  const motors = entries.filter((entry) => entry.part.category === 'motor');
  const stop = entries.filter((entry) => GUIDE_STOP_SENSOR_IDS.includes(entry.placed.partId));
  const programs = robot.programs ?? [];
  return {
    kit: guideKit(robot),
    platform: robotPlatform(robot),
    hasBrain: entries.some((entry) => entry.part.category === 'control'),
    hasV5Brain: entries.some((entry) => entry.placed.partId === 'v5-brain'),
    hasIqBrain: entries.some((entry) => entry.placed.partId === 'iq-brain'),
    motors: motors.length,
    iqMotors: motors.filter((entry) => entry.placed.partId === 'iq-motor').length,
    v5Motors: motors.filter((entry) => partPlatform(entry.part) === 'v5').length,
    wheels: entries.filter((entry) => GUIDE_WHEEL_IDS.includes(entry.placed.partId)).length,
    stopSensors: stop.length,
    sensorPorts: stop.filter((entry) => stopSensorConnected(entry.placed, entry.part)).length,
    programs: programs.length,
    iqPrograms: programs.filter((program) => program.platform === 'iq').length,
    sensorPrograms: programs.filter((program) => programHasSensorStop(program.code)).length,
    matchPrograms: programs.filter((program) => programHasMatchShape(program.code)).length,
  };
}

interface DrivePair {
  left: MotorAssignment | undefined;
  right: MotorAssignment | undefined;
  ready: boolean;
}

/** Explicit Left and Right drive roles on two different motors with different valid ports. */
function explicitDrivePair(robot: Robot, keep: (assignment: MotorAssignment) => boolean = () => true): DrivePair {
  const assignments = resolveMotorRoles(robot).filter(keep);
  const left = assignments.find((assignment) => assignment.role === 'left' && !assignment.auto);
  const right = assignments.find((assignment) => assignment.role === 'right' && !assignment.auto);
  if (!left || !right || left.placed.id === right.placed.id) return { left, right, ready: false };
  const leftPort = portNumber(left.placed.port);
  const rightPort = portNumber(right.placed.port);
  const portsOk =
    leftPort > 0 &&
    rightPort > 0 &&
    leftPort !== rightPort &&
    leftPort <= maxPorts(left.part) &&
    rightPort <= maxPorts(right.part);
  return { left, right, ready: portsOk };
}

export interface MissionProgress extends GuideProgress {
  mission: MissionId;
}

/** Check how far a robot is through one guided mission. */
export function missionProgress(missionId: MissionId, robot: Robot, opts: GuideOptions = {}): MissionProgress {
  const id = isMissionId(missionId) ? missionId : GUIDE_DEFAULT_MISSION;
  const mission = getGuideMission(id);
  let done: boolean[];
  if (id === 'first') {
    done = guideProgress(robot, opts).done;
  } else {
    const facts = guideFacts(robot);
    const dryRun = Boolean(opts.dryRunDone);
    if (id === 'sensor') {
      const drive = explicitDrivePair(robot);
      done = [
        facts.stopSensors > 0,
        facts.hasBrain && facts.motors >= 2 && facts.wheels >= 2,
        drive.ready && facts.sensorPorts > 0,
        facts.sensorPrograms > 0,
        dryRun,
      ];
    } else if (id === 'iq') {
      const iqDrive = explicitDrivePair(robot, (assignment) => assignment.placed.partId === 'iq-motor');
      done = [
        facts.hasIqBrain,
        facts.iqMotors >= 2 && facts.wheels >= 2,
        iqDrive.ready,
        facts.iqPrograms > 0 || Boolean(opts.hasChat),
        dryRun,
      ];
    } else {
      const v5Drive = explicitDrivePair(robot, (assignment) => partPlatform(assignment.part) === 'v5');
      const isV5 = facts.platform === 'v5';
      done = [
        isV5 && facts.hasV5Brain && facts.v5Motors >= 2 && facts.wheels >= 2,
        isV5 && v5Drive.ready,
        facts.matchPrograms > 0,
        dryRun,
      ];
    }
  }
  // Always return one done flag per step, even if a definition and a check drift apart.
  const total = mission.steps.length;
  const full = Array.from({ length: total }, (_, index) => Boolean(done[index]));
  const completed = full.filter(Boolean).length;
  const incomplete = full.findIndex((value) => !value);
  const current = incomplete === -1 ? total : incomplete;
  return {
    mission: id,
    done: full,
    completed,
    total,
    current,
    next: incomplete === -1 ? null : incomplete,
    allDone: completed === total,
  };
}

/** Storage key for the last guided mission the user picked. */
export const GUIDE_MISSION_KEY = 'vexlab.guide.mission.v1';

/** Read the last picked mission. Unknown or blocked storage falls back to the first mission. */
export function loadGuideMission(storage?: GuideStorage | null): MissionId {
  const store = resolveStorage(storage);
  if (!store) return GUIDE_DEFAULT_MISSION;
  try {
    const value = store.getItem(GUIDE_MISSION_KEY);
    return isMissionId(value) ? value : GUIDE_DEFAULT_MISSION;
  } catch {
    return GUIDE_DEFAULT_MISSION;
  }
}

/** Remember the picked mission. Returns false when storage is blocked. */
export function saveGuideMission(missionId: MissionId, storage?: GuideStorage | null): boolean {
  const store = resolveStorage(storage);
  if (!store || !isMissionId(missionId)) return false;
  try {
    store.setItem(GUIDE_MISSION_KEY, missionId);
    return true;
  } catch {
    return false;
  }
}
