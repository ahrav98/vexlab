import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAiHandler, readAiEnv } from './ai.ts';
import { applySecurityHeaders, cspScriptHashes } from './security.ts';
import { createSyncHandler, syncStorageStatus } from './sync.ts';

/**
 * VEX Lab production server.
 * Serves the built app from dist/ and the AI API at /api/ai/*.
 * Run with: npm start  (or: node --env-file-if-exists=.env server/serve.ts)
 * API keys stay on the server and are never sent to the browser.
 */

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const DIST = resolve(fileURLToPath(new URL('../dist', import.meta.url)));
const VERSION_FILE = resolve(DIST, 'version.json');
const DEFAULT_SYNC_DATA_DIR = resolve(fileURLToPath(new URL('../.data/sync', import.meta.url)));

/**
 * Hashes of inline scripts in the built page, so the CSP allows only those inline scripts.
 * Cached by file time and size, so a rebuild is picked up without a restart.
 */
let scriptHashCache = { stamp: '', hashes: [] as string[] };
function builtScriptHashes(): string[] {
  try {
    const index = resolve(DIST, 'index.html');
    const info = statSync(index);
    const stamp = `${info.mtimeMs}:${info.size}`;
    if (scriptHashCache.stamp !== stamp) {
      scriptHashCache = { stamp, hashes: cspScriptHashes(readFileSync(index, 'utf8')) };
    }
    return scriptHashCache.hashes;
  } catch {
    // No built page yet: the CSP falls back to 'unsafe-inline' for scripts.
    scriptHashCache = { stamp: '', hashes: [] };
    return [];
  }
}

/** Folder that holds live sync accounts and workspaces. */
function syncDataDir(): string {
  return (process.env.VEX_SYNC_DATA_DIR || '').trim() || DEFAULT_SYNC_DATA_DIR;
}

