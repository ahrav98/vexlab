import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
  ANDROID_INSTALL_STEPS,
  DESKTOP_INSTALL_STEPS,
  INSTALL_DISMISSED_NOTE,
  INSTALL_FAILED_NOTE,
  INSTALL_LABEL,
  INSTALL_TITLE,
  INSTALLED_NOTE,
  IPHONE_INSTALL_STEPS,
  InstallStore,
  detectInstallPlatform,
  installSteps,
  isStandalone,
} from '../src/install.ts';
import type { InstallChoice } from '../src/install.ts';
import {
  OFFLINE_AI_CODE_NOTE,
  OFFLINE_BANNER_NO_STORAGE,
  OFFLINE_BANNER_READ_ONLY,
  OFFLINE_BANNER_SAVED,
  OFFLINE_BANNER_WORKS,
  OFFLINE_NEEDS_TEXT,
  OFFLINE_NOTE,
  OFFLINE_WORKS_TEXT,
  browserOnline,
} from '../src/offline.ts';

const swSource = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://vex-lab.onrender.com';

function fakeEvents() {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  return {
    addEventListener(type: string, listener: (event: unknown) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)?.add(listener);
    },
    removeEventListener(type: string, listener: (event: unknown) => void) {
      listeners.get(type)?.delete(listener);
    },
    emit(type: string, event: unknown) {
      for (const listener of [...(listeners.get(type) ?? [])]) listener(event);
    },
    count(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

test('offline words are plain and say what still works and what needs internet', () => {
  assert.equal(OFFLINE_NOTE, 'Offline — AI needs internet');
  assert.equal(
    `${OFFLINE_NOTE}. ${OFFLINE_BANNER_WORKS} ${OFFLINE_BANNER_SAVED}`,
    'Offline — AI needs internet. Builder, Path planner, Programs checks, and dry runs still work. Your work saves in this browser.',
  );
  // The banner must not promise saving in a read-only tab or when browser storage is full.
  assert.match(OFFLINE_BANNER_READ_ONLY, /read-only/);
  assert.ok(!/saves/.test(OFFLINE_BANNER_READ_ONLY));
  assert.match(OFFLINE_BANNER_NO_STORAGE, /storage is full or blocked/);
  assert.ok(!/Your work saves/.test(OFFLINE_BANNER_NO_STORAGE));
  for (const feature of ['Builder', 'Path planner', 'Programs checks', 'dry runs']) {
    assert.ok(OFFLINE_WORKS_TEXT.includes(feature), `${feature} should be listed as working offline`);
  }
  assert.match(OFFLINE_WORKS_TEXT, /without internet/);
  for (const feature of ['AI chat', 'Photo scan', 'AI design', 'Sync', 'web search']) {
    assert.ok(OFFLINE_NEEDS_TEXT.includes(feature), `${feature} should be listed as needing a connection`);
  }
  assert.ok(!OFFLINE_NEEDS_TEXT.includes('Builder'), 'offline features must not be listed as needing internet');
  assert.match(OFFLINE_AI_CODE_NOTE, /offline/i);

  assert.equal(browserOnline({ onLine: false }), false);
  assert.equal(browserOnline({ onLine: true }), true);
  assert.equal(browserOnline(null), true);
  assert.equal(browserOnline(), true); // Node has no browser navigator; treat it as online.
});

test('detectInstallPlatform knows iPhone, iPad, iPadOS desktop mode, Android, and computers', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  const ipad = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  const ipadDesktop = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
  const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
  const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

  assert.equal(detectInstallPlatform({ userAgent: iphone }), 'ios');
  assert.equal(detectInstallPlatform({ userAgent: ipad }), 'ios');
  assert.equal(detectInstallPlatform({ userAgent: ipadDesktop, platform: 'MacIntel', maxTouchPoints: 5 }), 'ios');
  assert.equal(detectInstallPlatform({ userAgent: mac, platform: 'MacIntel', maxTouchPoints: 0 }), 'desktop');
  assert.equal(detectInstallPlatform({ userAgent: android }), 'android');
  assert.equal(detectInstallPlatform({ userAgent: windows, platform: 'Win32' }), 'desktop');
  assert.equal(detectInstallPlatform({}), 'other');
});

test('install steps give short iPhone steps and a fallback for other browsers', () => {
  assert.equal(IPHONE_INSTALL_STEPS.length, 3);
  assert.match(IPHONE_INSTALL_STEPS[0], /Share button in Safari/);
  assert.match(IPHONE_INSTALL_STEPS[1], /Add to Home Screen/);
  assert.match(IPHONE_INSTALL_STEPS[2], /^Tap Add\./);

  const ios = installSteps('ios');
  assert.equal(ios.title, 'On iPhone and iPad');
  assert.deepEqual([...ios.steps], [...IPHONE_INSTALL_STEPS]);

  const android = installSteps('android');
  assert.match(android.steps.join(' '), /Add to Home screen/);
  assert.deepEqual([...installSteps('android').steps], [...ANDROID_INSTALL_STEPS]);

  const desktop = installSteps('desktop');
  assert.match(desktop.steps.join(' '), /Install/);
  assert.match(desktop.steps.join(' '), /Add to Dock/);
  assert.deepEqual([...installSteps('other').steps], [...DESKTOP_INSTALL_STEPS]);

  // The window has title and button words for people, not code names.
  assert.equal(INSTALL_TITLE, 'Install VEX Lab');
  assert.equal(INSTALL_LABEL, 'Install app');
});

test('isStandalone spots an installed app and the iPhone home-screen mode', () => {
  assert.equal(isStandalone({ matchMedia: () => ({ matches: true }), navigator: {} }), true);
  assert.equal(isStandalone({ matchMedia: () => ({ matches: false }), navigator: { standalone: true } }), true);
  assert.equal(isStandalone({ matchMedia: () => ({ matches: false }), navigator: {} }), false);
  assert.equal(
    isStandalone({
      matchMedia: () => {
        throw new Error('blocked');
      },
      navigator: { standalone: true },
    }),
    true,
  );
  assert.equal(isStandalone({ navigator: {} }), false);
});

test('the install store catches beforeinstallprompt and resolves the accepted choice', async () => {
  const target = fakeEvents();
  const store = new InstallStore();
  store.start(target);
  assert.equal(target.count('beforeinstallprompt'), 1);

  let prevented = 0;
  let prompted = 0;
  const event = {
    preventDefault() {
      prevented += 1;
    },
    async prompt() {
      prompted += 1;
    },
    userChoice: Promise.resolve({ outcome: 'accepted' as const }),
  };
  target.emit('beforeinstallprompt', event);

  assert.equal(prevented, 1, 'the browser mini prompt is held back so the app can show Install app');
  assert.equal(store.getState().canInstall, true);

  let updates = 0;
  const stopListening = store.subscribe(() => {
    updates += 1;
  });
  const outcome = await store.promptInstall();
  stopListening();

  assert.equal(outcome, 'accepted');
  assert.equal(prompted, 1);
  assert.deepEqual(store.getState(), {
    canInstall: false,
    installed: true,
    busy: false,
    message: INSTALLED_NOTE,
  });
  assert.ok(updates >= 2, 'the window hears about the busy and done states');

  // A saved browser prompt works only once.
  assert.equal(await store.promptInstall(), 'unavailable');
  store.stop();
  assert.equal(target.count('beforeinstallprompt'), 0);
  assert.equal(target.count('appinstalled'), 0);
});

test('the install store reports a cancelled prompt, a failed prompt, and the appinstalled event', async () => {
  const target = fakeEvents();
  const store = new InstallStore();
  store.start(target);

  target.emit('beforeinstallprompt', {
    prompt: async () => {},
    userChoice: Promise.resolve({ outcome: 'dismissed' } satisfies InstallChoice),
  });
  assert.equal(await store.promptInstall(), 'dismissed');
  assert.deepEqual(store.getState(), {
    canInstall: false,
    installed: false,
    busy: false,
    message: INSTALL_DISMISSED_NOTE,
  });

  target.emit('beforeinstallprompt', {
    prompt: async () => {
      throw new Error('prompt blocked');
    },
    userChoice: Promise.resolve({ outcome: 'accepted' } satisfies InstallChoice),
  });
  assert.equal(await store.promptInstall(), 'failed');
  assert.deepEqual(store.getState(), {
    canInstall: false,
    installed: false,
    busy: false,
    message: INSTALL_FAILED_NOTE,
  });

  target.emit('beforeinstallprompt', { prompt: async () => {} });
  target.emit('appinstalled', {});
  assert.deepEqual(store.getState(), {
    canInstall: false,
    installed: true,
    busy: false,
    message: INSTALLED_NOTE,
  });

  // No prompt yet: the window tells the user to use the browser menu instead.
  const empty = new InstallStore();
  assert.equal(await empty.promptInstall(), 'unavailable');

  // If the browser offers a prompt again, an old installed state is cleared so the Install app button shows.
  const installed = new InstallStore({ installed: true });
  const installedTarget = fakeEvents();
  installed.start(installedTarget);
  installedTarget.emit('beforeinstallprompt', { prompt: async () => {} });
  assert.deepEqual(installed.getState(), {
    canInstall: true,
    installed: false,
    busy: false,
    message: null,
  });
});

function basicResponse(body: string, type: string, status = 200): Response {
  const res = new Response(body, { status, headers: { 'content-type': type } });
  Object.defineProperty(res, 'type', { value: 'basic', configurable: true });
  return res;
}

function swKey(input: unknown): string {
  const raw = typeof input === 'string' ? input : (input as { url: string }).url;
  const url = new URL(raw, ORIGIN + '/');
  return url.pathname + url.search;
}

/** Run public/sw.js in a small fake service worker scope to check its cache and offline logic. */
function loadServiceWorker(options: { precache?: boolean } = {}) {
  const { precache = true } = options;
  const indexHtml = [
    '<!doctype html><html><head>',
    '<link rel="manifest" href="/manifest.webmanifest" />',
    '<link rel="stylesheet" crossorigin href="/assets/index-def456.css">',
    '<link rel="icon" type="image/svg+xml" href="/icons/vex-icon.svg?v=3" />',
    '</head><body>',
    '<script type="module" crossorigin src="/assets/index-abc123.js"></script>',
    '</body></html>',
  ].join('');
  const files: Record<string, { body: string; type: string }> = {
    '/': { body: indexHtml, type: 'text/html; charset=utf-8' },
    '/index.html': { body: indexHtml, type: 'text/html; charset=utf-8' },
    '/manifest.webmanifest': { body: '{}', type: 'application/manifest+json' },
    '/vex-logo.svg': { body: '<svg>logo</svg>', type: 'image/svg+xml' },
    '/icons/vex-icon.svg?v=3': { body: '<svg>icon</svg>', type: 'image/svg+xml' },
    '/icons/apple-touch-icon.png?v=3': { body: 'png', type: 'image/png' },
    '/icons/icon-192.png?v=3': { body: 'png', type: 'image/png' },
    '/icons/icon-512.png?v=3': { body: 'png', type: 'image/png' },
    '/icons/icon-512-maskable.png?v=3': { body: 'png', type: 'image/png' },
    '/assets/index-abc123.js': { body: 'console.log("app");', type: 'text/javascript; charset=utf-8' },
    '/assets/index-def456.css': { body: 'body{color:#fff}', type: 'text/css; charset=utf-8' },
    // The 3D view and part photos are files that index.html does not name.
    '/assets/Scene3D-lazy.js': { body: 'console.log("3d");', type: 'text/javascript; charset=utf-8' },
    '/assets/v5-motor-photo.webp': { body: 'webp', type: 'image/webp' },
  };
  if (precache) {
    files['/precache.json'] = {
      body: JSON.stringify({
        assets: [
          '/assets/index-abc123.js',
          '/assets/index-def456.css',
          '/assets/Scene3D-lazy.js',
          '/assets/v5-motor-photo.webp',
          '/assets/../private.txt',
          '/index.html',
        ],
      }),
      type: 'application/json; charset=utf-8',
    };
  }

  const cacheStore = new Map<string, Response>();
  const cacheNames = ['vexlab-v6', 'vexlab-v7'];
  const listeners = new Map<string, (event: any) => void>();
  let online = true;
  let skipped = false;
  let claimed = false;

  async function fakeFetch(input: unknown): Promise<Response> {
    if (!online) throw new TypeError('Failed to fetch');
    const file = files[swKey(input)];
    if (!file) return basicResponse('Not found', 'text/plain', 404);
    return basicResponse(file.body, file.type);
  }

  const caches = {
    async open(name: string) {
      if (name !== 'vexlab-v7') throw new Error(`unexpected cache name ${name}`);
      return {
        async add(input: unknown) {
          const res = await fakeFetch(input);
          if (!res.ok) throw new Error(`cache.add failed for ${swKey(input)}`);
          cacheStore.set(swKey(input), res);
        },
        async put(input: unknown, res: Response) {
          cacheStore.set(swKey(input), res);
        },
        async match(input: unknown) {
          const hit = cacheStore.get(swKey(input));
          return hit ? hit.clone() : undefined;
        },
      };
    },
    async keys() {
      return [...cacheNames];
    },
    async delete(name: string) {
      const at = cacheNames.indexOf(name);
      if (at >= 0) cacheNames.splice(at, 1);
      return at >= 0;
    },
  };

  const sandbox: Record<string, unknown> = {
    self: {
      location: new URL(ORIGIN + '/sw.js'),
      addEventListener(type: string, listener: (event: any) => void) {
        listeners.set(type, listener);
      },
      async skipWaiting() {
        skipped = true;
      },
      clients: {
        async claim() {
          claimed = true;
        },
      },
    },
    caches,
    fetch: fakeFetch,
    Response,
    Request,
    URL,
    console,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(swSource, sandbox, { filename: 'public/sw.js' });

  async function lifecycle(type: 'install' | 'activate') {
    let waiting: Promise<unknown> | undefined;
    const listener = listeners.get(type);
    assert.ok(listener, `sw.js should listen for ${type}`);
    listener?.({ waitUntil: (promise: Promise<unknown>) => (waiting = promise) });
    await waiting;
  }

  async function request(req: { url: string; mode?: string; method?: string }) {
    let responded: Promise<Response> | undefined;
    const listener = listeners.get('fetch');
    assert.ok(listener, 'sw.js should listen for fetch');
    listener?.({
      request: { method: 'GET', ...req },
      respondWith: (promise: Promise<Response>) => {
        responded = promise;
      },
    });
    return responded ? await responded : null;
  }

  return {
    cacheStore,
    cacheNames,
    async install() {
      await lifecycle('install');
    },
    async activate() {
      await lifecycle('activate');
    },
    setOnline(value: boolean) {
      online = value;
    },
    get skipped() {
      return skipped;
    },
    get claimed() {
      return claimed;
    },
    request,
  };
}

test('service worker caches every built app file so the app opens offline after one visit', async () => {
  const sw = loadServiceWorker();
  await sw.install();

  assert.equal(sw.skipped, true);
  for (const url of [
    '/index.html',
    '/vex-logo.svg',
    '/icons/icon-192.png?v=3',
    '/assets/index-abc123.js',
    '/assets/index-def456.css',
    '/assets/Scene3D-lazy.js',
    '/assets/v5-motor-photo.webp',
  ]) {
    assert.ok(sw.cacheStore.has(url), `${url} should be cached on install`);
  }
  assert.ok(!sw.cacheStore.has('/private.txt'), 'the precache list must not reach outside assets/');

  await sw.activate();
  assert.equal(sw.claimed, true);
  assert.deepEqual(sw.cacheNames, ['vexlab-v7'], 'old caches are dropped on activate');

  // Offline: the saved page and its script still open, while API calls stay live-only.
  sw.setOnline(false);
  const page = await sw.request({ url: ORIGIN + '/', mode: 'navigate' });
  assert.ok(page, 'navigate requests are answered by the service worker');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /\/assets\/index-abc123\.js/);

  const script = await sw.request({ url: ORIGIN + '/assets/index-abc123.js' });
  assert.ok(script);
  assert.equal(await script.text(), 'console.log("app");');

  const style = await sw.request({ url: ORIGIN + '/assets/index-def456.css' });
  assert.ok(style);
  assert.equal(await style.text(), 'body{color:#fff}');

  const photo = await sw.request({ url: ORIGIN + '/assets/v5-motor-photo.webp' });
  assert.ok(photo);
  assert.equal(await photo.text(), 'webp');

  const api = await sw.request({ url: ORIGIN + '/api/version' });
  assert.equal(api, null, 'API calls must not be answered from the cache');
});

test('service worker falls back to the files named in index.html when there is no precache list', async () => {
  const sw = loadServiceWorker({ precache: false });
  await sw.install();

  assert.ok(sw.cacheStore.has('/index.html'));
  assert.ok(sw.cacheStore.has('/assets/index-abc123.js'), 'the built script named in index.html should be cached');
  assert.ok(sw.cacheStore.has('/assets/index-def456.css'), 'the built styles named in index.html should be cached');
  assert.ok(!sw.cacheStore.has('/assets/Scene3D-lazy.js'), 'files that index.html does not name are left for runtime caching');
});
