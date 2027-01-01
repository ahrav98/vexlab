import { COLS, ROWS, dims, getPart, isThreeWirePart, maxPorts, nearestFree, partPlatform, threeWirePortLetter } from './parts';
import { cleanHardware } from './hardware';
import { cleanFixUndo, cloneFix } from './fixUndo';
import type { MotorRole, Platform, Robot, Rotation, SavedProgram } from './types';
import type { PlacedPart } from './types';

const KEY = 'vexlab.v1';
const SELECTED_PROGRAM_KEY = 'vexlab.selectedPrograms.v1';

export interface AppState {
  robots: Robot[];
  currentId: string;
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createRobot(name: string): Robot {
  const now = Date.now();
  return { id: newId(), name, parts: [], createdAt: now, updatedAt: now, programs: [] };
}

const ROTATIONS: Rotation[] = [0, 90, 180, 270];
const ROLES: MotorRole[] = ['left', 'right', 'arm', 'intake', 'unused'];
const PLATFORMS: Platform[] = ['v5', 'iq'];

function normalizePart(raw: unknown): PlacedPart | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<PlacedPart> & { role?: unknown; rotation?: unknown; port?: unknown; x?: unknown; y?: unknown };
  if (typeof r.partId !== 'string') return null;
  const part = getPart(r.partId);
  if (!part) return null;

  const rotNum = Number(r.rotation);
  const rotation: Rotation = ROTATIONS.includes(rotNum as Rotation) ? (rotNum as Rotation) : 0;
  const d = dims(part, rotation);
  let x = Math.round(Number(r.x));
  let y = Math.round(Number(r.y));
  if (!Number.isFinite(x)) x = 0;
  if (!Number.isFinite(y)) y = 0;
  x = Math.max(0, Math.min(COLS - d.w, x));
  y = Math.max(0, Math.min(ROWS - d.h, y));

  const label = typeof r.label === 'string' && r.label.trim() ? r.label.trim().slice(0, 40) : part.name;
  let port = '';
  if (part.port) {
    const portText = typeof r.port === 'string' ? r.port.trim() : typeof r.port === 'number' ? String(r.port) : '';
    const n = parseInt(portText, 10);
    port = Number.isInteger(n) && n >= 1 && n <= maxPorts(part) && String(n) === portText ? String(n) : '';
  }
  const role = part.category === 'motor' && typeof r.role === 'string' && ROLES.includes(r.role as MotorRole) ? (r.role as MotorRole) : undefined;
  const wire = isThreeWirePart(r.partId) ? threeWirePortLetter((r as { threeWirePort?: unknown }).threeWirePort) : null;

  return {
    id: typeof r.id === 'string' && r.id ? r.id.slice(0, 80) : newId(),
    partId: r.partId,
    x,
    y,
    rotation,
    label,
    port,
    ...(role ? { role } : {}),
    ...(wire ? { threeWirePort: wire } : {}),
  };
}

function normalizeProgram(raw: unknown, platform: Platform): SavedProgram | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<SavedProgram>;
  if (typeof r.code !== 'string' || !r.code.trim()) return null;
  const p: Platform = typeof r.platform === 'string' && PLATFORMS.includes(r.platform as Platform) ? (r.platform as Platform) : platform;
  const code = r.code.slice(0, 30000);
  const undoFix = cleanFixUndo(r.undoFix);
  return {
    id: typeof r.id === 'string' && r.id ? r.id.slice(0, 80) : newId(),
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 60) : 'Program',
    code,
    platform: p,
    request: typeof r.request === 'string' ? r.request.slice(0, 500) : '',
    createdAt: typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : Date.now(),
    ...(undoFix && undoFix.fixed === code ? { undoFix } : {}),
  };
}

function guessPlatform(parts: PlacedPart[]): Platform {
  const kinds = parts.map((p) => {
    const part = getPart(p.partId);
    return part ? partPlatform(part) : null;
  });
  return kinds.includes('v5') ? 'v5' : kinds.includes('iq') ? 'iq' : 'v5';
}

/**
 * Check and clean untrusted robot data (from a backup file, a share link, or old browser data).
 * Unknown parts are dropped, bad values are fixed, and overlapping parts move to a free spot.
 */
