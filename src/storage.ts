import type { Robot } from './types';

const KEY = 'vexlab.v1';

export interface AppState {
  robots: Robot[];
  currentId: string;
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createRobot(name: string): Robot {
  const now = Date.now();
  return { id: newId(), name, parts: [], createdAt: now, updatedAt: now };
}

function isRobot(value: unknown): value is Robot {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<Robot>;
  return typeof r.id === 'string' && typeof r.name === 'string' && Array.isArray(r.parts);
}

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const data = JSON.parse(raw) as Partial<AppState>;
      const robots = Array.isArray(data.robots) ? data.robots.filter(isRobot) : [];
      if (robots.length > 0) {
        const currentId = robots.some((r) => r.id === data.currentId) ? (data.currentId as string) : robots[0].id;
        return { robots, currentId };
      }
    }
  } catch {
    // Bad data or storage blocked. Start fresh.
  }
  const first = createRobot('My First Robot');
  return { robots: [first], currentId: first.id };
}

export function saveState(state: AppState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage may be full or blocked. The app still works for this session.
  }
}
