import { getPart } from './parts';
import { newId } from './storage';
import type { MotorRole, PlacedPart, Robot, Rotation } from './types';

interface TemplatePart {
  partId: string;
  x: number;
  y: number;
  rotation?: Rotation;
  label?: string;
  port?: string;
  role?: MotorRole;
}

export interface RobotTemplate {
  id: string;
  name: string;
  short: string;
  description: string;
  parts: TemplatePart[];
}

/** Ready-made robots. Each one fits on the 16 x 12 grid without overlaps. */
export const TEMPLATES: RobotTemplate[] = [
  {
    id: 'v5-drive',
    name: 'V5 test drive',
    short: 'V5 drive',
    description: 'V5 Brain, Battery, two drive motors, wheels, and a gyro. Good for learning to drive and turn.',
    parts: [
      { partId: 'v5-brain', x: 6, y: 0, label: 'Brain' },
      { partId: 'v5-battery', x: 10, y: 0, label: 'Battery' },
      { partId: 'wheel', x: 3, y: 4 },
      { partId: 'v5-motor', x: 5, y: 4, port: '1', role: 'left', label: 'Left drive' },
      { partId: 'v5-motor', x: 7, y: 4, port: '2', role: 'right', label: 'Right drive' },
      { partId: 'wheel', x: 9, y: 4 },
      { partId: 'v5-inertial', x: 6, y: 7, port: '3', label: 'Gyro' },
    ],
  },
  {
    id: 'v5-arm',
    name: 'V5 arm and intake',
    short: 'V5 arm + intake',
    description: 'Four motors with roles, a gyro, a distance sensor, and an optical sensor. Good for arm and intake code.',
    parts: [
      { partId: 'v5-brain', x: 1, y: 0, label: 'Brain' },
      { partId: 'v5-battery', x: 6, y: 0, label: 'Battery' },
      { partId: 'v5-inertial', x: 10, y: 0, port: '5', label: 'Gyro' },
      { partId: 'v5-distance', x: 11, y: 0, port: '6', label: 'Distance' },
      { partId: 'v5-motor', x: 1, y: 4, port: '1', role: 'left', label: 'Left drive' },
      { partId: 'v5-motor', x: 3, y: 4, port: '2', role: 'right', label: 'Right drive' },
      { partId: 'v5-motor', x: 5, y: 4, port: '3', role: 'arm', label: 'Arm lift' },
      { partId: 'v5-motor', x: 7, y: 4, port: '4', role: 'intake', label: 'Intake roller' },
      { partId: 'wheel', x: 1, y: 6 },
      { partId: 'wheel', x: 3, y: 6 },
      { partId: 'v5-optical', x: 10, y: 4, port: '7', label: 'Optical' },
      { partId: 'beam-8', x: 6, y: 7 },
    ],
  },
  {
    id: 'iq-drive',
    name: 'IQ test drive',
    short: 'IQ drive',
    description: 'IQ (2nd gen) Brain with a built-in battery, two drive motors, wheels, and a gyro. Good for learning to drive and turn.',
    parts: [
      { partId: 'iq-brain', x: 6, y: 0, label: 'Brain' },
      { partId: 'wheel', x: 3, y: 4 },
      { partId: 'iq-motor', x: 5, y: 4, port: '1', role: 'left', label: 'Left drive' },
      { partId: 'iq-motor', x: 7, y: 4, port: '2', role: 'right', label: 'Right drive' },
      { partId: 'wheel', x: 9, y: 4 },
      { partId: 'iq-gyro', x: 6, y: 7, port: '3', label: 'Gyro' },
    ],
  },
  {
    id: 'iq-arm',
    name: 'IQ arm robot',
    short: 'IQ robot',
    description: 'IQ (2nd gen) Brain with built-in battery, two drive motors, an arm motor, a gyro, a distance sensor, and a Touch LED.',
    parts: [
      { partId: 'iq-brain', x: 1, y: 0, label: 'Brain' },
      { partId: 'iq-gyro', x: 6, y: 0, port: '3', label: 'Gyro' },
      { partId: 'iq-distance', x: 7, y: 0, port: '4', label: 'Distance' },
      { partId: 'iq-touch', x: 8, y: 0, port: '5', label: 'Touch LED' },
      { partId: 'iq-motor', x: 1, y: 4, port: '1', role: 'left', label: 'Left drive' },
      { partId: 'iq-motor', x: 3, y: 4, port: '2', role: 'right', label: 'Right drive' },
      { partId: 'iq-motor', x: 8, y: 4, port: '6', role: 'arm', label: 'Arm motor' },
      { partId: 'wheel', x: 1, y: 6 },
      { partId: 'wheel', x: 3, y: 6 },
      { partId: 'beam-4', x: 6, y: 4 },
      { partId: 'omni-wheel', x: 6, y: 6 },
    ],
  },
  {
    id: 'iq-sensors',
    name: 'IQ sensor lab',
    short: 'IQ sensor lab',
    description: 'An IQ (2nd gen) robot with a gyro, distance sensor, optical sensor, Touch LED, Bumper Switch, and controller. Good for sensor code and the robot check.',
    parts: [
      { partId: 'iq-brain', x: 1, y: 0, label: 'Brain' },
      { partId: 'iq-gyro', x: 6, y: 0, port: '3', label: 'Gyro' },
      { partId: 'iq-distance', x: 7, y: 0, port: '4', label: 'Distance' },
      { partId: 'iq-optical', x: 8, y: 0, port: '5', label: 'Optical' },
      { partId: 'iq-touch', x: 9, y: 0, port: '6', label: 'Touch LED' },
      { partId: 'iq-bumper', x: 10, y: 0, port: '7', label: 'Bumper' },
      { partId: 'iq-controller', x: 12, y: 0, label: 'Controller' },
      { partId: 'iq-motor', x: 1, y: 4, port: '1', role: 'left', label: 'Left drive' },
      { partId: 'iq-motor', x: 3, y: 4, port: '2', role: 'right', label: 'Right drive' },
      { partId: 'iq-motor', x: 6, y: 4, port: '8', role: 'arm', label: 'Arm motor' },
      { partId: 'chain', x: 10, y: 4 },
      { partId: 'gear', x: 12, y: 4 },
      { partId: 'sprocket', x: 13, y: 4 },
      { partId: 'wheel', x: 1, y: 6 },
      { partId: 'wheel', x: 3, y: 6 },
      { partId: 'beam-16', x: 4, y: 9 },
    ],
  },
  {
    id: 'v5-sensors',
    name: 'V5 sensor lab',
    short: 'V5 sensor lab',
    description: 'A V5 robot with many sensors, so you can test Sensor code, the robot check, and photo scan.',
    parts: [
      { partId: 'v5-brain', x: 1, y: 0, label: 'Brain' },
      { partId: 'v5-battery', x: 6, y: 0, label: 'Battery' },
      { partId: 'v5-inertial', x: 10, y: 0, port: '3' },
      { partId: 'v5-distance', x: 11, y: 0, port: '4' },
      { partId: 'v5-optical', x: 12, y: 0, port: '5' },
      { partId: 'v5-gps', x: 13, y: 0, port: '6' },
      { partId: 'v5-rotation', x: 10, y: 1, port: '7' },
      { partId: 'v5-vision', x: 11, y: 1, port: '8' },
      { partId: 'sprocket', x: 12, y: 1 },
      { partId: 'gear', x: 13, y: 1 },
      { partId: 'v5-motor', x: 1, y: 4, port: '1', role: 'left', label: 'Left drive' },
      { partId: 'v5-motor', x: 3, y: 4, port: '2', role: 'right', label: 'Right drive' },
      { partId: 'v5-motor-55w', x: 6, y: 4, port: '9', role: 'arm', label: 'Small arm' },
      { partId: 'bumper', x: 10, y: 3, label: 'Bumper' },
      { partId: 'wheel', x: 1, y: 6 },
      { partId: 'mecanum-wheel', x: 3, y: 6 },
      { partId: 'beam-16', x: 4, y: 9 },
    ],
  },
];

export function getTemplate(id: string): RobotTemplate | undefined {
  return TEMPLATES.find((t) => t.id === id);
}

/** Build a new robot from a template. Unknown parts are skipped. */
export function buildRobotFromTemplate(template: RobotTemplate, name: string): Robot {
  const now = Date.now();
  const parts: PlacedPart[] = [];
  for (const tp of template.parts) {
    const part = getPart(tp.partId);
    if (!part) continue;
    parts.push({
      id: newId(),
      partId: tp.partId,
      x: tp.x,
      y: tp.y,
      rotation: tp.rotation ?? 0,
      label: tp.label ?? part.name,
      port: tp.port ?? '',
      ...(tp.role ? { role: tp.role } : {}),
    });
  }
  return { id: newId(), name, parts, createdAt: now, updatedAt: now, programs: [] };
}
