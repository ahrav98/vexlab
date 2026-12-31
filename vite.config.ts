import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, loadEnv } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createAiHandler, readAiEnv } from './server/ai.ts';
import { createSyncHandler } from './server/sync.ts';

/** Adds /api/ai/* to the Vite dev server and preview server. Keys stay on the server. */
function vexAiPlugin(getEnv: () => ReturnType<typeof readAiEnv>): Plugin {
  const attach = (middlewares: { use: (path: string, handler: any) => void }) => {
    middlewares.use('/api/ai', createAiHandler(getEnv));
  };
  return {
    name: 'vexlab-ai-server',
    configureServer(server) {
      attach(server.middlewares);
    },
    configurePreviewServer(server) {
      attach(server.middlewares);
    },
  };
}

/** Adds /api/sync/* to the Vite dev server and preview server: accounts and live workspace sync. */
function vexSyncPlugin(): Plugin {
  const attach = (server: { middlewares: { use: (path: string, handler: any) => void }; httpServer?: { once: (event: string, fn: () => void) => void } | null }) => {
    const handler = createSyncHandler();
    server.middlewares.use('/api/sync', handler);
    // End open live streams when Vite restarts, so the old port closes cleanly.
    server.httpServer?.once('close', () => handler.close());
  };
  return {
    name: 'vexlab-sync-server',
    configureServer(server) {
      attach(server);
    },
    configurePreviewServer(server) {
      attach(server);
    },
  };
}

/** Reply for GET /api/version with the given build id. */
function sendVersion(req: IncomingMessage, res: ServerResponse, buildId: string): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('allow', 'GET, HEAD');
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }
  res.statusCode = 200;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ buildId }));
}

/**
 * Tells open tabs when a new build is ready. The build id is baked into the
 * client with define. Production builds also write dist/version.json so the
 * production server can report the deployed id.
 */
function vexVersionPlugin(buildId: string): Plugin {
  let outDir = resolve(process.cwd(), 'dist');
  let isBuild = false;
  let previewId = buildId;
  return {
    name: 'vexlab-version',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      isBuild = config.command === 'build';
    },
    // Vite define does not reach every dev transform, so also put the id in the page itself.
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { name: 'vexlab-build-id', content: buildId },
          injectTo: 'head' as const,
        },
      ];
    },
    configureServer(server) {
      server.middlewares.use('/api/version', (req, res) => sendVersion(req, res, buildId));
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/version', (req, res) => {
        try {
          const data = JSON.parse(readFileSync(resolve(outDir, 'version.json'), 'utf8')) as { buildId?: unknown };
          if (typeof data.buildId === 'string' && data.buildId.trim()) previewId = data.buildId.trim();
        } catch {
          // Keep the id baked into this config when dist/version.json is missing.
        }
        sendVersion(req, res, previewId);
      });
    },
    closeBundle() {
      if (!isBuild) return;
      try {
        mkdirSync(outDir, { recursive: true });
        writeFileSync(resolve(outDir, 'version.json'), JSON.stringify({ buildId }, null, 2) + '\n');
      } catch {
        // The app still runs when the version file cannot be written.
      }
    },
  };
}

/**
 * Writes dist/precache.json with every built file under assets/ (scripts, styles,
 * and part photos). The service worker saves that list so the app works offline
 * after the first visit.
 */
function vexPrecachePlugin(): Plugin {
  let outDir = resolve(process.cwd(), 'dist');
  let isBuild = false;
  return {
    name: 'vexlab-precache',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      isBuild = config.command === 'build';
    },
    closeBundle() {
      if (!isBuild) return;
      try {
        const assetsDir = resolve(outDir, 'assets');
        const assets = existsSync(assetsDir)
          ? readdirSync(assetsDir, { withFileTypes: true })
              .filter((entry) => entry.isFile())
              .map((entry) => `/assets/${entry.name}`)
              .sort()
          : [];
        mkdirSync(outDir, { recursive: true });
        writeFileSync(resolve(outDir, 'precache.json'), JSON.stringify({ assets }, null, 2) + '\n');
      } catch {
        // The service worker falls back to the files named in index.html.
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const fileEnv = loadEnv(mode, process.cwd(), '');
  // Process env wins over file values, but an empty process env value does not hide a real key in the file.
  const getEnv = () => readAiEnv(process.env, fileEnv);
  // Each build gets a new id unless the host sets VEXLAB_BUILD_ID.
  const buildId = (process.env.VEXLAB_BUILD_ID || '').trim() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    define: { __APP_BUILD_ID__: JSON.stringify(buildId) },
    plugins: [react(), vexAiPlugin(getEnv), vexSyncPlugin(), vexPrecachePlugin(), vexVersionPlugin(buildId)],
    // Keep one known port so the preview panel always points at this server.
    server: { host: '0.0.0.0', port: 3000, strictPort: true },
    preview: { host: '0.0.0.0', port: 3000, strictPort: true },
  };
});
