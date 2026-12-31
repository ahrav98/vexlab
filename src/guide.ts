import { checkCode } from './codeCheck';
import { PORT_COUNT, V5_PORT_COUNT, getPart, maxPorts, partPlatform } from './parts';
import { robotPlatform } from './codegen';
import { portNumber, resolveMotorRoles } from './robotCheck';
import { parseProgramPlan } from './simulator';
import { loadPathBook, pathFieldForRobot } from './pathStore';
import type { MotorAssignment } from './robotCheck';
import type { Part, Platform, PlacedPart, Robot, SavedProgram } from './types';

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
  /** Id of the saved program that was dry run in this session for this robot. */
  dryRunProgramId?: string | null;
  /** Id of the saved program fixed in this session for this robot, by a hand edit or by a fix. */
  fixedProgramId?: string | null;
  /** True after a route dry run started in Path planner for this robot in this session. */
  routeDryRun?: boolean;
  /** Saved Path planner route facts. When missing, the saved routes for the robot are read. */
  plan?: GuidePlanFacts;
  /** Precomputed facts, so several mission checks can share one scan of the robot and programs. */
  facts?: GuideFacts;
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
 * Set the first two motors to distinct free Brain ports (Ports 1 and 2 when free) and give them
 * the Left drive and Right drive roles. Ports used by other parts, such as a sensor, are skipped.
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

  // Pick Ports 1 and 2 when they are free, then the next free Brain port. Avoid every part on the robot, not only motors, so a sensor on Port 1 keeps its port.
  const limit = Math.min(maxPorts(left.part), maxPorts(right.part), guidePortLimit(robot));
  const used = new Set<number>();
  for (const placed of robot.parts) {
    if (placed.id === left.placed.id || placed.id === right.placed.id) continue;
    const part = getPart(placed.partId);
    if (!part?.port) continue;
    const n = portNumber(placed.port);
    if (n > 0) used.add(n);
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

export type MissionId = 'first' | 'sensor' | 'distance' | 'iq' | 'match' | 'plan' | 'fix';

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
        summary: 'The dry run shows a rough move for the sensor loop and stops the marker at the sensor step. Check that the step list has your sensor stop.',
      },
    ],
    next: 'distance',
  },
  {
    id: 'distance',
    title: 'Distance stop',
    goal: 'Drive until the Distance Sensor sees an object, then stop.',
    steps: [
      {
        id: 'distance-add',
        title: 'Add a Distance Sensor',
        summary:
          'The Distance Sensor measures how far away an object is. The robot drives until an object comes closer than your stop distance.',
      },
      {
        id: 'distance-drive',
        title: 'Add a Brain, two motors, and two wheels',
        summary: 'The robot needs a Brain, two drive motors, and two wheels before it can drive toward an object.',
      },
      {
        id: 'distance-ports',
        title: 'Set drive ports, roles, and the Distance Sensor port',
        summary:
          'Give each drive motor its own Brain port and a Left or Right drive role. Give the Distance Sensor a free Brain port with no other part on it. V5 has ports 1 to 21; IQ has ports 1 to 12.',
      },
      {
        id: 'distance-code',
        title: 'Save a program that stops at a set distance',
        summary:
          'Open AI, choose Code Mode, and ask: “Drive forward until the distance sensor sees an object closer than 100 mm, then stop.” Change 100 mm to your own stop distance. Then press Save on the code.',
      },
      {
        id: 'distance-dryrun',
        title: 'Dry run the program and watch it stop',
        summary:
          'The dry run makes a rough move for the distance loop and stops the marker at the sensor step. Check that the step list shows the distance stop.',
      },
    ],
    next: 'plan',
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
    next: 'plan',
  },
  {
    id: 'plan',
    title: 'Path planner',
    goal: 'Draw a driving route, save it, and get the route code.',
    steps: [
      {
        id: 'plan-robot',
        title: 'Build a drive robot',
        summary: 'Route code drives two motors and two wheels. Add a Brain, two motors, and two wheels first.',
      },
      {
        id: 'plan-ports',
        title: 'Set Brain ports and drive roles',
        summary: 'The route code needs a Left drive motor and a Right drive motor, each on its own Brain port.',
      },
      {
        id: 'plan-route',
        title: 'Draw and save a route in Path planner',
        summary: 'Open Path planner, press + Add waypoint or tap the field, move the points, then press Save route.',
      },
      {
        id: 'plan-code',
        title: 'Save the route code to Programs',
        summary: 'In Path planner, scroll to VEXcode Python and press Save. The route code is saved to Programs for this robot.',
      },
      {
        id: 'plan-dryrun',
        title: 'Dry run the route',
        summary: 'Press Dry run route in Path planner, or open the saved program in Programs and press Dry run on grid.',
      },
    ],
    next: 'fix',
  },
  {
    id: 'fix',
    title: 'Fix a program',
    goal: 'Find code check problems in a program, fix them, and dry run the fixed code.',
    steps: [
      {
        id: 'fix-robot',
        title: 'Add a Brain and two motors',
        summary: 'The code check compares a program with the parts on this robot. Add a Brain and two motors first.',
      },
      {
        id: 'fix-ports',
        title: 'Set Brain ports and drive roles',
        summary:
          'Give each drive motor its own Brain port and a Left or Right drive role. The broken example uses these ports, and Quick fix repairs code to match them.',
      },
      {
        id: 'fix-code',
        title: 'Find and fix a program with code problems',
        summary:
          'Open Programs. Pick a program with problems, or press Add broken example. Read the Code check list, press Quick fix (no AI needed) or Fix with AI and press Use this fix, or press Edit code and fix it by hand. Code check should say no problems found.',
      },
      {
        id: 'fix-dryrun',
        title: 'Dry run the fixed program',
        summary: 'Open Programs, pick the fixed program, and press Dry run on grid. The marker shows each move the repaired code makes.',
      },
    ],
  },
];

