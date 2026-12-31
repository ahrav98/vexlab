import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createSyncHandler, syncStorageStatus } from '../server/sync.ts';

const OWNER_ALICE = { name: 'Alice', workspace: { ownerName: 'Alice', role: 'owner' } };

interface SyncServer {
  baseUrl: string;
  dataDir: string;
  handler: ReturnType<typeof createSyncHandler>;
  server: Server;
  close: () => Promise<void>;
}

async function startSync(
  opts: {
    dataDir?: string;
    now?: () => number;
    heartbeatMs?: number;
    staleMs?: number;
    persistent?: boolean;
  } = {},
): Promise<SyncServer> {
  const dataDir = opts.dataDir ?? mkdtempSync(join(tmpdir(), 'vex-sync-'));
  const handler = createSyncHandler({
    dataDir,
    ...(opts.now ? { now: opts.now } : {}),
    ...(opts.heartbeatMs !== undefined ? { heartbeatMs: opts.heartbeatMs } : {}),
    ...(opts.staleMs !== undefined ? { staleMs: opts.staleMs } : {}),
    ...(opts.persistent !== undefined ? { persistent: opts.persistent } : {}),
  });
  const server = createServer((req, res) => {
    const raw = req.url || '/';
    req.url = raw.startsWith('/api/sync') ? raw.slice('/api/sync'.length) || '/' : raw;
    handler(req, res);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/api/sync`,
    dataDir,
    handler,
    server,
    close: async () => {
      handler.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

interface CallOptions {
  method?: string;
  body?: unknown;
  cookie?: string;
  headers?: Record<string, string>;
}

interface CallResult {
  res: Response;
  status: number;
  json: any;
  text: string;
  cookie: string;
}

async function call(baseUrl: string, path: string, options: CallOptions = {}): Promise<CallResult> {
  const headers: Record<string, string> = { ...(options.headers || {}) };
  if (options.cookie) headers.cookie = options.cookie;
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  }
  const res = await fetch(baseUrl + path, {
    method: options.method ?? (body !== undefined ? 'POST' : 'GET'),
    headers,
    body,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  const headerBag = res.headers as Headers & { getSetCookie?: () => string[] };
  const setCookies = headerBag.getSetCookie ? headerBag.getSetCookie() : [res.headers.get('set-cookie') || ''];
  const cookie = setCookies
    .filter(Boolean)
    .map((item) => item.split(';')[0])
    .join('; ');
  return { res, status: res.status, json, text, cookie };
}

async function register(
  baseUrl: string,
  name = 'Alice',
  password = 'secretpass123',
  headers?: Record<string, string>,
): Promise<CallResult> {
  const result = await call(baseUrl, '/register', { body: { name, password }, headers });
  assert.equal(result.status, 200, result.text);
  return result;
}

function workspace(name = 'Bot') {
  return {
    robots: [
      {
        id: 'r1',
        name,
        parts: [{ id: 'p1', partId: 'v5-motor', x: 1, y: 2, rotation: 0, label: 'Motor', port: '1' }],
        programs: [],
      },
    ],
    currentId: 'r1',
    paths: {
      r1: {
        activeId: 'route-1',
        routes: [{ id: 'route-1', name: 'Route 1', plan: { start: { x: 0, y: 0, heading: 0 }, waypoints: [] } }],
      },
    },
  };
}

interface Sse {
  res: Response;
  next: (timeoutMs?: number) => Promise<{ event: string; data: any }>;
  ended: (timeoutMs?: number) => Promise<boolean>;
  close: () => void;
}

async function openSse(baseUrl: string, cookie: string, clientId?: string): Promise<Sse> {
  const controller = new AbortController();
  const url = baseUrl + '/events' + (clientId ? `?client=${encodeURIComponent(clientId)}` : '');
  const res = await fetch(url, {
    headers: { cookie, accept: 'text/event-stream' },
    signal: controller.signal,
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /^text\/event-stream/);
  assert.equal(res.headers.get('cache-control'), 'no-cache, no-transform');
  assert.equal(res.headers.get('x-accel-buffering'), 'no');

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let done = false;
  let streamError: unknown = null;
  const waiters: (() => void)[] = [];
  const wake = () => {
    while (waiters.length > 0) waiters.shift()!();
  };
  void (async () => {
    try {
      for (;;) {
        const result = await reader.read();
        if (result.done) {
          done = true;
          break;
        }
        buffer += decoder.decode(result.value, { stream: true });
        wake();
      }
    } catch (error) {
      streamError = error;
      done = true;
    }
    wake();
  })();

  function waitForChange(timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('SSE timed out waiting for an event.')), timeoutMs);
      waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  async function next(timeoutMs = 3000): Promise<{ event: string; data: any }> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const at = buffer.indexOf('\n\n');
      if (at >= 0) {
        const block = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        let event = 'message';
        const data: string[] = [];
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).trim());
        }
        if (data.length > 0) return { event, data: JSON.parse(data.join('\n')) };
        continue;
      }
      if (done) {
        if (streamError) throw streamError;
        throw new Error('SSE stream ended.');
      }
      await waitForChange(Math.max(1, deadline - Date.now()));
    }
  }

  async function ended(timeoutMs = 2000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (!done && Date.now() < deadline) {
      try {
        await waitForChange(Math.max(1, deadline - Date.now()));
      } catch {
        break;
      }
    }
    return done;
  }

  return { res, next, ended, close: () => controller.abort() };
}

test('register creates an account, sets a safe cookie, and rejects bad or duplicate names', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());

  const shortName = await call(sync.baseUrl, '/register', { body: { name: 'ab', password: 'secretpass123' } });
  assert.equal(shortName.status, 400);
  assert.match(shortName.json.error, /3 to 24/);

  const badName = await call(sync.baseUrl, '/register', { body: { name: 'Bad Name', password: 'secretpass123' } });
  assert.equal(badName.status, 400);
  assert.equal(badName.json.ok, false);

  const shortPass = await call(sync.baseUrl, '/register', { body: { name: 'Alice', password: 'short' } });
  assert.equal(shortPass.status, 400);
  assert.match(shortPass.json.error, /8 to 128/);

  const longPass = await call(sync.baseUrl, '/register', { body: { name: 'Alice', password: 'x'.repeat(129) } });
  assert.equal(longPass.status, 400);

  const ok = await call(sync.baseUrl, '/register', { body: { name: '  Alice  ', password: 'secretpass123' } });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json, { ok: true, user: OWNER_ALICE });
  assert.match(ok.cookie, /^vex_sync=[A-Za-z0-9_-]{40,}$/);
  const cookieHeader = ok.res.headers.get('set-cookie') || '';
  assert.match(cookieHeader, /HttpOnly/);
  assert.match(cookieHeader, /SameSite=Lax/);
  assert.match(cookieHeader, /Path=\//);
  assert.match(cookieHeader, /Max-Age=2592000/);
  assert.ok(!/;\s*Secure/.test(cookieHeader), 'plain http localhost must still accept the cookie');
  assert.equal(ok.res.headers.get('cache-control'), 'no-store');
  assert.equal(ok.res.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(ok.res.headers.get('x-content-type-options'), 'nosniff');

  const me = await call(sync.baseUrl, '/me', { cookie: ok.cookie });
  assert.equal(me.status, 200);
  assert.deepEqual(me.json, { user: OWNER_ALICE });
  const anon = await call(sync.baseUrl, '/me');
  assert.deepEqual(anon.json, { user: null });

  const dup = await call(sync.baseUrl, '/register', { body: { name: 'alice', password: 'otherpass123' } });
  assert.equal(dup.status, 409);
  assert.equal(dup.json.ok, false);
  assert.equal(dup.json.error, 'That name is already used. Sign in instead, or pick another name.');

  const https = await call(sync.baseUrl, '/register', {
    body: { name: 'Bob', password: 'secretpass123' },
    headers: { 'x-forwarded-proto': 'https' },
  });
  assert.equal(https.status, 200);
  assert.match(https.res.headers.get('set-cookie') || '', /;\s*Secure/);
});

test('login checks the password, logout ends the session, and cross-site posts are blocked', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());
  await register(sync.baseUrl);

  const bad = await call(sync.baseUrl, '/login', { body: { name: 'Alice', password: 'wrongpass123' } });
  assert.equal(bad.status, 401);
  assert.deepEqual(bad.json, { ok: false, error: 'That name or password is wrong.' });
  const noUser = await call(sync.baseUrl, '/login', {
    body: { name: 'Nobody', password: 'wrongpass123' },
    headers: { 'x-forwarded-for': '198.51.100.7' },
  });
  assert.equal(noUser.status, 401);
  assert.deepEqual(noUser.json, { ok: false, error: 'That name or password is wrong.' });

  const login = await call(sync.baseUrl, '/login', { body: { name: 'alice', password: 'secretpass123' } });
  assert.equal(login.status, 200);
  assert.deepEqual(login.json, { ok: true, user: OWNER_ALICE });
  assert.match(login.cookie, /^vex_sync=/);
  const me = await call(sync.baseUrl, '/me', { cookie: login.cookie });
  assert.deepEqual(me.json, { user: OWNER_ALICE });

  const out = await call(sync.baseUrl, '/logout', { method: 'POST', cookie: login.cookie });
  assert.equal(out.status, 200);
  assert.deepEqual(out.json, { ok: true });
  assert.match(out.res.headers.get('set-cookie') || '', /Max-Age=0/);
  const after = await call(sync.baseUrl, '/me', { cookie: login.cookie });
  assert.deepEqual(after.json, { user: null });

  const cross = await call(sync.baseUrl, '/login', {
    body: { name: 'Alice', password: 'secretpass123' },
    headers: { 'sec-fetch-site': 'cross-site', 'x-forwarded-for': '198.51.100.8' },
  });
  assert.equal(cross.status, 403);
  assert.equal(cross.json.ok, false);

  // Ten failures from one address block more tries for a while.
  const attacker = { 'x-forwarded-for': '203.0.113.9' };
  for (let i = 0; i < 10; i += 1) {
    const fail = await call(sync.baseUrl, '/login', { body: { name: 'Alice', password: `wrongpass-${i}` }, headers: attacker });
    assert.equal(fail.status, 401, `failure ${i + 1}`);
  }
  const limited = await call(sync.baseUrl, '/login', {
    body: { name: 'Alice', password: 'secretpass123' },
    headers: attacker,
  });
  assert.equal(limited.status, 429);
  assert.deepEqual(limited.json, { ok: false, error: 'Too many tries. Wait 10 minutes and try again.' });
});

test('state saves with a revision guard and returns the latest state on conflict', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());

  const anonGet = await call(sync.baseUrl, '/state');
  assert.equal(anonGet.status, 401);
  assert.deepEqual(anonGet.json, { ok: false, error: 'Sign in first.' });
  const anonPut = await call(sync.baseUrl, '/state', { method: 'PUT', body: { baseRevision: 0, state: workspace() } });
  assert.equal(anonPut.status, 401);

  const reg = await register(sync.baseUrl);
  const empty = await call(sync.baseUrl, '/state', { cookie: reg.cookie });
  assert.equal(empty.status, 200);
  assert.equal(empty.json.revision, 0);
  assert.equal(empty.json.state, null);
  assert.equal(empty.json.updatedAt, null);

  const first = workspace('First');
  const save1 = await call(sync.baseUrl, '/state', {
    method: 'PUT',
    cookie: reg.cookie,
    body: { baseRevision: 0, state: first },
  });
  assert.equal(save1.status, 200);
  assert.equal(save1.json.ok, true);
  assert.equal(save1.json.revision, 1);
  assert.equal(typeof save1.json.updatedAt, 'number');

  const loaded = await call(sync.baseUrl, '/state', { cookie: reg.cookie });
  assert.equal(loaded.json.revision, 1);
  assert.deepEqual(loaded.json.state, first);
  assert.equal(typeof loaded.json.updatedAt, 'number');

  const second = workspace('Second');
  const stale = await call(sync.baseUrl, '/state', {
    method: 'PUT',
    cookie: reg.cookie,
    body: { baseRevision: 0, state: second },
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.ok, false);
  assert.equal(stale.json.error, 'newer');
  assert.equal(stale.json.revision, 1);
  assert.deepEqual(stale.json.state, first);
  assert.equal(typeof stale.json.updatedAt, 'number');

  const save2 = await call(sync.baseUrl, '/state', {
    method: 'PUT',
    cookie: reg.cookie,
    body: { baseRevision: 1, state: second },
  });
  assert.equal(save2.status, 200);
  assert.equal(save2.json.ok, true);
  assert.equal(save2.json.revision, 2);
  assert.equal(typeof save2.json.updatedAt, 'number');
  const loaded2 = await call(sync.baseUrl, '/state', { cookie: reg.cookie });
  assert.equal(loaded2.json.revision, 2);
  assert.deepEqual(loaded2.json.state, second);
});

test('state keeps saved chats and restore points when a device uploads without them', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());
  const reg = await register(sync.baseUrl);
  const put = (body: unknown) => call(sync.baseUrl, '/state', { method: 'PUT', cookie: reg.cookie, body });
  const get = () => call(sync.baseUrl, '/state', { cookie: reg.cookie });

  const chats = { r1: [{ id: 'm1', role: 'user', mode: 'vex', content: 'hello', ts: 1 }] };
  const versions = {
    r1: [{ id: 'v1', robotId: 'r1', name: 'Point', auto: false, createdAt: 1, robot: { id: 'r1', name: 'Bot', parts: [] } }],
  };
  const withExtras = { ...workspace('Extras'), chats, versions };
  assert.equal((await put({ baseRevision: 0, state: withExtras })).status, 200);

  // A device that did not turn on chat and restore point sync sends neither. The saved copy stays.
  const plain = workspace('Plain');
  assert.equal((await put({ baseRevision: 1, state: plain })).status, 200);
  const kept = await get();
  assert.equal(kept.json.revision, 2);
  assert.deepEqual(kept.json.state.robots, plain.robots);
  assert.deepEqual(kept.json.state.chats, chats);
  assert.deepEqual(kept.json.state.versions, versions);

  // A device with the option on can clear them with empty objects.
  const cleared = { ...workspace('Cleared'), chats: {}, versions: {} };
  assert.equal((await put({ baseRevision: 2, state: cleared })).status, 200);
  const empty = await get();
  assert.deepEqual(empty.json.state.chats, {});
  assert.deepEqual(empty.json.state.versions, {});
});

test('state rejects bad shapes, oversized workspaces, unknown routes, and wrong methods', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());
  const reg = await register(sync.baseUrl);
  const put = (body: unknown) => call(sync.baseUrl, '/state', { method: 'PUT', cookie: reg.cookie, body });

  const badCases: unknown[] = [
    { baseRevision: 0, state: { robots: [], currentId: 'x' } },
    { baseRevision: 0, state: { robots: Array.from({ length: 51 }, (_, i) => ({ id: `r${i}` })), currentId: 'r0' } },
    { baseRevision: 0, state: { robots: [{ id: 'r1' }], currentId: 5 } },
    { baseRevision: 0, state: { robots: [{ id: 'r1' }], currentId: 'r1', paths: [] } },
    { baseRevision: 0, state: { robots: [{ id: 'r1' }], currentId: 'r1', paths: 'x' } },
    { baseRevision: 0, state: { robots: [{ id: 'r1' }], currentId: 'r1', chats: [] } },
    { baseRevision: 0, state: { robots: [{ id: 'r1' }], currentId: 'r1', versions: 'x' } },
    { baseRevision: 0, state: [] },
    { baseRevision: -1, state: workspace() },
    { baseRevision: '0', state: workspace() },
    { baseRevision: 1.5, state: workspace() },
    { state: workspace() },
    { baseRevision: 0 },
  ];
  for (const body of badCases) {
    const res = await put(body);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 80));
    assert.equal(res.json.ok, false);
    assert.equal(res.json.error, 'That robot data could not be saved.');
  }
  const loaded = await call(sync.baseUrl, '/state', { cookie: reg.cookie });
  assert.equal(loaded.json.revision, 0);

  const huge = { baseRevision: 0, state: { robots: [{ id: 'r1', bloat: 'x'.repeat(1_500_000) }], currentId: 'r1' } };
  const tooBig = await put(huge);
  assert.equal(tooBig.status, 413);
  assert.deepEqual(tooBig.json, { ok: false, error: 'This workspace is too large to sync.' });

  const stillEmpty = await call(sync.baseUrl, '/state', { cookie: reg.cookie });
  assert.equal(stillEmpty.json.revision, 0);

  const unknown = await call(sync.baseUrl, '/nope');
  assert.equal(unknown.status, 404);
  assert.deepEqual(unknown.json, { ok: false, error: 'Unknown sync route.' });
  const wrongMethod = await call(sync.baseUrl, '/login', { method: 'GET' });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.res.headers.get('allow'), 'POST');
  const wrongState = await call(sync.baseUrl, '/state', { method: 'DELETE', cookie: reg.cookie });
  assert.equal(wrongState.status, 405);
  assert.equal(wrongState.res.headers.get('allow'), 'GET, PUT');
});

test('live events send state and presence, broadcast saves, and end on logout', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());
  const regA = await register(sync.baseUrl);
  const loginB = await call(sync.baseUrl, '/login', { body: { name: 'Alice', password: 'secretpass123' } });
  assert.equal(loginB.status, 200);

  const anonEvents = await fetch(sync.baseUrl + '/events');
  assert.equal(anonEvents.status, 401);
  assert.deepEqual(await anonEvents.json(), { ok: false, error: 'Sign in first.' });

  const sseA = await openSse(sync.baseUrl, regA.cookie);
  t.after(() => sseA.close());
  const aFirst = await sseA.next();
  assert.equal(aFirst.event, 'state');
  assert.equal(aFirst.data.revision, 0);
  assert.equal(aFirst.data.state, null);
  assert.equal(aFirst.data.updatedAt, null);
  const aPresence = await sseA.next();
  assert.equal(aPresence.event, 'presence');
  assert.deepEqual(aPresence.data, { devices: 1 });

  const sseB = await openSse(sync.baseUrl, loginB.cookie);
  t.after(() => sseB.close());
  const bState = await sseB.next();
  assert.equal(bState.event, 'state');
  assert.equal(bState.data.revision, 0);
  const bPresence = await sseB.next();
  assert.equal(bPresence.event, 'presence');
  assert.deepEqual(bPresence.data, { devices: 2 });
  const aSeesTwo = await sseA.next();
  assert.equal(aSeesTwo.event, 'presence');
  assert.deepEqual(aSeesTwo.data, { devices: 2 });

  const saved = workspace('Live');
  const put = await call(sync.baseUrl, '/state', {
    method: 'PUT',
    cookie: regA.cookie,
    body: { baseRevision: 0, state: saved },
  });
  assert.equal(put.status, 200);
  const bUpdate = await sseB.next();
  assert.equal(bUpdate.event, 'state');
  assert.equal(bUpdate.data.revision, 1);
  assert.deepEqual(bUpdate.data.state, saved);
  assert.equal(typeof bUpdate.data.updatedAt, 'number');
  const aUpdate = await sseA.next();
  assert.equal(aUpdate.event, 'state');
  assert.equal(aUpdate.data.revision, 1);
  assert.deepEqual(aUpdate.data.state, saved);

  // B signs out: B's stream ends, A sees one device left, and B's cookie stops working.
  const outB = await call(sync.baseUrl, '/logout', { method: 'POST', cookie: loginB.cookie });
  assert.equal(outB.status, 200);
  assert.equal(await sseB.ended(), true);
  const aAfter = await sseA.next();
  assert.equal(aAfter.event, 'presence');
  assert.deepEqual(aAfter.data, { devices: 1 });
  const bMe = await call(sync.baseUrl, '/me', { cookie: loginB.cookie });
  assert.deepEqual(bMe.json, { user: null });
  const bStateAfter = await call(sync.baseUrl, '/state', { cookie: loginB.cookie });
  assert.equal(bStateAfter.status, 401);
});

test('a reconnecting stream or second tab in the same browser counts as one device', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());
  const regA = await register(sync.baseUrl);

  const tab1 = await openSse(sync.baseUrl, regA.cookie);
  t.after(() => tab1.close());
  await tab1.next(); // state
  assert.deepEqual((await tab1.next()).data, { devices: 1 });

  // Same session cookie: a second tab or a reconnected stream.
  const tab2 = await openSse(sync.baseUrl, regA.cookie);
  await tab2.next(); // state
  assert.deepEqual((await tab2.next()).data, { devices: 1 });
  assert.deepEqual((await tab1.next()).data, { devices: 1 });

  // A second signed-in browser session is a second device.
  const loginB = await call(sync.baseUrl, '/login', { body: { name: 'Alice', password: 'secretpass123' } });
  assert.equal(loginB.status, 200);
  const phone = await openSse(sync.baseUrl, loginB.cookie);
  t.after(() => phone.close());
  await phone.next(); // state
  assert.deepEqual((await phone.next()).data, { devices: 2 });
  assert.deepEqual((await tab1.next()).data, { devices: 2 });
  assert.deepEqual((await tab2.next()).data, { devices: 2 });

  // Closing the phone stream leaves one device, even with two streams from that device open.
  phone.close();
  assert.deepEqual((await tab1.next()).data, { devices: 1 });
  assert.deepEqual((await tab2.next()).data, { devices: 1 });

  // Closing the extra stream from the same session still shows one device, not zero.
  tab2.close();
  assert.deepEqual((await tab1.next()).data, { devices: 1 });
});

test('a leave signal ends only the stream of its own tab and updates presence', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());
  const regA = await register(sync.baseUrl);
  const loginB = await call(sync.baseUrl, '/login', { body: { name: 'Alice', password: 'secretpass123' } });
  assert.equal(loginB.status, 200);

  const phone = await openSse(sync.baseUrl, loginB.cookie, 'phoneclient01');
  t.after(() => phone.close());
  await phone.next(); // state
  assert.deepEqual((await phone.next()).data, { devices: 1 });

  const laptop = await openSse(sync.baseUrl, regA.cookie, 'laptopclient01');
  t.after(() => laptop.close());
  await laptop.next(); // state
  assert.deepEqual((await laptop.next()).data, { devices: 2 });
  assert.deepEqual((await phone.next()).data, { devices: 2 });

  // Another account cannot end this stream.
  const bob = await register(sync.baseUrl, 'Bob');
  const wrong = await call(sync.baseUrl, '/leave?client=phoneclient01', { method: 'POST', cookie: bob.cookie });
  assert.equal(wrong.status, 200);
  assert.equal(await phone.ended(200), false);

  // The phone's own session ends its stream, and the laptop sees one device left.
  const leave = await call(sync.baseUrl, '/leave?client=phoneclient01', { method: 'POST', cookie: loginB.cookie });
  assert.equal(leave.status, 200);
  assert.deepEqual(leave.json, { ok: true });
  assert.equal(await phone.ended(), true);
  assert.deepEqual((await laptop.next()).data, { devices: 1 });
});

test('the same client id from another account cannot end or replace a stream', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());
  const alice = await register(sync.baseUrl);
  const bob = await register(sync.baseUrl, 'Bob');

  const aliceStream = await openSse(sync.baseUrl, alice.cookie, 'sharedclient01');
  t.after(() => aliceStream.close());
  await aliceStream.next(); // state
  assert.deepEqual((await aliceStream.next()).data, { devices: 1 });

  // Bob uses the same ?client= id and must not replace Alice's stream.
  const bobStream = await openSse(sync.baseUrl, bob.cookie, 'sharedclient01');
  t.after(() => bobStream.close());
  await bobStream.next(); // state
  await bobStream.next(); // presence for Bob's own workspace
  assert.equal(await aliceStream.ended(200), false);

  // Bob's leave and alive signals must not touch Alice's stream.
  await call(sync.baseUrl, '/leave?client=sharedclient01', { method: 'POST', cookie: bob.cookie });
  await call(sync.baseUrl, '/alive?client=sharedclient01', { method: 'POST', cookie: bob.cookie });
  assert.equal(await aliceStream.ended(200), false);

  // Alice's own leave still ends her stream.
  const leave = await call(sync.baseUrl, '/leave?client=sharedclient01', { method: 'POST', cookie: alice.cookie });
  assert.equal(leave.status, 200);
  assert.equal(await aliceStream.ended(), true);
});

test('one account can hold at most the stream limit open', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());
  const reg = await register(sync.baseUrl);
  const opened: Sse[] = [];
  t.after(() => {
    for (const stream of opened) stream.close();
  });
  for (let i = 0; i < 24; i += 1) {
    opened.push(await openSse(sync.baseUrl, reg.cookie, `capclient${String(i).padStart(4, '0')}`));
  }
  // Wait for the last stream to get its first event so it is surely registered.
  await opened[opened.length - 1].next();

  const controller = new AbortController();
  const res = await fetch(sync.baseUrl + '/events?client=capclient9999', {
    headers: { cookie: reg.cookie, accept: 'text/event-stream' },
    signal: controller.signal,
  });
  assert.equal(res.status, 429);
  assert.equal((await res.json()).ok, false);
  controller.abort();
});

test('a state-changing sync request with a foreign Origin header is refused', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());
  const body = { name: 'Mallory', password: 'secretpass123' };

  const foreign = await call(sync.baseUrl, '/register', { body, headers: { origin: 'https://evil.example' } });
  assert.equal(foreign.status, 403);
  const badOrigin = await call(sync.baseUrl, '/login', { body, headers: { origin: 'null' } });
  assert.equal(badOrigin.status, 403);

  // Browsers send Origin on same-origin POST too; that request must pass.
  const origin = new URL(sync.baseUrl).origin;
  const same = await call(sync.baseUrl, '/register', { body, headers: { origin } });
  assert.equal(same.status, 200, same.text);
});

test('a silent stream is dropped after missed pings, while a stream that answers pings stays', async (t) => {
  const sync = await startSync({ heartbeatMs: 50, staleMs: 300 });
  t.after(() => sync.close());
  const regA = await register(sync.baseUrl);
  const loginB = await call(sync.baseUrl, '/login', { body: { name: 'Alice', password: 'secretpass123' } });
  assert.equal(loginB.status, 200);

  const laptop = await openSse(sync.baseUrl, regA.cookie, 'laptopclient02');
  t.after(() => laptop.close());
  await laptop.next(); // state
  assert.deepEqual((await laptop.next()).data, { devices: 1 });

  // The phone goes dark: it never answers pings, like a killed app or a lost signal.
  const phone = await openSse(sync.baseUrl, loginB.cookie, 'phoneclient02');
  t.after(() => phone.close());
  await phone.next(); // state
  assert.deepEqual((await laptop.next()).data, { devices: 2 });
  assert.deepEqual((await phone.next()).data, { devices: 2 });

  // Another account cannot keep this stream alive.
  const bob = await register(sync.baseUrl, 'Bob');
  await call(sync.baseUrl, '/alive?client=phoneclient02', { method: 'POST', cookie: bob.cookie });

  // The laptop answers every ping and sees the silent phone leave the device count.
  for (;;) {
    const event = await laptop.next(2000);
    if (event.event === 'ping') {
      const alive = await call(sync.baseUrl, '/alive?client=laptopclient02', { method: 'POST', cookie: regA.cookie });
      assert.equal(alive.status, 200);
    } else if (event.event === 'presence' && event.data.devices === 1) {
      break;
    }
  }
  assert.equal(await phone.ended(), true);
  assert.equal(await laptop.ended(100), false, 'a stream that answers pings stays open');
});

test('accounts, sessions, and saved state survive a server restart', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'vex-sync-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const first = await startSync({ dataDir });
  let cookie = '';
  const saved = workspace('Persisted');
  try {
    const reg = await register(first.baseUrl);
    cookie = reg.cookie;
    const put = await call(first.baseUrl, '/state', {
      method: 'PUT',
      cookie,
      body: { baseRevision: 0, state: saved },
    });
    assert.equal(put.status, 200);
  } finally {
    first.handler.close();
    await new Promise<void>((resolve) => first.server.close(() => resolve()));
  }
  const second = await startSync({ dataDir });
  t.after(() => second.handler.close());
  const me = await call(second.baseUrl, '/me', { cookie });
  assert.deepEqual(me.json, { user: OWNER_ALICE });
  const state = await call(second.baseUrl, '/state', { cookie });
  assert.equal(state.json.revision, 1);
  assert.deepEqual(state.json.state, saved);
  const login = await call(second.baseUrl, '/login', { body: { name: 'Alice', password: 'secretpass123' } });
  assert.equal(login.status, 200);
  second.handler.close();
  await new Promise<void>((resolve) => second.server.close(() => resolve()));
});

test('saved data never holds the plain password or the raw session token', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());
  const password = 'my-Super-secret-123';
  const reg = await call(sync.baseUrl, '/register', { body: { name: 'Alice', password } });
  assert.equal(reg.status, 200);
  const token = reg.cookie.slice('vex_sync='.length);
  assert.ok(token.length > 20);
  const put = await call(sync.baseUrl, '/state', {
    method: 'PUT',
    cookie: reg.cookie,
    body: { baseRevision: 0, state: workspace('UNIQUE_ROBOT_MARKER') },
  });
  assert.equal(put.status, 200);

  const files = readdirSync(sync.dataDir);
  assert.ok(files.includes('sync.sqlite'));
  assert.ok(!files.includes('accounts.json'));
  for (const file of files) {
    const text = readFileSync(join(sync.dataDir, file), 'utf8');
    assert.ok(!text.includes(password), `${file} must not hold the password`);
    assert.ok(!text.includes(token), `${file} must not hold the raw session token`);
  }
  const database = new DatabaseSync(join(sync.dataDir, 'sync.sqlite'));
  try {
    const accounts = database.prepare('SELECT * FROM accounts').all() as { salt: string; pass_hash: string }[];
    assert.equal(accounts.length, 1);
    assert.match(accounts[0].salt, /^[0-9a-f]{32}$/);
    assert.match(accounts[0].pass_hash, /^[0-9a-f]{128}$/);
    assert.ok(!JSON.stringify(accounts[0]).includes('UNIQUE_ROBOT_MARKER'));
    const sessions = database.prepare('SELECT * FROM sessions').all() as { token_hash: string }[];
    assert.equal(sessions.length, 1);
    assert.match(sessions[0].token_hash, /^[0-9a-f]{64}$/);
    const rows = database.prepare('SELECT state_json FROM states').all() as { state_json: string }[];
    assert.equal(rows.length, 1);
    assert.ok(rows[0].state_json.includes('UNIQUE_ROBOT_MARKER'));
  } finally {
    database.close();
  }
});

test('storage route tells the app when the server disk is temporary', async (t) => {
  const kept = await startSync();
  t.after(() => kept.close());
  const ok = await call(kept.baseUrl, '/storage');
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json, { ok: true, persistent: true });

  const temp = await startSync({ persistent: false });
  t.after(() => temp.close());
  const warn = await call(temp.baseUrl, '/storage');
  assert.equal(warn.status, 200);
  assert.deepEqual(warn.json, { ok: true, persistent: false });
  const bad = await call(temp.baseUrl, '/storage', { method: 'POST' });
  assert.equal(bad.status, 405);
});

test('storage is temporary only on a host like Render without a folder outside the app', () => {
  assert.deepEqual(syncStorageStatus({}), { persistent: true });
  assert.deepEqual(syncStorageStatus({ RENDER: 'true' }), { persistent: false });
  assert.deepEqual(syncStorageStatus({ RENDER: 'false' }), { persistent: true });
  assert.deepEqual(syncStorageStatus({ RENDER: 'true', VEX_SYNC_DATA_DIR: '  ' }), { persistent: false });
  // A relative path or a folder inside the app is replaced on redeploy, so it is still temporary.
  assert.deepEqual(syncStorageStatus({ RENDER: 'true', VEX_SYNC_DATA_DIR: '.data/sync' }), { persistent: false });
  assert.deepEqual(syncStorageStatus({ RENDER: 'true', VEX_SYNC_DATA_DIR: resolve('.data/sync') }), { persistent: false });
  // A mounted disk folder like /var/data/sync on Render keeps data.
  assert.deepEqual(syncStorageStatus({ RENDER: 'true', VEX_SYNC_DATA_DIR: '/var/data/sync' }), { persistent: true });
  assert.deepEqual(syncStorageStatus({ RENDER: 'true', VEX_SYNC_PERSISTENT: '1' }), { persistent: true });
  assert.deepEqual(syncStorageStatus({ VEX_SYNC_PERSISTENT: '0' }), { persistent: false });
});

test('storage route answers even when the database cannot open', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vex-sync-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const blocked = join(dir, 'not-a-folder');
  writeFileSync(blocked, 'x');
  const sync = await startSync({ dataDir: blocked, persistent: false });
  t.after(() => sync.handler.close());
  t.after(() => new Promise<void>((done) => sync.server.close(() => done())));
  const storage = await call(sync.baseUrl, '/storage');
  assert.equal(storage.status, 200);
  assert.deepEqual(storage.json, { ok: true, persistent: false });
  const me = await call(sync.baseUrl, '/me');
  assert.ok(me.status >= 500, `expected a server error, got ${me.status}`);
});

test('sessions expire after 30 days and the account still works', async (t) => {
  let clock = 1_700_000_000_000;
  const sync = await startSync({ now: () => clock });
  t.after(() => sync.close());
  const reg = await register(sync.baseUrl);
  const meBefore = await call(sync.baseUrl, '/me', { cookie: reg.cookie });
  assert.deepEqual(meBefore.json, { user: OWNER_ALICE });

  clock += 31 * 24 * 60 * 60 * 1000;
  const meAfter = await call(sync.baseUrl, '/me', { cookie: reg.cookie });
  assert.deepEqual(meAfter.json, { user: null });
  const state = await call(sync.baseUrl, '/state', { cookie: reg.cookie });
  assert.equal(state.status, 401);

  const login = await call(sync.baseUrl, '/login', { body: { name: 'Alice', password: 'secretpass123' } });
  assert.equal(login.status, 200);
  const meAgain = await call(sync.baseUrl, '/me', { cookie: login.cookie });
  assert.deepEqual(meAgain.json, { user: OWNER_ALICE });
});
