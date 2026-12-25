/* Run the Vite dev server and restart it if it stops. Logs each start and stop. */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Use the project folder that holds this script, not the folder it was called from.
const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const viteBin = resolve(projectRoot, 'node_modules/vite/bin/vite.js');
const args = [viteBin, '--host', '0.0.0.0', '--port', '3000', '--strictPort'];
const baseDelayMs = 2000;
const maxDelayMs = 30000;

let child = null;
let stopping = false;
let restartTimer = null;
let failures = 0;
let startedAt = 0;
let duplicateVite = false;
let recentOutput = '';

function log(message) {
  console.log(`[dev-keep] ${new Date().toISOString()} ${message}`);
}

if (!existsSync(viteBin)) {
  console.error(`[dev-keep] Vite is not installed in ${projectRoot}. Run "npm ci" there first.`);
  process.exit(1);
}

function scheduleRestart(reason) {
  if (stopping || restartTimer !== null) return;
  if (Date.now() - startedAt > 30000) failures = 0;
  failures += 1;
  const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.min(failures - 1, 4));
  log(`Vite stopped (${reason}). Restarting in ${delay / 1000}s.`);
  restartTimer = setTimeout(start, delay);
}

function forward(stream, target) {
  stream.setEncoding('utf8');
  stream.on('data', (text) => {
    target.write(text);
    // Vite's command lock error is permanent: a second keepalive must not retry forever.
    recentOutput = (recentOutput + text).slice(-4000);
    if (/Found another Vite .* process for this project/.test(recentOutput)) duplicateVite = true;
  });
}

function start() {
  restartTimer = null;
  duplicateVite = false;
  recentOutput = '';
  startedAt = Date.now();
  log('starting Vite on http://0.0.0.0:3000');
  if (!process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS) {
    log('tip: set __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=<preview host> to allow that hostname.');
  }
  const next = spawn(process.execPath, args, {
    cwd: projectRoot,
    stdio: ['inherit', 'pipe', 'pipe'],
    env: process.env,
  });
  child = next;
  forward(next.stdout, process.stdout);
  forward(next.stderr, process.stderr);
  next.on('error', (error) => {
    if (child === next) child = null;
    scheduleRestart(`could not start Vite: ${error.message}`);
  });
  next.on('exit', (code, signal) => {
    if (child === next) child = null;
    if (stopping) return;
    if (duplicateVite) {
      log('another Vite dev server already runs this project. Stop that one first, then start again.');
      process.exit(1);
    }
    scheduleRestart(signal ?? `code ${code}`);
  });
}

function stop(signal) {
  if (stopping) return;
  stopping = true;
  if (restartTimer !== null) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  const target = child;
  if (!target) process.exit(0);
  // Wait for Vite to exit so port 3000 is free. Force it off after 3 seconds.
  const forceTimer = setTimeout(() => {
    try {
      target.kill('SIGKILL');
    } catch {
      // Vite already exited.
    }
  }, 3000);
  const giveUpTimer = setTimeout(() => process.exit(0), 4000);
  forceTimer.unref();
  giveUpTimer.unref();
  target.once('exit', () => {
    clearTimeout(forceTimer);
    clearTimeout(giveUpTimer);
    process.exit(0);
  });
  try {
    target.kill(signal);
  } catch {
    process.exit(0);
  }
}

process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
start();
