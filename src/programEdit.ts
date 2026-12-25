import { newId } from './storage';
import type { SavedProgram } from './types';

/** Largest program code the app stores, in characters. Keep in sync with storage.ts. */
export const PROGRAM_MAX_CHARS = 30000;
/** Most saved programs one robot can have. Keep in sync with the Programs view. */
export const PROGRAM_LIMIT = 30;

export type EditProgramResult =
  | { ok: true; programs: SavedProgram[]; program: SavedProgram; changed: boolean }
  | { ok: false; reason: string };

export type DuplicateProgramResult =
  | { ok: true; programs: SavedProgram[]; program: SavedProgram }
  | { ok: false; reason: string };

/**
 * Change the code of a saved program. Manual edits clear the last AI fix undo record,
 * because that record belongs to the old code. An unchanged code returns the same list.
 */
export function editProgramCode(
  programs: SavedProgram[],
  programId: string,
  code: string,
  _now = Date.now(),
): EditProgramResult {
  const list = programs ?? [];
  const index = list.findIndex((p) => p.id === programId);
  if (index < 0) return { ok: false, reason: 'That program was not found.' };
  if (typeof code !== 'string' || !code.trim()) {
    return { ok: false, reason: 'Program code cannot be empty.' };
  }
  if (code.length > PROGRAM_MAX_CHARS) {
    return { ok: false, reason: 'That program is too long. Keep it under 30,000 characters.' };
  }
  const current = list[index];
  if (code === current.code) {
    return { ok: true, programs: list, program: current, changed: false };
  }
  const next: SavedProgram = {
    id: current.id,
    name: current.name,
    code,
    platform: current.platform,
    request: current.request,
    createdAt: current.createdAt,
  };
  const updated = list.map((p, i) => (i === index ? next : p));
  return { ok: true, programs: updated, program: next, changed: true };
}

function copyName(sourceName: string, existing: SavedProgram[]): string {
  const source = (sourceName || '').trim() || 'Program';
  // Leave room for " copy" inside the 60-character program name limit.
  const base = `${source.slice(0, 55).trimEnd()} copy`;
  const used = new Set(existing.map((p) => (p.name || '').trim().toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; n < 10000; n += 1) {
    const suffix = ` ${n}`;
    const candidate = `${base.slice(0, 60 - suffix.length).trimEnd()}${suffix}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return base;
}

/**
 * Make a copy of a saved program with a new id, a unique name, and the current time.
 * The copy does not keep the old AI fix undo record, because it starts as new code.
 */
export function duplicateProgram(programs: SavedProgram[], programId: string, now = Date.now()): DuplicateProgramResult {
  const list = programs ?? [];
  if (list.length >= PROGRAM_LIMIT) {
    return { ok: false, reason: 'Programs is full (30). Delete one before you add another.' };
  }
  const source = list.find((p) => p.id === programId);
  if (!source) return { ok: false, reason: 'That program was not found.' };
  const program: SavedProgram = {
    id: newId(),
    name: copyName(source.name, list),
    code: source.code,
    platform: source.platform,
    request: source.request,
    createdAt: now,
  };
  return { ok: true, programs: [...list, program], program };
}
