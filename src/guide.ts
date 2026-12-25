import { getPart, maxPorts } from './parts';
import { portNumber, resolveMotorRoles } from './robotCheck';
import type { Part, PlacedPart, Robot } from './types';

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