export function normalizeRobot(value: unknown): Robot | null {
  if (!value || typeof value !== 'object') return null;
  const r = value as Partial<Robot>;
  if (!Array.isArray(r.parts)) return null;

  const rawParts = r.parts.slice(0, 200);
  const usedIds = new Set<string>();
  const parts: PlacedPart[] = [];
  for (const raw of rawParts) {
    const p = normalizePart(raw);
    if (!p) continue;
    if (usedIds.has(p.id)) p.id = newId();
    usedIds.add(p.id);
    const pos = nearestFree(parts, p.partId, p.rotation, p.x, p.y);
    if (!pos) continue;
    parts.push({ ...p, x: pos.x, y: pos.y });
  }

  const now = Date.now();
  const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 40) : 'Untitled Robot';
  const platform = guessPlatform(parts);
  const programsRaw = Array.isArray(r.programs) ? r.programs.slice(0, 30) : [];
  const programs: SavedProgram[] = [];
  const usedProgramIds = new Set<string>();
  for (const rawProgram of programsRaw) {
    const program = normalizeProgram(rawProgram, platform);
    if (!program) continue;
    if (usedProgramIds.has(program.id)) program.id = newId();
    usedProgramIds.add(program.id);
    programs.push(program);
  }
  const createdAt = typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : now;
  const updatedAt = typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : createdAt;
  const hardware = cleanHardware(r.hardware);
  const layoutApproximate = r.layoutApproximate === true;

  return {
    id: typeof r.id === 'string' && r.id ? r.id.slice(0, 80) : newId(),
    name,
    parts,
    ...(hardware ? { hardware } : {}),
    ...(layoutApproximate ? { layoutApproximate: true } : {}),
    createdAt,
    updatedAt,
    programs,
  };
}

/** Make a robot name that no other robot uses, for example "Robot 2 (2)". */
export function uniqueRobotName(base: string, existing: Iterable<string>): string {
  const clean = (base || '').trim().slice(0, 40) || 'Untitled Robot';
  const used = new Set(Array.from(existing, (n) => n.trim().toLowerCase()));
  if (!used.has(clean.toLowerCase())) return clean;
  for (let i = 2; i < 1000; i += 1) {
    const suffix = ` (${i})`;
    const candidate = clean.slice(0, 40 - suffix.length).trimEnd() + suffix;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return clean;
}

export function cloneRobot(robot: Robot): Robot {
  return {
    ...robot,
    parts: robot.parts.map((p) => ({ ...p })),
    ...(robot.hardware ? { hardware: { ...robot.hardware } } : {}),
    programs: (robot.programs || []).map((p) => ({
      ...p,
      ...(p.undoFix ? { undoFix: cloneFix(p.undoFix) } : {}),
    })),
  };
}

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const data = JSON.parse(raw) as Partial<AppState>;
      const robotList = Array.isArray(data.robots) ? data.robots : [];
      const robots: Robot[] = [];
      const ids = new Set<string>();
      for (const item of robotList) {
        const r = normalizeRobot(item);
        if (!r) continue;
        if (ids.has(r.id)) r.id = newId();
        ids.add(r.id);
        robots.push(r);
      }
      if (robots.length > 0) {
        const currentId = robots.some((r) => r.id === data.currentId) ? (data.currentId as string) : robots[0].id;
        return { robots, currentId };
      }
    }
  } catch {
    // Bad data or storage blocked. Start fresh.
  }
  const first = createRobot('My First Robot');
  return { robots: [first], currentId: first.id };
}

function readSelectedPrograms(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(SELECTED_PROGRAM_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The saved program that was open last for this robot, if any. */
export function loadSelectedProgram(robotId: string): string | null {
  const value = readSelectedPrograms()[robotId];
  return typeof value === 'string' && value ? value.slice(0, 80) : null;
}

/** Remember the open saved program across views and reloads. */
export function saveSelectedProgram(robotId: string, programId: string): boolean {
  try {
    const all = readSelectedPrograms();
    all[robotId] = programId.slice(0, 80);
    localStorage.setItem(SELECTED_PROGRAM_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

/** Remove the remembered program for a deleted robot. */
export function forgetSelectedProgram(robotId: string): void {
  try {
    const all = readSelectedPrograms();
    if (!(robotId in all)) return;
    delete all[robotId];
    localStorage.setItem(SELECTED_PROGRAM_KEY, JSON.stringify(all));
  } catch {
    // Storage may be full or blocked; leftover data is harmless.
  }
}

/** Save all robots to this browser. Returns false when storage is full or blocked. */
export function saveState(state: AppState): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    // Storage may be full or blocked. The app still works for this session.
    return false;
  }
}
