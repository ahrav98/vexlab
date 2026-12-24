import { COLS, PARTS, PORT_COUNT, ROWS, V5_PORT_COUNT, dims, getPart, nearestFree, partPlatform } from './parts';
import { resolveMotorRoles } from './robotCheck';
import type { MotorAssignment } from './robotCheck';
import { newId } from './storage';
import type { MotorRole, Part, Platform, PlacedPart, Robot, Rotation } from './types';

export const MAX_DESIGN_PARTS = 32;

/** One part in a proposed robot layout. Positions are grid cells, with (0, 0) at the top-left. */
export interface DesignPart {
  partId: string;
  x: number;
  y: number;
  rotation: Rotation;
  label: string;
  /** Brain port as text, or empty when the part does not use a port. */
  port: string;
  role?: MotorRole;
}

export interface DesignLayout {
  title: string;
  summary: string;
  platform: Platform;
  parts: DesignPart[];
  notes: string[];
}

export interface DesignCatalogItem {
  id: string;
  name: string;
  kit: string;
  w: number;
  h: number;
  port: boolean;
  category: string;
}

/** The part list sent to the AI server so it only uses real VEX Lab parts. */
export function designCatalog(): DesignCatalogItem[] {
  return PARTS.map((p) => ({ id: p.id, name: p.name, kit: p.kit, w: p.w, h: p.h, port: p.port, category: p.category }));
}

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function parseRotation(value: unknown): Rotation {
  const n = Number(value);
  return n === 90 || n === 180 || n === 270 ? n : 0;
}

function parseRole(value: unknown): MotorRole | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim().toLowerCase();
  return v === 'left' || v === 'right' || v === 'arm' || v === 'intake' || v === 'unused' ? v : undefined;
}

interface Candidate {
  partId: string;
  part: Part;
  x: number;
  y: number;
  rotation: Rotation;
  portRaw: string;
  roleRaw?: MotorRole;
  labelRaw: string;
}

function detectPlatform(candidates: Candidate[], requested: unknown): Platform {
  let v5 = 0;
  let iq = 0;
  for (const c of candidates) {
    const pp = partPlatform(c.part);
    if (pp === 'v5') v5 += 1;
    else if (pp === 'iq') iq += 1;
  }
  if (v5 > iq) return 'v5';
  if (iq > v5) return 'iq';
  if (requested === 'iq' || requested === 'v5') return requested;
  return 'v5';
}

function assignPort(c: Candidate, platformMax: number, used: Set<number>): string | null {
  if (!c.part.port) return '';
  const raw = c.portRaw.trim();
  if (/^\d+$/.test(raw)) {
    const n = parseInt(raw, 10);
    if (n >= 1 && n <= platformMax && !used.has(n)) {
      used.add(n);
      return String(n);
    }
  }
  for (let n = 1; n <= platformMax; n += 1) {
    if (!used.has(n)) {
      used.add(n);
      return String(n);
    }
  }
  return null;
}

/**
 * Turn a raw layout (from the AI or storage) into a safe layout: one kit, one Brain,
 * V5 battery, parts in bounds with no overlaps, unique valid ports, and clear motor roles.
 * Returns null when there is nothing usable to place.
 */