const MISSION_IDS: readonly MissionId[] = ['first', 'sensor', 'distance', 'iq', 'match', 'plan', 'fix'];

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

/** Distance Sensors used by the Distance stop mission. */
export const GUIDE_DISTANCE_SENSOR_IDS: readonly string[] = ['v5-distance', 'iq-distance'];

/** Request text saved with route code from Path planner. */
export const PATH_PROGRAM_REQUEST_PREFIX = 'Path planner route';

/** Note saved with the broken example program for the Fix a program mission. */
export const GUIDE_EXAMPLE_REQUEST = 'Guide example: Fix a program';

/** Distance Sensor buttons for the Distance stop mission, chosen for the kit. */
export function guideDistanceSensors(kit: 'v5' | 'iq'): GuideStopSensor[] {
  const v5 = { partId: 'v5-distance', label: 'V5 Distance Sensor' };
  const iq = { partId: 'iq-distance', label: 'IQ Distance Sensor' };
  return kit === 'iq' ? [iq, v5] : [v5, iq];
}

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

/** True when a saved program drives until a Distance Sensor condition stops it. */
export function programHasDistanceStop(code: string): boolean {
  return parseProgramPlan(code).some(
    (step) =>
      step.kind === 'until' &&
      step.direction !== null &&
      /(closer than|farther than|distance sensor|path is clear)/i.test(step.label),
  );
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
  /** Distance Sensors on the grid. */
  distanceSensors: number;
  /** Distance Sensors on a valid Brain port that no other part uses. */
  distancePorts: number;
  programs: number;
  iqPrograms: number;
  sensorPrograms: number;
  distancePrograms: number;
  matchPrograms: number;
  /** Saved programs made from a Path planner route. */
  pathPrograms: number;
  /** Saved programs with code check problems for this robot. */
  brokenPrograms: number;
  /** Saved programs with a fix record that now pass the code check. */
  fixedPrograms: number;
}

function entriesOf(robot: Robot): { placed: PlacedPart; part: Part }[] {
  const out: { placed: PlacedPart; part: Part }[] = [];
  for (const placed of robot.parts) {
    const part = getPart(placed.partId);
    if (part) out.push({ placed, part });
  }
  return out;
}

/** True when another part on the robot uses the same Brain port number. */
function portTakenByOther(robot: Robot, placed: PlacedPart, port: number): boolean {
  return robot.parts.some((other) => other.id !== placed.id && portNumber(other.port) === port);
}

/** Smart port count for the robot's Brain: 12 for an IQ Brain and 21 for a V5 Brain. */
function guidePortLimit(robot: Robot): number {
  const hasV5Brain = robot.parts.some((placed) => placed.partId === 'v5-brain');
  const hasIqBrain = robot.parts.some((placed) => placed.partId === 'iq-brain');
  return hasIqBrain && !hasV5Brain ? PORT_COUNT : V5_PORT_COUNT;
}

