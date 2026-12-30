import { cleanChatList } from './clipboard';
import type { ChatMsg } from './clipboard';
import { ROUTE_FILE_KIND, cleanRobotPathBook } from './pathStore';
import type { PathRouteBook } from './pathStore';
import { cloneRobot, newId, normalizeRobot, uniqueRobotName } from './storage';
import type { AppState } from './storage';
import { cleanVersionMap } from './versionStore';
import type { RobotVersion } from './versionStore';
import type { Robot, SavedProgram } from './types';

export const BACKUP_APP = 'VEX Lab';
/** Backup file version. Version 2 adds the restore points for each robot. */
export const BACKUP_VERSION = 2;
export const ROBOT_FILE_KIND = 'robot';
export const ROBOT_FILE_VERSION = 1;
/** Largest robot file the app accepts, in bytes. */
export const ROBOT_FILE_MAX_BYTES = 4_000_000;
/** Largest backup file the app loads back, in bytes. Backups can hold restore points. */
export const BACKUP_MAX_BYTES = 20_000_000;
/** Browser storage key for the time of the last backup file saved on this device. */
export const LAST_BACKUP_KEY = 'vexlab.lastBackupAt.v1';

/** Small storage shape used for the last backup time. localStorage and test fakes fit. */
export type BackupStampStorage = Pick<Storage, 'getItem' | 'setItem'>;

function backupStampStorage(storage?: BackupStampStorage | null): BackupStampStorage | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Time of the last backup file saved on this device (ms since epoch), or null when none was saved. */
export function loadLastBackupAt(storage?: BackupStampStorage | null): number | null {
  const store = backupStampStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(LAST_BACKUP_KEY);
    if (!raw) return null;
    const ts = Number(raw);
    return Number.isFinite(ts) && ts > 0 ? ts : null;
  } catch {
    return null;
  }
}

/**
 * Remember when a backup file was saved on this device.
 * Returns the time even when browser storage is full or blocked, so the page can show it for this session.
 */
export function recordBackupSaved(now = Date.now(), storage?: BackupStampStorage | null): number {
  const ts = Number.isFinite(now) && now > 0 ? now : Date.now();
  const store = backupStampStorage(storage);
  if (store) {
    try {
      store.setItem(LAST_BACKUP_KEY, String(ts));
    } catch {
      // Storage is full or blocked. The time still shows for this session.
    }
  }
  return ts;
}

/** Make a backup file with all robots, chats, saved routes, field marks, and restore points. */
export function buildBackup(
  state: AppState,
  chats: Record<string, ChatMsg[]>,
  paths: Record<string, PathRouteBook> = {},
  versions: Record<string, RobotVersion[]> = {},
): string {
  const cleanPaths: Record<string, PathRouteBook> = {};
  for (const robot of state.robots) {
    const book = paths[robot.id];
    if (!book) continue;
    const cleaned = cleanRobotPathBook(robot, book);
    if (cleaned) cleanPaths[robot.id] = cleaned;
  }
  return JSON.stringify(
    {
      app: BACKUP_APP,
      version: BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      robots: state.robots,
      chats,
      paths: cleanPaths,
      versions: cleanVersionMap(versions, state.robots),
    },
    null,
    2,
  );
}

export type BackupResult =
  | {
      ok: true;
      robots: Robot[];
      chats: Record<string, ChatMsg[]>;
      paths: Record<string, PathRouteBook>;
      versions: Record<string, RobotVersion[]>;
    }
  | { ok: false; error: string };

