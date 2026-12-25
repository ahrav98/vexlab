import { getPart } from '../src/parts.ts';
import type { MotorRole, PlacedPart, Robot, Rotation, SavedProgram, ThreeWirePort } from '../src/types.ts';

let seq = 0;

export function mkPart(
  partId: string,
  opts: {
    id?: string;
    x?: number;
    y?: number;
    port?: string;
    label?: string;
    role?: MotorRole;
    rotation?: Rotation;
    wire?: ThreeWirePort;
  } = {},
): PlacedPart {
  seq += 1;
  const part = getPart(partId);
  const placed: PlacedPart = {
    id: opts.id ?? `${partId}-${seq}`,
    partId,
    x: opts.x ?? 0,
    y: opts.y ?? 0,
    rotation: opts.rotation ?? 0,
    label: opts.label ?? part?.name ?? partId,
    port: opts.port ?? '',
  };
  if (opts.role) placed.role = opts.role;
  if (opts.wire) placed.threeWirePort = opts.wire;
  return placed;
}

export function mkRobot(name: string, parts: PlacedPart[], programs: SavedProgram[] = []): Robot {
  const now = 1700000000000;
  return { id: `robot-${name}`, name, parts, createdAt: now, updatedAt: now, programs };
}

/** V5 Brain, Battery, two drive motors (ports 1 and 2), and a gyro (port 3). */
export function v5DriveParts(): PlacedPart[] {
  return [
    mkPart('v5-brain', { id: 'brain', x: 6, y: 0, label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', x: 10, y: 0, label: 'Battery' }),
    mkPart('v5-motor', { id: 'left', x: 5, y: 4, port: '1', label: 'Left motor' }),
    mkPart('v5-motor', { id: 'right', x: 7, y: 4, port: '2', label: 'Right motor' }),
    mkPart('v5-inertial', { id: 'gyro', x: 6, y: 7, port: '3', label: 'Gyro' }),
  ];
}

export function v5Drive(): Robot {
  return mkRobot('V5 Drive', v5DriveParts());
}

/** V5 robot with drive, arm, and intake motors (ports 1-4) plus gyro, distance, and optical sensors. */
export function v5ArmParts(): PlacedPart[] {
  return [
    mkPart('v5-brain', { id: 'brain', x: 1, y: 0, label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', x: 6, y: 0, label: 'Battery' }),
    mkPart('v5-motor', { id: 'left', x: 1, y: 4, port: '1', label: 'Left motor' }),
    mkPart('v5-motor', { id: 'right', x: 3, y: 4, port: '2', label: 'Right motor' }),
    mkPart('v5-motor', { id: 'arm', x: 5, y: 4, port: '3', label: 'Arm motor' }),
    mkPart('v5-motor', { id: 'intake', x: 7, y: 4, port: '4', label: 'Intake motor' }),
    mkPart('v5-inertial', { id: 'gyro', x: 10, y: 0, port: '5', label: 'Gyro' }),
    mkPart('v5-distance', { id: 'distance', x: 11, y: 0, port: '6', label: 'Distance' }),
    mkPart('v5-optical', { id: 'optical', x: 12, y: 0, port: '7', label: 'Optical' }),
  ];
}

export function v5ArmRobot(): Robot {
  return mkRobot('V5 Arm', v5ArmParts());
}

export function v5BumperRobot(wire?: ThreeWirePort): Robot {
  const parts = v5DriveParts();
  parts.push(mkPart('bumper', { id: 'bumper', x: 10, y: 3, port: '8', label: 'Bumper', wire }));
  return mkRobot('V5 Bumper', parts);
}

/** IQ (2nd gen) robot with two IQ motors (ports 1 and 2), gyro (3), distance (4), and optical (5). */
export function iqRobotParts(withWheel = false): PlacedPart[] {
  const parts = [
    mkPart('iq-brain', { id: 'iqbrain', x: 1, y: 0, label: 'IQ Brain' }),
    mkPart('iq-motor', { id: 'iqleft', x: 1, y: 4, port: '1', label: 'Left motor' }),
    mkPart('iq-motor', { id: 'iqright', x: 3, y: 4, port: '2', label: 'Right motor' }),
    mkPart('iq-gyro', { id: 'iqgyro', x: 6, y: 0, port: '3', label: 'Gyro' }),
    mkPart('iq-distance', { id: 'iqdistance', x: 7, y: 0, port: '4', label: 'Distance' }),
    mkPart('iq-optical', { id: 'iqoptical', x: 8, y: 0, port: '5', label: 'Optical' }),
  ];
  if (withWheel) parts.push(mkPart('wheel', { id: 'wheel1', x: 1, y: 6, label: 'Wheel' }));
  return parts;
}

export function iqRobot(withWheel = false): Robot {
  return mkRobot('IQ Robot', iqRobotParts(withWheel));
}

/** One V5 motor and no gyro. */
export function oneMotorRobot(): Robot {
  return mkRobot('One Motor', [
    mkPart('v5-brain', { id: 'brain', x: 6, y: 0, label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', x: 10, y: 0, label: 'Battery' }),
    mkPart('v5-motor', { id: 'motor-a', x: 6, y: 4, port: '1', label: 'Motor A' }),
  ]);
}

export function noMotorRobot(): Robot {
  return mkRobot('No Motor Bot', [
    mkPart('v5-brain', { id: 'brain', x: 6, y: 0, label: 'Brain' }),
    mkPart('v5-battery', { id: 'battery', x: 10, y: 0, label: 'Battery' }),
  ]);
}
