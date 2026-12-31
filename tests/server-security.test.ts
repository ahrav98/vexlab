import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clientAddress, cspScriptHashes, isCrossSiteRequest, securityHeaders } from '../server/security.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DIST_INDEX = join(ROOT, 'dist', 'index.html');

function fakeReq(headers: Record<string, string | string[] | undefined>, remoteAddress = '10.0.0.1'): IncomingMessage {
  return { headers, socket: { remoteAddress } } as unknown as IncomingMessage;
}

test('clientAddress uses Cloudflare or the proxy address, never a forged first entry', () => {
  // Cloudflare's visitor address header wins.
  assert.equal(
    clientAddress(fakeReq({ 'cf-connecting-ip': '198.51.100.60', 'x-forwarded-for': '192.0.2.1, 203.0.113.9' })),
    '198.51.100.60',
  );
  assert.equal(clientAddress(fakeReq({ 'cf-connecting-ip': '203.0.113.5, 10.0.0.1' })), '203.0.113.5');
  // A bad Cloudflare value falls back to the last X-Forwarded-For entry, which the proxy adds.
  assert.equal(
    clientAddress(fakeReq({ 'cf-connecting-ip': 'not-an-ip', 'x-forwarded-for': '198.51.100.61' })),
    '198.51.100.61',
  );
  assert.equal(clientAddress(fakeReq({ 'x-forwarded-for': '203.0.113.7, 198.51.100.20' })), '198.51.100.20');
  assert.equal(clientAddress(fakeReq({ 'x-forwarded-for': '198.51.100.20 , ' })), '198.51.100.20');
  assert.equal(clientAddress(fakeReq({ 'x-forwarded-for': ['1.1.1.1', '198.51.100.30'] })), '198.51.100.30');
  assert.equal(clientAddress(fakeReq({})), '10.0.0.1');
  // A very long forged tail entry is skipped so it never becomes a map key.
  assert.equal(clientAddress(fakeReq({ 'x-forwarded-for': `198.51.100.40, ${'x'.repeat(80)}` })), '198.51.100.40');
});

test('isCrossSiteRequest blocks foreign origins and Sec-Fetch-Site cross-site', () => {
  assert.equal(isCrossSiteRequest(fakeReq({ 'sec-fetch-site': 'cross-site', host: 'vex.example' })), true);
  assert.equal(isCrossSiteRequest(fakeReq({ 'sec-fetch-site': 'same-origin', host: 'vex.example' })), false);
  assert.equal(isCrossSiteRequest(fakeReq({ host: 'vex.example', origin: 'https://evil.example' })), true);
  assert.equal(isCrossSiteRequest(fakeReq({ host: 'vex.example', origin: 'https://vex.example' })), false);
  // A client-supplied X-Forwarded-Host must not make a foreign Origin look local.
  assert.equal(
    isCrossSiteRequest(fakeReq({ host: 'vex.example', 'x-forwarded-host': 'evil.example', origin: 'https://evil.example' })),
    true,
  );
  assert.equal(
    isCrossSiteRequest(fakeReq({ host: 'internal:3000', 'x-forwarded-host': 'vex.example', origin: 'https://vex.example' })),
    true,
  );
  assert.equal(isCrossSiteRequest(fakeReq({ host: 'vex.example', origin: 'http://vex.example:8080' })), true);
  assert.equal(isCrossSiteRequest(fakeReq({ host: 'vex.example', origin: 'null' })), true);
  // No Origin and no Sec-Fetch-Site means a command line or server client, not a browser form.
  assert.equal(isCrossSiteRequest(fakeReq({ host: 'vex.example' })), false);
});

test('cspScriptHashes hashes inline scripts only', () => {
  const inline = '  window.__guard = 1;  ';
  const html = `<html><head><style>body{}</style><script src="/assets/app.js"></script><script>${inline}</script><script type="module" src="/assets/x.js"></script><script></script></head><body></body></html>`;
  const expected = `'sha256-${createHash('sha256').update(inline).digest('base64')}'`;
  assert.deepEqual(cspScriptHashes(html), [expected]);
  assert.deepEqual(cspScriptHashes('<html><body>no scripts</body></html>'), []);
});

