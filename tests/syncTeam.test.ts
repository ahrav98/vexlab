import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSyncHandler } from '../server/sync.ts';

interface SyncServer {
  baseUrl: string;
  dataDir: string;
  stop: () => Promise<void>;
  close: () => Promise<void>;
}

async function startSync(opts: { dataDir?: string; now?: () => number } = {}): Promise<SyncServer> {
  const owned = !opts.dataDir;
  const dataDir = opts.dataDir ?? mkdtempSync(join(tmpdir(), 'vex-sync-team-'));
  const handler = createSyncHandler({ dataDir, ...(opts.now ? { now: opts.now } : {}) });
  const server: Server = createServer((req, res) => {
    const raw = req.url || '/';
    req.url = raw.startsWith('/api/sync') ? raw.slice('/api/sync'.length) || '/' : raw;
    handler(req, res);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    handler.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return {
    baseUrl: `http://127.0.0.1:${port}/api/sync`,
    dataDir,
    stop,
    close: async () => {
      await stop();
      if (owned) rmSync(dataDir, { recursive: true, force: true });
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
  name: string,
  password: string,
  headers?: Record<string, string>,
): Promise<CallResult> {
  const result = await call(baseUrl, '/register', { body: { name, password }, ...(headers ? { headers } : {}) });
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

interface SseEvent {
  event: string;
  data: any;
}

interface Sse {
  next: (timeoutMs?: number) => Promise<SseEvent>;
  ended: (timeoutMs?: number) => Promise<boolean>;
  close: () => void;
}

async function openSse(baseUrl: string, cookie: string): Promise<Sse> {
  const controller = new AbortController();
  const res = await fetch(baseUrl + '/events', {
    headers: { cookie, accept: 'text/event-stream' },
    signal: controller.signal,
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /^text\/event-stream/);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let done = false;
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
    } catch {
      done = true;
    }
    wake();
  })();

  function waitChange(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  async function next(timeoutMs = 3000): Promise<SseEvent> {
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
      if (done) throw new Error('SSE stream ended.');
      if (Date.now() >= deadline) throw new Error('SSE timed out waiting for an event.');
      await waitChange(Math.max(1, deadline - Date.now()));
    }
  }

  async function ended(timeoutMs = 2000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (!done && Date.now() < deadline) {
      await waitChange(Math.min(50, Math.max(1, deadline - Date.now())));
    }
    return done;
  }

  return { next, ended, close: () => controller.abort() };
}

async function waitEvent(sse: Sse, check: (event: SseEvent) => boolean, timeoutMs = 3000): Promise<SseEvent> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const event = await sse.next(Math.max(1, deadline - Date.now()));
    if (check(event)) return event;
  }
}

test('legacy accounts.json and state files are imported into SQLite once', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'vex-sync-legacy-'));
  let first: SyncServer | null = null;
  let second: SyncServer | null = null;
  t.after(async () => {
    await second?.close();
    await first?.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const password = 'secretpass123';
  const salt = randomBytes(16).toString('hex');
  const passHash = scryptSync(password, salt, 64).toString('hex');
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const created = 1_700_000_000_000;
  const saved = {
    robots: [{ id: 'r1', name: 'Legacy Bot', parts: [], programs: [] }],
    currentId: 'r1',
  };
  writeFileSync(
    join(dataDir, 'accounts.json'),
    JSON.stringify({
      accounts: [
        { id: 'acc-1', name: 'Legacy', nameKey: 'legacy', salt, passHash, createdAt: created, revision: 2, updatedAt: created },
      ],
      sessions: [
        { tokenHash, accountId: 'acc-1', createdAt: created, expiresAt: created + 30 * 24 * 60 * 60 * 1000 },
      ],
    }),
  );
  writeFileSync(join(dataDir, 'state-acc-1.json'), JSON.stringify({ revision: 2, state: saved, updatedAt: created }));

  first = await startSync({ dataDir, now: () => created + 1000 });
  const cookie = `vex_sync=${token}`;
  const me = await call(first.baseUrl, '/me', { cookie });
  // The database opens on the first request, and it imports the old files then.
  assert.ok(existsSync(join(dataDir, 'sync.sqlite')));
  assert.ok(existsSync(join(dataDir, 'accounts.json')), 'legacy files stay in place');
  assert.deepEqual(me.json, { user: { name: 'Legacy', workspace: { ownerName: 'Legacy', role: 'owner' } } });
  const state = await call(first.baseUrl, '/state', { cookie });
  assert.equal(state.json.revision, 2);
  assert.deepEqual(state.json.state, saved);
  const login = await call(first.baseUrl, '/login', { body: { name: 'legacy', password } });
  assert.equal(login.status, 200);
  await first.stop();
  first = null;

  // A second start with the same folder keeps the data and does not import the old files again.
  second = await startSync({ dataDir, now: () => created + 2000 });
  const meAgain = await call(second.baseUrl, '/me', { cookie: login.cookie });
  assert.deepEqual(meAgain.json, { user: { name: 'Legacy', workspace: { ownerName: 'Legacy', role: 'owner' } } });
  const put = await call(second.baseUrl, '/state', {
    method: 'PUT',
    cookie: login.cookie,
    body: { baseRevision: 2, state: saved },
  });
  assert.equal(put.status, 200);
  assert.equal(put.json.revision, 3);
});