export function sanitizeDesignLayout(value: unknown, opts: { platform?: Platform } = {}): DesignLayout | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.parts)) return null;

  const candidates: Candidate[] = [];
  for (const item of raw.parts.slice(0, 80)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const partId = typeof r.partId === 'string' ? r.partId.trim() : '';
    const part = getPart(partId);
    if (!part) continue;
    const x = Number(r.x);
    const y = Number(r.y);
    candidates.push({
      partId,
      part,
      x: Number.isFinite(x) ? x : 0,
      y: Number.isFinite(y) ? y : 0,
      rotation: parseRotation(r.rotation),
      portRaw: r.port === undefined || r.port === null ? '' : String(r.port),
      roleRaw: parseRole(r.role),
      labelRaw: cleanText(r.label, 40),
    });
  }
  if (candidates.length === 0) return null;

  const platform = opts.platform ?? detectPlatform(candidates, raw.platform);
  const platformTitle = platform === 'v5' ? 'VEX V5' : 'VEX IQ (2nd gen)';
  const dropNotes: string[] = [];

  let wrongKit = 0;
  let bumperDropped = false;
  const kept = candidates.filter((c) => {
    const pp = partPlatform(c.part);
    if (pp !== null && pp !== platform) {
      wrongKit += 1;
      return false;
    }
    // The builder checker warns about Bumper Switch on IQ, so keep it out of IQ layouts.
    if (platform === 'iq' && c.partId === 'bumper') {
      bumperDropped = true;
      return false;
    }
    return true;
  });
  if (wrongKit > 0) {
    dropNotes.push(`Removed ${wrongKit} part(s) from another kit so the robot uses one kit.`);
  }
  if (bumperDropped) {
    dropNotes.push('Left out the Bumper Switch because VEX IQ code does not support it.');
  }

  // One Brain first, then the V5 battery, then the rest in the given order.
  const ordered: Candidate[] = [];
  const brains = kept.filter((c) => c.part.category === 'control');
  if (brains[0]) {
    ordered.push(brains[0]);
  } else {
    const brainId = platform === 'v5' ? 'v5-brain' : 'iq-brain';
    const part = getPart(brainId);
    if (part) ordered.push({ partId: brainId, part, x: 1, y: 0, rotation: 0, portRaw: '', labelRaw: '' });
  }
  if (brains.length > 1) dropNotes.push('Kept one Robot Brain.');

  let firstBattery: Candidate | undefined;
  if (platform === 'v5') {
    const batteries = kept.filter((c) => c.partId === 'v5-battery');
    if (batteries[0]) {
      firstBattery = batteries[0];
    } else {
      const part = getPart('v5-battery');
      if (part) firstBattery = { partId: 'v5-battery', part, x: 6, y: 0, rotation: 0, portRaw: '', labelRaw: '' };
    }
    if (firstBattery) ordered.push(firstBattery);
    if (batteries.length > 1) dropNotes.push('Kept one V5 Robot Battery.');
  }

  for (const c of kept) {
    if (c === brains[0] || c === firstBattery) continue;
    if (c.part.category === 'control') continue;
    if (platform === 'v5' && c.partId === 'v5-battery') continue;
    ordered.push(c);
  }

  const platformMax = platform === 'v5' ? V5_PORT_COUNT : PORT_COUNT;
  const usedPorts = new Set<number>();
  const working: PlacedPart[] = [];
  const parts: DesignPart[] = [];
  const placedCandidates: Candidate[] = [];
  const counts = new Map<string, number>();
  let skipped = 0;

  for (const c of ordered) {
    if (parts.length >= MAX_DESIGN_PARTS) {
      skipped += 1;
      continue;
    }
    const port = assignPort(c, platformMax, usedPorts);
    if (port === null) {
      skipped += 1;
      continue;
    }

    const placeAt = (rotation: Rotation) => {
      const { w, h } = dims(c.part, rotation);
      const wantX = Math.max(0, Math.min(COLS - w, Math.round(c.x)));
      const wantY = Math.max(0, Math.min(ROWS - h, Math.round(c.y)));
      return nearestFree(working, c.partId, rotation, wantX, wantY);
    };
    let rotation = c.rotation;
    let pos = placeAt(rotation);
    if (!pos && rotation !== 0) {
      rotation = 0;
      pos = placeAt(rotation);
    }
    if (!pos) {
      if (port) usedPorts.delete(Number(port));
      skipped += 1;
      continue;
    }

    const count = (counts.get(c.partId) || 0) + 1;
    counts.set(c.partId, count);
    const label = c.labelRaw || (count === 1 ? c.part.name : `${c.part.name} ${count}`);
    const dp: DesignPart = { partId: c.partId, x: pos.x, y: pos.y, rotation, label, port };
    parts.push(dp);
    placedCandidates.push(c);
    working.push({ id: `d${parts.length}`, partId: dp.partId, x: dp.x, y: dp.y, rotation: dp.rotation, label: dp.label, port: dp.port });
  }

  // Motor roles: keep the first explicit role of each kind, then fill any missing drive pair.
  const roleNotes: string[] = [];
  const roleNames: Record<MotorRole, string> = {
    left: 'left drive',
    right: 'right drive',
    arm: 'arm',
    intake: 'intake',
    unused: 'unused',
  };
  const taken = new Set<MotorRole>();
  const motorIdx: number[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = getPart(parts[i].partId);
    if (!part || part.category !== 'motor') continue;
    motorIdx.push(i);
    const role = placedCandidates[i].roleRaw;
    if (!role) continue;
    if (role === 'unused') {
      parts[i].role = 'unused';
    } else if (!taken.has(role)) {
      taken.add(role);
      parts[i].role = role;
    }
  }
  if (motorIdx.length === 1) {
    if (!parts[motorIdx[0]].role || parts[motorIdx[0]].role === 'unused') {
      if (parts[motorIdx[0]].role === 'unused') roleNotes.push('Made the only motor the left drive motor.');
      parts[motorIdx[0]].role = 'left';
    }
  } else if (motorIdx.length >= 2) {
    for (const need of ['left', 'right'] as MotorRole[]) {
      if (taken.has(need)) continue;
      let pick = motorIdx.find((i) => !parts[i].role);
      if (pick === undefined) pick = motorIdx.find((i) => parts[i].role === 'unused');
      if (pick === undefined) pick = motorIdx.find((i) => parts[i].role === 'intake');
      if (pick === undefined) pick = motorIdx.find((i) => parts[i].role === 'arm');
      if (pick === undefined) continue;
      const old = parts[pick].role;
      if (old && old !== 'unused') {
        taken.delete(old);
        roleNotes.push(
          `Changed "${parts[pick].label}" (Port ${parts[pick].port}) from ${roleNames[old]} to ${roleNames[need]} so the robot has a left and right drive pair.`,
        );
      }
      parts[pick].role = need;
      taken.add(need);
    }
  }
  for (const i of motorIdx) {
    if (!parts[i].role) parts[i].role = 'unused';
  }

  if (skipped > 0) {
    dropNotes.push(`Left out ${skipped} part(s) that did not fit the grid, the ports, or the part limit.`);
  }

  let motorCount = 0;
  let sensorCount = 0;
  for (const p of parts) {
    const part = getPart(p.partId);
    if (!part) continue;
    if (part.category === 'motor') motorCount += 1;
    if (part.category === 'sensor') sensorCount += 1;
  }
  const title = cleanText(raw.title, 80) || `${platformTitle} robot layout`;
  const fallbackSummary = `${platformTitle} layout with ${motorCount} motor${motorCount === 1 ? '' : 's'} and ${sensorCount} sensor${
    sensorCount === 1 ? '' : 's'
  } on ${parts.length} part${parts.length === 1 ? '' : 's'}.`;
  const summary = cleanText(raw.summary, 360) || fallbackSummary;

  const notes: string[] = [];
  const pushNote = (text: unknown) => {
    const clean = cleanText(text, 220);
    if (clean && !notes.includes(clean) && notes.length < 10) notes.push(clean);
  };
  if (Array.isArray(raw.notes)) {
    for (const note of raw.notes.slice(0, 8)) pushNote(note);
  }
  for (const note of dropNotes) pushNote(note);
  for (const note of roleNotes) pushNote(note);

  return { title, summary, platform, parts, notes };
}

