import type { Category, Part, PlacedPart, Robot, Rotation } from './types';

/** The build grid size in cells. */
export const COLS = 16;
export const ROWS = 12;
/** The size of one grid cell in pixels. Keep this in sync with styles.css. */
export const CELL = 34;
/** Number of smart ports on the VEX IQ Brain. */
export const PORT_COUNT = 12;
/** Number of smart ports on the VEX V5 Brain. */
export const V5_PORT_COUNT = 21;

/** Smart ports available for a part: V5 has 21, IQ has 12. */
export function maxPorts(part: Part): number {
  return part.kit.includes('V5') ? V5_PORT_COUNT : PORT_COUNT;
}

export const CATEGORIES: Category[] = ['control', 'motor', 'sensor', 'power', 'motion', 'structure'];

export const CATEGORY_META: Record<Category, { label: string; color: string }> = {
  control: { label: 'Brain', color: '#1E6BFF' },
  motor: { label: 'Motors', color: '#2F7DFF' },
  sensor: { label: 'Sensors', color: '#46C2FF' },
  power: { label: 'Power', color: '#6AA8FF' },
  motion: { label: 'Wheels & gears', color: '#8FD3FF' },
  structure: { label: 'Structure', color: '#5B8DEF' },
};

export const PARTS: Part[] = [
  // Brain
  { id: 'v5-brain', name: 'V5 Robot Brain', short: 'BR', category: 'control', w: 4, h: 3, port: false, kit: 'V5', note: 'The controller for your robot.' },
  { id: 'iq-brain', name: 'IQ Robot Brain', short: 'BR', category: 'control', w: 4, h: 3, port: false, kit: 'IQ 2nd gen', note: 'The controller for your robot. It has a built-in battery.' },

  // Motors
  { id: 'v5-motor', name: 'V5 Smart Motor', short: 'MT', category: 'motor', w: 2, h: 2, port: true, kit: 'V5', note: 'Drives wheels, arms, and lifts. 11W.' },
  { id: 'v5-motor-55w', name: 'V5 Smart Motor (5.5W)', short: 'M5', category: 'motor', w: 2, h: 2, port: true, kit: 'V5', note: 'Smaller motor for light arms and intakes.' },
  { id: 'iq-motor', name: 'IQ Smart Motor', short: 'MT', category: 'motor', w: 2, h: 2, port: true, kit: 'IQ 2nd gen', note: 'Drives wheels, arms, and lifts.' },

  // Sensors
  { id: 'v5-inertial', name: 'V5 Inertial Sensor', short: 'GY', category: 'sensor', w: 1, h: 1, port: true, kit: 'V5', note: 'Gyro. Measures turning.' },
  { id: 'iq-gyro', name: 'IQ Gyro Sensor', short: 'GY', category: 'sensor', w: 1, h: 1, port: true, kit: 'IQ 2nd gen', note: 'Gyro. Measures turning.' },
  { id: 'v5-distance', name: 'V5 Distance Sensor', short: 'DS', category: 'sensor', w: 1, h: 1, port: true, kit: 'V5', note: 'Measures distance to an object.' },
  { id: 'iq-distance', name: 'IQ Distance Sensor', short: 'DS', category: 'sensor', w: 1, h: 1, port: true, kit: 'IQ 2nd gen', note: 'Measures distance to an object.' },
  { id: 'v5-optical', name: 'V5 Optical Sensor', short: 'OP', category: 'sensor', w: 1, h: 1, port: true, kit: 'V5', note: 'Detects color and light.' },
  { id: 'iq-optical', name: 'IQ Optical Sensor', short: 'OP', category: 'sensor', w: 1, h: 1, port: true, kit: 'IQ 2nd gen', note: 'Detects color and light.' },
  { id: 'v5-rotation', name: 'V5 Rotation Sensor', short: 'RO', category: 'sensor', w: 1, h: 1, port: true, kit: 'V5', note: 'Measures how far a shaft turns.' },
  { id: 'v5-gps', name: 'V5 GPS Sensor', short: 'GP', category: 'sensor', w: 1, h: 1, port: true, kit: 'V5', note: 'Finds the robot position and heading on the field.' },
  { id: 'v5-vision', name: 'V5 Vision Sensor', short: 'VS', category: 'sensor', w: 1, h: 1, port: true, kit: 'V5', note: 'Detects colors and simple objects with a camera.' },
  { id: 'iq-touch', name: 'IQ Touch LED', short: 'TL', category: 'sensor', w: 1, h: 1, port: true, kit: 'IQ 2nd gen', note: 'A light and touch button you can program.' },
  { id: 'bumper', name: 'Bumper Switch', short: 'BM', category: 'sensor', w: 2, h: 1, port: false, kit: 'V5 / IQ', note: 'Detects a press or touch. Plugs into a V5 3-wire port.' },

  // Power
  { id: 'v5-battery', name: 'V5 Robot Battery', short: 'BT', category: 'power', w: 3, h: 2, port: false, kit: 'V5', note: 'Power for the brain and motors.' },

  // Motion
  { id: 'wheel', name: 'Wheel', short: 'WH', category: 'motion', w: 2, h: 2, port: false, kit: 'V5 / IQ', note: 'A wheel for the drivetrain.' },
  { id: 'omni-wheel', name: 'Omni Wheel', short: 'OW', category: 'motion', w: 2, h: 2, port: false, kit: 'V5 / IQ', note: 'Wheel with rollers that can slide sideways.' },
  { id: 'mecanum-wheel', name: 'Mecanum Wheel', short: 'MW', category: 'motion', w: 2, h: 2, port: false, kit: 'V5 / IQ', note: 'Wheel with angled rollers for strafing.' },
  { id: 'gear', name: 'Gear', short: 'GR', category: 'motion', w: 1, h: 1, port: false, kit: 'V5 / IQ', note: 'Changes speed and force.' },
  { id: 'sprocket', name: 'Sprocket', short: 'SP', category: 'motion', w: 1, h: 1, port: false, kit: 'V5 / IQ', note: 'Sends power through chain to another sprocket.' },

  // Structure
  { id: 'beam-16', name: 'Beam (16 holes)', short: 'B16', category: 'structure', w: 8, h: 1, port: false, kit: 'V5 / IQ', note: 'Extra-long building beam.' },
  { id: 'beam-8', name: 'Long Beam (8 holes)', short: 'B8', category: 'structure', w: 4, h: 1, port: false, kit: 'V5 / IQ', note: 'Long building beam.' },
  { id: 'beam-4', name: 'Short Beam (4 holes)', short: 'B4', category: 'structure', w: 2, h: 1, port: false, kit: 'V5 / IQ', note: 'Short building beam.' },
];