/** True when a port number fits the part and this robot's Brain, and no other part uses it. */
function validRobotPort(robot: Robot, placed: PlacedPart, part: Part, n: number): boolean {
  return n > 0 && n <= Math.min(maxPorts(part), guidePortLimit(robot)) && !portTakenByOther(robot, placed, n);
}

/** True when a stop sensor is ready for code: a valid smart port not used by another part, or a 3-wire Bumper Switch (port A by default). */
function stopSensorConnected(robot: Robot, placed: PlacedPart, part: Part): boolean {
  if (!part.port) return true;
  return validRobotPort(robot, placed, part, portNumber(placed.port));
}

/** True when a VEXcode Python program has code check problems for this robot. */
export function programHasCodeProblems(robot: Robot, code: string): boolean {
  const check = checkCode(robot, code);
  return check.applicable && check.warnings.length > 0;
}

/**
 * True when a saved program passes the code check and was fixed: it has an undo fix for its
 * current code, or its id is the program fixed by hand in this session.
 */
export function programIsFixed(robot: Robot, program: SavedProgram, fixedProgramId?: string | null): boolean {
  const check = checkCode(robot, program.code);
  if (!check.applicable || check.warnings.length > 0) return false;
  if (program.undoFix && program.undoFix.fixed === program.code) return true;
  return Boolean(fixedProgramId && fixedProgramId === program.id);
}

/** Saved Path planner route facts for one robot. */
export interface GuidePlanFacts {
  /** Number of saved routes for the robot. */
  routes: number;
  /** Most waypoints on any saved route. The starter route has 1 waypoint. */
  waypoints: number;
  /** True when a saved route has at least 2 waypoints or at least 1 field mark. */
  hasRoute: boolean;
}

/** Read the saved Path planner routes for a robot. */
export function guidePlanFacts(robot: Robot): GuidePlanFacts {
  let routes = 0;
  let waypoints = 0;
  let hasRoute = false;
  try {
    const book = loadPathBook(robot.id, pathFieldForRobot(robot));
    for (const route of book.routes) {
      routes += 1;
      waypoints = Math.max(waypoints, route.plan.waypoints.length);
      if (route.plan.waypoints.length >= 2 || route.plan.marks.length > 0) hasRoute = true;
    }
  } catch {
    return { routes: 0, waypoints: 0, hasRoute: false };
  }
  return { routes, waypoints, hasRoute };
}

/** Read the part and program counts the guided missions use. */
export function guideFacts(robot: Robot, fixedProgramId?: string | null): GuideFacts {
  const entries = entriesOf(robot);
  const motors = entries.filter((entry) => entry.part.category === 'motor');
  const stop = entries.filter((entry) => GUIDE_STOP_SENSOR_IDS.includes(entry.placed.partId));
  const distance = entries.filter((entry) => GUIDE_DISTANCE_SENSOR_IDS.includes(entry.placed.partId));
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
    sensorPorts: stop.filter((entry) => stopSensorConnected(robot, entry.placed, entry.part)).length,
    distanceSensors: distance.length,
    distancePorts: distance.filter((entry) => stopSensorConnected(robot, entry.placed, entry.part)).length,
    programs: programs.length,
    iqPrograms: programs.filter((program) => program.platform === 'iq').length,
    sensorPrograms: programs.filter((program) => programHasSensorStop(program.code)).length,
    distancePrograms: programs.filter((program) => programHasDistanceStop(program.code)).length,
    matchPrograms: programs.filter((program) => programHasMatchShape(program.code)).length,
    pathPrograms: programs.filter((program) => program.request.startsWith(PATH_PROGRAM_REQUEST_PREFIX)).length,
    brokenPrograms: programs.filter((program) => programHasCodeProblems(robot, program.code)).length,
    fixedPrograms: programs.filter((program) => programIsFixed(robot, program, fixedProgramId)).length,
  };
}

/**
 * The saved program a mission's dry run step should try first: the fixed program, the sensor
 * program, or the route program. Missions that accept any dry run prefer a program that fits
 * the robot. Returns null when no saved program fits the mission.
 */
