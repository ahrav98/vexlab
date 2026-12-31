/**
 * Install helpers for the phone and desktop app.
 * The module does not touch the DOM when it loads, so the tests can import it in Node.
 */

export const INSTALL_TITLE = 'Install VEX Lab';
export const INSTALL_LABEL = 'Install app';
export const INSTALLED_NOTE = 'VEX Lab is installed on this device. Open it from your home screen, app list, or Dock.';
export const INSTALL_DISMISSED_NOTE = 'Install was cancelled. You can install any time.';
export const INSTALL_FAILED_NOTE = 'The browser did not show the install prompt. Use your browser menu to install VEX Lab.';

/** Short steps for iPhone and iPad, where the browser has no install button. */
export const IPHONE_INSTALL_STEPS = [
  'Tap the Share button in Safari (the square with an arrow pointing up).',
  'Scroll down and tap Add to Home Screen.',
  'Tap Add. VEX Lab opens from your home screen like an app.',
] as const;

export const ANDROID_INSTALL_STEPS = [
  'Open the browser menu (three dots) and tap Add to Home screen or Install app.',
  'Tap Install. VEX Lab opens from your home screen like an app.',
] as const;

export const DESKTOP_INSTALL_STEPS = [
  'Look for the Install icon in the address bar, or open the browser menu and choose Install VEX Lab.',
  'On a Mac with Safari, choose File > Add to Dock instead.',
] as const;

export type InstallPlatform = 'ios' | 'android' | 'desktop' | 'other';

export interface ClientHints {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
}

/** Tell iPhone and iPad (including iPadOS in desktop mode) from Android and computers. */
export function detectInstallPlatform(info: ClientHints = {}): InstallPlatform {
  const ua = info.userAgent ?? '';
  const platform = info.platform ?? '';
  const touch = info.maxTouchPoints ?? 0;
  if (/iPad|iPhone|iPod/i.test(ua)) return 'ios';
  // iPadOS asks for desktop sites and reports MacIntel, but touch screens have touch points.
  if (/Macintosh/i.test(ua) && platform === 'MacIntel' && touch > 1) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  if (ua || platform) {
    if (/Windows|Macintosh|Mac OS X|Linux|CrOS|X11/i.test(ua) || /Win32|Win64|MacIntel|Linux/i.test(platform)) {
      return 'desktop';
    }
  }
  return 'other';
}

export interface InstallSteps {
  title: string;
  steps: readonly string[];
}

/** Steps to show when the browser does not offer its own install prompt. */
export function installSteps(platform: InstallPlatform): InstallSteps {
  if (platform === 'ios') return { title: 'On iPhone and iPad', steps: IPHONE_INSTALL_STEPS };
  if (platform === 'android') return { title: 'On Android', steps: ANDROID_INSTALL_STEPS };
  return { title: 'On a computer', steps: DESKTOP_INSTALL_STEPS };
}

export interface StandaloneWindow {
  matchMedia?: (query: string) => { matches: boolean };
  navigator?: { standalone?: boolean };
}

/** True when VEX Lab already runs as an installed app or from the iPhone home screen. */
export function isStandalone(win?: StandaloneWindow): boolean {
  const target = win ?? (typeof window === 'undefined' ? null : (window as unknown as StandaloneWindow));
  if (!target) return false;
  try {
    if (typeof target.matchMedia === 'function' && target.matchMedia('(display-mode: standalone)').matches) return true;
  } catch {
    // Fall through to the iPhone flag.
  }
  return target.navigator?.standalone === true;
}

export type InstallOutcome = 'accepted' | 'dismissed' | 'unavailable' | 'failed';

export interface InstallChoice {
  outcome: 'accepted' | 'dismissed';
  platform?: string;
}

/** The browser event that lets the page show its own install prompt. */
export interface InstallPromptEvent {
  preventDefault?: () => void;
  prompt: () => Promise<void> | void;
  userChoice?: Promise<InstallChoice>;
}

/** The small part of window that the install store uses. */
export interface InstallEventTarget {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  addEventListener: (type: string, listener: (event: any) => void) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  removeEventListener: (type: string, listener: (event: any) => void) => void;
}