test('password change keeps this session, signs out other devices, and checks the current password', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());
  const reg = await register(sync.baseUrl, 'Alice', 'secretpass123');
  const other = await call(sync.baseUrl, '/login', { body: { name: 'Alice', password: 'secretpass123' } });
  assert.equal(other.status, 200);
  const sseOther = await openSse(sync.baseUrl, other.cookie);
  t.after(() => sseOther.close());
  await waitEvent(sseOther, (e) => e.event === 'state');

  const wrong = await call(sync.baseUrl, '/password', {
    method: 'POST',
    cookie: reg.cookie,
    body: { currentPassword: 'wrongpass123', newPassword: 'brandnewpass123' },
    headers: { 'x-forwarded-for': '203.0.113.20' },
  });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.json, { ok: false, error: 'That password is wrong.' });

  const short = await call(sync.baseUrl, '/password', {
    method: 'POST',
    cookie: reg.cookie,
    body: { currentPassword: 'secretpass123', newPassword: 'short' },
    headers: { 'x-forwarded-for': '203.0.113.20' },
  });
  assert.equal(short.status, 400);
  assert.match(short.json.error, /8 to 128/);

  const anon = await call(sync.baseUrl, '/password', {
    method: 'POST',
    body: { currentPassword: 'secretpass123', newPassword: 'brandnewpass123' },
  });
  assert.equal(anon.status, 401);

  const changed = await call(sync.baseUrl, '/password', {
    method: 'POST',
    cookie: reg.cookie,
    body: { currentPassword: 'secretpass123', newPassword: 'brandnewpass123' },
    headers: { 'x-forwarded-for': '203.0.113.20' },
  });
  assert.equal(changed.status, 200);
  assert.deepEqual(changed.json, { ok: true, signedOutOthers: 1 });
  assert.equal(await sseOther.ended(), true);

  // This session still works. The other session is signed out.
  const me = await call(sync.baseUrl, '/me', { cookie: reg.cookie });
  assert.deepEqual(me.json, { user: { name: 'Alice', workspace: { ownerName: 'Alice', role: 'owner' } } });
  const otherMe = await call(sync.baseUrl, '/me', { cookie: other.cookie });
  assert.deepEqual(otherMe.json, { user: null });

  // The old password fails and the new one works.
  const oldLogin = await call(sync.baseUrl, '/login', {
    body: { name: 'Alice', password: 'secretpass123' },
    headers: { 'x-forwarded-for': '203.0.113.21' },
  });
  assert.equal(oldLogin.status, 401);
  const newLogin = await call(sync.baseUrl, '/login', {
    body: { name: 'Alice', password: 'brandnewpass123' },
    headers: { 'x-forwarded-for': '203.0.113.21' },
  });
  assert.equal(newLogin.status, 200);
  assert.equal(newLogin.json.user.name, 'Alice');

  // Ten wrong current passwords from one address block more tries for a while.
  const attacker = { 'x-forwarded-for': '203.0.113.22' };
  for (let i = 0; i < 10; i += 1) {
    const fail = await call(sync.baseUrl, '/password', {
      method: 'POST',
      cookie: reg.cookie,
      body: { currentPassword: `wrongpass-${i}`, newPassword: 'brandnewpass123' },
      headers: attacker,
    });
    assert.equal(fail.status, 401, `failure ${i + 1}`);
  }
  const limited = await call(sync.baseUrl, '/password', {
    method: 'POST',
    cookie: reg.cookie,
    body: { currentPassword: 'brandnewpass123', newPassword: 'anotherpass123' },
    headers: attacker,
  });
  assert.equal(limited.status, 429);
  assert.deepEqual(limited.json, { ok: false, error: 'Too many tries. Wait 10 minutes and try again.' });
});