/** Read a backup file and check every robot, chat message, and saved route. */
export function parseBackup(text: string): BackupResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'That file is not a VEX Lab backup. It is not valid JSON.' };
  }
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'That file is not a VEX Lab backup.' };
  }
  const raw = data as { version?: unknown; robots?: unknown; chats?: unknown; paths?: unknown; versions?: unknown };
  if (typeof raw.version === 'number' && raw.version > BACKUP_VERSION) {
    return { ok: false, error: 'That backup came from a newer version of VEX Lab. Update the app and try again.' };
  }
  if (!Array.isArray(raw.robots)) {
    return { ok: false, error: 'That file is not a VEX Lab backup. It has no robot list.' };
  }
  const robots: Robot[] = [];
  for (const item of raw.robots.slice(0, 200)) {
    const robot = normalizeRobot(item);
    if (robot) robots.push(robot);
  }
  if (robots.length === 0) {
    return { ok: false, error: 'This backup has no usable robots in it.' };
  }
  const chats: Record<string, ChatMsg[]> = {};
  if (raw.chats && typeof raw.chats === 'object') {
    for (const [robotId, list] of Object.entries(raw.chats as Record<string, unknown>)) {
      if (typeof robotId !== 'string' || !robotId) continue;
      const cleaned = cleanChatList(list);
      if (cleaned.length > 0) chats[robotId] = cleaned;
    }
  }
  const paths: Record<string, PathRouteBook> = {};
  if (raw.paths && typeof raw.paths === 'object' && !Array.isArray(raw.paths)) {
    const robotsById = new Map(robots.map((robot) => [robot.id, robot]));
    for (const [robotId, rawBook] of Object.entries(raw.paths as Record<string, unknown>)) {
      const robot = robotsById.get(robotId);
      if (!robot) continue;
      const cleaned = cleanRobotPathBook(robot, rawBook);
      if (cleaned) paths[robotId] = cleaned;
    }
  }
  const versions = cleanVersionMap(raw.versions, robots);
  return { ok: true, robots, chats, paths, versions };
}

export interface PendingBackupRobot {
  robot: Robot;
  id: string;
  chats: ChatMsg[] | null;
  pathBook: PathRouteBook | null;
  /** Restore points that belong to this robot, from an older backup version or a newer one. */
  versions: RobotVersion[] | null;
}

/** Prepare a parsed backup for the latest app state, with new ids for each added robot. */
export function prepareBackupRestore(parsed: Extract<BackupResult, { ok: true }>): PendingBackupRobot[] {
  return parsed.robots.map((robot) => {
    const oldChats = parsed.chats[robot.id];
    const oldVersions = parsed.versions[robot.id];
    return {
      robot,
      id: newId(),
      chats: oldChats && oldChats.length > 0 ? cleanChatList(oldChats) : null,
      pathBook: parsed.paths[robot.id] ?? null,
      versions: oldVersions && oldVersions.length > 0 ? oldVersions : null,
    };
  });
}

/** Add backup chats to the latest chat map and keep all current chats. */
export function mergeBackupChats(
  chats: Record<string, ChatMsg[]>,
  pending: PendingBackupRobot[],
): Record<string, ChatMsg[]> {
  const next = { ...chats };
  for (const item of pending) {
    if (item.chats) next[item.id] = item.chats;
  }
  return next;
}

/** Make one robot file with the build, hardware, programs, and saved routes of one robot. */
export function buildRobotFile(robot: Robot, pathBook?: PathRouteBook | null): string {
  const cleanBook = pathBook ? cleanRobotPathBook(robot, pathBook) : null;
  return JSON.stringify(
    {
      app: BACKUP_APP,
      kind: ROBOT_FILE_KIND,
      version: ROBOT_FILE_VERSION,
      exportedAt: new Date().toISOString(),
      robot: cloneRobot(robot),
      paths: cleanBook,
    },
    null,
    2,
  );
}

export type RobotFileParseResult =
  | { ok: true; robot: Robot; pathBook: PathRouteBook | null }
  | { ok: false; error: string };

/** Read one robot file, clean the robot and programs, and fit its routes to the robot field. */
export function parseRobotFile(text: string): RobotFileParseResult {
  if (typeof text !== 'string') {
    return { ok: false, error: 'That file is not a VEX Lab robot file.' };
  }
  if (text.length > ROBOT_FILE_MAX_BYTES) {
    return { ok: false, error: 'That robot file is too large. Use a VEX Lab robot file under 4 MB.' };
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'That file is not a VEX Lab robot file. It is not valid JSON.' };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: 'That file is not a VEX Lab robot file.' };
  }
  const raw = data as Record<string, unknown>;
  if (raw.app !== BACKUP_APP || raw.kind !== ROBOT_FILE_KIND) {
    if (raw.app === BACKUP_APP && raw.kind === undefined && Array.isArray(raw.robots)) {
      return {
        ok: false,
        error: 'That file is a VEX Lab backup, not a robot file. Use Add robots from a file in My robots to open it.',
      };
    }
    if (raw.app === BACKUP_APP && raw.kind === ROUTE_FILE_KIND) {
      return { ok: false, error: 'That file is a Path planner route file, not a robot file.' };
    }
    return { ok: false, error: 'That file is not a VEX Lab robot file.' };
  }
  if (typeof raw.version === 'number' && raw.version > ROBOT_FILE_VERSION) {
    return { ok: false, error: 'That robot file came from a newer version of VEX Lab. Update the app and try again.' };
  }
  if (!raw.robot || typeof raw.robot !== 'object' || Array.isArray(raw.robot)) {
    return { ok: false, error: 'This robot file has no robot in it.' };
  }
  const robot = normalizeRobot(raw.robot);
  if (!robot) {
    return { ok: false, error: 'This robot file has no usable robot in it.' };
  }
  const pathBook = raw.paths ? cleanRobotPathBook(robot, raw.paths) : null;
  return { ok: true, robot, pathBook };
}