/** A temporary robot for showing resolved motor roles in the preview. */
export function designPreviewRobot(layout: DesignLayout): Robot {
  const parts: PlacedPart[] = layout.parts.map((p, i) => ({
    id: `design-${i}`,
    partId: p.partId,
    x: p.x,
    y: p.y,
    rotation: p.rotation,
    label: p.label,
    port: p.port,
    ...(p.role ? { role: p.role } : {}),
  }));
  return { id: 'design-preview', name: layout.title, parts, createdAt: 0, updatedAt: 0, programs: [] };
}

/** Work out the motor role of each layout part, keyed by part index. */
export function designMotorRoles(layout: DesignLayout): Map<number, MotorAssignment> {
  const assignments = new Map(resolveMotorRoles(designPreviewRobot(layout)).map((a) => [a.placed.id, a]));
  const out = new Map<number, MotorAssignment>();
  layout.parts.forEach((p, i) => {
    const part = getPart(p.partId);
    const a = assignments.get(`design-${i}`);
    if (a && part && part.category === 'motor') out.set(i, a);
  });
  return out;
}

/** Turn a checked layout into new placed parts with fresh ids for the builder grid. */
export function designToPlacedParts(layout: DesignLayout): PlacedPart[] {
  return layout.parts.map((p) => ({
    id: newId(),
    partId: p.partId,
    x: p.x,
    y: p.y,
    rotation: p.rotation,
    label: p.label,
    port: p.port,
    ...(p.role ? { role: p.role } : {}),
  }));
}

