import { bumperWirePort, getPart, partPlatform } from './parts';
import type { MotorRole, Part, PlacedPart, Robot, ThreeWirePort } from './types';

export const MOTOR_ROLES: MotorRole[] = ['left', 'right', 'arm', 'intake', 'unused'];

const ROLE_LABELS: Record<MotorRole, string> = {
  left: 'Left drive',
  right: 'Right drive',
  arm: 'Arm / lift',
  intake: 'Intake / roller',
  unused: 'Unused',
};

export function motorRoleLabel(role: MotorRole): string {
  return ROLE_LABELS[role];
}

/** Port as a number from 1 to 21, or 0 when the port text is not a number. */
export function portNumber(port: string): number {
  const n = parseInt(port, 10);
  return Number.isFinite(n) && n >= 1 && n <= 21 ? n : 0;
}

export interface MotorAssignment {
  placed: PlacedPart;
  part: Part;
  /** The role used by the code generator. */
  role: MotorRole;
  /** True when the role was filled in from port order, not picked by the user. */
  auto: boolean;
}

/**
 * Work out the job of every motor. Roles picked by the user win. The other motors
 * fill the free slots (left, right, arm, intake) in port order, like the old generator did.
 */
export function resolveMotorRoles(robot: Robot): MotorAssignment[] {
  const motors = robot.parts
    .map((placed, index) => ({ placed, part: getPart(placed.partId), index }))
    .filter((x): x is { placed: PlacedPart; part: Part; index: number } => Boolean(x.part) && x.part!.category === 'motor')
    .sort((a, b) => {
      const pa = portNumber(a.placed.port) || 99;
      const pb = portNumber(b.placed.port) || 99;
      return pa - pb || a.index - b.index;
    });

  const explicit = new Map<string, MotorRole>();
  const slots: MotorRole[] = ['left', 'right', 'arm', 'intake'];
  const filled = new Set<MotorRole>();
  const out: MotorAssignment[] = [];

  for (const m of motors) {
    const raw = m.placed.role;
    if (raw && MOTOR_ROLES.includes(raw)) {
      explicit.set(m.placed.id, raw);
      if (raw !== 'unused' && !filled.has(raw)) filled.add(raw);
    }
  }

  for (const m of motors) {
    const picked = explicit.get(m.placed.id);
    if (picked) {
      out.push({ placed: m.placed, part: m.part, role: picked, auto: false });
      continue;
    }
    const free = slots.find((s) => !filled.has(s));
    if (free) {
      filled.add(free);
      out.push({ placed: m.placed, part: m.part, role: free, auto: true });
    } else {
      out.push({ placed: m.placed, part: m.part, role: 'unused', auto: true });
    }
  }
  return out;
}

/** The first motor with the given role, or undefined. */
export function roleMotor(assignments: MotorAssignment[], role: MotorRole): MotorAssignment | undefined {
  return assignments.find((a) => a.role === role);
}

export type CheckLevel = 'error' | 'warn';

export interface RobotCheckItem {
  id: string;
  level: CheckLevel;
  title: string;
  detail: string;
  /** Part to select when the user presses the item. */
  partId?: string;
}

/**
 * Look for common build problems: missing Brain or Battery, port conflicts, bad motor roles,
 * mixed kits, and IQ limits of the built-in generator.
 */