export function guideDryRunProgram(
  robot: Robot,
  missionId: MissionId,
  opts: { fixedProgramId?: string | null } = {},
): SavedProgram | null {
  const programs = robot.programs ?? [];
  if (programs.length === 0) return null;
  const id = isMissionId(missionId) ? missionId : GUIDE_DEFAULT_MISSION;
  if (id === 'fix') return programs.find((program) => programIsFixed(robot, program, opts.fixedProgramId)) ?? null;
  if (id === 'distance') return programs.find((program) => programHasDistanceStop(program.code)) ?? null;
  if (id === 'sensor') return programs.find((program) => programHasSensorStop(program.code)) ?? null;
  if (id === 'plan') return programs.find((program) => program.request.startsWith(PATH_PROGRAM_REQUEST_PREFIX)) ?? null;
  if (id === 'iq') return programs.find((program) => program.platform === 'iq') ?? programs[0];
  if (id === 'match') return programs.find((program) => programHasMatchShape(program.code)) ?? programs[0];
  return programs[0];
}

/**
 * A short program with clear mistakes for the Fix a program mission, built for the robot's
 * Left and Right drive motor ports. Quick fix can repair it completely.
 */
export function brokenExampleProgram(robot: Robot): string | null {
  const drive = explicitDrivePair(robot);
  if (!drive.ready || !drive.left || !drive.right) return null;
  const leftPort = portNumber(drive.left.placed.port);
  const rightPort = portNumber(drive.right.placed.port);
  if (leftPort <= 0 || rightPort <= 0) return null;
  return [
    `left_motor = Gyro(Ports.PORT${leftPort})`,
    `right_motor = Motor(Ports.PORT${rightPort})`,
    'left_motor.spin_for(FORWARD, 360, DEGREES, 50, PERCENT)',
    'right_motor.spin_for(FORWARD, 360, DEGREES, 50, PERCENT)',
  ].join('\n');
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
    leftPort !== rightPort &&
    validRobotPort(robot, left.placed, left.part, leftPort) &&
    validRobotPort(robot, right.placed, right.part, rightPort);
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
    const facts = opts.facts ?? guideFacts(robot, opts.fixedProgramId);
    const dryRun = Boolean(opts.dryRunDone);
    const programs = robot.programs ?? [];
    // Only the program that was actually dry run counts for missions that need a certain program.
    const dryRunProgram = opts.dryRunProgramId ? programs.find((program) => program.id === opts.dryRunProgramId) : undefined;
    const dryRanSensorStop = Boolean(dryRunProgram && programHasSensorStop(dryRunProgram.code));
    const dryRanDistanceStop = Boolean(dryRunProgram && programHasDistanceStop(dryRunProgram.code));
    const dryRanFixed = Boolean(dryRunProgram && programIsFixed(robot, dryRunProgram, opts.fixedProgramId));
    const dryRanRoute = Boolean(opts.routeDryRun) || Boolean(dryRunProgram && dryRunProgram.request.startsWith(PATH_PROGRAM_REQUEST_PREFIX));
    if (id === 'sensor') {
      const drive = explicitDrivePair(robot);
      done = [
        facts.stopSensors > 0,
        facts.hasBrain && facts.motors >= 2 && facts.wheels >= 2,
        drive.ready && facts.sensorPorts > 0,
        facts.sensorPrograms > 0,
        dryRanSensorStop,
      ];
    } else if (id === 'distance') {
      const drive = explicitDrivePair(robot);
      done = [
        facts.distanceSensors > 0,
        facts.hasBrain && facts.motors >= 2 && facts.wheels >= 2,
        drive.ready && facts.distancePorts > 0,
        facts.distancePrograms > 0,
        dryRanDistanceStop,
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
    } else if (id === 'match') {
      const v5Drive = explicitDrivePair(robot, (assignment) => partPlatform(assignment.part) === 'v5');
      const isV5 = facts.platform === 'v5';
      done = [
        isV5 && facts.hasV5Brain && facts.v5Motors >= 2 && facts.wheels >= 2,
        isV5 && v5Drive.ready,
        facts.matchPrograms > 0,
        dryRun,
      ];
    } else if (id === 'plan') {
      const plan = opts.plan ?? guidePlanFacts(robot);
      const drive = explicitDrivePair(robot);
      done = [
        facts.hasBrain && facts.motors >= 2 && facts.wheels >= 2,
        drive.ready,
        plan.hasRoute,
        facts.pathPrograms > 0,
        dryRanRoute,
      ];
    } else {
      const drive = explicitDrivePair(robot);
      done = [facts.hasBrain && facts.motors >= 2, drive.ready, facts.fixedPrograms > 0, dryRanFixed];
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
