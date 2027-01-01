import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const readText = (path: string) => readFileSync(new URL(path, root), 'utf8');
const readPng = (path: string) => {
  const file = new URL(path, root);
  assert.ok(existsSync(file), `${path} should exist`);
  const buf = readFileSync(file);
  assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${path} should be a PNG`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length };
};

test('manifest keeps the VEX Lab name and has matching, versioned icons', () => {
  const manifest = JSON.parse(readText('public/manifest.webmanifest'));
  assert.equal(manifest.name, 'VEX Lab');
  assert.equal(manifest.short_name, 'VEX Lab');

  const icon = (src: string) => manifest.icons.find((i: { src: string }) => i.src === src);
  const i192 = icon('/icons/icon-192.png?v=3');
  const i512 = icon('/icons/icon-512.png?v=3');
  const iMask = icon('/icons/icon-512-maskable.png?v=3');
  assert.ok(i192 && i512 && iMask, 'all app icons need versioned paths');
  assert.equal(i192.sizes, '192x192');
  assert.equal(i512.sizes, '512x512');
  assert.equal(iMask.sizes, '512x512');
  assert.equal(i192.purpose, 'any');
  assert.equal(i512.purpose, 'any');
  assert.equal(iMask.purpose, 'maskable');

  assert.equal(readPng('public/icons/icon-192.png').width, 192);
  assert.equal(readPng('public/icons/icon-192.png').height, 192);
  assert.equal(readPng('public/icons/icon-512.png').width, 512);
  assert.equal(readPng('public/icons/icon-512.png').height, 512);
  assert.equal(readPng('public/icons/icon-512-maskable.png').width, 512);
  assert.equal(readPng('public/icons/icon-512-maskable.png').height, 512);
  assert.equal(readPng('public/icons/apple-touch-icon.png').width, 180);
  assert.equal(readPng('public/icons/apple-touch-icon.png').height, 180);
});

test('browser tab icons are versioned SVG and PNG links', () => {
  const html = readText('index.html');
  assert.match(html, /<title>VEX Lab — VEX robot builder and code checker<\/title>/);
  assert.ok(html.includes('rel="icon" type="image/svg+xml" href="/icons/vex-icon.svg?v=3"'));
  assert.ok(html.includes('rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png?v=3"'));
  assert.ok(html.includes('rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png?v=3"'));
  const favicon = readText('public/icons/vex-icon.svg');
  assert.ok(favicon.includes('#d22630') && favicon.includes('M258.95974'), 'favicon should use the VEX wordmark');
  const maskable = readText('public/icons/vex-icon-maskable.svg');
  assert.ok(maskable.includes('#d22630') && maskable.includes('M258.95974'));
});

test('service worker precaches the new icons and drops old caches', () => {
  const sw = readText('public/sw.js');
  assert.match(sw, /const CACHE = 'vexlab-v7';/);
  for (const url of [
    '/icons/vex-icon.svg?v=3',
    '/icons/apple-touch-icon.png?v=3',
    '/icons/icon-192.png?v=3',
    '/icons/icon-512.png?v=3',
    '/icons/icon-512-maskable.png?v=3',
  ]) {
    assert.ok(sw.includes(`'${url}'`), `${url} should be precached`);
  }
});