export function checkRobot(robot: Robot): RobotCheckItem[] {
  const items: RobotCheckItem[] = [];
  const entries = robot.parts
    .map((placed) => ({ placed, part: getPart(placed.partId) }))
    .filter((x): x is { placed: PlacedPart; part: Part } => Boolean(x.part));
  if (entries.length === 0) return items;

  // Shared parts (wheels, beams, bumper) fit both kits, so only kit-specific parts count here.
  const hasV5 = entries.some((e) => partPlatform(e.part) === 'v5');
  const hasIq = entries.some((e) => partPlatform(e.part) === 'iq');

  // Brains.
  const brains = entries.filter((e) => e.part.category === 'control');
  if (brains.length > 1) {
    items.push({
      id: 'brain-many',
      level: 'error',
      title: 'More than one Robot Brain',
      detail: 'A robot uses one Brain. Remove the extra Brain or keep it for a second robot.',
      partId: brains[1].placed.id,
    });
  }
  const v5Brains = brains.filter((e) => e.part.id === 'v5-brain');
  const iqBrains = brains.filter((e) => e.part.id === 'iq-brain');
  if (brains.length === 0) {
    items.push({
      id: 'brain-none',
      level: 'warn',
      title: 'No Robot Brain',
      detail: hasV5 && !hasIq ? 'Add a V5 Robot Brain.' : hasIq && !hasV5 ? 'Add an IQ Robot Brain.' : 'Add a Robot Brain to control the robot.',
    });
  } else if (hasV5 && v5Brains.length === 0) {
    items.push({
      id: 'brain-v5',
      level: 'warn',
      title: 'No V5 Robot Brain',
      detail: 'This robot has V5 parts. Add a V5 Robot Brain.',
      partId: iqBrains[0]?.placed.id,
    });
  } else if (hasIq && iqBrains.length === 0) {
    items.push({
      id: 'brain-iq',
      level: 'warn',
      title: 'No IQ Robot Brain',
      detail: 'This robot has IQ parts. Add an IQ Robot Brain.',
      partId: v5Brains[0]?.placed.id,
    });
  }

  if (hasV5 && hasIq) {
    items.push({
      id: 'mixed-kits',
      level: 'warn',
      title: 'V5 and IQ parts are mixed',
      detail: 'A robot normally uses one kit. The code targets V5 when V5 parts are on the grid.',
    });
  }

  // V5 power.
  if (hasV5 && !entries.some((e) => e.part.id === 'v5-battery')) {
    items.push({
      id: 'battery-v5',
      level: 'warn',
      title: 'No V5 Robot Battery',
      detail: 'A V5 robot needs the V5 Robot Battery to power the Brain and motors.',
    });
  }

  // Ports.
  const portUse = new Map<number, { placed: PlacedPart; part: Part }[]>();
  for (const e of entries) {
    if (!e.part.port) continue;
    const n = portNumber(e.placed.port);
    if (!n) {
      items.push({
        id: `port-empty-${e.placed.id}`,
        level: 'warn',
        title: `${e.placed.label} has no Brain port`,
        detail: 'Select the part and pick a Brain port. The code uses Port 1 until you set one.',
        partId: e.placed.id,
      });
      continue;
    }
    const list = portUse.get(n) || [];
    list.push(e);
    portUse.set(n, list);
  }
  for (const [n, list] of portUse) {
    if (list.length < 2) continue;
    items.push({
      id: `port-dupe-${n}`,
      level: 'error',
      title: `Port ${n} is used by ${list.length} parts`,
      detail: `${list.map((x) => x.placed.label).join(', ')} share Port ${n}. Each part needs its own port.`,
      partId: list[1].placed.id,
    });
  }

  // Bumper Switch 3-wire ports on V5.
  if (hasV5) {
    const wireUse = new Map<ThreeWirePort, { placed: PlacedPart; part: Part }[]>();
    for (const e of entries) {
      if (e.part.id !== 'bumper') continue;
      const wire = bumperWirePort(e.placed);
      const list = wireUse.get(wire) || [];
      list.push(e);
      wireUse.set(wire, list);
    }
    for (const [wire, list] of wireUse) {
      if (list.length < 2) continue;
      items.push({
        id: `wire-dupe-${wire}`,
        level: 'error',
        title: `3-wire port ${wire.toUpperCase()} is used by ${list.length} Bumper Switches`,
        detail: `${list.map((x) => x.placed.label).join(', ')} share 3-wire port ${wire.toUpperCase()}. Each Bumper Switch needs its own 3-wire port.`,
        partId: list[1].placed.id,
      });
    }
  }

  // Motor roles.
  const motors = resolveMotorRoles(robot);
  const explicitLeft = motors.filter((m) => m.role === 'left' && !m.auto).length;
  const explicitRight = motors.filter((m) => m.role === 'right' && !m.auto).length;
  const multiDrive = explicitLeft >= 2 && explicitRight >= 2;
  for (const role of ['left', 'right', 'arm', 'intake'] as MotorRole[]) {
    const explicit = motors.filter((m) => m.role === role && !m.auto);
    if (explicit.length > 1) {
      // Two or more drive motors on each side is a normal multi-motor drivetrain, such as a VEXcode MotorGroup.
      if (multiDrive && (role === 'left' || role === 'right')) continue;
      items.push({
        id: `role-dupe-${role}`,
        level: 'error',
        title: `${explicit.length} motors are set to ${motorRoleLabel(role).toLowerCase()}`,
        detail: 'Only the first one is used. Set the extra motor to another role, or to Auto.',
        partId: explicit[1].placed.id,
      });
    }
  }
  if (motors.length >= 2) {
    const left = roleMotor(motors, 'left');
    const right = roleMotor(motors, 'right');
    if (!left || !right) {
      const missing: string[] = [];
      if (!left) missing.push('left drive');
      if (!right) missing.push('right drive');
      items.push({
        id: 'drive-roles',
        level: 'warn',
        title: 'No full drive pair',
        detail: `The robot has no ${missing.join(' or ')} motor. Set one motor to Left drive and one to Right drive, or set both roles to Auto.`,
        partId: (left || right || motors[0]).placed.id,
      });
    }
  }

  // IQ limits of the built-in generator.
  const v5Bumper = entries.find((e) => e.part.id === 'bumper');
  if (v5Bumper && hasIq && !hasV5) {
    items.push({
      id: 'iq-bumper',
      level: 'warn',
      title: 'V5 Bumper Switch is not in IQ code',
      detail: 'The V5 Bumper Switch uses a 3-wire port. Add the IQ Bumper Switch for VEX IQ code, or use the V5 kit for this part.',
      partId: v5Bumper.placed.id,
    });
  }

  return items.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
}