test('logout-others signs out other devices, and delete-account erases the account', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());
  const reg = await register(sync.baseUrl, 'Alice', 'secretpass123');
  const phone = await call(sync.baseUrl, '/login', { body: { name: 'Alice', password: 'secretpass123' } });
  const tablet = await call(sync.baseUrl, '/login', { body: { name: 'Alice', password: 'secretpass123' } });
  assert.equal(phone.status, 200);
  assert.equal(tablet.status, 200);

  const out = await call(sync.baseUrl, '/logout-others', { method: 'POST', cookie: reg.cookie });
  assert.equal(out.status, 200);
  assert.deepEqual(out.json, { ok: true, signedOut: 2 });
  assert.deepEqual((await call(sync.baseUrl, '/me', { cookie: reg.cookie })).json, {
    user: { name: 'Alice', workspace: { ownerName: 'Alice', role: 'owner' } },
  });
  assert.deepEqual((await call(sync.baseUrl, '/me', { cookie: phone.cookie })).json, { user: null });
  assert.deepEqual((await call(sync.baseUrl, '/me', { cookie: tablet.cookie })).json, { user: null });
  const again = await call(sync.baseUrl, '/logout-others', { method: 'POST', cookie: reg.cookie });
  assert.deepEqual(again.json, { ok: true, signedOut: 0 });
  const anonOut = await call(sync.baseUrl, '/logout-others', { method: 'POST' });
  assert.equal(anonOut.status, 401);

  const put = await call(sync.baseUrl, '/state', {
    method: 'PUT',
    cookie: reg.cookie,
    body: { baseRevision: 0, state: workspace('Mine') },
  });
  assert.equal(put.status, 200);

  const anon = await call(sync.baseUrl, '/delete-account', { method: 'POST', body: { password: 'secretpass123' } });
  assert.equal(anon.status, 401);
  const wrong = await call(sync.baseUrl, '/delete-account', {
    method: 'POST',
    cookie: reg.cookie,
    body: { password: 'notmypassword' },
    headers: { 'x-forwarded-for': '203.0.113.30' },
  });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.json, { ok: false, error: 'That password is wrong.' });

  const deleted = await call(sync.baseUrl, '/delete-account', {
    method: 'POST',
    cookie: reg.cookie,
    body: { password: 'secretpass123' },
    headers: { 'x-forwarded-for': '203.0.113.30' },
  });
  assert.equal(deleted.status, 200);
  assert.deepEqual(deleted.json, { ok: true });
  assert.match(deleted.res.headers.get('set-cookie') || '', /Max-Age=0/);
  assert.deepEqual((await call(sync.baseUrl, '/me', { cookie: reg.cookie })).json, { user: null });
  assert.equal((await call(sync.baseUrl, '/state', { cookie: reg.cookie })).status, 401);

  // The name is free again, and a new account starts empty.
  const fresh = await register(sync.baseUrl, 'Alice', 'secretpass123');
  const state = await call(sync.baseUrl, '/state', { cookie: fresh.cookie });
  assert.equal(state.json.revision, 0);
  assert.equal(state.json.state, null);
});

