import { defineConfig, loadEnv } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createAiHandler, readAiEnv } from './server/ai.ts';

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

export default defineConfig(({ mode }) => {
  const fileEnv = loadEnv(mode, process.cwd(), '');
  // Process env wins over file values, but an empty process env value does not hide a real key in the file.
  const getEnv = () => readAiEnv(process.env, fileEnv);
  return {
    plugins: [react(), vexAiPlugin(getEnv)],
    server: { host: '0.0.0.0', port: 3000 },
    preview: { host: '0.0.0.0', port: 3000 },
  };
});
