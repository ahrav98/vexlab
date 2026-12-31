import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { clientAddress, isCrossSiteRequest, isHttpsRequest } from './security.ts';

/**
 * VEX Lab account and live sync server (handlers for /api/sync/*).
 * Runs inside the Vite dev server and in server/serve.ts.
 * Accounts, password hashes, sessions, workspaces, team invites, and memberships are stored
 * in one SQLite file (node:sqlite). Old accounts.json and state-*.json files are imported once.
 * GET /storage tells the app whether that folder is on a persistent disk.
 */

const COOKIE_NAME = 'vex_sync';
const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
const MAX_STATE_BYTES = 1_500_000;
const MAX_AUTH_BYTES = 8_000;
const HEARTBEAT_MS = 20_000;
const STALE_MS = 50_000;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const MAX_LOGIN_FAILURES = 10;
const MAX_PASSWORD_FAILURES = 10;
const MAX_JOIN_FAILURES = 20;
const MAX_REGISTRATIONS = 20;
const MAX_SESSIONS = 500;
const MAX_ACTIVE_INVITES = 10;
/** Most live streams one account can hold open at once (tabs and devices). */
const MAX_STREAMS_PER_ACCOUNT = 24;
/** Invite code letters: no I, O, 0, or 1, so codes are easy to read aloud and type. */
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const INVITE_LENGTH = 8;

const NAME_RULE = /^[A-Za-z0-9][A-Za-z0-9._-]{2,23}$/;
const NAME_ERROR = 'Use 3 to 24 letters, numbers, dots, dashes, or underscores for the name. Start with a letter or number.';
const PASSWORD_ERROR = 'Use a password with 8 to 128 characters.';
const STATE_ERROR = 'That robot data could not be saved.';
const SIZE_ERROR = 'This workspace is too large to sync.';
const RATE_ERROR = 'Too many tries. Wait 10 minutes and try again.';
const WRONG_PASSWORD_ERROR = 'That password is wrong.';
const ROLE_ERROR = 'Pick a role: viewer or editor.';
const OWNER_ONLY_ERROR = 'Only the workspace owner can change the team.';
const VIEWER_ERROR = 'You have view-only access to this workspace.';
const DEFAULT_DATA_DIR = resolve(fileURLToPath(new URL('../.data/sync', import.meta.url)));

type SyncRole = 'owner' | 'editor' | 'viewer';
type MemberRole = 'editor' | 'viewer';
type SqlParam = string | number | null;

interface AccountRecord {
  id: string;
  name: string;
  nameKey: string;
  salt: string;
  passHash: string;
  createdAt: number;
}

interface SessionRecord {
  tokenHash: string;
  accountId: string;
  createdAt: number;
  expiresAt: number;
}

interface UserJson {
  name: string;
  workspace: { ownerName: string; role: SyncRole };
}

interface WorkspaceState {
  robots: unknown[];
  currentId: string;
  paths?: Record<string, unknown>;
  /** Optional AI chats (opt-in sync). A device that does not send them keeps the saved copy. */
  chats?: Record<string, unknown>;
  /** Optional robot restore points (opt-in sync). A device that does not send them keeps the saved copy. */
  versions?: Record<string, unknown>;
}

interface StateRecord {
  revision: number;
  state: WorkspaceState | null;
  updatedAt: number | null;
}

interface SseClient {
  id: string;
  /** The signed-in account that opened this stream. */
  accountId: string;
  /** The workspace this stream watches: its own account id, or the team owner's account id. */
  workspaceId: string;
  tokenHash: string;
  res: ServerResponse;
  timer: NodeJS.Timeout;
  /** Last time this stream answered a ping, or opened. Silent streams are closed. */
  aliveAt: number;
  end: () => void;
}

interface Access {
  /** Account id that owns the workspace data. */
  workspaceId: string;
  role: SyncRole;
  ownerName: string;
}

interface AccountRow {
  id: string;
  name: string;
  name_key: string;
  salt: string;
  pass_hash: string;
  created_at: number;
}

interface MembershipRow {
  member_id: string;
  owner_id: string;
  role: string;
  joined_at: number;
}

interface InviteRow {
  code: string;
  owner_id: string;
  role: string;
  created_at: number;
}

export interface SyncOptions {
  dataDir?: string;
  now?: () => number;
  /** Test hooks for the live-stream ping and stale timeout. */
  heartbeatMs?: number;
  staleMs?: number;
  /** Force the storage warning on or off. Default: read from the environment. */
  persistent?: boolean;
}

/** True when accounts and synced workspaces should survive a restart or redeploy. */
export interface SyncStorageInfo {
  persistent: boolean;
}

const APP_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** True for common ways to write "on", such as RENDER=true. False for "0", "false", and empty. */
function envFlag(value: string | undefined): boolean {
  const text = (value || '').trim().toLowerCase();
  return text !== '' && text !== '0' && text !== 'false' && text !== 'no' && text !== 'off';
}

/** True when the folder is an absolute path outside the app folder, like a mounted disk. */
function outsideAppFolder(folder: string): boolean {
  if (!isAbsolute(folder)) return false;
  const rel = relative(APP_ROOT, folder);
  return rel.startsWith('..') && !isAbsolute(rel);
}

/**
 * Decide if the sync data folder should survive a restart or redeploy.
 * Render's free plan has a temporary disk. On Render, data is kept only when VEX_SYNC_DATA_DIR
 * points at an absolute folder outside the app folder, such as /var/data/sync on a mounted disk.
 * A relative path or a folder inside the app does not count, because a redeploy replaces it.
 * VEX_SYNC_PERSISTENT (1 or 0) can set the answer for other hosts or for tests.
 */
export function syncStorageStatus(env: Record<string, string | undefined> = process.env): SyncStorageInfo {
  const forced = (env.VEX_SYNC_PERSISTENT || '').trim().toLowerCase();
  if (forced === '1' || forced === 'true') return { persistent: true };
  if (forced === '0' || forced === 'false') return { persistent: false };
  if (envFlag(env.RENDER)) {
    const folder = (env.VEX_SYNC_DATA_DIR || '').trim();
    return { persistent: folder !== '' && outsideAppFolder(folder) };
  }
  return { persistent: true };
}

