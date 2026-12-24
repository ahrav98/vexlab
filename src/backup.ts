import { cleanChatList } from './clipboard';
import type { ChatMsg } from './clipboard';
import { cleanRobotPathBook } from './pathStore';
import type { PathRouteBook } from './pathStore';
import { cloneRobot, newId, normalizeRobot, uniqueRobotName } from './storage';
import type { AppState } from './storage';
import type { Robot } from './types';

export const BACKUP_APP = 'VEX Lab';
export const BACKUP_VERSION = 1;

/** Make a backup file with all robots, chats, saved routes, and field marks. */
export function buildBackup(
  state: AppState,
  chats: Record<string, ChatMsg[]>,
  paths: Record<string, PathRouteBook> = {},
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
    },
    null,
    2,
  );
}

export type BackupResult =
  | { ok: true; robots: Robot[]; chats: Record<string, ChatMsg[]>; paths: Record<string, PathRouteBook> }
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
  const raw = data as { version?: unknown; robots?: unknown; chats?: unknown; paths?: unknown };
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
  return { ok: true, robots, chats, paths };
}

export interface PendingBackupRobot {
  robot: Robot;
  id: string;
  chats: ChatMsg[] | null;
  pathBook: PathRouteBook | null;
}

/** Prepare a parsed backup for the latest app state, with new ids for each added robot. */
export function prepareBackupRestore(parsed: Extract<BackupResult, { ok: true }>): PendingBackupRobot[] {
  return parsed.robots.map((robot) => {
    const oldChats = parsed.chats[robot.id];
    return {
      robot,
      id: newId(),
      chats: oldChats && oldChats.length > 0 ? cleanChatList(oldChats) : null,
      pathBook: parsed.paths[robot.id] ?? null,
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

/** Pack a robot into a short text for a share link. Saved programs and chat stay private. */
export function encodeShareRobot(robot: Robot): string {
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
      })),
      ...(robot.hardware ? { hardware: robot.hardware } : {}),
    },
  };
  return toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
}

/** Build a link that opens a copy of the robot, for example https://host/#share=... */
export function buildShareLink(robot: Robot, base?: string): string {
  const rawBase =
    base ?? (typeof location !== 'undefined' ? location.origin + location.pathname : 'https://vexlab.local/');
  const cleanBase = rawBase.split('#')[0];
  return `${cleanBase}#share=${encodeShareRobot(robot)}`;
}

/** Read a shared robot from a link hash such as "#share=...". Returns null when the data is bad. */
export function parseShareHash(hash: string): Robot | null {
  if (!hash) return null;
  const clean = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!clean.startsWith('share=')) return null;
  const token = clean.slice('share='.length);
  if (!token || token.length > 200000) return null;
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