const PART_MAP: Record<string, Part> = Object.fromEntries(PARTS.map((p) => [p.id, p]));

export function getPart(id: string): Part | undefined {
  return PART_MAP[id];
}

/** Kit that only this part belongs to. Shared parts such as wheels return null. */
export function partPlatform(part: Part): 'v5' | 'iq' | null {
  const v5 = part.kit.includes('V5');
  const iq = part.kit.includes('IQ');
  if (v5 && iq) return null;
  if (v5) return 'v5';
  if (iq) return 'iq';
  return null;
}

export type KitFilter = 'all' | 'v5' | 'iq';

/** True if a part belongs to the selected kit filter. Shared parts such as wheels fit both kits. */
export function partFitsKit(part: Part, filter: KitFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'v5') return part.kit.includes('V5');
  return part.kit.includes('IQ');
}

/** Counts of placed parts that exist in the library, plus motors and sensors. */
export function robotCounts(robot: Robot): { parts: number; motors: number; sensors: number } {
  let parts = 0;
  let motors = 0;
  let sensors = 0;
  for (const p of robot.parts) {
    const part = getPart(p.partId);
    if (!part) continue;
    parts += 1;
    if (part.category === 'motor') motors += 1;
    if (part.category === 'sensor') sensors += 1;
  }
  return { parts, motors, sensors };
}

/** Size in cells after rotation. A 90 or 270 degree turn swaps width and height. */
export function dims(part: Part, rotation: Rotation): { w: number; h: number } {
  return rotation === 90 || rotation === 270 ? { w: part.h, h: part.w } : { w: part.w, h: part.h };
}

export function nextRotation(r: Rotation): Rotation {
  return ((r + 90) % 360) as Rotation;
}

/** True if the part fits on the grid and does not overlap another part. */
function canPlace(
  parts: PlacedPart[],
  partId: string,
  x: number,
  y: number,
  rotation: Rotation,
  excludeId?: string,
): boolean {
  const part = getPart(partId);
  if (!part) return false;
  const { w, h } = dims(part, rotation);
  if (x < 0 || y < 0 || x + w > COLS || y + h > ROWS) return false;
  for (const other of parts) {
    if (other.id === excludeId) continue;
    const op = getPart(other.partId);
    if (!op) continue;
    const od = dims(op, other.rotation);
    const apart = x + w <= other.x || other.x + od.w <= x || y + h <= other.y || other.y + od.h <= y;
    if (!apart) return false;
  }
  return true;
}

/** Find the free spot closest to the wanted cell. Returns null if the area is full. */
export function nearestFree(
  parts: PlacedPart[],
  partId: string,
  rotation: Rotation,
  wantX: number,
  wantY: number,
  excludeId?: string,
): { x: number; y: number } | null {
  if (canPlace(parts, partId, wantX, wantY, rotation, excludeId)) return { x: wantX, y: wantY };
  const spots: { x: number; y: number; d: number }[] = [];
  const reach = Math.max(COLS, ROWS);
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      if (dx === 0 && dy === 0) continue;
      spots.push({ x: wantX + dx, y: wantY + dy, d: dx * dx + dy * dy });
    }
  }
  spots.sort((a, b) => a.d - b.d);
  for (const s of spots) {
    if (canPlace(parts, partId, s.x, s.y, rotation, excludeId)) return { x: s.x, y: s.y };
  }
  return null;
}

/** First free spot, scanning from the top-left corner. */
export function firstFree(parts: PlacedPart[], partId: string, rotation: Rotation): { x: number; y: number } | null {
  const part = getPart(partId);
  if (!part) return null;
  const { w, h } = dims(part, rotation);
  for (let y = 0; y <= ROWS - h; y++) {
    for (let x = 0; x <= COLS - w; x++) {
      if (canPlace(parts, partId, x, y, rotation)) return { x, y };
    }
  }
  return null;
}

/** Lowest port number not used by another placed part. */
export function nextFreePort(parts: PlacedPart[], excludeId?: string, limit = PORT_COUNT): string {
  const used = new Set(parts.filter((p) => p.id !== excludeId).map((p) => p.port).filter(Boolean));
  for (let i = 1; i <= limit; i++) {
    if (!used.has(String(i))) return String(i);
  }
  return '';
}