/** Add backup robots to the latest robot list with unique names. */
export function mergeBackupRobots(robots: Robot[], pending: PendingBackupRobot[], now = Date.now()): Robot[] {
  const names = robots.map((r) => r.name);
  const added: Robot[] = [];
  for (const item of pending) {
    const name = uniqueRobotName(item.robot.name, names);
    names.push(name);
    added.push({ ...cloneRobot(item.robot), id: item.id, name, createdAt: now, updatedAt: now });
  }
  return [...robots, ...added];
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const clean = text.replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** Longest share token the app accepts, in URL-safe base64 characters. */
export const SHARE_TOKEN_MAX = 200000;

export interface ShareOptions {
  /** Also put the robot's saved programs in the link. Off by default. */
  includePrograms?: boolean;
}

/** Clean saved programs for a share link. Undo records and chat stay private. */
function sharePrograms(robot: Robot): SavedProgram[] {
  const list = Array.isArray(robot.programs) ? robot.programs : [];
  if (list.length === 0) return [];
  const cleaned = normalizeRobot({ parts: [], programs: list });
  if (!cleaned) return [];
  return cleaned.programs.slice(0, 30).map(({ undoFix: _undoFix, ...rest }) => rest);
}

/** Pack a robot into a short text for a share link. By default saved programs and chat stay private. */
export function encodeShareRobot(robot: Robot, includePrograms = false): string {
  const programs = includePrograms ? sharePrograms(robot) : [];
  const payload = {
    v: 1,
    robot: {
      name: robot.name,
      parts: robot.parts.map((p) => ({
        partId: p.partId,
        x: p.x,
        y: p.y,
        rotation: p.rotation,
        label: p.label,
        port: p.port,
        ...(p.role ? { role: p.role } : {}),
        ...(p.threeWirePort ? { threeWirePort: p.threeWirePort } : {}),
      })),
      ...(robot.hardware ? { hardware: robot.hardware } : {}),
      ...(robot.layoutApproximate ? { layoutApproximate: true } : {}),
      ...(programs.length > 0 ? { programs } : {}),
    },
  };
  return toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
}

/** Build a link that opens a copy of the robot, for example https://host/#share=... */
export function buildShareLink(robot: Robot, base?: string, opts: ShareOptions | boolean = {}): string {
  const includePrograms = typeof opts === 'boolean' ? opts : Boolean(opts?.includePrograms);
  const rawBase =
    base ?? (typeof location !== 'undefined' ? location.origin + location.pathname : 'https://vexlab.local/');
  const cleanBase = rawBase.split('#')[0];
  return `${cleanBase}#share=${encodeShareRobot(robot, includePrograms)}`;
}

/** True when a link with the robot and its saved programs fits under the share link limit. */
export function canSharePrograms(robot: Robot): boolean {
  return encodeShareRobot(robot, true).length <= SHARE_TOKEN_MAX;
}

/** Read a shared robot from a link hash such as "#share=...". Returns null when the data is bad. */
export function parseShareHash(hash: string): Robot | null {
  if (!hash) return null;
  const clean = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!clean.startsWith('share=')) return null;
  const token = clean.slice('share='.length);
  if (!token || token.length > SHARE_TOKEN_MAX) return null;
  try {
    const bytes = fromBase64Url(token);
    const data = JSON.parse(new TextDecoder().decode(bytes)) as { v?: unknown; robot?: unknown };
    if (!data || typeof data !== 'object' || !data.robot) return null;
    return normalizeRobot(data.robot);
  } catch {
    return null;
  }
}

/** Make a safe file name from a robot or program name. */
export function safeFilename(name: string, fallback: string): string {
  const clean = (name || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return clean || fallback;
}

/** Save text as a file in the browser. */
export function downloadText(filename: string, text: string, mime = 'text/plain'): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