export interface SyncHandler {
  (req: IncomingMessage, res: ServerResponse): void;
  /** End every open live stream, stop timers, and close the database. */
  close(): void;
}

class SyncError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function hashCode(password: string, salt: string): string {
  return scryptSync(password, salt, 64).toString('hex');
}

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

function parseCookies(req: IncomingMessage): Record<string, string> {
  const raw = req.headers.cookie;
  const out: Record<string, string> = {};
  if (typeof raw !== 'string') return out;
  for (const part of raw.split(';')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    const key = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

function sessionCookie(req: IncomingMessage, token: string, maxAgeSeconds: number): string {
  const parts = [`${COOKIE_NAME}=${token}`, 'HttpOnly', 'Path=/', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  if (isHttpsRequest(req)) parts.push('Secure');
  return parts.join('; ');
}

function sendJson(res: ServerResponse, status: number, data: unknown, headers: Record<string, string> = {}): void {
  if (res.headersSent) return;
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  res.end(JSON.stringify(data));
}

function sendError(res: ServerResponse, status: number, error: string, headers: Record<string, string> = {}): void {
  sendJson(res, status, { ok: false, error }, headers);
}

function readJson(req: IncomingMessage, limit: number, tooLargeMessage: string): Promise<Record<string, unknown>> {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        done = true;
        rejectPromise(new SyncError(413, tooLargeMessage));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) {
        resolvePromise({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!isPlainObject(parsed)) {
          rejectPromise(new SyncError(400, 'The request was not valid JSON.'));
          return;
        }
        resolvePromise(parsed);
      } catch {
        rejectPromise(new SyncError(400, 'The request was not valid JSON.'));
      }
    });
    req.on('error', () => {
      if (done) return;
      done = true;
      rejectPromise(new SyncError(400, 'The request could not be read.'));
    });
  });
}

function cleanState(value: unknown): WorkspaceState | null {
  if (!isPlainObject(value)) return null;
  const robots = value.robots;
  if (!Array.isArray(robots) || robots.length < 1 || robots.length > 50) return null;
  const currentId = value.currentId;
  if (typeof currentId !== 'string' || currentId.length > 80) return null;
  const out: WorkspaceState = { robots, currentId };
  if (value.paths !== undefined) {
    if (!isPlainObject(value.paths)) return null;
    out.paths = value.paths;
  }
  if (value.chats !== undefined) {
    if (!isPlainObject(value.chats)) return null;
    out.chats = value.chats;
  }
  if (value.versions !== undefined) {
    if (!isPlainObject(value.versions)) return null;
    out.versions = value.versions;
  }
  return out;
}

function cleanMemberRole(value: unknown): MemberRole | null {
  return value === 'viewer' || value === 'editor' ? value : null;
}

