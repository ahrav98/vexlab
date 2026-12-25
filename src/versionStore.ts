import { robotCounts } from './parts';
import { cloneRobot, newId } from './storage';
import type { Robot } from './types';

/** Browser storage key for robot restore points. */
export const VERSIONS_KEY = 'vexlab.robotVersions.v1';
/** Keep the most recent restore points for each robot. */
export const MAX_VERSIONS_PER_ROBOT = 20;
/** Longest restore point name. */
export const MAX_VERSION_NAME = 60;

/** A saved copy of one robot that can be restored later. */
export interface RobotVersion {
  id: string;
  robotId: string;
  name: string;
  /** True for a point saved by the app before a risky action. */
  auto: boolean;
  createdAt: number;
  robot: Robot;
}

/** Small storage shape used by the version store. localStorage and test fakes fit. */
export type VersionStorage = Pick<Storage, 'getItem' | 'setItem'>;

type VersionMap = Record<string, RobotVersion[]>;

function resolveStorage(storage?: VersionStorage | null): VersionStorage | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    // Storage can be blocked by browser privacy settings.
    return null;
  }
}

function cleanName(name: unknown, auto: boolean): string {
  const text = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, MAX_VERSION_NAME) : '';
  return text || (auto ? 'Auto restore point' : 'Restore point');
}

function isStoredRobot(value: unknown): value is Robot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Partial<Robot>;
  return typeof r.id === 'string' && typeof r.name === 'string' && Array.isArray(r.parts);
}

function cloneVersion(version: RobotVersion): RobotVersion {
  return {
    ...version,
    robot: cloneRobot(version.robot),
  };
}

function cleanVersion(raw: unknown, robotId: string): RobotVersion | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Partial<RobotVersion>;
  if (typeof r.id !== 'string' || !r.id.trim()) return null;
  if (!isStoredRobot(r.robot)) return null;
  // Keep the version inside the list of the robot that owns it.
  if (typeof r.robotId === 'string' && r.robotId !== robotId) return null;
  const auto = r.auto === true;
  const createdAt = typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : 0;
  let robot: Robot;
  try {
    robot = cloneRobot(r.robot);
  } catch {
    return null;
  }
  robot.id = robotId;
  return {
    id: r.id.trim().slice(0, 80),
    robotId,
    name: cleanName(r.name, auto),
    auto,
    createdAt,
    robot,
  };
}