test('securityHeaders sets CSP, clickjacking, sniffing, referrer, and HSTS rules', () => {
  const plain = securityHeaders({ scriptHashes: ["'sha256-abc'"], https: false });
  const csp = plain['content-security-policy'];
  assert.match(csp, /^default-src 'self'/);
  assert.match(csp, /script-src 'self' 'sha256-abc'/);
  assert.match(csp, /style-src 'self' 'unsafe-inline'/);
  assert.match(csp, /img-src 'self' data: blob:/);
  assert.match(csp, /connect-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /base-uri 'self'/);
  assert.match(csp, /form-action 'self'/);
  assert.equal(plain['x-frame-options'], 'DENY');
  assert.equal(plain['x-content-type-options'], 'nosniff');
  assert.equal(plain['referrer-policy'], 'strict-origin-when-cross-origin');
  assert.equal(plain['cross-origin-opener-policy'], 'same-origin');
  assert.equal(plain['cross-origin-resource-policy'], 'same-origin');
  assert.match(plain['permissions-policy'], /camera=\(\), microphone=\(\)/);
  assert.equal(plain['strict-transport-security'], undefined);
  assert.match(securityHeaders({ https: true })['strict-transport-security'], /^max-age=\d+$/);
  // Without a built page hash, the CSP still works and only inline scripts are opened up.
  assert.match(securityHeaders()['content-security-policy'], /script-src 'self' 'unsafe-inline'/);
});