export interface InstallState {
  /** The browser is ready to show its install prompt. */
  canInstall: boolean;
  /** VEX Lab is installed or already runs as an installed app. */
  installed: boolean;
  /** The install prompt is open. */
  busy: boolean;
  /** Last result note, or null. */
  message: string | null;
}

/**
 * Watches for the browser install events and remembers the prompt event.
 * A browser prompt can be shown only once, so it is dropped after one use.
 */
export class InstallStore {
  private state: InstallState;
  private promptEvent: InstallPromptEvent | null = null;
  private target: InstallEventTarget | null = null;
  private started = false;
  private listeners = new Set<() => void>();

  constructor(options: { installed?: boolean } = {}) {
    this.state = { canInstall: false, installed: Boolean(options.installed), busy: false, message: null };
  }

  getState = (): InstallState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(next: Partial<InstallState>): void {
    this.state = { ...this.state, ...next };
    for (const listener of [...this.listeners]) listener();
  }

  /** Listen for beforeinstallprompt and appinstalled. Safe to call more than once. */
  start(target: InstallEventTarget): void {
    if (this.started) return;
    this.started = true;
    this.target = target;
    target.addEventListener('beforeinstallprompt', this.onBeforeInstallPrompt);
    target.addEventListener('appinstalled', this.onAppInstalled);
  }

  stop(): void {
    if (!this.target) return;
    this.target.removeEventListener('beforeinstallprompt', this.onBeforeInstallPrompt);
    this.target.removeEventListener('appinstalled', this.onAppInstalled);
    this.target = null;
    this.started = false;
  }

  /** Note that VEX Lab already runs as an installed app. */
  markInstalled(message: string | null = null): void {
    if (this.state.installed && this.state.message === message && !this.state.canInstall) return;
    this.promptEvent = null;
    this.set({ canInstall: false, installed: true, busy: false, message });
  }

  private onBeforeInstallPrompt = (event: InstallPromptEvent): void => {
    // Stop the browser's own small prompt. The app shows Install app instead.
    try {
      event.preventDefault?.();
    } catch {
      // Some browsers block preventDefault. The install still works.
    }
    this.promptEvent = event;
    // The browser only offers the prompt when VEX Lab is not installed. Clear an old installed state.
    this.set({ canInstall: true, installed: false, message: null });
  };

  private onAppInstalled = (): void => {
    this.markInstalled(INSTALLED_NOTE);
  };

  /** Show the browser install prompt and return what the user chose. */
  async promptInstall(): Promise<InstallOutcome> {
    const event = this.promptEvent;
    if (!event || this.state.busy) return 'unavailable';
    this.set({ busy: true, message: null });
    let outcome: InstallOutcome;
    try {
      await event.prompt();
      const choice = event.userChoice ? await event.userChoice : null;
      outcome = choice && choice.outcome === 'accepted' ? 'accepted' : 'dismissed';
    } catch {
      outcome = 'failed';
    }
    // A saved prompt works only once.
    this.promptEvent = null;
    if (outcome === 'accepted') {
      this.set({ busy: false, canInstall: false, installed: true, message: INSTALLED_NOTE });
    } else if (outcome === 'failed') {
      this.set({ busy: false, canInstall: false, message: INSTALL_FAILED_NOTE });
    } else {
      this.set({ busy: false, canInstall: false, message: INSTALL_DISMISSED_NOTE });
    }
    return outcome;
  }
}

/** One store for the whole app. main.tsx starts it before the first render. */
export const installStore = new InstallStore();

/** The platform of the current browser. */
export function readPlatform(): InstallPlatform {
  if (typeof navigator === 'undefined') return 'other';
  return detectInstallPlatform({
    userAgent: navigator.userAgent,
    platform: (navigator as Navigator & { platform?: string }).platform,
    maxTouchPoints: navigator.maxTouchPoints,
  });
}

/** Start listening for install events as early as possible, so none are missed. */
export function startInstallWatch(): void {
  if (typeof window === 'undefined') return;
  if (isStandalone()) installStore.markInstalled();
  installStore.start(window as unknown as InstallEventTarget);
}
