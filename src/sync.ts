import { cleanChatList } from './clipboard';
import type { ChatMsg } from './clipboard';
import { cleanRobotPathBook } from './pathStore';
import type { PathRouteBook } from './pathStore';
import { cloneRobot, createRobot, newId, normalizeRobot, uniqueRobotName } from './storage';
import type { AppState } from './storage';
import { cleanVersionMap, mergeVersionLists } from './versionStore';
import type { RobotVersion } from './versionStore';
import type { Robot } from './types';

/**
 * Client helpers and API calls for same-account live sync.
 * The server routes live at /api/sync/* and use an HttpOnly session cookie.
 */

/** Role of an account in the workspace it is signed in to. */
export type SyncWorkspaceRole = 'owner' | 'editor' | 'viewer';

/** Which workspace an account uses, and what it may do there. */
export interface SyncWorkspaceAccess {
  ownerName: string;
  /** True workspace owner name. Members see the owner's name here. */
  role: SyncWorkspaceRole;
}

export interface SyncUser {
  name: string;
  /** Workspace the account is using. Missing means the account's own workspace. */
  workspace?: SyncWorkspaceAccess;
}

/** Largest workspace upload the sync server accepts, in bytes. */
export const SYNC_MAX_STATE_BYTES = 1_500_000;

/** Read the workspace access from a server reply. Returns undefined when it is missing or bad. */
export function parseWorkspaceAccess(raw: unknown): SyncWorkspaceAccess | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const data = raw as Record<string, unknown>;
  const ownerName = typeof data.ownerName === 'string' ? data.ownerName.trim() : '';
  const role = data.role;
  if (!ownerName || ownerName.length > 80) return undefined;
  if (role !== 'owner' && role !== 'editor' && role !== 'viewer') return undefined;
  return { ownerName, role };
}

/** Workspace access for a signed-in user. Older servers send no workspace, so that means the own workspace. */
export function workspaceAccessFor(user: SyncUser | null | undefined): SyncWorkspaceAccess | null {
  if (!user) return null;
  return user.workspace ?? { ownerName: user.name, role: 'owner' };
}

/** Parse one user from a server reply. Returns null when it has no name. */
export function parseSyncUser(raw: unknown): SyncUser | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  const name = data.name;
  if (typeof name !== 'string' || !name.trim()) return null;
  const workspace = parseWorkspaceAccess(data.workspace);
  return { name: name.trim(), ...(workspace ? { workspace } : {}) };
}

/** The part of the app that is shared between a phone and a computer. */
export interface SyncWorkspace {
  robots: Robot[];
  currentId: string;
  paths: Record<string, PathRouteBook>;
  /** AI chats for each robot. Sent only when the extra sync option is on. */
  chats?: Record<string, ChatMsg[]>;
  /** Restore points for each robot. Sent only when the extra sync option is on. */
  versions?: Record<string, RobotVersion[]>;
}

/** Extra data for the workspace snapshot: AI chats and restore points. */
export interface SyncExtraData {
  chats: Record<string, ChatMsg[]>;
  versions: Record<string, RobotVersion[]>;
}

export type SyncStatus = 'checking' | 'signed-out' | 'connecting' | 'live' | 'offline';

const OFFLINE_ERROR = 'The sync server did not answer. Check your connection and try again.';