async function freePort(): Promise<number> {
  const srv = createServer();
  await new Promise<void>((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (srv.address() as AddressInfo).port;
  await new Promise<void>((resolve) => srv.close(() => resolve()));
  return port;
}

async function waitForServer(base: string, child: ChildProcess, getLog: () => string): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode}): ${getLog()}`);
    try {
      const res = await fetch(base + '/api/version');
      if (res.status < 500) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('server did not start: ' + getLog());
}

test('the production server adds security headers and blocks abuse', async (t) => {
  const port = await freePort();
  const dataDir = mkdtempSync(join(tmpdir(), 'vex-sec-'));
  const childEnv: Record<string, string | undefined> = { ...process.env };
  for (const name of [
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'GROQ_API_KEY',
    'OPENROUTER_API_KEY',
    'EXA_API_KEY',
    'GEMINI_MODEL',
    'GROQ_MODEL',
    'GROQ_VISION_MODEL',
    'OPENROUTER_MODEL',
    'OPENROUTER_VISION_MODEL',
    'RENDER',
  ]) {
    delete childEnv[name];
  }
  childEnv.PORT = String(port);
  childEnv.VEX_SYNC_DATA_DIR = dataDir;
  childEnv.VEX_SYNC_PERSISTENT = '0';

  let log = '';
  const child = spawn(process.execPath, ['server/serve.ts'], {
    cwd: ROOT,
    env: childEnv as NodeJS.ProcessEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (chunk: Buffer) => {
    log += chunk.toString();
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    log += chunk.toString();
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 5000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    rmSync(dataDir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  await waitForServer(base, child, () => log);

  const expectHeaders = (res: Response, https = false): void => {
    const csp = res.headers.get('content-security-policy') || '';
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /base-uri 'self'/);
    assert.match(csp, /form-action 'self'/);
    assert.match(csp, /img-src 'self' data: blob:/);
    assert.match(csp, /connect-src 'self'/);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.match(res.headers.get('permissions-policy') || '', /camera=\(\), microphone=\(\)/);
    if (https) assert.equal(res.headers.get('strict-transport-security'), 'max-age=31536000');
    else assert.equal(res.headers.get('strict-transport-security'), null);
  };

  // API routes get the headers too.
  const version = await fetch(base + '/api/version');
  assert.equal(version.status, 200);
  expectHeaders(version);
  const aiStatus = await fetch(base + '/api/ai/status');
  assert.equal(aiStatus.status, 200);
  expectHeaders(aiStatus);

  // A proxy that says the visitor used https adds HSTS.
  const secure = await fetch(base + '/api/ai/status', { headers: { 'x-forwarded-proto': 'https' } });
  expectHeaders(secure, true);

  // Method errors are covered as well.
  const method = await fetch(base + '/', { method: 'POST' });
  assert.equal(method.status, 405);
  expectHeaders(method);

  if (existsSync(DIST_INDEX)) {
    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
    expectHeaders(page);
    const html = readFileSync(DIST_INDEX, 'utf8');
    const hashes = cspScriptHashes(html);
    assert.ok(hashes.length > 0, 'built page should have the inline load-guard script');
    const csp = page.headers.get('content-security-policy') || '';
    for (const hash of hashes) assert.ok(csp.includes(hash), `CSP should include ${hash}`);
    assert.ok(!/script-src[^;]*'unsafe-inline'/.test(csp), 'production CSP should not allow arbitrary inline scripts');

    const sw = await fetch(base + '/sw.js');
    assert.equal(sw.status, 200);
    expectHeaders(sw);

    // Path tricks cannot read files outside dist/.
    for (const path of [
      '/..%2fpackage.json',
      '/%2e%2e%2fpackage.json',
      '/assets/..%2f..%2fpackage.json',
      '/..%2fserver/serve.ts',
    ]) {
      const res = await fetch(base + path);
      const text = await res.text();
      assert.ok([400, 403, 404].includes(res.status), `${path} should be refused, got ${res.status}`);
      assert.ok(!text.includes('"dependencies"') && !text.includes('createServer'), `${path} leaked a file`);
    }
    const nul = await fetch(base + '/%00');
    assert.equal(nul.status, 400);

    // Dot files and dot folders get a plain 404, not the app page.
    for (const path of ['/.env', '/.env.local', '/.git/config', '/.data/sync/sync.sqlite']) {
      const res = await fetch(base + path);
      const text = await res.text();
      assert.equal(res.status, 404, `${path} should be 404, got ${res.status}`);
      assert.ok(!text.includes('<!doctype html') && !text.includes('VEX Lab'), `${path} should not return the app page`);
    }
    // A host-style target such as //.env is refused and never becomes the app page.
    const hostStyle = await fetch(base + '//.env');
    assert.equal(hostStyle.status, 400);
    assert.ok(!(await hostStyle.text()).includes('<!doctype html'));
  }

  // AI routes refuse posts from other sites before using any quota.
  const chatBody = JSON.stringify({ mode: 'code', messages: [{ role: 'user', content: 'hello' }] });
  const postChat = (headers: Record<string, string>): Promise<Response> =>
    fetch(base + '/api/ai/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: chatBody,
    });

  const crossSite = await postChat({ 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' });
  assert.equal(crossSite.status, 403);
  expectHeaders(crossSite);
  assert.equal((await crossSite.json()).code, 'forbidden');

  const foreignOrigin = await postChat({ origin: 'https://evil.example' });
  assert.equal(foreignOrigin.status, 403);
  assert.equal((await foreignOrigin.json()).code, 'forbidden');

  const nullOrigin = await postChat({ origin: 'null' });
  assert.equal(nullOrigin.status, 403);

  await postChat({ origin: base, 'sec-fetch-site': 'same-origin' })
    .then(async (res) => {
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.notEqual(json.code, 'forbidden');
      assert.notEqual(json.code, 'rate_limited');
    });

  // Sync changes from another site are refused before the account handler runs.
  const syncRegister = (headers: Record<string, string>): Promise<Response> =>
    fetch(base + '/api/sync/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ name: 'Mallory', password: 'secretpass123' }),
    });
  assert.equal((await syncRegister({ origin: 'https://evil.example' })).status, 403);
  assert.equal((await syncRegister({ 'sec-fetch-site': 'cross-site' })).status, 403);
  const syncGood = await syncRegister({ origin: base, 'sec-fetch-site': 'same-origin' });
  assert.equal(syncGood.status, 200, await syncGood.text());
  expectHeaders(syncGood);

  // The rate limit uses the last X-Forwarded-For entry, so a forged first entry cannot reset it.
  const probe = (headers: Record<string, string>): Promise<any> =>
    fetch(base + '/api/ai/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({}),
    }).then((res) => res.json());

  for (let i = 0; i < 20; i += 1) {
    const json = await probe({ 'x-forwarded-for': `203.0.113.${i + 1}, 198.51.100.50` });
    assert.notEqual(json.code, 'rate_limited', `request ${i + 1} should be under the limit`);
  }
  // A new forged first entry with the same real address is still blocked.
  assert.equal((await probe({ 'x-forwarded-for': '192.0.2.99, 198.51.100.50' })).code, 'rate_limited');
  // A different real address is not blocked, even when the forged first entry names the limited address.
  const other = await probe({ 'x-forwarded-for': '198.51.100.50, 198.51.100.51' });
  assert.notEqual(other.code, 'rate_limited');

  // Cloudflare's visitor address header wins over X-Forwarded-For when present.
  for (let i = 0; i < 20; i += 1) {
    const json = await probe({ 'cf-connecting-ip': '203.0.113.77', 'x-forwarded-for': `10.0.0.${i + 1}, 198.51.100.200` });
    assert.notEqual(json.code, 'rate_limited', `Cloudflare request ${i + 1} should be under the limit`);
  }
  assert.equal(
    (await probe({ 'cf-connecting-ip': '203.0.113.77', 'x-forwarded-for': '192.0.2.5, 198.51.100.201' })).code,
    'rate_limited',
  );
  assert.notEqual((await probe({ 'cf-connecting-ip': '203.0.113.78' })).code, 'rate_limited');
});
