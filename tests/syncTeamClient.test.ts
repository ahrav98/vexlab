import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMsg } from '../src/clipboard.ts';
import {
  SYNC_MAX_STATE_BYTES,
  formatSyncBytes,
  parseSyncUser,
  parseTeamInfo,
  parseWorkspaceAccess,
  syncChangePassword,
  syncCreateInvite,
  syncDeleteAccount,
  syncGetTeam,
  syncJoinTeam,
  syncLeaveTeam,
  syncLogoutOthers,
  syncMe,
  syncPutState,
  syncRemoveMember,
  syncRevokeInvite,
  syncSetMemberRole,
  syncWorkspaceBytes,
  trimChatMap,
  workspaceAccessFor,
} from '../src/sync.ts';
import type { SyncWorkspace } from '../src/sync.ts';
import { v5Drive } from './helpers.ts';

interface Call {
  url: string;
  method: string;
  body: unknown;
}

async function withFetch(
  reply: (call: Call) => { status?: number; data: unknown },
  run: (calls: Call[]) => Promise<void>,
): Promise<void> {
  const original = globalThis.fetch;
  const calls: Call[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    let body: unknown = undefined;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const call = { url, method, body };
    calls.push(call);
    const out = reply(call);
    return new Response(JSON.stringify(out.data), {
      status: out.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  try {
    await run(calls);
  } finally {
    globalThis.fetch = original;
  }
}

function chat(id: string, ts: number): ChatMsg {
  return { id, role: 'user', mode: 'vex', content: `message ${id}`, ts };
}

test('workspace access is read from user replies and plain accounts own their workspace', () => {
  assert.deepEqual(parseWorkspaceAccess({ ownerName: 'Ana', role: 'owner' }), { ownerName: 'Ana', role: 'owner' });
  assert.deepEqual(parseWorkspaceAccess({ ownerName: 'Coach', role: 'viewer' }), { ownerName: 'Coach', role: 'viewer' });
  assert.equal(parseWorkspaceAccess({ ownerName: '', role: 'owner' }), undefined);
  assert.equal(parseWorkspaceAccess({ ownerName: 'Ana', role: 'admin' }), undefined);
  assert.equal(parseWorkspaceAccess(null), undefined);

  const plain = parseSyncUser({ name: 'Ben' });
  assert.ok(plain);
  assert.equal(plain.workspace, undefined);
  assert.deepEqual(workspaceAccessFor(plain), { ownerName: 'Ben', role: 'owner' });
  assert.equal(workspaceAccessFor(null), null);

  const member = parseSyncUser({ name: 'Ben', workspace: { ownerName: 'Ana', role: 'editor' } });
  assert.ok(member);
  assert.deepEqual(workspaceAccessFor(member), { ownerName: 'Ana', role: 'editor' });

  assert.equal(parseSyncUser({ name: '' }), null);
  assert.equal(parseSyncUser({ workspace: { ownerName: 'Ana', role: 'owner' } }), null);
});

test('workspace size and byte text match the 1.5 MB limit', () => {
  assert.equal(SYNC_MAX_STATE_BYTES, 1_500_000);
  assert.equal(formatSyncBytes(0), '0 KB');
  assert.equal(formatSyncBytes(-5), '0 KB');
  assert.equal(formatSyncBytes(999), '1 KB');
  assert.equal(formatSyncBytes(412_000), '412 KB');
  assert.equal(formatSyncBytes(1_500_000), '1.5 MB');
  assert.equal(formatSyncBytes(2_000_000), '2 MB');
  assert.equal(formatSyncBytes(12_400_000), '12 MB');

  const robot = v5Drive();
  const workspace: SyncWorkspace = { robots: [robot], currentId: robot.id, paths: {} };
  const bytes = syncWorkspaceBytes(workspace);
  assert.ok(bytes > 50 && bytes < 20_000, `unexpected workspace size: ${bytes}`);
  assert.equal(syncWorkspaceBytes(undefined as unknown as SyncWorkspace), 0);
});

test('trimChatMap keeps the newest messages for each robot and reports how many it dropped', () => {
  const listA = Array.from({ length: 15 }, (_, i) => chat(`a-${i}`, i + 1));
  const listB = [chat('b-1', 1)];
  const chats = { a: listA, b: listB, empty: [] };

  const trimmed = trimChatMap(chats, 10);
  assert.equal(trimmed.removed, 5);
  assert.deepEqual(trimmed.chats.a.map((m) => m.id), ['a-5', 'a-6', 'a-7', 'a-8', 'a-9', 'a-10', 'a-11', 'a-12', 'a-13', 'a-14']);
  assert.equal(trimmed.chats.b, listB);
  assert.equal('empty' in trimmed.chats, false);

  // Nothing over the limit gives the same copy back.
  const small = { a: listA.slice(0, 3) };
  const same = trimChatMap(small, 10);
  assert.equal(same.removed, 0);
  assert.equal(same.chats, small);

  // A keep count of 0 or a bad value falls back to a safe minimum.
  const one = trimChatMap({ a: listA }, 0);
  assert.equal(one.chats.a.length, 1);
  assert.equal(one.chats.a[0].id, 'a-14');
  assert.equal(one.removed, 14);
});

test('parseTeamInfo cleans members and invites and rejects a bad role', () => {
  const team = parseTeamInfo({
    ownerName: 'Ana',
    role: 'owner',
    members: [
      { name: 'Ben', role: 'editor', joinedAt: 100 },
      { name: 'Cal', role: 'viewer', joinedAt: 200 },
      { name: '', role: 'viewer', joinedAt: 1 },
      { name: 'Bad', role: 'boss', joinedAt: 1 },
    ],
    invites: [
      { code: 'ABCD2345', role: 'viewer', createdAt: 50 },
      { code: '', role: 'viewer', createdAt: 1 },
      { code: 'NOPE', role: 'boss', createdAt: 1 },
    ],
  });
  assert.ok(team);
  assert.equal(team.ownerName, 'Ana');
  assert.equal(team.role, 'owner');
  assert.deepEqual(team.members, [
    { name: 'Ben', role: 'editor', joinedAt: 100 },
    { name: 'Cal', role: 'viewer', joinedAt: 200 },
  ]);
  assert.deepEqual(team.invites, [{ code: 'ABCD2345', role: 'viewer', createdAt: 50 }]);

  const bare = parseTeamInfo({ ownerName: 'Ana', role: 'viewer' });
  assert.ok(bare);
  assert.deepEqual(bare.members, []);
  assert.deepEqual(bare.invites, []);
  assert.equal(parseTeamInfo({ ownerName: 'Ana', role: 'owner', members: 'nope', invites: 'nope' })?.members.length, 0);
  assert.equal(parseTeamInfo({ ownerName: '', role: 'owner' }), null);
  assert.equal(parseTeamInfo({ ownerName: 'Ana', role: 'boss' }), null);
  assert.equal(parseTeamInfo(null), null);
});

test('syncMe reads the workspace and role from the reply', async () => {
  await withFetch(
    () => ({ data: { user: { name: 'Ben', workspace: { ownerName: 'Ana', role: 'viewer' } } } }),
    async (calls) => {
      const me = await syncMe();
      assert.equal(me.ok, true);
      if (me.ok) {
        assert.equal(me.user?.name, 'Ben');
        assert.deepEqual(me.user?.workspace, { ownerName: 'Ana', role: 'viewer' });
      }
      assert.equal(calls[0].url, '/api/sync/me');
      assert.equal(calls[0].method, 'GET');
    },
  );

  await withFetch(
    () => ({ data: { user: null } }),
    async () => {
      const me = await syncMe();
      assert.deepEqual(me, { ok: true, user: null });
    },
  );
});

test('syncPutState returns the server time and passes a conflict copy through', async () => {
  const robot = v5Drive();
  const workspace: SyncWorkspace = { robots: [robot], currentId: robot.id, paths: {} };

  await withFetch(
    () => ({ data: { ok: true, revision: 4, updatedAt: 1700000001234 } }),
    async (calls) => {
      const res = await syncPutState(3, workspace);
      assert.deepEqual(res, { ok: true, revision: 4, updatedAt: 1700000001234 });
      assert.equal(calls[0].url, '/api/sync/state');
      assert.equal(calls[0].method, 'PUT');
      assert.deepEqual(calls[0].body, { baseRevision: 3, state: workspace });
    },
  );

  await withFetch(
    () => ({ status: 409, data: { ok: false, error: 'newer', revision: 5, state: { robots: [] }, updatedAt: 99 } }),
    async () => {
      const res = await syncPutState(3, workspace);
      assert.equal(res.ok, false);
      if (!res.ok && res.conflict) {
        assert.equal(res.revision, 5);
        assert.equal(res.updatedAt, 99);
      } else {
        assert.fail('expected a conflict');
      }
    },
  );

  await withFetch(
    () => ({ status: 403, data: { ok: false, error: 'You have view-only access to this workspace.' } }),
    async () => {
      const res = await syncPutState(3, workspace);
      assert.equal(res.ok, false);
      if (!res.ok && !res.conflict) {
        assert.equal(res.status, 403);
        assert.equal(res.error, 'You have view-only access to this workspace.');
      } else {
        assert.fail('expected a plain error');
      }
    },
  );
});

test('account control calls send the right paths and bodies and read the results', async () => {
  await withFetch(
    (call) => {
      if (call.url === '/api/sync/password') return { data: { ok: true, signedOutOthers: 2 } };
      if (call.url === '/api/sync/logout-others') return { data: { ok: true, signedOut: 1 } };
      if (call.url === '/api/sync/delete-account') return { data: { ok: true } };
      return { status: 404, data: { ok: false, error: 'nope' } };
    },
    async (calls) => {
      const pw = await syncChangePassword('oldpass123', 'newpass456');
      assert.deepEqual(pw, { ok: true, signedOutOthers: 2 });
      const others = await syncLogoutOthers();
      assert.deepEqual(others, { ok: true, signedOut: 1 });
      const del = await syncDeleteAccount('newpass456');
      assert.deepEqual(del, { ok: true });

      assert.deepEqual(calls.map((c) => `${c.method} ${c.url}`), [
        'POST /api/sync/password',
        'POST /api/sync/logout-others',
        'POST /api/sync/delete-account',
      ]);
      assert.deepEqual(calls[0].body, { currentPassword: 'oldpass123', newPassword: 'newpass456' });
      assert.equal(calls[1].body, undefined);
      assert.deepEqual(calls[2].body, { password: 'newpass456' });
    },
  );

  await withFetch(
    () => ({ status: 401, data: { ok: false, error: 'That password is wrong.' } }),
    async () => {
      assert.deepEqual(await syncChangePassword('bad', 'newpass456'), { ok: false, error: 'That password is wrong.' });
      assert.deepEqual(await syncDeleteAccount('bad'), { ok: false, error: 'That password is wrong.' });
    },
  );
});

test('team calls send the right paths and bodies and read the replies', async () => {
  await withFetch(
    (call) => {
      if (call.url === '/api/sync/team') {
        return {
          data: {
            ok: true,
            workspace: {
              ownerName: 'Ana',
              role: 'owner',
              members: [{ name: 'Ben', role: 'viewer', joinedAt: 7 }],
              invites: [{ code: 'ABCD2345', role: 'viewer', createdAt: 6 }],
            },
          },
        };
      }
      if (call.url === '/api/sync/invites') {
        return { data: { ok: true, invite: { code: 'WXYZ6789', role: 'editor', createdAt: 9 } } };
      }
      if (call.url === '/api/sync/join') {
        return { data: { ok: true, workspace: { ownerName: 'Coach', role: 'viewer' } } };
      }
      return { data: { ok: true } };
    },
    async (calls) => {
      const loaded = await syncGetTeam();
      assert.equal(loaded.ok, true);
      if (loaded.ok) {
        assert.equal(loaded.team.ownerName, 'Ana');
        assert.equal(loaded.team.members[0].name, 'Ben');
        assert.equal(loaded.team.invites[0].code, 'ABCD2345');
      }

      const invite = await syncCreateInvite('editor');
      assert.deepEqual(invite, { ok: true, invite: { code: 'WXYZ6789', role: 'editor', createdAt: 9 } });

      assert.deepEqual(await syncRevokeInvite('ABCD2345'), { ok: true });
      assert.deepEqual(await syncSetMemberRole('Ben', 'editor'), { ok: true });
      assert.deepEqual(await syncRemoveMember('Ben'), { ok: true });
      assert.deepEqual(await syncLeaveTeam(), { ok: true });

      const joined = await syncJoinTeam('  WXYZ6789 ');
      assert.deepEqual(joined, { ok: true, workspace: { ownerName: 'Coach', role: 'viewer' } });

      assert.deepEqual(calls.map((c) => `${c.method} ${c.url}`), [
        'GET /api/sync/team',
        'POST /api/sync/invites',
        'POST /api/sync/invites/revoke',
        'POST /api/sync/members/role',
        'POST /api/sync/members/remove',
        'POST /api/sync/team/leave',
        'POST /api/sync/join',
      ]);
      assert.deepEqual(calls[1].body, { role: 'editor' });
      assert.deepEqual(calls[2].body, { code: 'ABCD2345' });
      assert.deepEqual(calls[3].body, { name: 'Ben', role: 'editor' });
      assert.deepEqual(calls[4].body, { name: 'Ben' });
      assert.equal(calls[5].body, undefined);
      assert.deepEqual(calls[6].body, { code: 'WXYZ6789' });
    },
  );

  await withFetch(
    (call) => {
      if (call.url === '/api/sync/join') {
        return { status: 404, data: { ok: false, error: 'That invite code is not valid.' } };
      }
      return { status: 403, data: { ok: false, error: 'Only the workspace owner can invite people.' } };
    },
    async () => {
      assert.deepEqual(await syncJoinTeam('BADCODE1'), { ok: false, error: 'That invite code is not valid.' });
      assert.deepEqual(await syncCreateInvite('viewer'), { ok: false, error: 'Only the workspace owner can invite people.' });
    },
  );

  await withFetch(
    () => ({ status: 200, data: { ok: true, workspace: { ownerName: 'Ana', role: 'boss' } } }),
    async () => {
      const res = await syncGetTeam();
      assert.equal(res.ok, false);
    },
  );
});

test('a network failure in the new calls gives a clear offline message', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error('offline');
  }) as typeof fetch;
  try {
    assert.equal((await syncGetTeam()).ok, false);
    const joined = await syncJoinTeam('CODE1234');
    assert.equal(joined.ok, false);
    if (!joined.ok) assert.match(joined.error, /did not answer|connection/i);
    assert.equal((await syncLeaveTeam()).ok, false);
    assert.equal((await syncChangePassword('oldpass123', 'newpass456')).ok, false);
    assert.equal((await syncDeleteAccount('pass12345')).ok, false);
  } finally {
    globalThis.fetch = original;
  }
});