async function readJson(res: Response): Promise<any> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function sendJson(
  method: 'POST' | 'PUT',
  path: string,
  body?: unknown,
): Promise<{ status: number; data: any }> {
  try {
    const res = await fetch(`/api/sync${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await readJson(res) };
  } catch {
    return { status: 0, data: { ok: false, error: OFFLINE_ERROR } };
  }
}

export type AuthResult = { ok: true; user: SyncUser } | { ok: false; error: string };

function authResult(status: number, data: any): AuthResult {
  if (status >= 200 && status < 300) {
    const user = parseSyncUser(data?.user);
    if (user) return { ok: true, user };
  }
  const error = typeof data?.error === 'string' && data.error ? data.error : OFFLINE_ERROR;
  return { ok: false, error };
}

/** Message for a failed sync request, or the offline text when the reply carries none. */
function errorText(data: any, fallback = OFFLINE_ERROR): string {
  return typeof data?.error === 'string' && data.error ? data.error : fallback;
}

export async function syncRegister(name: string, password: string): Promise<AuthResult> {
  const res = await sendJson('POST', '/register', { name, password });
  return authResult(res.status, res.data);
}

export async function syncLogin(name: string, password: string): Promise<AuthResult> {
  const res = await sendJson('POST', '/login', { name, password });
  return authResult(res.status, res.data);
}

export interface LogoutResult {
  ok: boolean;
  error?: string;
}

export async function syncLogout(): Promise<LogoutResult> {
  const res = await sendJson('POST', '/logout');
  // 401 means the server session is already gone, so this device is signed out too.
  if (res.status === 401 || (res.status >= 200 && res.status < 300)) return { ok: true };
  return {
    ok: false,
    error: typeof res.data?.error === 'string' && res.data.error ? res.data.error : OFFLINE_ERROR,
  };
}

export type MeResult = { ok: true; user: SyncUser | null } | { ok: false; error: string };

export async function syncMe(): Promise<MeResult> {
  try {
    const res = await fetch('/api/sync/me', { credentials: 'same-origin', cache: 'no-store' });
    const data = await readJson(res);
    if (!res.ok) return { ok: false, error: errorText(data) };
    if (data?.user === null || data?.user === undefined) return { ok: true, user: null };
    const user = parseSyncUser(data.user);
    return user ? { ok: true, user } : { ok: false, error: 'The sync server sent a reply the app could not read.' };
  } catch {
    return { ok: false, error: OFFLINE_ERROR };
  }
}

export interface SyncStorageInfo {
  /** True when the server keeps accounts and workspaces on a persistent disk. */
  persistent: boolean;
}

/** Ask the server if accounts and workspaces on it survive a restart or update. Null when it gives no answer. */
export async function syncStorageInfo(): Promise<SyncStorageInfo | null> {
  try {
    const res = await fetch('/api/sync/storage', { credentials: 'same-origin', cache: 'no-store' });
    const data = await readJson(res);
    if (!res.ok || data?.ok !== true || typeof data.persistent !== 'boolean') return null;
    return { persistent: data.persistent };
  } catch {
    return null;
  }
}

export interface RemoteWorkspace {
  revision: number;
  state: unknown;
  updatedAt: number | null;
}

export type GetStateResult =
  | { ok: true; data: RemoteWorkspace }
  | { ok: false; status: number; error: string };

export async function syncGetState(): Promise<GetStateResult> {
  try {
    const res = await fetch('/api/sync/state', { credentials: 'same-origin', cache: 'no-store' });
    const data = await readJson(res);
    if (!res.ok) {
      return { ok: false, status: res.status, error: typeof data?.error === 'string' ? data.error : OFFLINE_ERROR };
    }
    return {
      ok: true,
      data: {
        revision: typeof data?.revision === 'number' && Number.isFinite(data.revision) ? data.revision : 0,
        state: data?.state ?? null,
        updatedAt: typeof data?.updatedAt === 'number' && Number.isFinite(data.updatedAt) ? data.updatedAt : null,
      },
    };
  } catch {
    return { ok: false, status: 0, error: OFFLINE_ERROR };
  }
}

export type PutStateResult =
  | { ok: true; revision: number; updatedAt: number | null }
  | { ok: false; conflict: true; revision: number; state: unknown; updatedAt: number | null }
  | { ok: false; conflict: false; status: number; error: string };

export async function syncPutState(baseRevision: number, state: SyncWorkspace): Promise<PutStateResult> {
  const res = await sendJson('PUT', '/state', { baseRevision, state });
  if (res.status >= 200 && res.status < 300 && res.data?.ok === true) {
    const revision = typeof res.data.revision === 'number' ? res.data.revision : baseRevision + 1;
    const updatedAt = typeof res.data.updatedAt === 'number' && Number.isFinite(res.data.updatedAt) ? res.data.updatedAt : null;
    return { ok: true, revision, updatedAt };
  }
  if (res.status === 409) {
    return {
      ok: false,
      conflict: true,
      revision: typeof res.data?.revision === 'number' ? res.data.revision : baseRevision,
      state: res.data?.state ?? null,
      updatedAt: typeof res.data?.updatedAt === 'number' ? res.data.updatedAt : null,
    };
  }
  const error = typeof res.data?.error === 'string' && res.data.error ? res.data.error : OFFLINE_ERROR;
  return { ok: false, conflict: false, status: res.status, error };
}

/* ---------- Sync size, old chats, and team workspace ---------- */

/** Bytes of a workspace snapshot when sent as JSON, close to what the server receives. */
export function syncWorkspaceBytes(workspace: SyncWorkspace): number {
  try {
    return new TextEncoder().encode(JSON.stringify(workspace)).length;
  } catch {
    return 0;
  }
}

/** Short text for a byte count: "0 KB", "412 KB", "1.5 MB". */
export function formatSyncBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  const mb = bytes / 1_000_000;
  const text = mb >= 10 ? String(Math.round(mb)) : mb.toFixed(2).replace(/\.?0+$/, '');
  return `${text} MB`;
}

/**
 * Keep only the newest messages for each robot. Lists stay in their saved order.
 * Returns the same map when nothing was removed.
 */
export function trimChatMap(
  chats: Record<string, ChatMsg[]>,
  keepPerRobot = 10,
): { chats: Record<string, ChatMsg[]>; removed: number } {
  const rounded = Math.floor(Number(keepPerRobot));
  const keep = Number.isFinite(rounded) ? Math.max(1, Math.min(80, rounded)) : 10;
  let removed = 0;
  let changed = false;
  const out: Record<string, ChatMsg[]> = {};
  for (const [robotId, list] of Object.entries(chats ?? {})) {
    if (!Array.isArray(list)) {
      changed = true;
      continue;
    }
    if (list.length > keep) {
      removed += list.length - keep;
      changed = true;
      out[robotId] = list.slice(-keep);
    } else if (list.length > 0) {
      out[robotId] = list;
    } else {
      changed = true;
    }
  }
  return { chats: changed ? out : chats, removed };
}

export type TeamRole = 'editor' | 'viewer';

export interface TeamMember {
  name: string;
  role: TeamRole;
  joinedAt: number;
}

export interface TeamInvite {
  code: string;
  role: TeamRole;
  createdAt: number;
}

/** Team workspace details for the Sync window. */
export interface TeamInfo {
  ownerName: string;
  role: SyncWorkspaceRole;
  members: TeamMember[];
  invites: TeamInvite[];
}

function parseTeamRole(value: unknown): TeamRole | null {
  return value === 'editor' || value === 'viewer' ? value : null;
}

function finiteTime(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Check one team workspace reply and return a safe copy, or null when it is not usable. */
export function parseTeamInfo(raw: unknown): TeamInfo | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  const ownerName = typeof data.ownerName === 'string' ? data.ownerName.trim() : '';
  const role = data.role;
  if (!ownerName) return null;
  if (role !== 'owner' && role !== 'editor' && role !== 'viewer') return null;
  const members: TeamMember[] = [];
  if (Array.isArray(data.members)) {
    for (const item of data.members) {
      if (!item || typeof item !== 'object') continue;
      const m = item as Record<string, unknown>;
      const name = typeof m.name === 'string' ? m.name.trim() : '';
      const memberRole = parseTeamRole(m.role);
      if (!name || !memberRole) continue;
      members.push({ name, role: memberRole, joinedAt: finiteTime(m.joinedAt) });
    }
  }
  const invites: TeamInvite[] = [];
  if (Array.isArray(data.invites)) {
    for (const item of data.invites) {
      if (!item || typeof item !== 'object') continue;
      const inv = item as Record<string, unknown>;
      const code = typeof inv.code === 'string' ? inv.code.trim() : '';
      const inviteRole = parseTeamRole(inv.role);
      if (!code || !inviteRole) continue;
      invites.push({ code, role: inviteRole, createdAt: finiteTime(inv.createdAt) });
    }
  }
  return { ownerName, role, members, invites };
}

const BAD_REPLY = 'The sync server sent a reply the app could not read.';

export type TeamResult = { ok: true; team: TeamInfo } | { ok: false; status: number; error: string };

export async function syncGetTeam(): Promise<TeamResult> {
  try {
    const res = await fetch('/api/sync/team', { credentials: 'same-origin', cache: 'no-store' });
    const data = await readJson(res);
    if (!res.ok) return { ok: false, status: res.status, error: errorText(data) };
    const team = parseTeamInfo(data?.workspace);
    if (!team) return { ok: false, status: res.status, error: BAD_REPLY };
    return { ok: true, team };
  } catch {
    return { ok: false, status: 0, error: OFFLINE_ERROR };
  }
}

export type InviteResult = { ok: true; invite: TeamInvite } | { ok: false; error: string };

export async function syncCreateInvite(role: TeamRole): Promise<InviteResult> {
  const res = await sendJson('POST', '/invites', { role });
  if (res.status >= 200 && res.status < 300 && res.data?.ok === true) {
    const raw = res.data?.invite;
    const code = typeof raw?.code === 'string' ? raw.code.trim() : '';
    const inviteRole = parseTeamRole(raw?.role);
    if (code && inviteRole) {
      return { ok: true, invite: { code, role: inviteRole, createdAt: finiteTime(raw?.createdAt) } };
    }
  }
  return { ok: false, error: errorText(res.data) };
}

/** Result of a sync action that needs no data back. */
export interface SimpleResult {
  ok: boolean;
  error?: string;
}

async function postOk(path: string, body?: unknown): Promise<SimpleResult> {
  const res = await sendJson('POST', path, body);
  if (res.status >= 200 && res.status < 300 && res.data?.ok === true) return { ok: true };
  return { ok: false, error: errorText(res.data) };
}

export async function syncRevokeInvite(code: string): Promise<SimpleResult> {
  return postOk('/invites/revoke', { code });
}

export async function syncSetMemberRole(name: string, role: TeamRole): Promise<SimpleResult> {
  return postOk('/members/role', { name, role });
}

export async function syncRemoveMember(name: string): Promise<SimpleResult> {
  return postOk('/members/remove', { name });
}

export type JoinResult = { ok: true; workspace: SyncWorkspaceAccess } | { ok: false; error: string };

export async function syncJoinTeam(code: string): Promise<JoinResult> {
  const res = await sendJson('POST', '/join', { code: typeof code === 'string' ? code.trim() : '' });
  if (res.status >= 200 && res.status < 300 && res.data?.ok === true) {
    const workspace = parseWorkspaceAccess(res.data?.workspace);
    if (workspace) return { ok: true, workspace };
  }
  return { ok: false, error: errorText(res.data) };
}

export async function syncLeaveTeam(): Promise<SimpleResult> {
  return postOk('/team/leave');
}

export type PasswordResult = { ok: true; signedOutOthers: number } | { ok: false; error: string };

export async function syncChangePassword(currentPassword: string, newPassword: string): Promise<PasswordResult> {
  const res = await sendJson('POST', '/password', { currentPassword, newPassword });
  if (res.status >= 200 && res.status < 300 && res.data?.ok === true) {
    const n = Number(res.data?.signedOutOthers);
    return { ok: true, signedOutOthers: Number.isFinite(n) && n > 0 ? Math.round(n) : 0 };
  }
  return { ok: false, error: errorText(res.data) };
}

export type LogoutOthersResult = { ok: true; signedOut: number } | { ok: false; error: string };

export async function syncLogoutOthers(): Promise<LogoutOthersResult> {
  const res = await sendJson('POST', '/logout-others');
  if (res.status >= 200 && res.status < 300 && res.data?.ok === true) {
    const n = Number(res.data?.signedOut);
    return { ok: true, signedOut: Number.isFinite(n) && n > 0 ? Math.round(n) : 0 };
  }
  return { ok: false, error: errorText(res.data) };
}

export async function syncDeleteAccount(password: string): Promise<SimpleResult> {
  return postOk('/delete-account', { password });
}

/**
 * Build the workspace snapshot that is saved to the account.
 * With extras, AI chats and restore points for the robots in the workspace are added.
 */
export function buildSyncWorkspace(
  state: AppState,
  paths: Record<string, PathRouteBook>,
  extras?: SyncExtraData,
): SyncWorkspace {
  const base: SyncWorkspace = { robots: state.robots, currentId: state.currentId, paths };
  if (!extras) return base;
  const ids = new Set(state.robots.map((robot) => robot.id));
  const chats: Record<string, ChatMsg[]> = {};
  for (const [robotId, list] of Object.entries(extras.chats)) {
    if (!ids.has(robotId)) continue;
    const clean = cleanChatList(list);
    if (clean.length > 0) chats[robotId] = clean;
  }
  return { ...base, chats, versions: cleanVersionMap(extras.versions, state.robots) };
}

/** True when a route book holds more than the untouched starter route. */
function pathBookHasContent(book: PathRouteBook): boolean {
  if (!book || !Array.isArray(book.routes) || book.routes.length === 0) return false;
  if (book.routes.length > 1) return true;
  const route = book.routes[0];
  if (!route || route.name !== 'Route 1') return true;
  const plan = route.plan;
  const waypoints = Array.isArray(plan?.waypoints) ? plan.waypoints.length : 0;
  const marks = Array.isArray(plan?.marks) ? plan.marks.length : 0;
  return waypoints > 1 || marks > 0;
}

/**
 * True when this device still has only the starter robot and no real work.
 * A new phone can load the account's robots in this state without losing anything.
 */
export function isPristineWorkspace(state: AppState, paths: Record<string, PathRouteBook> = {}): boolean {
  if (state.robots.length !== 1) return false;
  const robot = state.robots[0];
  const empty = robot.parts.length === 0 && (robot.programs?.length ?? 0) === 0 && !robot.hardware;
  if (!empty || robot.name !== 'My First Robot') return false;
  return !Object.values(paths).some(pathBookHasContent);
}

/** Check synced data from the server and make it safe to use. Returns null when it has no usable robot. */
export function sanitizeSyncedWorkspace(raw: unknown): SyncWorkspace | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  if (!Array.isArray(data.robots)) return null;
  const robots: Robot[] = [];
  const ids = new Set<string>();
  for (const item of data.robots.slice(0, 50)) {
    const robot = normalizeRobot(item);
    if (!robot) continue;
    if (ids.has(robot.id)) robot.id = newId();
    ids.add(robot.id);
    robots.push(robot);
  }
  if (robots.length === 0) return null;
  const currentId = typeof data.currentId === 'string' && ids.has(data.currentId) ? data.currentId : robots[0].id;
  const paths: Record<string, PathRouteBook> = {};
  const rawPaths = data.paths;
  if (rawPaths && typeof rawPaths === 'object' && !Array.isArray(rawPaths)) {
    for (const robot of robots) {
      const rawBook = (rawPaths as Record<string, unknown>)[robot.id];
      if (rawBook === undefined) continue;
      const book = cleanRobotPathBook(robot, rawBook);
      if (book) paths[robot.id] = book;
    }
  }
  const out: SyncWorkspace = { robots, currentId, paths };
  const rawChats = data.chats;
  if (rawChats !== undefined && rawChats !== null && typeof rawChats === 'object' && !Array.isArray(rawChats)) {
    const chats: Record<string, ChatMsg[]> = {};
    for (const robot of robots) {
      const rawList = (rawChats as Record<string, unknown>)[robot.id];
      if (rawList === undefined) continue;
      const clean = cleanChatList(rawList);
      if (clean.length > 0) chats[robot.id] = clean;
    }
    out.chats = chats;
  }
  const rawVersions = data.versions;
  if (rawVersions !== undefined && rawVersions !== null && typeof rawVersions === 'object' && !Array.isArray(rawVersions)) {
    out.versions = cleanVersionMap(rawVersions, robots);
  }
  return out;
}

/** What this device last saved to or loaded from an account. Keeps accounts apart on a shared device. */
export interface DeviceSyncMemory {
  user: string;
  /** Robot id → the updatedAt value of the copy that was last in sync. */
  robots: Record<string, number>;
  /** Robot id → the route book JSON of the copy that was last in sync. */
  paths: Record<string, string>;
  /** The open robot when this browser was last in sync. */
  currentId?: string;
}

export const SYNC_DEVICE_KEY = 'vexlab.sync.device.v1';

/** Describe a workspace that is in sync with an account, so later local edits can be told apart. */
export function deviceMemoryFor(user: string, workspace: SyncWorkspace): DeviceSyncMemory {
  const robots: Record<string, number> = {};
  for (const robot of workspace.robots) robots[robot.id] = robot.updatedAt;
  const paths: Record<string, string> = {};
  for (const [id, book] of Object.entries(workspace.paths)) paths[id] = JSON.stringify(book);
  return { user, robots, paths, currentId: workspace.currentId };
}

/** Read the last synced copy record for this browser. Returns null when it is missing or bad. */
export function readDeviceMemory(): DeviceSyncMemory | null {
  try {
    const raw = localStorage.getItem(SYNC_DEVICE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as unknown;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const d = data as Record<string, unknown>;
    if (typeof d.user !== 'string' || !d.user) return null;
    const robots: Record<string, number> = {};
    if (d.robots && typeof d.robots === 'object' && !Array.isArray(d.robots)) {
      for (const [id, at] of Object.entries(d.robots as Record<string, unknown>)) {
        if (typeof at === 'number' && Number.isFinite(at)) robots[id] = at;
      }
    }
    const paths: Record<string, string> = {};
    if (d.paths && typeof d.paths === 'object' && !Array.isArray(d.paths)) {
      for (const [id, json] of Object.entries(d.paths as Record<string, unknown>)) {
        if (typeof json === 'string') paths[id] = json;
      }
    }
    return {
      user: d.user,
      robots,
      paths,
      ...(typeof d.currentId === 'string' && d.currentId ? { currentId: d.currentId } : {}),
    };
  } catch {
    return null;
  }
}

/** Remember what this browser last had in sync with an account. */
export function writeDeviceMemory(memory: DeviceSyncMemory): void {
  try {
    localStorage.setItem(SYNC_DEVICE_KEY, JSON.stringify(memory));
  } catch {
    // Storage is blocked or full. Sign-in still works, without the extra local-edit check.
  }
}

/** Result of combining a newer account copy with local work. */
export interface MergeOutcome {
  state: SyncWorkspace;
  /** True when the merged copy has local work that the account copy did not have. */
  changed: boolean;
  /** Names of robots whose local edit was replaced by a newer account copy. */
  dropped: string[];
}

/** Robot fields that count as work; timestamps are left out. */
function robotWorkKey(robot: Robot): string {
  return JSON.stringify({
    name: robot.name,
    parts: robot.parts,
    programs: robot.programs ?? [],
    hardware: robot.hardware ?? null,
  });
}

/**
 * Combine AI chat lists for the robots that stay in the workspace. Messages are kept by id,
 * in time order, up to the newest 80 messages. Returns a map with one list per robot that has messages.
 */
export function mergeChatMaps(
  remote: Record<string, ChatMsg[]> | undefined,
  local: Record<string, ChatMsg[]> | undefined,
  robots: Robot[],
): Record<string, ChatMsg[]> {
  const chats: Record<string, ChatMsg[]> = {};
  for (const robot of robots) {
    const remoteList = remote?.[robot.id] ?? [];
    const localList = local?.[robot.id] ?? [];
    const byId = new Map<string, ChatMsg>();
    for (const msg of [...remoteList, ...localList]) {
      if (!byId.has(msg.id)) byId.set(msg.id, msg);
    }
    // Keep the newest messages by time, not by which device sent them last.
    const combined = [...byId.values()].sort((a, b) => a.ts - b.ts);
    const list = combined.slice(-80);
    if (list.length > 0) chats[robot.id] = list;
  }
  return chats;
}

/**
 * Combine optional AI chats and restore points for the robots that stay in the workspace.
 * Messages and restore points are kept by id, so neither device loses its own entries.
 * Returns undefined for a map when neither side has that data.
 */
function mergedExtras(
  remote: SyncWorkspace,
  local: SyncWorkspace,
  robots: Robot[],
): { chats?: Record<string, ChatMsg[]>; versions?: Record<string, RobotVersion[]>; added: boolean } {
  let added = false;
  let chats: Record<string, ChatMsg[]> | undefined;
  let versions: Record<string, RobotVersion[]> | undefined;

  if (remote.chats !== undefined || local.chats !== undefined) {
    chats = mergeChatMaps(remote.chats, local.chats, robots);
    for (const robot of robots) {
      const remoteIds = new Set((remote.chats?.[robot.id] ?? []).map((msg) => msg.id));
      if ((local.chats?.[robot.id] ?? []).some((msg) => !remoteIds.has(msg.id))) added = true;
    }
  }

  if (remote.versions !== undefined || local.versions !== undefined) {
    versions = {};
    for (const robot of robots) {
      const remoteList = remote.versions?.[robot.id] ?? [];
      const localList = local.versions?.[robot.id] ?? [];
      const remoteIds = new Set(remoteList.map((version) => version.id));
      if (localList.some((version) => !remoteIds.has(version.id))) added = true;
      if (remoteList.length === 0 && localList.length === 0) continue;
      const list = mergeVersionLists(remoteList, localList);
      if (list.length > 0) versions[robot.id] = list;
    }
  }

  const result: { chats?: Record<string, ChatMsg[]>; versions?: Record<string, RobotVersion[]>; added: boolean } = {
    added,
  };
  if (chats !== undefined) result.chats = chats;
  if (versions !== undefined) result.versions = versions;
  return result;
}

/** Add extras to a workspace snapshot when either side has them. */
function withExtras(
  base: Pick<SyncWorkspace, 'robots' | 'currentId' | 'paths'>,
  extras: { chats?: Record<string, ChatMsg[]>; versions?: Record<string, RobotVersion[]> },
): SyncWorkspace {
  const state: SyncWorkspace = { ...base };
  if (extras.chats !== undefined) state.chats = extras.chats;
  if (extras.versions !== undefined) state.versions = extras.versions;
  return state;
}

/**
 * First sign-in on a device that already has robots: keep the account's robots and add
 * the local robots that are not in the account yet. The account wins for the same robot id;
 * those replaced local copies are listed in `dropped`.
 */
export function mergeLocalIntoRemote(remote: SyncWorkspace, local: SyncWorkspace): MergeOutcome {
  const robots: Robot[] = [...remote.robots];
  const paths: Record<string, PathRouteBook> = { ...remote.paths };
  const ids = new Set(robots.map((robot) => robot.id));
  const remoteById = new Map(robots.map((robot) => [robot.id, robot] as const));
  const names = robots.map((robot) => robot.name);
  let keptLocalCurrent = false;
  let changed = false;
  const dropped: string[] = [];
  const localCurrent = local.robots.find((robot) => robot.id === local.currentId);

  for (const robot of local.robots) {
    if (ids.has(robot.id)) {
      const accountRobot = remoteById.get(robot.id);
      if (accountRobot && robotWorkKey(accountRobot) !== robotWorkKey(robot)) dropped.push(accountRobot.name);
      continue;
    }
    // A device that only has the untouched starter robot adds nothing.
    const starter = robot.name === 'My First Robot' && robot.parts.length === 0 && (robot.programs?.length ?? 0) === 0 && !robot.hardware;
    if (starter) continue;
    if (robots.length >= 50) break;
    const name = uniqueRobotName(robot.name, names);
    const copy: Robot = { ...cloneRobot(robot), name };
    robots.push(copy);
    ids.add(copy.id);
    names.push(name);
    changed = true;
    if (local.paths[robot.id]) paths[copy.id] = local.paths[robot.id];
    if (localCurrent && localCurrent.id === robot.id) keptLocalCurrent = true;
  }

  const currentId = keptLocalCurrent ? local.currentId : remote.currentId;
  const extras = mergedExtras(remote, local, robots);
  return {
    state: withExtras({ robots, currentId, paths }, extras),
    changed: changed || extras.added,
    dropped: [...new Set(dropped)],
  };
}

/** True when a robot has no parts, no programs, and no hardware changes. */
function isEmptyRobot(robot: Robot): boolean {
  return robot.parts.length === 0 && (robot.programs?.length ?? 0) === 0 && !robot.hardware;
}

interface RouteChoice {
  book: PathRouteBook | undefined;
  changed: boolean;
  dropped: boolean;
}

/**
 * Pick the route book to keep when the local and account route books differ from the last synced
 * copy. The newer `updatedAt` wins when both devices changed the same book. Route books saved by
 * older versions have no time; the local copy then wins only when the account copy did not change.
 */
function chooseRouteBook(
  localBook: PathRouteBook | undefined,
  remoteBook: PathRouteBook | undefined,
  baseJson: string | undefined,
): RouteChoice {
  if (!localBook && !remoteBook) return { book: undefined, changed: false, dropped: false };
  const localJson = localBook ? JSON.stringify(localBook) : undefined;
  if (localJson === baseJson) return { book: remoteBook, changed: false, dropped: false };
  const remoteJson = remoteBook ? JSON.stringify(remoteBook) : undefined;
  if (remoteJson === baseJson) return { book: localBook, changed: true, dropped: false };
  const localAt = localBook?.updatedAt ?? 0;
  const remoteAt = remoteBook?.updatedAt ?? 0;
  if (localAt > remoteAt) return { book: localBook, changed: true, dropped: false };
  return { book: remoteBook, changed: false, dropped: true };
}

/**
 * Same account signs in again on this device, or a live update arrives while local edits are
 * not uploaded yet: keep the work changed here, and keep the work changed on other devices.
 * For the same robot or route book, the newer copy wins. Replaced local edits go in `dropped`.
 */
function mergeReturningAccount(remote: SyncWorkspace, local: SyncWorkspace, memory: DeviceSyncMemory): MergeOutcome {
  const remoteIds = new Set(remote.robots.map((robot) => robot.id));
  const names = remote.robots.map((robot) => robot.name);
  const paths: Record<string, PathRouteBook> = { ...remote.paths };
  const localCurrent = local.robots.find((robot) => robot.id === local.currentId);
  const baseCurrent = memory.currentId;
  const localSwitched = baseCurrent !== undefined && local.currentId !== baseCurrent;
  const remoteSwitched = baseCurrent !== undefined && remote.currentId !== baseCurrent;
  let changed = false;
  let keepLocalCurrent = false;
  const dropped: string[] = [];

  // Robots deleted here while signed out, and not changed on another device since.
  const localIds = new Set(local.robots.map((robot) => robot.id));
  const deletedIds = new Set<string>();
  for (const [id, baseAt] of Object.entries(memory.robots)) {
    if (localIds.has(id)) continue;
    const remoteRobot = remote.robots.find((robot) => robot.id === id);
    if (remoteRobot && remoteRobot.updatedAt === baseAt) deletedIds.add(id);
    else if (remoteRobot) dropped.push(remoteRobot.name);
  }

  const kept: Robot[] = [];
  for (const robot of remote.robots) {
    if (deletedIds.has(robot.id)) {
      changed = true;
      delete paths[robot.id];
      continue;
    }
    const localRobot = local.robots.find((item) => item.id === robot.id);
    const baseAt = memory.robots[robot.id];
    const route = chooseRouteBook(
      localRobot ? local.paths[localRobot.id] : undefined,
      remote.paths[robot.id],
      memory.paths[robot.id],
    );
    if (route.book) paths[robot.id] = route.book;
    else delete paths[robot.id];
    if (route.changed) changed = true;
    if (route.dropped) dropped.push(robot.name);

    if (localRobot && baseAt !== undefined) {
      const localChanged = localRobot.updatedAt !== baseAt;
      const remoteChanged = robot.updatedAt !== baseAt;
      const keepLocal = localChanged && (!remoteChanged || localRobot.updatedAt > robot.updatedAt);
      if (keepLocal) {
        kept.push(cloneRobot(localRobot));
        changed = true;
        if (localCurrent && localCurrent.id === localRobot.id) keepLocalCurrent = true;
      } else {
        kept.push(robot);
        if (localChanged) dropped.push(robot.name);
      }
      continue;
    }
    kept.push(robot);
  }

  // Robots added here while signed out, or work from a device that had robots before its first sign-in.
  for (const robot of local.robots) {
    if (remoteIds.has(robot.id)) continue;
    if (robot.name === 'My First Robot' && isEmptyRobot(robot)) continue;
    if (kept.length >= 50) break;
    const name = uniqueRobotName(robot.name, names);
    const copy: Robot = { ...cloneRobot(robot), name };
    kept.push(copy);
    names.push(name);
    changed = true;
    if (local.paths[robot.id]) paths[copy.id] = local.paths[robot.id];
    if (localCurrent && localCurrent.id === robot.id) keepLocalCurrent = true;
  }

  if (kept.length === 0) {
    const starter =
      local.robots.find((robot) => robot.name === 'My First Robot' && isEmptyRobot(robot)) ?? createRobot('My First Robot');
    kept.push(cloneRobot(starter));
    changed = true;
  }

  const has = (id: string) => kept.some((robot) => robot.id === id);
  let currentId = remote.currentId;
  if (keepLocalCurrent && has(local.currentId)) currentId = local.currentId;
  else if (localSwitched && !remoteSwitched && has(local.currentId)) currentId = local.currentId;
  else if (!has(remote.currentId)) currentId = kept[0].id;
  if (currentId !== remote.currentId) changed = true;

  const extras = mergedExtras(remote, local, kept);
  return {
    state: withExtras({ robots: kept, currentId, paths }, extras),
    changed: changed || extras.added,
    dropped: [...new Set(dropped)],
  };
}

/**
 * Combine a newer account copy with local work that is not in the account yet.
 * The last synced record shows which side changed each robot, so work on different robots,
 * programs, or routes is kept. For the same robot, the newer copy wins.
 */
export function mergeLiveChanges(
  remote: SyncWorkspace,
  local: SyncWorkspace,
  memory: DeviceSyncMemory | null,
): MergeOutcome {
  if (!memory) return mergeLocalIntoRemote(remote, local);
  return mergeReturningAccount(remote, local, memory);
}

/** Work ids from one robot copy that this device last uploaded successfully. */
export interface PushedWorkMark {
  parts: string[];
  programs: string[];
}

/** Remember which parts and programs this device uploaded, to notice if a newer copy replaces them. */
export function pushedWorkMark(robot: Robot): PushedWorkMark {
  return {
    parts: robot.parts.map((part) => part.id),
    programs: (robot.programs ?? []).map((program) => program.id),
  };
}

/** True when a newer account copy of the robot no longer has work this device uploaded. */
export function pushedWorkReplaced(mark: PushedWorkMark, robot: Robot): boolean {
  const partIds = new Set(robot.parts.map((part) => part.id));
  const programIds = new Set((robot.programs ?? []).map((program) => program.id));
  return mark.parts.some((id) => !partIds.has(id)) || mark.programs.some((id) => !programIds.has(id));
}

export type SignInPlan =
  | { action: 'upload-local'; state: SyncWorkspace; notice?: string }
  | { action: 'apply-remote'; state: SyncWorkspace; notice?: string }
  | { action: 'apply-merged'; state: SyncWorkspace; notice?: string };

/**
 * Decide what to do when a device signs in to an account:
 * - A new device loads the account's copy.
 * - Work made here before the first sign-in is added to the account.
 * - The same account signing in again keeps local edits made while signed out.
 * - A different account replaces this device's copy and never uploads another account's robots.
 */
export function planSignIn(input: {
  userName: string;
  local: SyncWorkspace;
  remote: SyncWorkspace | null;
  pristine: boolean;
  memory: DeviceSyncMemory | null;
}): SignInPlan {
  const { userName, local, remote, pristine, memory } = input;
  const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const otherAccount = Boolean(memory && memory.user && !sameName(memory.user, userName));

  if (otherAccount && !pristine && memory) {
    const notice = `Signed in as ${userName}. This device had robots from account ${memory.user}. They stay in that account; sign in as ${memory.user} to get them back.`;
    if (remote) return { action: 'apply-remote', state: remote, notice };
    const starter = createRobot('My First Robot');
    return { action: 'apply-remote', state: { robots: [starter], currentId: starter.id, paths: {} }, notice };
  }

  if (!remote) return { action: 'upload-local', state: local };
  if (pristine) return { action: 'apply-remote', state: remote };

  if (memory && memory.user && sameName(memory.user, userName)) {
    const merged = mergeReturningAccount(remote, local, memory);
    if (merged.changed) return { action: 'apply-merged', state: merged.state };
    return { action: 'apply-remote', state: remote };
  }

  const merged = mergeLocalIntoRemote(remote, local);
  if (merged.changed) return { action: 'apply-merged', state: merged.state };
  return { action: 'apply-remote', state: remote };
}
