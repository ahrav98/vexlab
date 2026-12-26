import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * VEX Lab account and live sync server (handlers for /api/sync/*).
 * Runs inside the Vite dev server and in server/serve.ts.
 * Accounts, password hashes, sessions, and the latest workspace for each account are stored in files.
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
const MAX_REGISTRATIONS = 20;

const NAME_RULE = /^[A-Za-z0-9][A-Za-z0-9._-]{2,23}$/;
const NAME_ERROR = 'Use 3 to 24 letters, numbers, dots, dashes, or underscores for the name. Start with a letter or number.';
const PASSWORD_ERROR = 'Use a password with 8 to 128 characters.';
const STATE_ERROR = 'That robot data could not be saved.';
const SIZE_ERROR = 'This workspace is too large to sync.';
const DEFAULT_DATA_DIR = resolve(fileURLToPath(new URL('../.data/sync', import.meta.url)));

interface AccountRecord {
  id: string;
  name: string;
  nameKey: string;
  salt: string;
  passHash: string;
  createdAt: number;
  revision: number;
  updatedAt: number | null;
}

interface SessionRecord {
  tokenHash: string;
  accountId: string;
  createdAt: number;
  expiresAt: number;
}

interface AccountsFile {
  accounts: AccountRecord[];
  sessions: SessionRecord[];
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
  accountId: string;
  tokenHash: string;
  res: ServerResponse;
  timer: NodeJS.Timeout;
  /** Last time this stream answered a ping, or opened. Silent streams are closed. */
  aliveAt: number;
  end: () => void;
}

export interface SyncOptions {
  dataDir?: string;
  now?: () => number;
  /** Test hooks for the live-stream ping and stale timeout. */
  heartbeatMs?: number;
  staleMs?: number;
}

