import type { Category, Part, PlacedPart, Robot, Rotation, ThreeWirePort } from './types';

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

/** V5 Brain 3-wire ports, in order. */
export const V5_THREE_WIRE_PORTS: ThreeWirePort[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

/** A valid V5 3-wire port letter from text, or null. Upper and lower case are accepted. */
export function threeWirePortLetter(value: unknown): ThreeWirePort | null {
  if (typeof value !== 'string') return null;
  const letter = value.trim().toLowerCase();
  return (V5_THREE_WIRE_PORTS as string[]).includes(letter) ? (letter as ThreeWirePort) : null;
}

/** Parts that plug into a V5 Brain 3-wire port instead of a smart port. */
export const THREE_WIRE_PART_IDS = ['bumper', 'v5-potentiometer', 'v5-line-tracker', 'v5-limit-switch'] as const;

/** True when a part or part id uses a V5 Brain 3-wire port (A to H). */
export function isThreeWirePart(part: string | { id: string } | null | undefined): boolean {
  const id = typeof part === 'string' ? part : part?.id;
  return Boolean(id && (THREE_WIRE_PART_IDS as readonly string[]).includes(id));
}

/** V5 3-wire port for a Bumper Switch or other 3-wire sensor. Unset ports use port A, like older robots. */
export function bumperWirePort(placed: Pick<PlacedPart, 'threeWirePort'>): ThreeWirePort {
  return threeWirePortLetter(placed.threeWirePort) ?? 'a';
}

/** Short label for a 3-wire port: "Port A". */
export function threeWirePortLabel(port: ThreeWirePort): string {
  return `Port ${port.toUpperCase()}`;
}

export const CATEGORIES: Category[] = ['control', 'controller', 'motor', 'sensor', 'power', 'motion', 'structure'];

// One neutral mark keeps the part list calm; part photos carry the real color.
export const CATEGORY_META: Record<Category, { label: string; color: string }> = {
  control: { label: 'Brain', color: '#7a7266' },
  controller: { label: 'Controllers', color: '#7a7266' },
  motor: { label: 'Motors', color: '#7a7266' },
  sensor: { label: 'Sensors', color: '#7a7266' },
  power: { label: 'Power', color: '#7a7266' },
  motion: { label: 'Wheels & gears', color: '#7a7266' },
  structure: { label: 'Structure', color: '#7a7266' },
};

export const PARTS: Part[] = [
  // Brain
  { id: 'v5-brain', name: 'V5 Robot Brain', category: 'control', w: 4, h: 3, port: false, kit: 'V5', note: 'The controller for your robot.' },
  { id: 'iq-brain', name: 'IQ Robot Brain', category: 'control', w: 4, h: 3, port: false, kit: 'IQ 2nd gen', note: 'The controller for your robot. It has a built-in battery.' },

  // Controllers, radio, and port expander
  { id: 'v5-controller', name: 'V5 Controller', category: 'controller', w: 3, h: 2, port: false, kit: 'V5', note: 'Hand controller with two joysticks and 12 buttons. Pairs with the V5 Robot Radio.' },
  { id: 'iq-controller', name: 'IQ Controller (2nd gen)', category: 'controller', w: 2, h: 2, port: false, kit: 'IQ 2nd gen', note: 'Hand controller with two joysticks and 10 buttons. Links to the IQ Brain by Bluetooth.' },
  { id: 'v5-radio', name: 'V5 Robot Radio', category: 'controller', w: 1, h: 1, port: false, kit: 'V5', note: 'Lets the V5 Brain link to the V5 Controller and other radios.' },
  { id: 'v5-3wire-expander', name: '3-Wire Expander', category: 'controller', w: 3, h: 2, port: true, kit: 'V5', note: 'Plugs into one V5 smart port and adds eight 3-wire ports (A to H).' },

  // Motors
  { id: 'v5-motor', name: 'V5 Smart Motor', category: 'motor', w: 2, h: 2, port: true, kit: 'V5', note: 'Drives wheels, arms, and lifts. 11W.' },
  { id: 'v5-motor-55w', name: 'V5 Smart Motor (5.5W)', category: 'motor', w: 2, h: 2, port: true, kit: 'V5', note: 'Smaller motor for light arms and intakes.' },
  { id: 'iq-motor', name: 'IQ Smart Motor', category: 'motor', w: 2, h: 2, port: true, kit: 'IQ 2nd gen', note: 'Drives wheels, arms, and lifts.' },

  // Sensors
  { id: 'v5-inertial', name: 'V5 Inertial Sensor', category: 'sensor', w: 1, h: 1, port: true, kit: 'V5', note: 'Gyro. Measures turning.' },
  { id: 'iq-gyro', name: 'IQ Gyro Sensor', category: 'sensor', w: 1, h: 1, port: true, kit: 'IQ 2nd gen', note: 'Gyro. Measures turning.' },
  { id: 'v5-distance', name: 'V5 Distance Sensor', category: 'sensor', w: 1, h: 1, port: true, kit: 'V5', note: 'Measures distance to an object.' },
  { id: 'iq-distance', name: 'IQ Distance Sensor', category: 'sensor', w: 1, h: 1, port: true, kit: 'IQ 2nd gen', note: 'Measures distance to an object.' },
  { id: 'v5-optical', name: 'V5 Optical Sensor', category: 'sensor', w: 1, h: 1, port: true, kit: 'V5', note: 'Detects color and light.' },
  { id: 'iq-optical', name: 'IQ Optical Sensor', category: 'sensor', w: 1, h: 1, port: true, kit: 'IQ 2nd gen', note: 'Detects color and light.' },
  { id: 'v5-rotation', name: 'V5 Rotation Sensor', category: 'sensor', w: 1, h: 1, port: true, kit: 'V5', note: 'Measures how far a shaft turns.' },
  { id: 'v5-gps', name: 'V5 GPS Sensor', category: 'sensor', w: 1, h: 1, port: true, kit: 'V5', note: 'Finds the robot position and heading on the field.' },
  { id: 'v5-vision', name: 'V5 Vision Sensor', category: 'sensor', w: 1, h: 1, port: true, kit: 'V5', note: 'Detects colors and simple objects with a camera.' },
  { id: 'iq-touch', name: 'IQ Touch LED', category: 'sensor', w: 1, h: 1, port: true, kit: 'IQ 2nd gen', note: 'A light and touch button you can program.' },
  { id: 'bumper', name: 'Bumper Switch', category: 'sensor', w: 2, h: 1, port: false, kit: 'V5 / IQ', note: 'Detects a press or touch. Plugs into a V5 3-wire port.' },
  { id: 'v5-potentiometer', name: 'V5 Potentiometer', category: 'sensor', w: 1, h: 1, port: false, kit: 'V5', note: '3-wire angle sensor. Measures the position of an arm or lever.' },
  { id: 'v5-line-tracker', name: 'V5 Line Tracker', category: 'sensor', w: 2, h: 1, port: false, kit: 'V5', note: '3-wire light sensor. Follows a black line on a white surface.' },
  { id: 'v5-limit-switch', name: 'V5 Limit Switch', category: 'sensor', w: 2, h: 1, port: false, kit: 'V5', note: '3-wire switch with a metal arm. Detects when a mechanism reaches a limit.' },
  { id: 'iq-bumper', name: 'IQ Bumper Switch', category: 'sensor', w: 1, h: 1, port: true, kit: 'IQ 2nd gen', note: 'Smart-port bumper for the IQ Brain. Detects a press or touch. Uses VEX IQ code.' },

  // Power
  { id: 'v5-battery', name: 'V5 Robot Battery', category: 'power', w: 3, h: 2, port: false, kit: 'V5', note: 'Power for the brain and motors.' },

  // Motion
  { id: 'wheel', name: 'Wheel', category: 'motion', w: 2, h: 2, port: false, kit: 'V5 / IQ', note: 'A wheel for the drivetrain.' },
  { id: 'omni-wheel', name: 'Omni Wheel', category: 'motion', w: 2, h: 2, port: false, kit: 'V5 / IQ', note: 'Wheel with rollers that can slide sideways.' },
  { id: 'mecanum-wheel', name: 'Mecanum Wheel', category: 'motion', w: 2, h: 2, port: false, kit: 'V5 / IQ', note: 'Wheel with angled rollers for strafing.' },
  { id: 'gear', name: 'Gear', category: 'motion', w: 1, h: 1, port: false, kit: 'V5 / IQ', note: 'Changes speed and force.' },
  { id: 'sprocket', name: 'Sprocket', category: 'motion', w: 1, h: 1, port: false, kit: 'V5 / IQ', note: 'Sends power through chain to another sprocket.' },
  { id: 'v5-axle', name: 'V5 High Strength Axle', category: 'motion', w: 2, h: 2, port: false, kit: 'V5', note: '1/4-inch square axle (high strength shaft) for wheels, gears, and sprockets.' },
  { id: 'iq-axle', name: 'IQ Motor Shaft (Axle)', category: 'motion', w: 2, h: 1, port: false, kit: 'IQ 2nd gen', note: 'Metal motor shaft (axle) for IQ wheels, gears, and sprockets.' },
  { id: 'chain', name: 'Chain', category: 'motion', w: 2, h: 2, port: false, kit: 'IQ 2nd gen', note: 'VEX IQ chain links for IQ sprockets. Not for V5 High Strength sprockets.' },

  // Structure
  { id: 'connector-pin', name: 'Connector Pins', category: 'structure', w: 2, h: 1, port: false, kit: 'IQ 2nd gen', note: 'Pins that join VEX IQ beams and parts.' },
  { id: 'beam-16', name: 'Beam (16 holes)', category: 'structure', w: 8, h: 1, port: false, kit: 'V5 / IQ', note: 'Extra-long building beam.' },
  { id: 'beam-8', name: 'Long Beam (8 holes)', category: 'structure', w: 4, h: 1, port: false, kit: 'V5 / IQ', note: 'Long building beam.' },
  { id: 'beam-4', name: 'Short Beam (4 holes)', category: 'structure', w: 2, h: 1, port: false, kit: 'V5 / IQ', note: 'Short building beam.' },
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

/** True when a part matches every word in a search box text. Empty text matches every part. */
export function partMatchesQuery(part: Part, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = [part.name, part.id.replace(/[-_]+/g, ' '), part.category, CATEGORY_META[part.category].label, part.kit, part.note]
    .join(' ')
    .toLowerCase();
  return words.every((word) => text.includes(word));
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