function readStore(store: VersionStorage): VersionMap {
  let parsed: unknown;
  try {
    const raw = store.getItem(VERSIONS_KEY);
    if (!raw) return {};
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out: VersionMap = {};
  for (const [robotId, list] of Object.entries(parsed as Record<string, unknown>)) {
    if (!robotId || !Array.isArray(list)) continue;
    const versions: RobotVersion[] = [];
    const seen = new Set<string>();
    for (const item of list) {
      const version = cleanVersion(item, robotId);
      if (!version || seen.has(version.id)) continue;
      seen.add(version.id);
      versions.push(version);
    }
    if (versions.length > 0) out[robotId] = versions;
  }
  return out;
}

function writeStore(store: VersionStorage, map: VersionMap): boolean {
  try {
    const clean: VersionMap = {};
    for (const [robotId, list] of Object.entries(map)) {
      if (list.length > 0) clean[robotId] = list;
    }
    store.setItem(VERSIONS_KEY, JSON.stringify(clean));
    return true;
  } catch {
    // Storage may be full or blocked. The caller reports that nothing was saved.
    return false;
  }
}

/** Restore points for one robot, newest first. */
export function listVersions(robotId: string, storage?: VersionStorage | null): RobotVersion[] {
  if (!robotId) return [];
  const store = resolveStorage(storage);
  if (!store) return [];
  const list = readStore(store)[robotId] ?? [];
  return list
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(cloneVersion);
}

/**
 * Save a restore point for a robot. Returns the saved version, or null when storage is
 * unavailable, full, or a new automatic point cannot fit without removing named points.
 * Above the limit, oldest automatic points are dropped before oldest named points.
 */
export function addVersion(
  robotId: string,
  name: string,
  robot: Robot,
  auto: boolean,
  now = Date.now(),
  storage?: VersionStorage | null,
): RobotVersion | null {
  if (!robotId || !isStoredRobot(robot)) return null;
  const store = resolveStorage(storage);
  if (!store) return null;
  const map = readStore(store);
  const createdAt = Number.isFinite(now) ? now : Date.now();
  const snapshot = cloneRobot(robot);
  snapshot.id = robotId;
  if (!Array.isArray(snapshot.programs)) snapshot.programs = [];
  const version: RobotVersion = {
    id: newId(),
    robotId,
    name: cleanName(name, auto),
    auto: Boolean(auto),
    createdAt,
    robot: snapshot,
  };
  let next = [version, ...(map[robotId] ?? [])].sort((a, b) => b.createdAt - a.createdAt);
  if (next.length > MAX_VERSIONS_PER_ROBOT) {
    const oldestFirst = (list: RobotVersion[]) => list.slice().sort((a, b) => a.createdAt - b.createdAt);
    // Drop automatic points first so repeated auto saves never erase named points.
    for (const old of oldestFirst(next.filter((item) => item.auto && item.id !== version.id))) {
      if (next.length <= MAX_VERSIONS_PER_ROBOT) break;
      next = next.filter((item) => item.id !== old.id);
    }
    if (version.auto) {
      // A full list of named points is more useful than one more automatic point.
      if (next.length > MAX_VERSIONS_PER_ROBOT) return null;
    } else {
      for (const old of oldestFirst(next.filter((item) => !item.auto && item.id !== version.id))) {
        if (next.length <= MAX_VERSIONS_PER_ROBOT) break;
        next = next.filter((item) => item.id !== old.id);
      }
    }
  }
  if (next.length > MAX_VERSIONS_PER_ROBOT) return null;
  map[robotId] = next;
  if (!writeStore(store, map)) return null;
  return cloneVersion(version);
}

/** Save an automatic restore point before a risky action. */
export function addAutoVersion(
  robot: Robot,
  label: string,
  now = Date.now(),
  storage?: VersionStorage | null,
): RobotVersion | null {
  if (!robot || typeof robot.id !== 'string' || !robot.id) return null;
  return addVersion(robot.id, label, robot, true, now, storage);
}

/** Delete one restore point. Returns true when the point was found and removed. */
export function removeVersion(
  robotId: string,
  versionId: string,
  storage?: VersionStorage | null,
): boolean {
  if (!robotId || !versionId) return false;
  const store = resolveStorage(storage);
  if (!store) return false;
  const map = readStore(store);
  const list = map[robotId];
  if (!list) return false;
  const next = list.filter((version) => version.id !== versionId);
  if (next.length === list.length) return false;
  if (next.length === 0) delete map[robotId];
  else map[robotId] = next;
  return writeStore(store, map);
}

/** Forget every restore point for a robot, for example when it is removed for good. */
export function forgetVersions(robotId: string, storage?: VersionStorage | null): void {
  if (!robotId) return;
  const store = resolveStorage(storage);
  if (!store) return;
  const map = readStore(store);
  if (!(robotId in map)) return;
  delete map[robotId];
  writeStore(store, map);
}

/**
 * Build the restored robot from a version. The robot keeps its current id and creation
 * time, and the returned copy does not share parts or programs with the saved version.
 */
export function restoreFromVersion(currentRobot: Robot, version: RobotVersion, now = Date.now()): Robot {
  const restored = cloneRobot(version.robot);
  return {
    ...restored,
    id: currentRobot.id,
    name: restored.name || currentRobot.name,
    createdAt: currentRobot.createdAt,
    updatedAt: Number.isFinite(now) ? now : Date.now(),
    parts: restored.parts.map((part) => ({ ...part })),
    programs: (restored.programs ?? []).map((program) => ({ ...program })),
    ...(restored.hardware ? { hardware: { ...restored.hardware } } : {}),
    ...(restored.layoutApproximate ? { layoutApproximate: true } : {}),
  };
}

/** Short counts for a restore point row. */
export function versionSummary(robot: Robot): { parts: number; motors: number; sensors: number; programs: number } {
  const counts = robotCounts(robot);
  return {
    parts: counts.parts,
    motors: counts.motors,
    sensors: counts.sensors,
    programs: Array.isArray(robot.programs) ? robot.programs.length : 0,
  };
}