export interface SyncHandler {
  (req: IncomingMessage, res: ServerResponse): void;
  /** End every open live stream and stop timers. */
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

/** First X-Forwarded-For address when a proxy is in front, else the socket address. */
function clientKey(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  const first = (typeof forwarded === 'string' ? forwarded : '').split(',')[0].trim();
  return first || req.socket.remoteAddress || 'unknown';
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

function isSecureRequest(req: IncomingMessage): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https' || Boolean((req.socket as { encrypted?: boolean }).encrypted);
}

function sessionCookie(req: IncomingMessage, token: string, maxAgeSeconds: number): string {
  const parts = [`${COOKIE_NAME}=${token}`, 'HttpOnly', 'Path=/', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  if (isSecureRequest(req)) parts.push('Secure');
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

export function createSyncHandler(options: SyncOptions = {}): SyncHandler {
  const dataDir = options.dataDir ?? ((process.env.VEX_SYNC_DATA_DIR || '').trim() || DEFAULT_DATA_DIR);
  const now = options.now ?? (() => Date.now());
  const heartbeatMs = Math.max(10, options.heartbeatMs ?? HEARTBEAT_MS);
  const staleMs = Math.max(heartbeatMs * 2, options.staleMs ?? STALE_MS);
  const accountsFile = resolve(dataDir, 'accounts.json');
  const store: AccountsFile = { accounts: [], sessions: [] };
  const stateCache = new Map<string, StateRecord>();
  const clients = new Map<string, SseClient>();
  const loginFailures = new Map<string, number[]>();
  const registrations = new Map<string, number[]>();
  let loaded = false;

  function pruneSessions(): boolean {
    const t = now();
    const alive = store.sessions.filter((s) => s.expiresAt > t && store.accounts.some((a) => a.id === s.accountId));
    const changed = alive.length !== store.sessions.length;
    store.sessions = alive;
    return changed;
  }

  function loadStore(): void {
    if (loaded) return;
    loaded = true;
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    try {
      const parsed = JSON.parse(readFileSync(accountsFile, 'utf8')) as Partial<AccountsFile>;
      if (Array.isArray(parsed.accounts)) {
        for (const raw of parsed.accounts) {
          if (!isPlainObject(raw)) continue;
          const a = raw as Partial<AccountRecord>;
          if (typeof a.id !== 'string' || typeof a.name !== 'string' || typeof a.nameKey !== 'string') continue;
          if (typeof a.salt !== 'string' || typeof a.passHash !== 'string') continue;
          store.accounts.push({
            id: a.id,
            name: a.name,
            nameKey: a.nameKey,
            salt: a.salt,
            passHash: a.passHash,
            createdAt: typeof a.createdAt === 'number' && Number.isFinite(a.createdAt) ? a.createdAt : now(),
            revision: typeof a.revision === 'number' && Number.isInteger(a.revision) && a.revision >= 0 ? a.revision : 0,
            updatedAt: typeof a.updatedAt === 'number' && Number.isFinite(a.updatedAt) ? a.updatedAt : null,
          });
        }
      }
      if (Array.isArray(parsed.sessions)) {
        for (const raw of parsed.sessions) {
          if (!isPlainObject(raw)) continue;
          const s = raw as Partial<SessionRecord>;
          if (typeof s.tokenHash !== 'string' || typeof s.accountId !== 'string') continue;
          if (typeof s.expiresAt !== 'number' || !Number.isFinite(s.expiresAt)) continue;
          store.sessions.push({
            tokenHash: s.tokenHash,
            accountId: s.accountId,
            createdAt: typeof s.createdAt === 'number' && Number.isFinite(s.createdAt) ? s.createdAt : now(),
            expiresAt: s.expiresAt,
          });
        }
      }
    } catch {
      // No saved accounts yet, or the file cannot be read. Start with an empty store.
    }
    let dirty = pruneSessions();
    // Reconcile the revision with the state file in case the last save stopped between the two writes.
    for (const account of store.accounts) {
      const record = readStateFile(account.id);
      if (record && record.revision > account.revision) {
        account.revision = record.revision;
        account.updatedAt = record.updatedAt;
        dirty = true;
      }
      if (record && record.revision === account.revision) stateCache.set(account.id, record);
    }
    if (dirty) persistAccounts();
  }

  function atomicWrite(file: string, text: string): void {
    const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, file);
  }

  function persistAccounts(): void {
    try {
      mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      atomicWrite(accountsFile, JSON.stringify(store));
    } catch {
      // A failed account write must not crash the server. The request still gets an answer.
    }
  }

  function stateFile(accountId: string): string {
    return resolve(dataDir, `state-${accountId}.json`);
  }

  function readStateFile(accountId: string): StateRecord | null {
    try {
      const parsed = JSON.parse(readFileSync(stateFile(accountId), 'utf8')) as Partial<StateRecord>;
      if (!isPlainObject(parsed)) return null;
      const revision = typeof parsed.revision === 'number' && Number.isInteger(parsed.revision) && parsed.revision >= 0 ? parsed.revision : 0;
      const state = cleanState(parsed.state);
      if (!state) return null;
      const updatedAt = typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : null;
      return { revision, state, updatedAt };
    } catch {
      return null;
    }
  }

  function writeStateFile(accountId: string, record: StateRecord): void {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    atomicWrite(stateFile(accountId), JSON.stringify(record));
  }

  function stateFor(account: AccountRecord): StateRecord {
    let record = stateCache.get(account.id);
    if (!record) {
      record = readStateFile(account.id) ?? { revision: 0, state: null, updatedAt: null };
      // The account record owns the revision unless a crashed write left a newer state file.
      if (record.revision < account.revision) record = { ...record, revision: account.revision };
      stateCache.set(account.id, record);
    }
    return record;
  }

  function accountForSession(req: IncomingMessage): { account: AccountRecord; session: SessionRecord } | null {
    const token = parseCookies(req)[COOKIE_NAME];
    if (!token) return null;
    const tokenHash = sha256(token);
    const t = now();
    const session = store.sessions.find((s) => s.tokenHash === tokenHash);
    if (!session || session.expiresAt <= t) {
      if (session) {
        store.sessions = store.sessions.filter((s) => s !== session);
        persistAccounts();
      }
      return null;
    }
    const account = store.accounts.find((a) => a.id === session.accountId);
    if (!account) return null;
    return { account, session };
  }

  function startSession(req: IncomingMessage, res: ServerResponse, account: AccountRecord): void {
    pruneSessions();
    const token = randomBytes(32).toString('base64url');
    const t = now();
    store.sessions.push({ tokenHash: sha256(token), accountId: account.id, createdAt: t, expiresAt: t + SESSION_MS });
    // Keep the session list from growing without a bound.
    if (store.sessions.length > 500) store.sessions = store.sessions.slice(-500);
    persistAccounts();
    res.setHeader('set-cookie', sessionCookie(req, token, Math.floor(SESSION_MS / 1000)));
  }

  function tooMany(map: Map<string, number[]>, key: string, max: number): boolean {
    const t = now();
    const recent = (map.get(key) || []).filter((time) => t - time < LOGIN_WINDOW_MS);
    if (recent.length >= max) {
      map.set(key, recent);
      return true;
    }
    recent.push(t);
    map.set(key, recent);
    if (map.size > 5000) {
      for (const [k, times] of map) {
        const alive = times.filter((time) => t - time < LOGIN_WINDOW_MS);
        if (alive.length === 0) map.delete(k);
        else map.set(k, alive);
      }
      if (map.size > 5000) map.clear();
    }
    return false;
  }

  function failedRecently(key: string): boolean {
    const t = now();
    const recent = (loginFailures.get(key) || []).filter((time) => t - time < LOGIN_WINDOW_MS);
    loginFailures.set(key, recent);
    return recent.length >= MAX_LOGIN_FAILURES;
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

  function clientsFor(accountId: string): SseClient[] {
    return [...clients.values()].filter((client) => client.accountId === accountId);
  }

  function broadcastPresence(accountId: string): void {
    const list = clientsFor(accountId);
    // Count signed-in browser sessions, not single streams. A reconnecting stream or a second tab
    // from the same browser must not count as another device.
    const sessions = new Set(list.map((client) => client.tokenHash));
    const data = { devices: sessions.size };
    for (const client of list) writeEvent(client, 'presence', data);
  }

  function broadcastState(accountId: string, record: StateRecord): void {
    const data = { revision: record.revision, state: record.state, updatedAt: record.updatedAt };
    for (const client of clientsFor(accountId)) writeEvent(client, 'state', data);
  }

  function openEvents(req: IncomingMessage, res: ServerResponse, account: AccountRecord, session: SessionRecord): void {
    res.statusCode = 200;
    res.setHeader('content-type', 'text/event-stream; charset=utf-8');
    res.setHeader('cache-control', 'no-cache, no-transform');
    res.setHeader('connection', 'keep-alive');
    res.setHeader('x-accel-buffering', 'no');
    res.flushHeaders();

    // The browser sends a per-tab id. A fresh stream with the same id replaces an old one.
    const requested = new URL(req.url || '/', 'http://sync.local').searchParams.get('client') || '';
    const id = /^[A-Za-z0-9_-]{8,80}$/.test(requested) ? requested : randomUUID();
    const previous = clients.get(id);
    if (previous) previous.end();
    let closed = false;
    const record = stateFor(account);
    const client: SseClient = {
      id,
      accountId: account.id,
      tokenHash: session.tokenHash,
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
        clients.delete(id);
        if (!res.writableEnded) {
          try {
            res.end();
          } catch {
            // The connection is already gone.
          }
        }
        broadcastPresence(account.id);
      },
    };
    client.timer.unref();
    clients.set(id, client);

    writeEvent(client, 'state', { revision: record.revision, state: record.state, updatedAt: record.updatedAt });
    broadcastPresence(account.id);

    req.on('close', () => client.end());
    res.on('close', () => client.end());
    res.on('error', () => client.end());
  }

  function endSessionStreams(tokenHash: string): void {
    for (const client of [...clients.values()]) {
      if (client.tokenHash === tokenHash) client.end();
    }
  }

  function closeAll(): void {
    for (const client of [...clients.values()]) client.end();
    clients.clear();
  }

  // ----- Routes -----

  async function handleRegister(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const ip = clientKey(req);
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
    if (store.accounts.some((a) => a.nameKey === nameKey)) {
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
      revision: 0,
      updatedAt: null,
    };
    store.accounts.push(account);
    startSession(req, res, account);
    sendJson(res, 200, { ok: true, user: { name: account.name } });
  }

  async function handleLogin(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const ip = clientKey(req);
    if (failedRecently(ip)) {
      sendError(res, 429, 'Too many tries. Wait 10 minutes and try again.');
      return;
    }
    const body = await readJson(req, MAX_AUTH_BYTES, 'The request is too large.');
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!name || !password) throw new SyncError(400, 'Enter your name and password.');
    const account = store.accounts.find((a) => a.nameKey === name.toLowerCase());
    // Hash even when the name is unknown, so the reply time does not show which names exist.
    const hash = hashCode(password, account ? account.salt : '00000000000000000000000000000000');
    const ok = Boolean(account && sameHash(hash, account.passHash));
    if (!account || !ok) {
      tooMany(loginFailures, ip, MAX_LOGIN_FAILURES);
      sendError(res, 401, 'That name or password is wrong.');
      return;
    }
    loginFailures.delete(ip);
    startSession(req, res, account);
    sendJson(res, 200, { ok: true, user: { name: account.name } });
  }

  function handleLogout(req: IncomingMessage, res: ServerResponse): void {
    const found = accountForSession(req);
    if (found) {
      store.sessions = store.sessions.filter((s) => s.tokenHash !== found.session.tokenHash);
      persistAccounts();
      endSessionStreams(found.session.tokenHash);
    }
    res.setHeader('set-cookie', sessionCookie(req, '', 0));
    sendJson(res, 200, { ok: true });
  }

  function handleMe(req: IncomingMessage, res: ServerResponse): void {
    const found = accountForSession(req);
    sendJson(res, 200, { user: found ? { name: found.account.name } : null });
  }

  function handleGetState(req: IncomingMessage, res: ServerResponse): void {
    const found = accountForSession(req);
    if (!found) {
      sendError(res, 401, 'Sign in first.');
      return;
    }
    const record = stateFor(found.account);
    sendJson(res, 200, {
      ok: true,
      revision: record.revision,
      state: record.state,
      updatedAt: record.updatedAt,
    });
  }

  async function handlePutState(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const found = accountForSession(req);
    if (!found) {
      sendError(res, 401, 'Sign in first.');
      return;
    }
    const body = await readJson(req, MAX_STATE_BYTES, SIZE_ERROR);
    const baseRevision = body.baseRevision;
    const state = cleanState(body.state);
    if (!Number.isInteger(baseRevision) || (baseRevision as number) < 0 || !state) {
      throw new SyncError(400, STATE_ERROR);
    }
    const account = found.account;
    const current = stateFor(account);
    if (account.revision !== baseRevision) {
      sendJson(res, 409, {
        ok: false,
        error: 'newer',
        revision: account.revision,
        state: current.state,
        updatedAt: account.updatedAt,
      });
      return;
    }
    // A device can opt out of syncing chats and restore points. Keep the saved copy when it omits them.
    if (state.chats === undefined && current.state?.chats !== undefined) state.chats = current.state.chats;
    if (state.versions === undefined && current.state?.versions !== undefined) state.versions = current.state.versions;
    const revision = account.revision + 1;
    const updatedAt = now();
    const record: StateRecord = { revision, state, updatedAt };
    try {
      writeStateFile(account.id, record);
    } catch {
      throw new SyncError(500, 'The sync server hit an error.');
    }
    account.revision = revision;
    account.updatedAt = updatedAt;
    stateCache.set(account.id, record);
    persistAccounts();
    broadcastState(account.id, record);
    sendJson(res, 200, { ok: true, revision });
  }

  function handleEvents(req: IncomingMessage, res: ServerResponse): void {
    const found = accountForSession(req);
    if (!found) {
      sendError(res, 401, 'Sign in first.');
      return;
    }
    openEvents(req, res, found.account, found.session);
  }

  /** A tab says it is closing. End only its own stream so the device count drops right away. */
  function handleLeave(req: IncomingMessage, res: ServerResponse): void {
    const found = accountForSession(req);
    if (!found) {
      sendJson(res, 200, { ok: true });
      return;
    }
    const id = new URL(req.url || '/', 'http://sync.local').searchParams.get('client') || '';
    const client = clients.get(id);
    if (client && client.accountId === found.account.id && client.tokenHash === found.session.tokenHash) {
      client.end();
    }
    sendJson(res, 200, { ok: true });
  }

  /** A live stream answers each ping so the server knows the device is still there. */
  function handleAlive(req: IncomingMessage, res: ServerResponse): void {
    const found = accountForSession(req);
    if (found) {
      const id = new URL(req.url || '/', 'http://sync.local').searchParams.get('client') || '';
      const client = clients.get(id);
      if (client && client.accountId === found.account.id && client.tokenHash === found.session.tokenHash) {
        client.aliveAt = Date.now();
      }
    }
    sendJson(res, 200, { ok: true });
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    loadStore();
    const method = req.method || 'GET';
    const path = (req.url || '/').split('?')[0] || '/';

    if (method !== 'GET' && method !== 'HEAD') {
      if (String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site') {
        sendError(res, 403, 'This request is not allowed.');
        return;
      }
    }

    const allow = (methods: string): void => {
      res.setHeader('allow', methods);
      sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
    };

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
    closeAll();
    for (const times of loginFailures.values()) times.length = 0;
    loginFailures.clear();
    registrations.clear();
  };

  return handler;
}