function memberRole(value: unknown): MemberRole {
  return value === 'editor' ? 'editor' : 'viewer';
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  salt TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS states (
  account_id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  state_json TEXT,
  updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS invites (
  code TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  role TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS memberships (
  member_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  role TEXT NOT NULL,
  joined_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
CREATE INDEX IF NOT EXISTS invites_owner ON invites(owner_id);
CREATE INDEX IF NOT EXISTS memberships_owner ON memberships(owner_id);
`;

export function createSyncHandler(options: SyncOptions = {}): SyncHandler {
  const dataDir = options.dataDir ?? ((process.env.VEX_SYNC_DATA_DIR || '').trim() || DEFAULT_DATA_DIR);
  const now = options.now ?? (() => Date.now());
  const heartbeatMs = Math.max(10, options.heartbeatMs ?? HEARTBEAT_MS);
  const staleMs = Math.max(heartbeatMs * 2, options.staleMs ?? STALE_MS);
  const storageInfo: SyncStorageInfo =
    options.persistent !== undefined ? { persistent: options.persistent } : syncStorageStatus();
  const dbPath = resolve(dataDir, 'sync.sqlite');
  let db: DatabaseSync | null = null;
  let loaded = false;
  let closed = false;
  const clients = new Map<string, SseClient>();
  const loginFailures = new Map<string, number[]>();
  const registrations = new Map<string, number[]>();
  const passwordFailures = new Map<string, number[]>();
  const joinFailures = new Map<string, number[]>();

  // ----- SQLite helpers -----

  function conn(): DatabaseSync {
    if (!db) throw new SyncError(503, 'The sync server hit an error.');
    return db;
  }

  function allRows<T>(sql: string, ...params: SqlParam[]): T[] {
    return conn().prepare(sql).all(...params) as unknown as T[];
  }

  function oneRow<T>(sql: string, ...params: SqlParam[]): T | undefined {
    return conn().prepare(sql).get(...params) as unknown as T | undefined;
  }

  function runSql(sql: string, ...params: SqlParam[]): number {
    return Number(conn().prepare(sql).run(...params).changes);
  }

  function transaction<T>(fn: () => T): T {
    const database = conn();
    database.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      database.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        database.exec('ROLLBACK');
      } catch {
        // The transaction was already rolled back by SQLite.
      }
      throw error;
    }
  }

  function loadStore(): void {
    if (loaded) return;
    if (closed) throw new SyncError(503, 'The sync server hit an error.');
    loaded = true;
    try {
      mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      const database = new DatabaseSync(dbPath);
      db = database;
      try {
        chmodSync(dbPath, 0o600);
      } catch {
        // Windows and some file systems have no file modes.
      }
      database.exec('PRAGMA journal_mode = WAL');
      database.exec('PRAGMA busy_timeout = 5000');
      database.exec('PRAGMA synchronous = NORMAL');
      database.exec(SCHEMA);
      migrateLegacyFiles();
      pruneSessions();
    } catch (error) {
      loaded = false;
      try {
        db?.close();
      } catch {
        // Ignore a failed close on a broken database.
      }
      db = null;
      throw error;
    }
  }

  function readLegacyStateFile(accountId: string): StateRecord | null {
    try {
      const parsed = JSON.parse(readFileSync(resolve(dataDir, `state-${accountId}.json`), 'utf8')) as unknown;
      if (!isPlainObject(parsed)) return null;
      const revision =
        typeof parsed.revision === 'number' && Number.isInteger(parsed.revision) && parsed.revision >= 0
          ? parsed.revision
          : 0;
      const state = cleanState(parsed.state);
      if (!state) return null;
      const updatedAt = typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : null;
      return { revision, state, updatedAt };
    } catch {
      return null;
    }
  }

  /** Copy accounts.json and state-*.json into the database once, when it has no accounts yet. */
  function migrateLegacyFiles(): void {
    const existing = oneRow<{ n: number }>('SELECT COUNT(*) AS n FROM accounts');
    if ((existing?.n ?? 0) > 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(resolve(dataDir, 'accounts.json'), 'utf8'));
    } catch {
      return; // No legacy accounts file.
    }
    if (!isPlainObject(parsed)) return;
    const rawAccounts = Array.isArray(parsed.accounts) ? parsed.accounts : [];
    const rawSessions = Array.isArray(parsed.sessions) ? parsed.sessions : [];
    const accounts: { record: AccountRecord; revision: number; updatedAt: number | null }[] = [];
    const seenIds = new Set<string>();
    const seenKeys = new Set<string>();
    for (const raw of rawAccounts) {
      if (!isPlainObject(raw)) continue;
      if (typeof raw.id !== 'string' || typeof raw.name !== 'string' || typeof raw.nameKey !== 'string') continue;
      if (typeof raw.salt !== 'string' || typeof raw.passHash !== 'string') continue;
      // Skip duplicate legacy rows so one bad record cannot block the whole migration.
      if (seenIds.has(raw.id) || seenKeys.has(raw.nameKey)) continue;
      seenIds.add(raw.id);
      seenKeys.add(raw.nameKey);
      accounts.push({
        record: {
          id: raw.id,
          name: raw.name,
          nameKey: raw.nameKey,
          salt: raw.salt,
          passHash: raw.passHash,
          createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : now(),
        },
        revision: typeof raw.revision === 'number' && Number.isInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0,
        updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : null,
      });
    }
    if (accounts.length === 0) return;
    const accountIds = new Set(accounts.map((item) => item.record.id));
    const sessions: SessionRecord[] = [];
    for (const raw of rawSessions) {
      if (!isPlainObject(raw)) continue;
      if (typeof raw.tokenHash !== 'string' || typeof raw.accountId !== 'string') continue;
      if (typeof raw.expiresAt !== 'number' || !Number.isFinite(raw.expiresAt)) continue;
      if (!accountIds.has(raw.accountId)) continue;
      sessions.push({
        tokenHash: raw.tokenHash,
        accountId: raw.accountId,
        createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : now(),
        expiresAt: raw.expiresAt,
      });
    }
    // If this throws, loadStore closes the database and the next request tries again. The old files stay in place.
    transaction(() => {
      for (const item of accounts) {
        const a = item.record;
        runSql(
          'INSERT OR IGNORE INTO accounts (id, name, name_key, salt, pass_hash, created_at) VALUES (?,?,?,?,?,?)',
          a.id,
          a.name,
          a.nameKey,
          a.salt,
          a.passHash,
          a.createdAt,
        );
        const legacyState = readLegacyStateFile(a.id);
        const revision = Math.max(item.revision, legacyState?.revision ?? 0);
        const updatedAt = legacyState?.updatedAt ?? item.updatedAt;
        if (revision > 0 || legacyState?.state) {
          runSql(
            'INSERT OR REPLACE INTO states (account_id, revision, state_json, updated_at) VALUES (?,?,?,?)',
            a.id,
            revision,
            legacyState?.state ? JSON.stringify(legacyState.state) : null,
            updatedAt,
          );
        }
      }
      for (const s of sessions) {
        runSql(
          'INSERT OR IGNORE INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?,?,?,?)',
          s.tokenHash,
          s.accountId,
          s.createdAt,
          s.expiresAt,
        );
      }
    });
  }

  function pruneSessions(): void {
    const t = now();
    runSql('DELETE FROM sessions WHERE expires_at <= ?', t);
    runSql('DELETE FROM sessions WHERE account_id NOT IN (SELECT id FROM accounts)');
  }

  // ----- Accounts, sessions, and access -----

  function accountFromRow(row: AccountRow): AccountRecord {
    return {
      id: row.id,
      name: row.name,
      nameKey: row.name_key,
      salt: row.salt,
      passHash: row.pass_hash,
      createdAt: row.created_at,
    };
  }

  function findAccountById(id: string): AccountRecord | null {
    const row = oneRow<AccountRow>(
      'SELECT id, name, name_key, salt, pass_hash, created_at FROM accounts WHERE id = ?',
      id,
    );
    return row ? accountFromRow(row) : null;
  }

  function findAccountByKey(nameKey: string): AccountRecord | null {
    const row = oneRow<AccountRow>(
      'SELECT id, name, name_key, salt, pass_hash, created_at FROM accounts WHERE name_key = ?',
      nameKey,
    );
    return row ? accountFromRow(row) : null;
  }

  /** The workspace an account reads and writes: its team owner's workspace, or its own. */
  function accessFor(account: AccountRecord): Access {
    const membership = oneRow<{ owner_id: string; role: string }>(
      'SELECT owner_id, role FROM memberships WHERE member_id = ?',
      account.id,
    );
    if (membership) {
      const owner = findAccountById(membership.owner_id);
      if (owner) {
        return { workspaceId: owner.id, role: memberRole(membership.role), ownerName: owner.name };
      }
      runSql('DELETE FROM memberships WHERE member_id = ?', account.id);
    }
    return { workspaceId: account.id, role: 'owner', ownerName: account.name };
  }

  function userJson(account: AccountRecord): UserJson {
    const access = accessFor(account);
    return { name: account.name, workspace: { ownerName: access.ownerName, role: access.role } };
  }

  function accountForSession(req: IncomingMessage): { account: AccountRecord; session: SessionRecord } | null {
    const token = parseCookies(req)[COOKIE_NAME];
    if (!token) return null;
    const tokenHash = sha256(token);
    const row = oneRow<{ token_hash: string; account_id: string; created_at: number; expires_at: number }>(
      'SELECT token_hash, account_id, created_at, expires_at FROM sessions WHERE token_hash = ?',
      tokenHash,
    );
    if (!row) return null;
    if (row.expires_at <= now()) {
      runSql('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
      return null;
    }
    const account = findAccountById(row.account_id);
    if (!account) {
      runSql('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
      return null;
    }
    return {
      account,
      session: {
        tokenHash: row.token_hash,
        accountId: row.account_id,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
      },
    };
  }

  /** Add a session for the account and return its raw token. The caller sets the cookie. */
  function insertSession(accountId: string): string {
    pruneSessions();
    const token = randomBytes(32).toString('base64url');
    const t = now();
    runSql(
      'INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?,?,?,?)',
      sha256(token),
      accountId,
      t,
      t + SESSION_MS,
    );
    // Keep the session list from growing without a bound.
    runSql(
      `DELETE FROM sessions WHERE token_hash NOT IN (
         SELECT token_hash FROM sessions ORDER BY created_at DESC, token_hash ASC LIMIT ${MAX_SESSIONS}
       )`,
    );
    return token;
  }

  function requireSession(
    req: IncomingMessage,
    res: ServerResponse,
  ): { account: AccountRecord; session: SessionRecord } | null {
    const found = accountForSession(req);
    if (!found) {
      sendError(res, 401, 'Sign in first.');
      return null;
    }
    return found;
  }

  function recentTimes(map: Map<string, number[]>, key: string): number[] {
    const t = now();
    const recent = (map.get(key) || []).filter((time) => t - time < LOGIN_WINDOW_MS);
    map.set(key, recent);
    return recent;
  }

  function trimFailureMap(map: Map<string, number[]>): void {
    if (map.size <= 5000) return;
    const t = now();
    for (const [key, times] of map) {
      const alive = times.filter((time) => t - time < LOGIN_WINDOW_MS);
      if (alive.length === 0) map.delete(key);
      else map.set(key, alive);
    }
    if (map.size > 5000) map.clear();
  }

  /** Count one attempt for a map with a maximum, like new accounts per address. */
  function tooMany(map: Map<string, number[]>, key: string, max: number): boolean {
    const recent = recentTimes(map, key);
    if (recent.length >= max) return true;
    recent.push(now());
    trimFailureMap(map);
    return false;
  }

  function failedRecently(key: string): boolean {
    return recentTimes(loginFailures, key).length >= MAX_LOGIN_FAILURES;
  }

  function addFailure(map: Map<string, number[]>, key: string): void {
    const recent = recentTimes(map, key);
    recent.push(now());
    trimFailureMap(map);
  }

  function isRecentlyBlocked(map: Map<string, number[]>, key: string, max: number): boolean {
    return recentTimes(map, key).length >= max;
  }

  /** True when the password matches the account. Hashes even with no account to keep timing even. */
  function passwordMatches(account: AccountRecord | null, password: string): boolean {
    const salt = account ? account.salt : '00000000000000000000000000000000';
    const hash = hashCode(password, salt);
    return Boolean(account && sameHash(hash, account.passHash));
  }

  // ----- Workspace state -----

  function readState(workspaceId: string): StateRecord {
    const row = oneRow<{ revision: number; state_json: string | null; updated_at: number | null }>(
      'SELECT revision, state_json, updated_at FROM states WHERE account_id = ?',
      workspaceId,
    );
    if (!row) return { revision: 0, state: null, updatedAt: null };
    let state: WorkspaceState | null = null;
    if (typeof row.state_json === 'string') {
      try {
        state = cleanState(JSON.parse(row.state_json));
      } catch {
        state = null;
      }
    }
    const revision = Number.isInteger(row.revision) && row.revision >= 0 ? row.revision : 0;
    const updatedAt = typeof row.updated_at === 'number' && Number.isFinite(row.updated_at) ? row.updated_at : null;
    return { revision, state, updatedAt };
  }

  function writeState(workspaceId: string, record: StateRecord): void {
    runSql(
      `INSERT INTO states (account_id, revision, state_json, updated_at) VALUES (?,?,?,?)
       ON CONFLICT(account_id) DO UPDATE SET
         revision = excluded.revision,
         state_json = excluded.state_json,
         updated_at = excluded.updated_at`,
      workspaceId,
      record.revision,
      record.state ? JSON.stringify(record.state) : null,
      record.updatedAt,
    );
  }

  // ----- Live events -----

  function safeWrite(res: ServerResponse, text: string): boolean {
    if (res.writableEnded || res.destroyed) return false;
    try {
      res.write(text);
      return true;
    } catch {
      return false;
    }
  }

  function writeEvent(client: SseClient, event: string, data: unknown): void {
    if (!safeWrite(client.res, `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)) client.end();
  }

  function clientsFor(workspaceId: string): SseClient[] {
    return [...clients.values()].filter((client) => client.workspaceId === workspaceId);
  }

  function broadcastPresence(workspaceId: string): void {
    const list = clientsFor(workspaceId);
    // Count signed-in browser sessions, not single streams. A reconnecting stream or a second tab
    // from the same browser must not count as another device.
    const sessions = new Set(list.map((client) => client.tokenHash));
    const data = { devices: sessions.size };
    for (const client of list) writeEvent(client, 'presence', data);
  }

  function broadcastState(workspaceId: string, record: StateRecord): void {
    const data = { revision: record.revision, state: record.state, updatedAt: record.updatedAt };
    for (const client of clientsFor(workspaceId)) writeEvent(client, 'state', data);
  }

  function openEvents(
    req: IncomingMessage,
    res: ServerResponse,
    found: { account: AccountRecord; session: SessionRecord },
  ): void {
    const access = accessFor(found.account);
    const record = readState(access.workspaceId);

    // The browser sends a per-tab id. A fresh stream with the same id replaces an old one.
    const requested = new URL(req.url || '/', 'http://sync.local').searchParams.get('client') || '';
    const id = /^[A-Za-z0-9_-]{8,80}$/.test(requested) ? requested : randomUUID();
    // Store streams under the account too, so another account that sends the same ?client= id
    // cannot end or replace this stream.
    const mapKey = `${found.account.id}:${id}`;
    const previous = clients.get(mapKey);
    let openForAccount = 0;
    for (const other of clients.values()) {
      if (other.accountId === found.account.id && other.id !== id) openForAccount += 1;
    }
    if (openForAccount >= MAX_STREAMS_PER_ACCOUNT) {
      sendError(res, 429, 'Too many open live connections for this account. Close some tabs and try again.');
      return;
    }
    if (previous) previous.end();

    res.statusCode = 200;
    res.setHeader('content-type', 'text/event-stream; charset=utf-8');
    res.setHeader('cache-control', 'no-cache, no-transform');
    res.setHeader('connection', 'keep-alive');
    res.setHeader('x-accel-buffering', 'no');
    res.flushHeaders();

    let closed = false;
    const workspaceId = access.workspaceId;
    const client: SseClient = {
      id,
      accountId: found.account.id,
      workspaceId,
      tokenHash: found.session.tokenHash,
      res,
      aliveAt: Date.now(),
      timer: setInterval(() => {
        // A stream that does not answer pings is gone (killed app, lost signal). Close it so the
        // device count stays true. The client answers each ping with POST /alive.
        if (Date.now() - client.aliveAt > staleMs) {
          client.end();
          return;
        }
        const ping = { client: id, at: Date.now() };
        if (!safeWrite(res, `event: ping\ndata: ${JSON.stringify(ping)}\n\n`)) client.end();
      }, heartbeatMs),
      end: () => {
        if (closed) return;
        closed = true;
        clearInterval(client.timer);
        clients.delete(mapKey);
        if (!res.writableEnded) {
          try {
            res.end();
          } catch {
            // The connection is already gone.
          }
        }
        broadcastPresence(workspaceId);
      },
    };
    client.timer.unref();
    clients.set(mapKey, client);

    writeEvent(client, 'state', { revision: record.revision, state: record.state, updatedAt: record.updatedAt });
    broadcastPresence(workspaceId);

    req.on('close', () => client.end());
    res.on('close', () => client.end());
    res.on('error', () => client.end());
  }

  function endSessionStreams(tokenHash: string): void {
    for (const client of [...clients.values()]) {
      if (client.tokenHash === tokenHash) client.end();
    }
  }

  /** End every stream of an account (all its browser sessions). */
  function endAccountStreams(accountId: string): void {
    for (const client of [...clients.values()]) {
      if (client.accountId === accountId) client.end();
    }
  }

  function closeAll(): void {
    for (const client of [...clients.values()]) client.end();
    clients.clear();
  }

  // ----- Account routes -----

  async function handleRegister(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const ip = clientAddress(req);
    if (tooMany(registrations, ip, MAX_REGISTRATIONS)) {
      sendError(res, 429, 'Too many new accounts from this address. Wait 10 minutes and try again.');
      return;
    }
    const body = await readJson(req, MAX_AUTH_BYTES, 'The request is too large.');
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!NAME_RULE.test(name)) throw new SyncError(400, NAME_ERROR);
    if (password.length < 8 || password.length > 128) throw new SyncError(400, PASSWORD_ERROR);
    const nameKey = name.toLowerCase();
    if (findAccountByKey(nameKey)) {
      throw new SyncError(409, 'That name is already used. Sign in instead, or pick another name.');
    }
    const salt = randomBytes(16).toString('hex');
    const account: AccountRecord = {
      id: randomUUID(),
      name,
      nameKey,
      salt,
      passHash: hashCode(password, salt),
      createdAt: now(),
    };
    const token = transaction(() => {
      runSql(
        'INSERT INTO accounts (id, name, name_key, salt, pass_hash, created_at) VALUES (?,?,?,?,?,?)',
        account.id,
        account.name,
        account.nameKey,
        account.salt,
        account.passHash,
        account.createdAt,
      );
      return insertSession(account.id);
    });
    res.setHeader('set-cookie', sessionCookie(req, token, Math.floor(SESSION_MS / 1000)));
    sendJson(res, 200, { ok: true, user: userJson(account) });
  }

  async function handleLogin(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const ip = clientAddress(req);
    if (failedRecently(ip)) {
      sendError(res, 429, RATE_ERROR);
      return;
    }
    const body = await readJson(req, MAX_AUTH_BYTES, 'The request is too large.');
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!name || !password) throw new SyncError(400, 'Enter your name and password.');
    const account = findAccountByKey(name.toLowerCase());
    if (!passwordMatches(account, password)) {
      tooMany(loginFailures, ip, MAX_LOGIN_FAILURES);
      sendError(res, 401, 'That name or password is wrong.');
      return;
    }
    loginFailures.delete(ip);
    const token = insertSession(account!.id);
    res.setHeader('set-cookie', sessionCookie(req, token, Math.floor(SESSION_MS / 1000)));
    sendJson(res, 200, { ok: true, user: userJson(account!) });
  }

  function handleLogout(req: IncomingMessage, res: ServerResponse): void {
    const found = accountForSession(req);
    if (found) {
      runSql('DELETE FROM sessions WHERE token_hash = ?', found.session.tokenHash);
      endSessionStreams(found.session.tokenHash);
    }
    res.setHeader('set-cookie', sessionCookie(req, '', 0));
    sendJson(res, 200, { ok: true });
  }

  function handleMe(req: IncomingMessage, res: ServerResponse): void {
    const found = accountForSession(req);
    sendJson(res, 200, { user: found ? userJson(found.account) : null });
  }

  function handleLogoutOthers(req: IncomingMessage, res: ServerResponse): void {
    const found = requireSession(req, res);
    if (!found) return;
    const others = allRows<{ token_hash: string }>(
      'SELECT token_hash FROM sessions WHERE account_id = ? AND token_hash <> ?',
      found.account.id,
      found.session.tokenHash,
    );
    runSql(
      'DELETE FROM sessions WHERE account_id = ? AND token_hash <> ?',
      found.account.id,
      found.session.tokenHash,
    );
    for (const row of others) endSessionStreams(row.token_hash);
    sendJson(res, 200, { ok: true, signedOut: others.length });
  }

  async function handlePassword(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const found = requireSession(req, res);
    if (!found) return;
    const ip = clientAddress(req);
    if (isRecentlyBlocked(passwordFailures, ip, MAX_PASSWORD_FAILURES)) {
      sendError(res, 429, RATE_ERROR);
      return;
    }
    const body = await readJson(req, MAX_AUTH_BYTES, 'The request is too large.');
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const account = found.account;
    if (!passwordMatches(account, currentPassword)) {
      addFailure(passwordFailures, ip);
      sendError(res, 401, WRONG_PASSWORD_ERROR);
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) throw new SyncError(400, PASSWORD_ERROR);
    const salt = randomBytes(16).toString('hex');
    const passHash = hashCode(newPassword, salt);
    const others = allRows<{ token_hash: string }>(
      'SELECT token_hash FROM sessions WHERE account_id = ? AND token_hash <> ?',
      account.id,
      found.session.tokenHash,
    );
    transaction(() => {
      runSql('UPDATE accounts SET salt = ?, pass_hash = ? WHERE id = ?', salt, passHash, account.id);
      runSql('DELETE FROM sessions WHERE account_id = ? AND token_hash <> ?', account.id, found.session.tokenHash);
    });
    for (const row of others) endSessionStreams(row.token_hash);
    passwordFailures.delete(ip);
    sendJson(res, 200, { ok: true, signedOutOthers: others.length });
  }

  async function handleDeleteAccount(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const found = requireSession(req, res);
    if (!found) return;
    const ip = clientAddress(req);
    if (isRecentlyBlocked(passwordFailures, ip, MAX_PASSWORD_FAILURES)) {
      sendError(res, 429, RATE_ERROR);
      return;
    }
    const body = await readJson(req, MAX_AUTH_BYTES, 'The request is too large.');
    const password = typeof body.password === 'string' ? body.password : '';
    const account = found.account;
    if (!passwordMatches(account, password)) {
      addFailure(passwordFailures, ip);
      sendError(res, 401, WRONG_PASSWORD_ERROR);
      return;
    }
    const members = allRows<{ member_id: string }>('SELECT member_id FROM memberships WHERE owner_id = ?', account.id);
    transaction(() => {
      runSql('DELETE FROM memberships WHERE owner_id = ? OR member_id = ?', account.id, account.id);
      runSql('DELETE FROM invites WHERE owner_id = ?', account.id);
      runSql('DELETE FROM states WHERE account_id = ?', account.id);
      runSql('DELETE FROM sessions WHERE account_id = ?', account.id);
      runSql('DELETE FROM accounts WHERE id = ?', account.id);
    });
    passwordFailures.delete(ip);
    endAccountStreams(account.id);
    for (const member of members) endAccountStreams(member.member_id);
    res.setHeader('set-cookie', sessionCookie(req, '', 0));
    sendJson(res, 200, { ok: true });
  }

  // ----- Workspace routes -----

  function handleGetState(req: IncomingMessage, res: ServerResponse): void {
    const found = requireSession(req, res);
    if (!found) return;
    const access = accessFor(found.account);
    const record = readState(access.workspaceId);
    sendJson(res, 200, {
      ok: true,
      revision: record.revision,
      state: record.state,
      updatedAt: record.updatedAt,
    });
  }

  async function handlePutState(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const found = requireSession(req, res);
    if (!found) return;
    const body = await readJson(req, MAX_STATE_BYTES, SIZE_ERROR);
    // Read access again after the await, in case the team changed while the body was arriving.
    const access = accessFor(found.account);
    if (access.role === 'viewer') {
      sendError(res, 403, VIEWER_ERROR);
      return;
    }
    const baseRevision = body.baseRevision;
    const state = cleanState(body.state);
    if (!Number.isInteger(baseRevision) || (baseRevision as number) < 0 || !state) {
      throw new SyncError(400, STATE_ERROR);
    }
    const workspaceId = access.workspaceId;
    const result = transaction(() => {
      const current = readState(workspaceId);
      if (current.revision !== baseRevision) {
        return { conflict: true as const, current };
      }
      // A device can opt out of syncing chats and restore points. Keep the saved copy when it omits them.
      if (state.chats === undefined && current.state?.chats !== undefined) state.chats = current.state.chats;
      if (state.versions === undefined && current.state?.versions !== undefined) state.versions = current.state.versions;
      const record: StateRecord = { revision: current.revision + 1, state, updatedAt: now() };
      try {
        writeState(workspaceId, record);
      } catch {
        throw new SyncError(500, 'The sync server hit an error.');
      }
      return { conflict: false as const, record };
    });
    if (result.conflict) {
      const { current } = result;
      sendJson(res, 409, {
        ok: false,
        error: 'newer',
        revision: current.revision,
        state: current.state,
        updatedAt: current.updatedAt,
      });
      return;
    }
    broadcastState(workspaceId, result.record);
    sendJson(res, 200, { ok: true, revision: result.record.revision, updatedAt: result.record.updatedAt });
  }

  function handleEvents(req: IncomingMessage, res: ServerResponse): void {
    const found = requireSession(req, res);
    if (!found) return;
    openEvents(req, res, found);
  }

  /** A tab says it is closing. End only its own stream so the device count drops right away. */
  function handleLeave(req: IncomingMessage, res: ServerResponse): void {
    const found = accountForSession(req);
    if (!found) {
      sendJson(res, 200, { ok: true });
      return;
    }
    const id = new URL(req.url || '/', 'http://sync.local').searchParams.get('client') || '';
    const client = clients.get(`${found.account.id}:${id}`);
    if (client && client.tokenHash === found.session.tokenHash) client.end();
    sendJson(res, 200, { ok: true });
  }

  /** A live stream answers each ping so the server knows the device is still there. */
  function handleAlive(req: IncomingMessage, res: ServerResponse): void {
    const found = accountForSession(req);
    if (found) {
      const id = new URL(req.url || '/', 'http://sync.local').searchParams.get('client') || '';
      const client = clients.get(`${found.account.id}:${id}`);
      if (client && client.tokenHash === found.session.tokenHash) {
        client.aliveAt = Date.now();
      }
    }
    sendJson(res, 200, { ok: true });
  }

  // ----- Team workspace routes -----

  function newInviteCode(): string {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const bytes = randomBytes(INVITE_LENGTH);
      let code = '';
      for (let i = 0; i < INVITE_LENGTH; i += 1) code += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
      if (!oneRow<{ code: string }>('SELECT code FROM invites WHERE code = ?', code)) return code;
    }
    throw new SyncError(500, 'The sync server hit an error.');
  }

  function cleanInviteCode(value: unknown): string {
    return typeof value === 'string' ? value.trim().toUpperCase().slice(0, 32) : '';
  }

  function handleTeam(req: IncomingMessage, res: ServerResponse): void {
    const found = requireSession(req, res);
    if (!found) return;
    const access = accessFor(found.account);
    if (access.role !== 'owner') {
      sendJson(res, 200, {
        ok: true,
        workspace: { ownerName: access.ownerName, role: access.role, members: [], invites: [] },
      });
      return;
    }
    const members = allRows<{ name: string; role: string; joined_at: number }>(
      `SELECT a.name AS name, m.role AS role, m.joined_at AS joined_at
       FROM memberships m JOIN accounts a ON a.id = m.member_id
       WHERE m.owner_id = ? ORDER BY m.joined_at ASC, a.name_key ASC`,
      found.account.id,
    );
    const invites = allRows<{ code: string; role: string; created_at: number }>(
      'SELECT code, role, created_at FROM invites WHERE owner_id = ? ORDER BY created_at DESC, code ASC',
      found.account.id,
    );
    sendJson(res, 200, {
      ok: true,
      workspace: {
        ownerName: found.account.name,
        role: 'owner',
        members: members.map((m) => ({ name: m.name, role: memberRole(m.role), joinedAt: m.joined_at })),
        invites: invites.map((i) => ({ code: i.code, role: memberRole(i.role), createdAt: i.created_at })),
      },
    });
  }

  async function handleCreateInvite(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const found = requireSession(req, res);
    if (!found) return;
    const body = await readJson(req, MAX_AUTH_BYTES, 'The request is too large.');
    if (accessFor(found.account).role !== 'owner') throw new SyncError(403, OWNER_ONLY_ERROR);
    const role = cleanMemberRole(body.role);
    if (!role) throw new SyncError(400, ROLE_ERROR);
    const count = oneRow<{ n: number }>('SELECT COUNT(*) AS n FROM invites WHERE owner_id = ?', found.account.id)?.n ?? 0;
    if (count >= MAX_ACTIVE_INVITES) {
      throw new SyncError(400, `You have ${MAX_ACTIVE_INVITES} active invite codes. Revoke one first.`);
    }
    const code = newInviteCode();
    const createdAt = now();
    runSql('INSERT INTO invites (code, owner_id, role, created_at) VALUES (?,?,?,?)', code, found.account.id, role, createdAt);
    sendJson(res, 200, { ok: true, invite: { code, role, createdAt } });
  }

  async function handleRevokeInvite(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const found = requireSession(req, res);
    if (!found) return;
    const body = await readJson(req, MAX_AUTH_BYTES, 'The request is too large.');
    if (accessFor(found.account).role !== 'owner') throw new SyncError(403, OWNER_ONLY_ERROR);
    const code = cleanInviteCode(body.code);
    if (!code) throw new SyncError(400, 'Enter an invite code.');
    const removed = runSql('DELETE FROM invites WHERE code = ? AND owner_id = ?', code, found.account.id);
    if (removed === 0) throw new SyncError(404, 'That invite code was not found.');
    sendJson(res, 200, { ok: true });
  }

  function findMemberByName(ownerId: string, rawName: unknown): { member_id: string } | undefined {
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    if (!name) throw new SyncError(400, 'Pick a member first.');
    return oneRow<{ member_id: string }>(
      `SELECT m.member_id AS member_id FROM memberships m JOIN accounts a ON a.id = m.member_id
       WHERE m.owner_id = ? AND a.name_key = ?`,
      ownerId,
      name.toLowerCase(),
    );
  }

  async function handleMemberRole(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const found = requireSession(req, res);
    if (!found) return;
    const body = await readJson(req, MAX_AUTH_BYTES, 'The request is too large.');
    if (accessFor(found.account).role !== 'owner') throw new SyncError(403, OWNER_ONLY_ERROR);
    const role = cleanMemberRole(body.role);
    if (!role) throw new SyncError(400, ROLE_ERROR);
    const member = findMemberByName(found.account.id, body.name);
    if (!member) throw new SyncError(404, 'That member was not found.');
    runSql('UPDATE memberships SET role = ? WHERE member_id = ? AND owner_id = ?', role, member.member_id, found.account.id);
    endAccountStreams(member.member_id);
    sendJson(res, 200, { ok: true });
  }

  async function handleRemoveMember(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const found = requireSession(req, res);
    if (!found) return;
    const body = await readJson(req, MAX_AUTH_BYTES, 'The request is too large.');
    if (accessFor(found.account).role !== 'owner') throw new SyncError(403, OWNER_ONLY_ERROR);
    const member = findMemberByName(found.account.id, body.name);
    if (!member) throw new SyncError(404, 'That member was not found.');
    runSql('DELETE FROM memberships WHERE member_id = ? AND owner_id = ?', member.member_id, found.account.id);
    endAccountStreams(member.member_id);
    sendJson(res, 200, { ok: true });
  }

  async function handleJoin(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const found = requireSession(req, res);
    if (!found) return;
    const ip = clientAddress(req);
    if (isRecentlyBlocked(joinFailures, ip, MAX_JOIN_FAILURES)) {
      sendError(res, 429, RATE_ERROR);
      return;
    }
    const body = await readJson(req, MAX_AUTH_BYTES, 'The request is too large.');
    const code = cleanInviteCode(body.code);
    if (!code) throw new SyncError(400, 'Enter an invite code.');
    const invite = oneRow<InviteRow>('SELECT code, owner_id, role, created_at FROM invites WHERE code = ?', code);
    const owner = invite ? findAccountById(invite.owner_id) : null;
    if (!invite || !owner) {
      addFailure(joinFailures, ip);
      throw new SyncError(404, 'That invite code is not valid.');
    }
    const account = found.account;
    const membership = oneRow<{ owner_id: string; role: string }>(
      'SELECT owner_id, role FROM memberships WHERE member_id = ?',
      account.id,
    );
    if (membership) {
      if (membership.owner_id === owner.id) {
        sendJson(res, 200, { ok: true, workspace: { ownerName: owner.name, role: memberRole(membership.role) } });
        return;
      }
      throw new SyncError(409, 'Leave your current team workspace first.');
    }
    if (owner.id === account.id) throw new SyncError(400, 'You already own this workspace.');
    // An owner with members or open invite codes must close their own team first, or they lose control of it.
    const ownMember = oneRow<{ member_id: string }>('SELECT member_id FROM memberships WHERE owner_id = ? LIMIT 1', account.id);
    const ownInvite = oneRow<{ code: string }>('SELECT code FROM invites WHERE owner_id = ? LIMIT 1', account.id);
    if (ownMember || ownInvite) {
      throw new SyncError(409, 'Remove team members and revoke invite codes before joining another workspace.');
    }
    const role = memberRole(invite.role);
    runSql('INSERT INTO memberships (member_id, owner_id, role, joined_at) VALUES (?,?,?,?)', account.id, owner.id, role, now());
    joinFailures.delete(ip);
    // The member's open streams watched their own workspace. End them so the client loads the team copy.
    endAccountStreams(account.id);
    sendJson(res, 200, { ok: true, workspace: { ownerName: owner.name, role } });
  }

  function handleLeaveTeam(req: IncomingMessage, res: ServerResponse): void {
    const found = requireSession(req, res);
    if (!found) return;
    const membership = oneRow<{ owner_id: string }>(
      'SELECT owner_id FROM memberships WHERE member_id = ?',
      found.account.id,
    );
    if (!membership) throw new SyncError(400, 'The workspace owner cannot leave the team workspace.');
    runSql('DELETE FROM memberships WHERE member_id = ?', found.account.id);
    endAccountStreams(found.account.id);
    sendJson(res, 200, { ok: true });
  }

  // ----- Router -----

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method || 'GET';
    const path = (req.url || '/').split('?')[0] || '/';

    if (method !== 'GET' && method !== 'HEAD' && isCrossSiteRequest(req)) {
      sendError(res, 403, 'This request is not allowed.');
      return;
    }

    const allow = (methods: string): void => {
      res.setHeader('allow', methods);
      sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
    };

    // The app asks this before sign-in to warn users when the server disk is temporary.
    // It needs no database, so it answers even when the database cannot open.
    if (path === '/storage') {
      if (method !== 'GET') return allow('GET');
      sendJson(res, 200, { ok: true, persistent: storageInfo.persistent });
      return;
    }

    loadStore();

    if (path === '/register') {
      if (method !== 'POST') return allow('POST');
      return handleRegister(req, res);
    }
    if (path === '/login') {
      if (method !== 'POST') return allow('POST');
      return handleLogin(req, res);
    }
    if (path === '/logout') {
      if (method !== 'POST') return allow('POST');
      return handleLogout(req, res);
    }
    if (path === '/logout-others') {
      if (method !== 'POST') return allow('POST');
      return handleLogoutOthers(req, res);
    }
    if (path === '/password') {
      if (method !== 'POST') return allow('POST');
      return handlePassword(req, res);
    }
    if (path === '/delete-account') {
      if (method !== 'POST') return allow('POST');
      return handleDeleteAccount(req, res);
    }
    if (path === '/me') {
      if (method !== 'GET') return allow('GET');
      return handleMe(req, res);
    }
    if (path === '/state') {
      if (method === 'GET') return handleGetState(req, res);
      if (method === 'PUT') return handlePutState(req, res);
      return allow('GET, PUT');
    }
    if (path === '/events') {
      if (method !== 'GET') return allow('GET');
      return handleEvents(req, res);
    }
    if (path === '/leave') {
      if (method !== 'POST') return allow('POST');
      return handleLeave(req, res);
    }
    if (path === '/alive') {
      if (method !== 'POST') return allow('POST');
      return handleAlive(req, res);
    }
    if (path === '/team') {
      if (method !== 'GET') return allow('GET');
      return handleTeam(req, res);
    }
    if (path === '/team/leave') {
      if (method !== 'POST') return allow('POST');
      return handleLeaveTeam(req, res);
    }
    if (path === '/invites') {
      if (method !== 'POST') return allow('POST');
      return handleCreateInvite(req, res);
    }
    if (path === '/invites/revoke') {
      if (method !== 'POST') return allow('POST');
      return handleRevokeInvite(req, res);
    }
    if (path === '/members/role') {
      if (method !== 'POST') return allow('POST');
      return handleMemberRole(req, res);
    }
    if (path === '/members/remove') {
      if (method !== 'POST') return allow('POST');
      return handleRemoveMember(req, res);
    }
    if (path === '/join') {
      if (method !== 'POST') return allow('POST');
      return handleJoin(req, res);
    }
    sendError(res, 404, 'Unknown sync route.');
  }

  const handler = ((req: IncomingMessage, res: ServerResponse): void => {
    void route(req, res).catch((error: unknown) => {
      const status = error instanceof SyncError ? error.status : 500;
      const message = error instanceof SyncError ? error.message : 'The sync server hit an error.';
      if (res.headersSent) {
        try {
          res.end();
        } catch {
          // The connection is already gone.
        }
        return;
      }
      sendError(res, status, message);
    });
  }) as SyncHandler;

  handler.close = () => {
    closed = true;
    closeAll();
    for (const map of [loginFailures, registrations, passwordFailures, joinFailures]) {
      for (const times of map.values()) times.length = 0;
      map.clear();
    }
    if (db) {
      try {
        db.close();
      } catch {
        // The database may already be closed.
      }
      db = null;
    }
  };

  return handler;
}