function joinWords(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

/**
 * Built-in design partner. It reads simple words in the description (kit, motors, sensors,
 * wheels, and extras) and makes a clean, valid layout without any AI key.
 */
export function localDesignLayout(description: string): DesignLayout {
  // Drop negated phrases ("no arm", "without an intake or claw") so they add no parts.
  const text = String(description || '')
    .toLowerCase()
    .replace(/\bwithout\b[^.;!?]*?(?=(?:[,.;!?]|\b(?:but|with|then)\b|$))/g, ' ')
    .replace(
      /\b(?:no|not|never|zero|don'?t|do not|doesn'?t|does not|cannot|can'?t|skip|lacks?|lacking)\b[^.;!?]*?(?=(?:[,.;!?]|\b(?:and|or|but|with|then|just)\b|$))/g,
      ' ',
    );
  const numberWords = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
  const countOf = (item: string): number => {
    const m = text.match(new RegExp(`\\b(\\d+|${numberWords.slice(1).join('|')})\\s+(?:drive\\s+)?${item}\\b`));
    if (!m) return 0;
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : numberWords.indexOf(m[1]);
    return n > 0 ? n : 0;
  };
  const driveCount = Math.max(2, Math.min(6, countOf('motors?') || 2));
  const wheelCount = Math.max(2, Math.min(8, countOf('wheels?') || 2));
  const platform: Platform = /\biq\b|vex iq|2nd gen|iq brain/.test(text) ? 'iq' : 'v5';
  const v5 = platform === 'v5';
  const askArm = /\b(arms?|lifts?|lifting|raise|claws?|grippers?|grabbers?|grabs?|shooters?|catapults?|launchers?|flywheels?|elevators?|climbers?|winch(?:es)?|hooks?)\b/.test(
    text,
  );
  const askIntake = /\b(intakes?|rollers?|conveyors?|collectors?|scoops?|feeders?)\b/.test(text);
  const askGyro = /\b(gyros?|inertials?|imus?)\b/.test(text);
  const askDistance = /\b(distance|ultrasonic|range)\b/.test(text);
  const askOptical = /\b(optical|colou?r|line follow(?:er)?|line sensors?)\b/.test(text);
  const askTouchLed = /\b(touch ?leds?|leds?)\b/.test(text);
  const askBumper = /\b(bumpers?|limit switch(?:es)?|touch switch(?:es)?)\b/.test(text) || (/\btouches?\b/.test(text) && !askTouchLed);
  const askRotation = /\b(rotation sensors?|shaft encoders?|encoders?|odometry)\b/.test(text);
  const askGps = /\b(gps|position sensors?)\b/.test(text);
  const askVision = /\b(vision|cameras?)\b/.test(text);
  const wheelId = /\bmecanum\b/.test(text) ? 'mecanum-wheel' : /\bomni\b/.test(text) ? 'omni-wheel' : 'wheel';
  const motorId = v5 ? 'v5-motor' : 'iq-motor';

  const rawParts: Record<string, unknown>[] = [];
  const add = (
    partId: string,
    x: number,
    y: number,
    extra: { port?: string; role?: MotorRole; label?: string } = {},
  ) => {
    if (!getPart(partId)) return;
    rawParts.push({ partId, x, y, rotation: 0, port: extra.port ?? '', role: extra.role ?? '', label: extra.label ?? '' });
  };
  const notes: string[] = [];

  if (v5) {
    add('v5-brain', 1, 0, { label: 'Brain' });
    add('v5-battery', 6, 0, { label: 'Battery' });
  } else {
    add('iq-brain', 1, 0, { label: 'Brain' });
  }

  // Motor ports: drive pair first, then arm and intake.
  let port = 3;
  const armPort = askArm ? String(port++) : '';
  const intakePort = askIntake ? String(port++) : '';

  add(wheelId, 1, 4);
  add(motorId, 3, 4, { port: '1', role: 'left', label: 'Left drive' });
  add(motorId, 5, 4, { port: '2', role: 'right', label: 'Right drive' });
  add(wheelId, 7, 4);
  let mechX = 9;
  if (askArm) {
    add(motorId, mechX, 4, { port: armPort, role: 'arm', label: v5 ? 'Arm lift' : 'Arm motor' });
    mechX += 2;
  }
  if (askIntake) {
    add(motorId, mechX, 4, { port: intakePort, role: 'intake', label: v5 ? 'Intake roller' : 'Intake motor' });
    mechX += 2;
  }
  for (let i = 2; i < wheelCount; i += 1) add(wheelId, 1 + (i - 2) * 2, 6);
  for (let i = 2; i < driveCount; i += 1) {
    add(motorId, 1 + (i - 2) * 2, 8, { port: String(port++), label: `Motor ${i + 1}` });
  }

  const sensorSlots: [number, number][] = v5
    ? [[10, 0], [11, 0], [12, 0], [13, 0], [14, 0], [10, 1], [11, 1], [12, 1]]
    : [[6, 0], [7, 0], [8, 0], [9, 0], [10, 0], [11, 0], [6, 1], [7, 1]];
  let slotIndex = 0;
  const sensorNames: string[] = [];
  const addSensor = (partId: string, display: string) => {
    const part = getPart(partId);
    if (!part) return;
    const slot = sensorSlots[slotIndex] ?? ([
      Math.max(0, Math.min(COLS - part.w, 10)),
      Math.min(ROWS - part.h, 6 + Math.max(0, slotIndex - sensorSlots.length)),
    ] as [number, number]);
    slotIndex += 1;
    const p = part.port ? String(port++) : '';
    add(partId, slot[0], slot[1], { label: display, ...(p ? { port: p } : {}) });
    sensorNames.push(p ? `${display} on Port ${p}` : display);
  };

  if (askGyro) addSensor(v5 ? 'v5-inertial' : 'iq-gyro', 'Gyro');
  if (askDistance) addSensor(v5 ? 'v5-distance' : 'iq-distance', 'Distance sensor');
  if (askOptical) addSensor(v5 ? 'v5-optical' : 'iq-optical', 'Optical sensor');
  if (askBumper) {
    if (v5) addSensor('bumper', 'Bumper Switch');
    else notes.push('The Bumper Switch is a V5 part in VEX Lab, so it was left out of this IQ layout.');
  }
  if (askRotation) {
    if (v5) addSensor('v5-rotation', 'Rotation sensor');
    else notes.push('VEX IQ has no Rotation Sensor in the library, so it was left out.');
  }
  if (askGps) {
    if (v5) addSensor('v5-gps', 'GPS sensor');
    else notes.push('VEX IQ has no GPS Sensor in the library, so it was left out.');
  }
  if (askVision) {
    if (v5) addSensor('v5-vision', 'Vision sensor');
    else notes.push('VEX IQ has no Vision Sensor in the library, so it was left out.');
  }
  if (askTouchLed) {
    if (!v5) addSensor('iq-touch', 'Touch LED');
    else notes.push('VEX Lab has no V5 Touch LED part, so it was left out.');
  }

  if (/\b(beams?|frames?|chassis)\b/.test(text)) add('beam-8', 4, 8);
  if (/\bgears?\b/.test(text)) {
    add('gear', 13, 4);
    add('gear', 14, 4);
  }
  if (/\bsprockets?\b/.test(text)) add('sprocket', 13, 5);

  const shape = askArm && askIntake ? 'arm and intake robot' : askArm ? 'arm robot' : askIntake ? 'intake robot' : 'drive robot';
  const title = `${v5 ? 'V5' : 'IQ'} ${shape}`;
  const summaryBits = [
    driveCount === 2
      ? 'two drive motors on Ports 1 and 2'
      : `${numberWords[driveCount]} drive motors with left and right drive on Ports 1 and 2`,
  ];
  if (askArm) summaryBits.push(`an arm motor on Port ${armPort}`);
  if (askIntake) summaryBits.push(`an intake motor on Port ${intakePort}`);
  for (const name of sensorNames) summaryBits.push(name);
  const summary = `${v5 ? 'VEX V5' : 'VEX IQ (2nd gen)'} robot with ${joinWords(summaryBits)}.`;
  notes.unshift(
    `Motor roles: left drive = Port 1, right drive = Port 2${askArm ? `, arm = Port ${armPort}` : ''}${
      askIntake ? `, intake = Port ${intakePort}` : ''
    }.`,
  );
  if (driveCount > 2) notes.push('Extra motors have no job, so they are marked unused.');

  const safe = sanitizeDesignLayout({ title, summary, platform, parts: rawParts, notes }, { platform });
  if (safe) return safe;
  const brainId = v5 ? 'v5-brain' : 'iq-brain';
  return sanitizeDesignLayout(
    { title, summary, platform, parts: [{ partId: brainId, x: 1, y: 0, rotation: 0, port: '', role: '', label: 'Brain' }], notes },
    { platform },
  )!;
}