test('team workspace: invites, roles, viewer limits, member edits, and leaving', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());
  const owner = await register(sync.baseUrl, 'Owner', 'ownerpass123');
  const saved = workspace('Team Bot');
  const putOwner = await call(sync.baseUrl, '/state', {
    method: 'PUT',
    cookie: owner.cookie,
    body: { baseRevision: 0, state: saved },
  });
  assert.equal(putOwner.status, 200);
  assert.equal(putOwner.json.revision, 1);

  const editor = await register(sync.baseUrl, 'Editor', 'editorpass123');
  const viewer = await register(sync.baseUrl, 'Viewer', 'viewerpass123');
  const owner2 = await register(sync.baseUrl, 'Owner2', 'owner2pass123');

  // Only signed-in owners create codes, and only for valid roles.
  const badRole = await call(sync.baseUrl, '/invites', { method: 'POST', cookie: owner.cookie, body: { role: 'boss' } });
  assert.equal(badRole.status, 400);
  assert.equal(badRole.json.error, 'Pick a role: viewer or editor.');
  const anonInvite = await call(sync.baseUrl, '/invites', { method: 'POST', body: { role: 'viewer' } });
  assert.equal(anonInvite.status, 401);
  const wrongMethod = await call(sync.baseUrl, '/invites', { cookie: owner.cookie });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.res.headers.get('allow'), 'POST');

  const editorInvite = await call(sync.baseUrl, '/invites', { method: 'POST', cookie: owner.cookie, body: { role: 'editor' } });
  assert.equal(editorInvite.status, 200);
  assert.match(editorInvite.json.invite.code, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.equal(editorInvite.json.invite.role, 'editor');
  assert.equal(typeof editorInvite.json.invite.createdAt, 'number');
  const viewerInvite = await call(sync.baseUrl, '/invites', { method: 'POST', cookie: owner.cookie, body: { role: 'viewer' } });
  assert.equal(viewerInvite.status, 200);
  const editorCode: string = editorInvite.json.invite.code;
  const viewerCode: string = viewerInvite.json.invite.code;

  const team0 = await call(sync.baseUrl, '/team', { cookie: owner.cookie });
  assert.equal(team0.status, 200);
  assert.equal(team0.json.workspace.ownerName, 'Owner');
  assert.equal(team0.json.workspace.role, 'owner');
  assert.deepEqual(team0.json.workspace.members, []);
  assert.equal(team0.json.workspace.invites.length, 2);
  assert.deepEqual(team0.json.workspace.invites.map((invite: any) => invite.role).sort(), ['editor', 'viewer']);
  const anonTeam = await call(sync.baseUrl, '/team');
  assert.equal(anonTeam.status, 401);

  // An account in no team sees itself as the owner of its own workspace.
  const teamEditorBefore = await call(sync.baseUrl, '/team', { cookie: editor.cookie });
  assert.deepEqual(teamEditorBefore.json, {
    ok: true,
    workspace: { ownerName: 'Editor', role: 'owner', members: [], invites: [] },
  });

  // Bad codes, empty codes, own codes, and a second team are all handled.
  const badCode = await call(sync.baseUrl, '/join', {
    method: 'POST',
    cookie: editor.cookie,
    body: { code: 'ZZZZZZZZ' },
    headers: { 'x-forwarded-for': '198.51.100.40' },
  });
  assert.equal(badCode.status, 404);
  assert.deepEqual(badCode.json, { ok: false, error: 'That invite code is not valid.' });
  const emptyCode = await call(sync.baseUrl, '/join', {
    method: 'POST',
    cookie: editor.cookie,
    body: { code: '  ' },
    headers: { 'x-forwarded-for': '198.51.100.40' },
  });
  assert.equal(emptyCode.status, 400);
  const ownCode = await call(sync.baseUrl, '/join', { method: 'POST', cookie: owner.cookie, body: { code: editorCode } });
  assert.equal(ownCode.status, 400);
  assert.equal(ownCode.json.error, 'You already own this workspace.');

  // Editor joins (codes work in any case) and loads the owner's workspace.
  const joinedEditor = await call(sync.baseUrl, '/join', {
    method: 'POST',
    cookie: editor.cookie,
    body: { code: editorCode.toLowerCase() },
  });
  assert.equal(joinedEditor.status, 200);
  assert.deepEqual(joinedEditor.json, { ok: true, workspace: { ownerName: 'Owner', role: 'editor' } });
  const editorMe = await call(sync.baseUrl, '/me', { cookie: editor.cookie });
  assert.deepEqual(editorMe.json, { user: { name: 'Editor', workspace: { ownerName: 'Owner', role: 'editor' } } });
  const editorState = await call(sync.baseUrl, '/state', { cookie: editor.cookie });
  assert.equal(editorState.json.revision, 1);
  assert.deepEqual(editorState.json.state, saved);
  const editorTeam = await call(sync.baseUrl, '/team', { cookie: editor.cookie });
  assert.deepEqual(editorTeam.json, {
    ok: true,
    workspace: { ownerName: 'Owner', role: 'editor', members: [], invites: [] },
  });
  const joinedAgain = await call(sync.baseUrl, '/join', { method: 'POST', cookie: editor.cookie, body: { code: editorCode } });
  assert.equal(joinedAgain.status, 200);
  assert.deepEqual(joinedAgain.json, { ok: true, workspace: { ownerName: 'Owner', role: 'editor' } });

  // A member of one team cannot join another team in the same account.
  await call(sync.baseUrl, '/state', { method: 'PUT', cookie: owner2.cookie, body: { baseRevision: 0, state: workspace('Second') } });
  const invite2 = await call(sync.baseUrl, '/invites', { method: 'POST', cookie: owner2.cookie, body: { role: 'viewer' } });
  assert.equal(invite2.status, 200);
  const conflict = await call(sync.baseUrl, '/join', {
    method: 'POST',
    cookie: editor.cookie,
    body: { code: invite2.json.invite.code },
  });
  assert.equal(conflict.status, 409);
  assert.deepEqual(conflict.json, { ok: false, error: 'Leave your current team workspace first.' });

  // An owner with members or open invite codes cannot join another workspace either.
  const ownerJoin = await call(sync.baseUrl, '/join', {
    method: 'POST',
    cookie: owner.cookie,
    body: { code: invite2.json.invite.code },
  });
  assert.equal(ownerJoin.status, 409);
  assert.deepEqual(ownerJoin.json, {
    ok: false,
    error: 'Remove team members and revoke invite codes before joining another workspace.',
  });
  const ownerWithInviteJoin = await call(sync.baseUrl, '/join', {
    method: 'POST',
    cookie: owner2.cookie,
    body: { code: editorCode },
  });
  assert.equal(ownerWithInviteJoin.status, 409);
  assert.equal(ownerWithInviteJoin.json.error, 'Remove team members and revoke invite codes before joining another workspace.');

  // A viewer joins and can only read.
  const joinedViewer = await call(sync.baseUrl, '/join', {
    method: 'POST',
    cookie: viewer.cookie,
    body: { code: viewerCode },
  });
  assert.equal(joinedViewer.status, 200);
  assert.deepEqual(joinedViewer.json, { ok: true, workspace: { ownerName: 'Owner', role: 'viewer' } });
  const viewerState = await call(sync.baseUrl, '/state', { cookie: viewer.cookie });
  assert.equal(viewerState.json.revision, 1);
  assert.deepEqual(viewerState.json.state, saved);
  const viewerPut = await call(sync.baseUrl, '/state', {
    method: 'PUT',
    cookie: viewer.cookie,
    body: { baseRevision: 1, state: workspace('Viewer edit') },
  });
  assert.equal(viewerPut.status, 403);
  assert.deepEqual(viewerPut.json, { ok: false, error: 'You have view-only access to this workspace.' });
  const memberActions: [string, Record<string, unknown>][] = [
    ['/invites', { role: 'viewer' }],
    ['/invites/revoke', { code: viewerCode }],
    ['/members/role', { name: 'Editor', role: 'viewer' }],
    ['/members/remove', { name: 'Editor' }],
  ];
  for (const [path, body] of memberActions) {
    for (const cookie of [viewer.cookie, editor.cookie]) {
      const denied = await call(sync.baseUrl, path, { method: 'POST', cookie, body });
      assert.equal(denied.status, 403, path);
      assert.deepEqual(denied.json, { ok: false, error: 'Only the workspace owner can change the team.' }, path);
    }
  }

  // The owner's open stream hears an editor's save, and so does the viewer's stream.
  const sseOwner = await openSse(sync.baseUrl, owner.cookie);
  t.after(() => sseOwner.close());
  await waitEvent(sseOwner, (e) => e.event === 'state' && e.data.revision === 1);
  const sseViewer = await openSse(sync.baseUrl, viewer.cookie);
  t.after(() => sseViewer.close());
  await waitEvent(sseViewer, (e) => e.event === 'state' && e.data.revision === 1);

  const edited = workspace('Edited by member');
  const editorPut = await call(sync.baseUrl, '/state', {
    method: 'PUT',
    cookie: editor.cookie,
    body: { baseRevision: 1, state: edited },
  });
  assert.equal(editorPut.status, 200);
  assert.equal(editorPut.json.revision, 2);
  assert.equal(typeof editorPut.json.updatedAt, 'number');
  const ownerSees = await waitEvent(sseOwner, (e) => e.event === 'state' && e.data.revision === 2);
  assert.deepEqual(ownerSees.data.state, edited);
  await waitEvent(sseViewer, (e) => e.event === 'state' && e.data.revision === 2);
  const ownerState = await call(sync.baseUrl, '/state', { cookie: owner.cookie });
  assert.equal(ownerState.json.revision, 2);
  assert.deepEqual(ownerState.json.state, edited);

  // A stale save from a member gets the newer copy back.
  const stale = await call(sync.baseUrl, '/state', {
    method: 'PUT',
    cookie: editor.cookie,
    body: { baseRevision: 1, state: workspace('Old') },
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.revision, 2);
  assert.deepEqual(stale.json.state, edited);

  const team1 = await call(sync.baseUrl, '/team', { cookie: owner.cookie });
  assert.deepEqual(
    team1.json.workspace.members.map((member: any) => [member.name, member.role]),
    [['Editor', 'editor'], ['Viewer', 'viewer']],
  );
  assert.equal(typeof team1.json.workspace.members[0].joinedAt, 'number');

  // Demoting an editor ends their open stream, and their saves become view-only.
  const sseEditor = await openSse(sync.baseUrl, editor.cookie);
  t.after(() => sseEditor.close());
  await waitEvent(sseEditor, (e) => e.event === 'state' && e.data.revision === 2);
  const demote = await call(sync.baseUrl, '/members/role', {
    method: 'POST',
    cookie: owner.cookie,
    body: { name: 'editor', role: 'viewer' },
  });
  assert.equal(demote.status, 200);
  assert.equal(await sseEditor.ended(), true);
  const editorPutDenied = await call(sync.baseUrl, '/state', {
    method: 'PUT',
    cookie: editor.cookie,
    body: { baseRevision: 2, state: workspace('Denied') },
  });
  assert.equal(editorPutDenied.status, 403);
  const editorMe2 = await call(sync.baseUrl, '/me', { cookie: editor.cookie });
  assert.equal(editorMe2.json.user.workspace.role, 'viewer');
  const badMemberRole = await call(sync.baseUrl, '/members/role', {
    method: 'POST',
    cookie: owner.cookie,
    body: { name: 'Editor', role: 'boss' },
  });
  assert.equal(badMemberRole.status, 400);
  const promote = await call(sync.baseUrl, '/members/role', {
    method: 'POST',
    cookie: owner.cookie,
    body: { name: 'Editor', role: 'editor' },
  });
  assert.equal(promote.status, 200);
  const editorPutOk = await call(sync.baseUrl, '/state', {
    method: 'PUT',
    cookie: editor.cookie,
    body: { baseRevision: 2, state: workspace('Back again') },
  });
  assert.equal(editorPutOk.status, 200);
  assert.equal(editorPutOk.json.revision, 3);

  // Removing a member takes their access away and ends their stream.
  const sseEditor2 = await openSse(sync.baseUrl, editor.cookie);
  t.after(() => sseEditor2.close());
  await waitEvent(sseEditor2, (e) => e.event === 'state' && e.data.revision === 3);
  const removed = await call(sync.baseUrl, '/members/remove', {
    method: 'POST',
    cookie: owner.cookie,
    body: { name: 'Editor' },
  });
  assert.equal(removed.status, 200);
  assert.equal(await sseEditor2.ended(), true);
  const editorMe3 = await call(sync.baseUrl, '/me', { cookie: editor.cookie });
  assert.deepEqual(editorMe3.json, { user: { name: 'Editor', workspace: { ownerName: 'Editor', role: 'owner' } } });
  const editorOwn = await call(sync.baseUrl, '/state', { cookie: editor.cookie });
  assert.equal(editorOwn.json.revision, 0);
  assert.equal(editorOwn.json.state, null);
  const removeMissing = await call(sync.baseUrl, '/members/remove', {
    method: 'POST',
    cookie: owner.cookie,
    body: { name: 'Editor' },
  });
  assert.equal(removeMissing.status, 404);

  // Revoking an invite stops new joins but does not remove an existing member.
  const revoke = await call(sync.baseUrl, '/invites/revoke', { method: 'POST', cookie: owner.cookie, body: { code: viewerCode } });
  assert.equal(revoke.status, 200);
  const revokeAgain = await call(sync.baseUrl, '/invites/revoke', { method: 'POST', cookie: owner.cookie, body: { code: viewerCode } });
  assert.equal(revokeAgain.status, 404);
  const viewerStill = await call(sync.baseUrl, '/state', { cookie: viewer.cookie });
  assert.equal(viewerStill.status, 200);
  const joinRevoked = await call(sync.baseUrl, '/join', {
    method: 'POST',
    cookie: owner2.cookie,
    body: { code: viewerCode },
    headers: { 'x-forwarded-for': '198.51.100.41' },
  });
  assert.equal(joinRevoked.status, 404);

  // A viewer leaves and gets their own empty workspace back. The owner cannot leave.
  const sseViewer2 = await openSse(sync.baseUrl, viewer.cookie);
  t.after(() => sseViewer2.close());
  await waitEvent(sseViewer2, (e) => e.event === 'state');
  const leave = await call(sync.baseUrl, '/team/leave', { method: 'POST', cookie: viewer.cookie });
  assert.equal(leave.status, 200);
  assert.deepEqual(leave.json, { ok: true });
  assert.equal(await sseViewer2.ended(), true);
  const viewerMe = await call(sync.baseUrl, '/me', { cookie: viewer.cookie });
  assert.deepEqual(viewerMe.json, { user: { name: 'Viewer', workspace: { ownerName: 'Viewer', role: 'owner' } } });
  const viewerOwn = await call(sync.baseUrl, '/state', { cookie: viewer.cookie });
  assert.equal(viewerOwn.json.state, null);
  const leaveAgain = await call(sync.baseUrl, '/team/leave', { method: 'POST', cookie: viewer.cookie });
  assert.equal(leaveAgain.status, 400);
  assert.deepEqual(leaveAgain.json, { ok: false, error: 'The workspace owner cannot leave the team workspace.' });
  const ownerLeave = await call(sync.baseUrl, '/team/leave', { method: 'POST', cookie: owner.cookie });
  assert.equal(ownerLeave.status, 400);
  const teamEmpty = await call(sync.baseUrl, '/team', { cookie: owner.cookie });
  assert.deepEqual(teamEmpty.json.workspace.members, []);

  // The owner's stream stays open through all of this.
  assert.equal(await sseOwner.ended(100), false);

  // Ten active invite codes is the cap.
  const revokeEditor = await call(sync.baseUrl, '/invites/revoke', { method: 'POST', cookie: owner.cookie, body: { code: editorCode } });
  assert.equal(revokeEditor.status, 200);
  for (let i = 0; i < 10; i += 1) {
    const made = await call(sync.baseUrl, '/invites', { method: 'POST', cookie: owner.cookie, body: { role: 'viewer' } });
    assert.equal(made.status, 200, `invite ${i + 1}`);
  }
  const capped = await call(sync.baseUrl, '/invites', { method: 'POST', cookie: owner.cookie, body: { role: 'viewer' } });
  assert.equal(capped.status, 400);
  assert.equal(capped.json.error, 'You have 10 active invite codes. Revoke one first.');
});