/** Build id of the deployed app. Read fresh for each request so a redeploy is noticed. */
function readServerBuildId(): string {
  try {
    const data = JSON.parse(readFileSync(VERSION_FILE, 'utf8')) as { buildId?: unknown };
    if (typeof data.buildId === 'string' && data.buildId.trim()) return data.buildId.trim();
  } catch {
    // No built app or bad version file: fall through to the env id.
  }
  return (process.env.VEXLAB_BUILD_ID || '').trim() || 'dev';
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function contentType(file: string): string {
  return MIME[extname(file).toLowerCase()] || 'application/octet-stream';
}

function sendText(res: ServerResponse, status: number, text: string): void {
  res.statusCode = status;
  res.setHeader('content-type', 'text/plain; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  res.end(text);
}

function cacheHeader(pathname: string): string {
  if (pathname.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  if (pathname === '/sw.js' || pathname === '/manifest.webmanifest' || pathname === '/index.html' || pathname === '/') {
    return 'no-cache';
  }
  if (pathname.startsWith('/icons/')) return 'public, max-age=3600';
  return 'public, max-age=3600';
}

function insideDist(file: string): boolean {
  return file === DIST || file.startsWith(DIST + sep);
}

function sendFile(req: IncomingMessage, res: ServerResponse, file: string, pathname: string): void {
  let size: number;
  try {
    const info = statSync(file);
    if (!info.isFile()) throw new Error('not a file');
    size = info.size;
  } catch {
    sendText(res, 404, 'Not found');
    return;
  }
  res.statusCode = 200;
  res.setHeader('content-type', contentType(file));
  res.setHeader('content-length', String(size));
  res.setHeader('cache-control', cacheHeader(pathname));
  res.setHeader('x-content-type-options', 'nosniff');
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = createReadStream(file);
  stream.on('error', () => {
    if (!res.headersSent) sendText(res, 500, 'Could not read that file.');
    else res.destroy();
  });
  stream.pipe(res);
}

function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string): void {
  if (!existsSync(DIST)) {
    sendText(res, 503, 'The app is not built yet. Run "npm run build", then start the server again.');
    return;
  }

  // Never serve dot files or dot folders (.env, .git, .data), and do not send the app page for them.
  if (pathname.split('/').some((part) => part.startsWith('.'))) {
    sendText(res, 404, 'Not found');
    return;
  }

  // Map a URL path to a file inside dist/.
  let file: string;
  try {
    const rel = pathname === '/' ? '/index.html' : pathname;
    file = resolve(DIST, `.${rel}`);
  } catch {
    sendText(res, 400, 'Bad request');
    return;
  }
  if (!insideDist(file)) {
    sendText(res, 403, 'Forbidden');
    return;
  }

  if (existsSync(file)) {
    try {
      const info = statSync(file);
      const real = realpathSync(file);
      const realDist = realpathSync(DIST);
      if (real !== realDist && !real.startsWith(realDist + sep)) {
        sendText(res, 403, 'Forbidden');
        return;
      }
      if (info.isFile()) {
        sendFile(req, res, file, pathname);
        return;
      }
      if (info.isDirectory()) {
        sendText(res, 404, 'Not found');
        return;
      }
    } catch {
      // A broken path falls through to the normal 404 or app route handling below.
    }
  }

  // A missing file with an extension is a real 404. Other paths are app routes: serve index.html.
  const looksLikeFile = extname(pathname) !== '' && pathname !== '/';
  if (looksLikeFile) {
    sendText(res, 404, 'Not found');
    return;
  }

  const index = resolve(DIST, 'index.html');
  if (!existsSync(index)) {
    sendText(res, 503, 'The app is not built yet. Run "npm run build", then start the server again.');
    return;
  }
  sendFile(req, res, index, '/index.html');
}

const aiHandler = createAiHandler(() => readAiEnv(process.env));
const syncHandler = createSyncHandler();

const server = createServer((req, res) => {
  // Security headers go on every response: pages, assets, API routes, and errors.
  applySecurityHeaders(req, res, builtScriptHashes());
  const rawUrl = req.url || '/';
  // A target like //.env is a host-style URL, not a path. Refuse it so it never turns into the app page.
  if (rawUrl.startsWith('//')) {
    sendText(res, 400, 'Bad request');
    return;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(rawUrl, 'http://localhost').pathname);
  } catch {
    sendText(res, 400, 'Bad request');
    return;
  }
  if (pathname.includes('\0')) {
    sendText(res, 400, 'Bad request');
    return;
  }

  // The AI handler expects paths relative to /api/ai, the same way Vite mounts it in dev.
  if (pathname === '/api/ai' || pathname.startsWith('/api/ai/')) {
    const queryAt = rawUrl.indexOf('?');
    const query = queryAt >= 0 ? rawUrl.slice(queryAt) : '';
    const rest = pathname === '/api/ai' ? '' : pathname.slice('/api/ai'.length);
    req.url = (rest || '/') + query;
    aiHandler(req, res);
    return;
  }

  // The sync handler expects paths relative to /api/sync, the same way Vite mounts it in dev.
  if (pathname === '/api/sync' || pathname.startsWith('/api/sync/')) {
    const queryAt = rawUrl.indexOf('?');
    const query = queryAt >= 0 ? rawUrl.slice(queryAt) : '';
    const rest = pathname === '/api/sync' ? '' : pathname.slice('/api/sync'.length);
    req.url = (rest || '/') + query;
    syncHandler(req, res);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('allow', 'GET, HEAD');
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.end('Method not allowed');
    return;
  }

  // Open tabs poll this route to learn when a new app build is ready.
  if (pathname === '/api/version') {
    res.statusCode = 200;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ buildId: readServerBuildId() }));
    return;
  }

  serveStatic(req, res, pathname);
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Stop the other server or set PORT to a free port.`);
  } else {
    console.error('VEX Lab server error:', err.message);
  }
  process.exit(1);
});

// Close slow or idle connections so one client cannot hold server resources.
server.headersTimeout = 30_000;
server.requestTimeout = 120_000;
server.keepAliveTimeout = 65_000;

server.listen(PORT, HOST, () => {
  console.log(`VEX Lab is running at http://localhost:${PORT}`);
  const keys = readAiEnv(process.env);
  const on = [keys.gemini && 'Gemini', keys.groq && 'Groq', keys.openrouter && 'OpenRouter', keys.exa && 'Exa'].filter(Boolean);
  console.log(on.length ? `AI keys found: ${on.join(', ')}` : 'No AI keys set. The builder and built-in generator still work.');
  const syncDir = syncDataDir();
  console.log(`Sync data folder: ${syncDir}`);
  if (!syncStorageStatus(process.env).persistent) {
    console.log(
      'Warning: sync storage is temporary. Accounts and sync data can be lost on restart, sleep, or redeploy. The Sync window warns users and offers a backup. Add a persistent disk and set VEX_SYNC_DATA_DIR to keep them (see DEPLOY.md).',
    );
  }
});

function shutdown(): void {
  // End open live sync streams first, so server.close() can finish.
  syncHandler.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 4000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
