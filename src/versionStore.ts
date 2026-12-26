import { robotCounts } from './parts';
import { cloneRobot, newId, normalizeRobot } from './storage';
import { tabWritesAllowed } from './tabSync';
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
  // Restore points can come from a backup file or the account, so clean the robot like any other untrusted data.
  let robot: Robot;
  try {
    const clean = normalizeRobot(r.robot);
    if (!clean) return null;
    robot = clean;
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

/** Clean a map of restore points for the given robots. Unknown robots and bad points are dropped. */
export function cleanVersionMap(raw: unknown, robots: { id: string }[]): Record<string, RobotVersion[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const ids = new Set(robots.map((robot) => robot.id));
  const out: Record<string, RobotVersion[]> = {};
  for (const [robotId, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!ids.has(robotId) || !Array.isArray(list)) continue;
    const versions: RobotVersion[] = [];
    const seen = new Set<string>();
    for (const item of list) {
      const version = cleanVersion(item, robotId);
      if (!version || seen.has(version.id)) continue;
      seen.add(version.id);
      versions.push(version);
    }
    // Sort before the cap so the newest points stay, whatever order the list came in.
    if (versions.length > 0) {
      out[robotId] = versions.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_VERSIONS_PER_ROBOT);
    }
  }
  return out;
}

/** Combine two restore-point lists for one robot. Points are kept by id, newest first, up to the cap. */
export function mergeVersionLists(a: RobotVersion[], b: RobotVersion[]): RobotVersion[] {
  const byId = new Map<string, RobotVersion>();
  for (const version of [...a, ...b]) {
    if (!byId.has(version.id)) byId.set(version.id, version);
  }
  return [...byId.values()]
    .sort((x, y) => y.createdAt - x.createdAt)
    .slice(0, MAX_VERSIONS_PER_ROBOT)
    .map(cloneVersion);
}

/** Restore points for a set of robots, keyed by robot id. */
export function loadVersionMap(robotIds: string[], storage?: VersionStorage | null): Record<string, RobotVersion[]> {
  const store = resolveStorage(storage);
  if (!store) return {};
  const all = readStore(store);
  const out: Record<string, RobotVersion[]> = {};
  for (const robotId of robotIds) {
    const list = all[robotId];
    if (!list || list.length === 0) continue;
    out[robotId] = list
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(cloneVersion);
  }
  return out;
}

/** Replace the saved restore points with a clean copy, for example with the copy from the account. */
export function replaceVersionMap(map: Record<string, RobotVersion[]>, storage?: VersionStorage | null): boolean {
  if (!tabWritesAllowed()) return false;
  const store = resolveStorage(storage);
  if (!store) return false;
  const clean = cleanVersionMap(map, Object.keys(map).map((id) => ({ id })));
  if (!writeStore(store, clean)) return false;
  notifyVersionChange();
  return true;
}

/** Add restore points from another copy, keeping the points already saved here. Returns the merged map. */
export function mergeVersionMap(
  map: Record<string, RobotVersion[]>,
  storage?: VersionStorage | null,
): Record<string, RobotVersion[]> {
  const store = resolveStorage(storage);
  const incoming = cleanVersionMap(map, Object.keys(map).map((id) => ({ id })));
  const current = store ? readStore(store) : {};
  const merged: Record<string, RobotVersion[]> = {};
  for (const robotId of new Set([...Object.keys(current), ...Object.keys(incoming)])) {
    const list = mergeVersionLists(current[robotId] ?? [], incoming[robotId] ?? []);
    if (list.length > 0) merged[robotId] = list;
  }
  if (store && tabWritesAllowed() && writeStore(store, merged)) notifyVersionChange();
  return merged;
}

/**
 * Add restore points saved in a backup file to a robot. Returns how many were saved.
 * Points are added oldest first and saved with one write, so newer points keep their place at the top.
 */
export function importVersions(robotId: string, versions: RobotVersion[], storage?: VersionStorage | null): number {
  if (!robotId || !Array.isArray(versions) || !tabWritesAllowed()) return 0;
  const store = resolveStorage(storage);
  if (!store) return 0;
  const map = readStore(store);
  let list = [...(map[robotId] ?? [])];
  let saved = 0;
  const ordered = versions.slice().sort((a, b) => a.createdAt - b.createdAt);
  for (const version of ordered) {
    if (!version || !version.robot) continue;
    const clean = cleanVersion(
      {
        id: version.id,
        robotId,
        name: version.name,
        auto: version.auto === true,
        createdAt: version.createdAt,
        robot: { ...version.robot, id: robotId },
      },
      robotId,
    );
    if (!clean) continue;
    // A fresh id keeps imported points apart from saved points and from another backup copy.
    clean.id = newId();
    const next = insertVersion(list, clean);
    if (!next) continue;
    list = next;
    saved += 1;
  }
  if (saved === 0) return 0;
  map[robotId] = list;
  if (!writeStore(store, map)) return 0;
  notifyVersionChange();
  return saved;
}

/**
 * Put one point at the top of a robot's list and apply the cap rules.
 * Above the limit, oldest automatic points are dropped before oldest named points.
 * Returns null when an automatic point cannot fit without removing named points.
 */
function insertVersion(list: RobotVersion[], version: RobotVersion): RobotVersion[] | null {
  let next = [version, ...list].sort((a, b) => b.createdAt - a.createdAt);
  if (next.length > MAX_VERSIONS_PER_ROBOT) {
    const oldestFirst = (items: RobotVersion[]) => items.slice().sort((a, b) => a.createdAt - b.createdAt);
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
  return next.length > MAX_VERSIONS_PER_ROBOT ? null : next;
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
  const next = insertVersion(map[robotId] ?? [], version);
  if (!next) return null;
  map[robotId] = next;
  if (!writeStore(store, map)) return null;
  notifyVersionChange();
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
  if (!writeStore(store, map)) return false;
  notifyVersionChange();
  return true;
}

/** Forget every restore point for a robot, for example when it is removed for good. */
export function forgetVersions(robotId: string, storage?: VersionStorage | null): void {
  if (!robotId) return;
  const store = resolveStorage(storage);
  if (!store) return;
  const map = readStore(store);
  if (!(robotId in map)) return;
  delete map[robotId];
  if (writeStore(store, map)) notifyVersionChange();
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

type VersionChangeListener = () => void;
const versionChangeListeners = new Set<VersionChangeListener>();

/** Hear about restore point changes in this tab, so live sync can upload them. */
export function subscribeVersionChanges(listener: VersionChangeListener): () => void {
  versionChangeListeners.add(listener);
  return () => {
    versionChangeListeners.delete(listener);
  };
}

function notifyVersionChange(): void {
  for (const listener of [...versionChangeListeners]) {
    try {
      listener();
    } catch {
      // One bad listener must not stop the save or the other listeners.
    }
  }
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