test('team workspace, members, and invites survive a server restart', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'vex-sync-team-restart-'));
  let first: SyncServer | null = null;
  let second: SyncServer | null = null;
  t.after(async () => {
    await second?.close();
    await first?.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  first = await startSync({ dataDir });
  const owner = await register(first.baseUrl, 'Owner', 'ownerpass123');
  const member = await register(first.baseUrl, 'Member', 'memberpass123');
  const saved = workspace('Restart Team');
  await call(first.baseUrl, '/state', { method: 'PUT', cookie: owner.cookie, body: { baseRevision: 0, state: saved } });
  const invite = await call(first.baseUrl, '/invites', { method: 'POST', cookie: owner.cookie, body: { role: 'editor' } });
  const joined = await call(first.baseUrl, '/join', { method: 'POST', cookie: member.cookie, body: { code: invite.json.invite.code } });
  assert.equal(joined.status, 200);
  await first.stop();
  first = null;

  second = await startSync({ dataDir });
  const memberMe = await call(second.baseUrl, '/me', { cookie: member.cookie });
  assert.deepEqual(memberMe.json, { user: { name: 'Member', workspace: { ownerName: 'Owner', role: 'editor' } } });
  const memberState = await call(second.baseUrl, '/state', { cookie: member.cookie });
  assert.equal(memberState.json.revision, 1);
  assert.deepEqual(memberState.json.state, saved);
  const team = await call(second.baseUrl, '/team', { cookie: owner.cookie });
  assert.deepEqual(team.json.workspace.members.map((m: any) => [m.name, m.role]), [['Member', 'editor']]);
  assert.equal(team.json.workspace.invites.length, 1);
});

