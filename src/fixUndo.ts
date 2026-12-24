import type { AppliedAiFix, SavedProgram } from './types';

/** Longest code text kept in an undo record. Matches the stored program code limit. */
export const MAX_FIX_CODE = 30000;

function cleanFixChain(value: unknown): AppliedAiFix | null {
  const valid: AppliedAiFix[] = [];
  const seen = new Set<object>();
  let current: unknown = value;
  while (current && typeof current === 'object') {
    if (seen.has(current)) break;
    seen.add(current);
    const v = current as Partial<AppliedAiFix>;
    if (typeof v.before !== 'string' || typeof v.fixed !== 'string') break;
    const before = v.before.slice(0, MAX_FIX_CODE);
    const fixed = v.fixed.slice(0, MAX_FIX_CODE);
    if (!before.trim() || !fixed.trim() || before === fixed) break;
    const id = typeof v.id === 'string' && v.id.trim() ? v.id.trim().slice(0, 80) : undefined;
    const newer = valid[valid.length - 1];
    if (newer && fixed !== newer.before) break;
    valid.push({ ...(id ? { id } : {}), before, fixed });
    current = (v as { previous?: unknown }).previous;
  }
  if (valid.length === 0) return null;
  let chain: AppliedAiFix | undefined;
  for (let i = valid.length - 1; i >= 0; i -= 1) {
    chain = { ...valid[i], ...(chain ? { previous: chain } : {}) };
  }
  return chain ?? null;
}

/** Return a safe undo record for the newest AI fix, or null when it is not valid. */
export function cleanFixUndo(value: unknown): AppliedAiFix | null {
  return cleanFixChain(value);
}

/** Copy an undo record chain so stored state cannot share mutable objects. */
export function cloneFix(fix: AppliedAiFix): AppliedAiFix {
  const nodes: AppliedAiFix[] = [];
  const seen = new Set<AppliedAiFix>();
  let current: AppliedAiFix | undefined = fix;
  while (current && !seen.has(current)) {
    seen.add(current);
    nodes.push({
      ...(current.id ? { id: current.id } : {}),
      before: current.before,
      fixed: current.fixed,
    });
    current = current.previous;
  }
  let chain: AppliedAiFix | undefined;
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    chain = { ...nodes[i], ...(chain ? { previous: chain } : {}) };
  }
  return chain as AppliedAiFix;
}

/** Build the undo record for a new AI fix, linked to the earlier fix when it leads to this code. */
export function makeFix(
  before: string,
  fixed: string,
  previous: AppliedAiFix | null | undefined,
  id?: string,
): AppliedAiFix {
  const prior = previous && previous.fixed === before ? cloneFix(previous) : undefined;
  return {
    ...(id ? { id } : {}),
    before,
    fixed,
    ...(prior ? { previous: prior } : {}),
  };
}

/** The previous AI fix in the chain, when it leads back from the code this fix started with. */
export function previousOfFix(fix: AppliedAiFix): AppliedAiFix | undefined {
  const previous = fix.previous;
  if (!previous || previous.fixed !== fix.before) return undefined;
  return cloneFix(previous);
}

/** True when two undo records describe the same AI fix. */
export function sameFix(a: AppliedAiFix, b: AppliedAiFix): boolean {
  if (a.id && b.id) return a.id === b.id;
  return a.before === b.before && a.fixed === b.fixed;
}

/** The restored code and the earlier undo record, if any, after one undo step. */
export function popFix(recorded: AppliedAiFix | undefined, fix: AppliedAiFix): { code: string; undoFix?: AppliedAiFix } {
  const previous =
    (recorded && sameFix(recorded, fix) ? previousOfFix(recorded) : undefined) ?? previousOfFix(fix);
  return { code: fix.before, ...(previous ? { undoFix: previous } : {}) };
}

/** Keep undo records for chat code blocks only when their fixed code matches the block. */
export function cleanChatCodeUndo(value: unknown, codeBlocks: string[]): Record<string, AppliedAiFix> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, AppliedAiFix> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!/^(0|[1-9]\d*)$/.test(key)) continue;
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index >= codeBlocks.length) continue;
    const fix = cleanFixUndo(entry);
    if (!fix || fix.fixed !== codeBlocks[index]) continue;
    out[key] = fix;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Step linked saved programs back one AI fix, keeping any earlier fixes available to undo. */
export function restoreProgramsByFix(programs: SavedProgram[], fix: AppliedAiFix): SavedProgram[] {
  let changed = false;
  const next = programs.map((program) => {
    if (program.code !== fix.fixed) return program;
    const undo = program.undoFix;
    if (!undo || !sameFix(undo, fix)) return program;
    changed = true;
    const popped = popFix(undo, fix);
    const restored = { ...program, code: popped.code };
    if (popped.undoFix) restored.undoFix = popped.undoFix;
    else delete restored.undoFix;
    return restored;
  });
  return changed ? next : programs;
}