test('deleting an account cleans up team memberships, invites, and data', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());
  const owner = await register(sync.baseUrl, 'Owner', 'ownerpass123');
  const member = await register(sync.baseUrl, 'Member', 'memberpass123');
  const member2 = await register(sync.baseUrl, 'Member2', 'member2pass123');
  await call(sync.baseUrl, '/state', { method: 'PUT', cookie: owner.cookie, body: { baseRevision: 0, state: workspace('Owned') } });
  const invite = await call(sync.baseUrl, '/invites', { method: 'POST', cookie: owner.cookie, body: { role: 'editor' } });
  await call(sync.baseUrl, '/join', { method: 'POST', cookie: member.cookie, body: { code: invite.json.invite.code } });
  const invite2 = await call(sync.baseUrl, '/invites', { method: 'POST', cookie: owner.cookie, body: { role: 'viewer' } });
  await call(sync.baseUrl, '/join', { method: 'POST', cookie: member2.cookie, body: { code: invite2.json.invite.code } });

  const sseMember = await openSse(sync.baseUrl, member.cookie);
  t.after(() => sseMember.close());
  await waitEvent(sseMember, (e) => e.event === 'state');

  // A member deletes their own account: they leave the team, and the other member stays.
  const memberDelete = await call(sync.baseUrl, '/delete-account', {
    method: 'POST',
    cookie: member2.cookie,
    body: { password: 'member2pass123' },
  });
  assert.equal(memberDelete.status, 200);
  const team = await call(sync.baseUrl, '/team', { cookie: owner.cookie });
  assert.deepEqual(team.json.workspace.members.map((m: any) => m.name), ['Member']);

  // When the owner deletes their account, members lose access and get their own workspace back.
  const ownerDelete = await call(sync.baseUrl, '/delete-account', {
    method: 'POST',
    cookie: owner.cookie,
    body: { password: 'ownerpass123' },
  });
  assert.equal(ownerDelete.status, 200);
  assert.equal(await sseMember.ended(), true);
  const memberMe = await call(sync.baseUrl, '/me', { cookie: member.cookie });
  assert.deepEqual(memberMe.json, { user: { name: 'Member', workspace: { ownerName: 'Member', role: 'owner' } } });
  const memberOwn = await call(sync.baseUrl, '/state', { cookie: member.cookie });
  assert.equal(memberOwn.json.revision, 0);
  assert.equal(memberOwn.json.state, null);

  // Old invite codes stop working and the owner name is free again.
  const reRegister = await register(sync.baseUrl, 'Owner', 'newownerpass1');
  const teamNew = await call(sync.baseUrl, '/team', { cookie: reRegister.cookie });
  assert.deepEqual(teamNew.json.workspace.members, []);
  assert.deepEqual(teamNew.json.workspace.invites, []);
  const staleJoin = await call(sync.baseUrl, '/join', {
    method: 'POST',
    cookie: member.cookie,
    body: { code: invite2.json.invite.code },
  });
  assert.equal(staleJoin.status, 404);
});

test('bad invite codes are rate limited', async (t) => {
  const sync = await startSync();
  t.after(() => sync.close());
  const user = await register(sync.baseUrl, 'Joiner', 'joinerpass123');
  const headers = { 'x-forwarded-for': '198.51.100.77' };
  for (let i = 0; i < 20; i += 1) {
    const bad = await call(sync.baseUrl, '/join', {
      method: 'POST',
      cookie: user.cookie,
      body: { code: `BADCODE${i}` },
      headers,
    });
    assert.equal(bad.status, 404, `try ${i + 1}`);
  }
  const limited = await call(sync.baseUrl, '/join', {
    method: 'POST',
    cookie: user.cookie,
    body: { code: 'BADCODE20' },
    headers,
  });
  assert.equal(limited.status, 429);
  assert.deepEqual(limited.json, { ok: false, error: 'Too many tries. Wait 10 minutes and try again.' });
});
