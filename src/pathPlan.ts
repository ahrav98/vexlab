import { PORT_COUNT, V5_PORT_COUNT, getPart } from './parts';
import { checkRobot, portNumber, resolveMotorRoles } from './robotCheck';
import { platformName, robotPlatform } from './codegen';
import {
  driveGeometryArgs,
  dryRunScales,
  motorGearArg,
  resolveHardware,
  reversedComment,
  scaleDuration,
} from './hardware';
import type { HardwareOptions } from './hardware';
import type { Platform, Robot } from './types';

/** V5 field width in inches. All plan coordinates are inches from the top-left corner. */
export const FIELD_IN = 144;
/** Grid square size on the field view, in inches. */
export const FIELD_CELL_IN = 12;
/** Empty space around the field in the SVG viewBox, for handles that extend past the field edge. */
export const FIELD_PAD = 10;

/** Field size in inches, with a short label for the field view. */
export interface FieldSize {
  width: number;
  height: number;
  label: string;
}

/** V5 field: 12 ft × 12 ft. */
export const V5_FIELD: FieldSize = { width: FIELD_IN, height: FIELD_IN, label: '12 ft × 12 ft' };
/** IQ field: 6 ft wide × 8 ft tall. */
export const IQ_FIELD: FieldSize = { width: 72, height: 96, label: '6 ft × 8 ft' };
export const FIELD_VIEW = V5_FIELD.width + FIELD_PAD * 2;

/** Field size for a robot kit. */
export function fieldForPlatform(platform: Platform): FieldSize {
  return platform === 'iq' ? IQ_FIELD : V5_FIELD;
}
/** Plan points stay this far from the field edge. */
export const PATH_MARGIN_IN = 12;
export const MAX_WAYPOINTS = 8;
export const MAX_MARKS = 12;
export const MIN_LEG_IN = 1;
export const MIN_TURN_DEG = 0.5;
export const ROUTE_SPEED = 50;
export const LEG_SPEED_MIN = 10;
export const LEG_SPEED_MAX = 100;
export const LEG_SPEED_STEP = 5;
/** Longest distance in inches that a rolling turn takes from each leg next to a corner. */
export const ROLL_TANGENT_IN = 12;
export const ROLL_MIN_TURN_DEG = 2;
export const ROLL_MAX_TURN_DEG = 150;

/** Driving options for the leg that ends at a waypoint. */
export interface LegOptions {
  /** Drive and turn speed in percent. */
  speed: number;
  /** Drive the leg in reverse, with the robot facing away from the waypoint. */
  reverse: boolean;
  /** Start the turn at the beginning of the leg while the robot drives. */
  rollingTurn: boolean;
}

export interface PathPoint {
  id: string;
  x: number;
  y: number;
  /** Options for the leg from the previous point to this waypoint. Missing fields use safe defaults. */
  speed?: number;
  reverse?: boolean;
  rollingTurn?: boolean;
}

export type FieldMarkKind = 'obstacle' | 'piece';

/** A marked obstacle (rectangle) or game piece (circle) on the field. x and y are the center in inches. */
export interface FieldMark {
  id: string;
  kind: FieldMarkKind;
  x: number;
  y: number;
  w: number;
  h: number;
}

export const MARK_LIMITS: Record<FieldMarkKind, { min: number; max: number; default: number }> = {
  obstacle: { min: 6, max: 96, default: 24 },
  piece: { min: 6, max: 36, default: 12 },
};
/** Gap in inches from a mark corner to the center of its resize handle. */
export const MARK_HANDLE_OFFSET = 2.5;

export interface PathPlan {
  start: { x: number; y: number; heading: number };
  waypoints: PathPoint[];
  /** Heading after the last waypoint in degrees (0 = up, 90 = right). null means no final turn. */
  finalHeading: number | null;
  /** Marked obstacles and game pieces that the route must avoid. */
  marks: FieldMark[];
}

export interface TurnInfo {
  direction: 'left' | 'right';
  degrees: number;
}

export type RouteStep =
  | {
      kind: 'turn';
      direction: 'left' | 'right';
      degrees: number;
      speed: number;
      label: string;
    }
  | {
      kind: 'drive';
      inches: number;
      direction: 'forward' | 'reverse';
      speed: number;
      label: string;
    }
  | {
      kind: 'arc';
      direction: 'left' | 'right';
      degrees: number;
      radius: number;
      speed: number;
      reverse: boolean;
      /** 0-based index of the waypoint whose leg starts at this rolling turn. */
      legIndex: number;
      label: string;
    };

export interface RouteAnalysis {
  steps: RouteStep[];
  /** Turn made at each point before the next leg. Index 0 is the start, then each waypoint. */
  turnsAt: (TurnInfo | null)[];
  totalInches: number;
  turnCount: number;
  driveCount: number;
  /** One note per waypoint leg when a requested rolling turn cannot be used. */
  rollingNotes: (string | null)[];
}

/** One frame of the route dry run. x and y are field inches. */
export interface RouteFrame {
  x: number;
  y: number;
  heading: number;
  label: string;
  duration: number;
}

export interface RouteIssue {
  level: 'error' | 'warn';
  message: string;
}

export interface RouteCodeResult {
  ok: boolean;
  code: string;
  issues: RouteIssue[];
  /** Request text stored with the program when it is saved to Programs. */
  request: string;
}

/** A marked object that the start point or a drive leg touches. */
export interface RouteHit {
  markId: string;
  kind: FieldMarkKind;
  label: string;
  /** 'start' when the start point is inside the mark, or the 1-based waypoint number of the drive leg that hits it. */
  where: 'start' | number;
  message: string;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function formatNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const r = round1(n);
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

export function clampCoord(n: number, max = FIELD_IN): number {
  if (!Number.isFinite(n)) return max / 2;
  return Math.round(clamp(n, PATH_MARGIN_IN, max - PATH_MARGIN_IN));
}

/** Keep a field point inside the safe route margin for the field width and height. */
export function clampPoint(point: { x: number; y: number }, field: FieldSize = V5_FIELD): { x: number; y: number } {
  return { x: clampCoord(point.x, field.width), y: clampCoord(point.y, field.height) };
}

/** Keep a leg speed in percent inside the allowed range, rounded to a whole percent. */
export function clampLegSpeed(value: unknown, fallback = ROUTE_SPEED): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.round(clamp(n, LEG_SPEED_MIN, LEG_SPEED_MAX));
}

/** Default leg options: 50% forward, point turn. */
export function defaultLegOptions(): LegOptions {
  return { speed: ROUTE_SPEED, reverse: false, rollingTurn: false };
}

/** Safe per-leg options from stored or partial waypoint data. */
export function legOptions(point: { speed?: unknown; reverse?: unknown; rollingTurn?: unknown } | null | undefined): LegOptions {
  const base = defaultLegOptions();
  if (!point) return base;
  return {
    speed: clampLegSpeed(point.speed, base.speed),
    reverse: point.reverse === true,
    rollingTurn: point.rollingTurn === true,
  };
}

/** Keep a mark size inside its limits. Game pieces stay round (w = h). */
export function clampMarkSize(kind: FieldMarkKind, w: number, h: number): { w: number; h: number } {
  const limits = MARK_LIMITS[kind];
  const rawW = Number.isFinite(w) ? w : limits.default;
  if (kind === 'piece') {
    const size = Math.round(clamp(rawW, limits.min, limits.max));
    return { w: size, h: size };
  }
  const rawH = Number.isFinite(h) ? h : limits.default;
  return {
    w: Math.round(clamp(rawW, limits.min, limits.max)),
    h: Math.round(clamp(rawH, limits.min, limits.max)),
  };
}

/** Keep a mark size in range and its whole shape inside the field. */
export function clampMark(mark: FieldMark, field: FieldSize = V5_FIELD): FieldMark {
  const kind: FieldMarkKind = mark.kind === 'piece' ? 'piece' : 'obstacle';
  const sized = clampMarkSize(kind, mark.w, mark.h);
  let w = Math.min(sized.w, field.width);
  let h = Math.min(sized.h, field.height);
  if (kind === 'piece') {
    const size = Math.min(w, h);
    w = size;
    h = size;
  }
  const rawX = Number.isFinite(mark.x) ? mark.x : field.width / 2;
  const rawY = Number.isFinite(mark.y) ? mark.y : field.height / 2;
  return {
    ...mark,
    kind,
    w,
    h,
    x: Math.round(clamp(rawX, Math.ceil(w / 2), Math.floor(field.width - w / 2))),
    y: Math.round(clamp(rawY, Math.ceil(h / 2), Math.floor(field.height - h / 2))),
  };
}

/** Make a default-size mark centered on a tapped field point, kept inside the field. */
export function markAtPoint(
  kind: FieldMarkKind,
  id: string,
  point: { x: number; y: number },
  field: FieldSize = V5_FIELD,
): FieldMark {
  const size = MARK_LIMITS[kind].default;
  return clampMark({ id, kind, x: point.x, y: point.y, w: size, h: size }, field);
}

/** Center of a mark's resize handle, just outside its bottom-right corner. */
export function markHandlePoint(mark: FieldMark): { x: number; y: number } {
  return { x: mark.x + mark.w / 2 + MARK_HANDLE_OFFSET, y: mark.y + mark.h / 2 + MARK_HANDLE_OFFSET };
}

/**
 * Pick the gesture for a pointer on a mark: resize only when the pointer is clearly closer
 * to the corner handle than to the mark center. This keeps drag usable when touch targets overlap.
 */
export function pickMarkGesture(mark: FieldMark, point: { x: number; y: number }): 'drag' | 'resize' {
  const handle = markHandlePoint(mark);
  const toHandle = Math.hypot(point.x - handle.x, point.y - handle.y);
  const toCenter = Math.hypot(point.x - mark.x, point.y - mark.y);
  return toHandle < toCenter * 0.7 ? 'resize' : 'drag';
}

/**
 * Pick the gesture for a pointer on a heading arrow: turn only when the pointer is closer
 * to the arrow tip than to the marker center. This keeps markers easy to drag when the
 * larger touch targets overlap.
 */
export function pickHeadingGesture(
  marker: { x: number; y: number },
  tip: { x: number; y: number },
  point: { x: number; y: number },
): 'turn' | 'move' {
  const toTip = Math.hypot(point.x - tip.x, point.y - tip.y);
  const toMarker = Math.hypot(point.x - marker.x, point.y - marker.y);
  return toTip < toMarker ? 'turn' : 'move';
}

/** Normalize an angle to 0 to 360 degrees, rounded to 0.1 degrees. */
export function normHeading(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let n = deg % 360;
  if (n < 0) n += 360;
  n = round1(n);
  if (n >= 360) n = 0;
  return n === 0 ? 0 : n;
}

/** Compass heading from one point to another. 0 = up, 90 = right, 180 = down, 270 = left. */
export function headingTo(from: { x: number; y: number }, to: { x: number; y: number }): number {
  return normHeading((Math.atan2(to.x - from.x, from.y - to.y) * 180) / Math.PI);
}

/** Heading the robot faces for a leg. A reverse leg faces away from its destination. */
export function legFacing(from: { x: number; y: number }, to: { x: number; y: number }, reverse = false): number {
  const travel = headingTo(from, to);
  return reverse ? normHeading(travel + 180) : travel;
}


/** Signed turn in degrees from one heading to another. Positive = right, negative = left. */
export function shortestTurn(from: number, to: number): number {
  const delta = ((to - from + 540) % 360) - 180;
  const d = delta === -180 ? 180 : delta;
  return round1(d) || 0;
}

export function describeTurn(direction: 'left' | 'right', degrees: number): string {
  return `Turn ${direction} ${formatNum(degrees)}°`;
}

export type StartPresetId = 'left' | 'center' | 'right';

/** One starting position preset on the bottom edge of the field. */
export interface StartPresetSpot {
  id: StartPresetId;
  label: string;
  x: number;
  y: number;
  heading: number;
}

/** Starting position presets from left to right along the bottom edge. */
export const START_PRESET_IDS: StartPresetId[] = ['left', 'center', 'right'];

/** Safe starting positions for a field: left, center, and right at the bottom, facing up. */
export function startPresets(field: FieldSize = V5_FIELD): StartPresetSpot[] {
  const y = clampCoord(field.height - 20, field.height);
  const xFor = (fraction: number) => clampCoord(field.width * fraction, field.width);
  return [
    { id: 'left', label: 'Left', x: xFor(1 / 6), y, heading: 0 },
    { id: 'center', label: 'Center', x: xFor(1 / 2), y, heading: 0 },
    { id: 'right', label: 'Right', x: xFor(5 / 6), y, heading: 0 },
  ];
}

/** Pick one starting position preset for a field. */
export function startPresetAt(field: FieldSize, id: StartPresetId): StartPresetSpot {
  return startPresets(field).find((spot) => spot.id === id) ?? startPresets(field)[1];
}

/** Which starting position preset the start point uses, or null after a drag or turn. */
export function activeStartPreset(
  plan: PathPlan,
  field: FieldSize = V5_FIELD,
  spots: StartPresetSpot[] = startPresets(field),
): StartPresetId | null {
  if (normHeading(plan.start.heading) !== 0) return null;
  const match = spots.find((spot) => Math.abs(spot.x - plan.start.x) < 0.5 && Math.abs(spot.y - plan.start.y) < 0.5);
  return match?.id ?? null;
}

/** Compass heading after a left-right mirror. */
export function mirrorHeading(heading: number): number {
  return normHeading(360 - normHeading(heading));
}

/** Mirror the start, route, turns, and marks left to right for the other color side. */
export function mirrorPathPlan(plan: PathPlan, field: FieldSize = V5_FIELD): PathPlan {
  return cleanPathPlan(
    {
      start: {
        x: field.width - plan.start.x,
        y: plan.start.y,
        heading: mirrorHeading(plan.start.heading),
      },
      waypoints: plan.waypoints.map((waypoint) => ({ ...waypoint, x: field.width - waypoint.x })),
      finalHeading: plan.finalHeading === null ? null : mirrorHeading(plan.finalHeading),
      marks: plan.marks.map((mark) => ({ ...mark, x: field.width - mark.x })),
    },
    field,
  );
}

export function defaultPathPlan(field: FieldSize = V5_FIELD): PathPlan {
  const x = clampCoord(field.width / 2, field.width);
  return {
    start: { x, y: clampCoord(field.height - 20, field.height), heading: 0 },
    waypoints: [{ id: 'wp-1', x, y: clampCoord(field.height - 68, field.height), ...defaultLegOptions() }],
    finalHeading: null,
    marks: [],
  };
}

/** Reset the start, waypoints, and turns. Field marks stay on the field. */
export function resetRoutePlan(plan: PathPlan, field: FieldSize = V5_FIELD): PathPlan {
  return { ...defaultPathPlan(field), marks: plan.marks };
}

/** Longest planner Undo history, in edits. */
export const PLAN_HISTORY_LIMIT = 40;

/** Undo and Redo stacks for route edits. Each entry is a clean copy of a route plan. */
export interface PlanHistory {
  past: PathPlan[];
  future: PathPlan[];
}

function copyPlanForHistory(plan: PathPlan): PathPlan {
  return {
    start: { ...plan.start },
    waypoints: plan.waypoints.map((waypoint) => ({ ...waypoint })),
    finalHeading: plan.finalHeading,
    marks: plan.marks.map((mark) => ({ ...mark })),
  };
}

export function createPlanHistory(): PlanHistory {
  return { past: [], future: [] };
}

/** Record the plan as it was before an edit. A new edit clears the Redo stack. */
export function recordPlanHistory(history: PlanHistory, plan: PathPlan): void {
  history.past.push(copyPlanForHistory(plan));
  if (history.past.length > PLAN_HISTORY_LIMIT) history.past.shift();
  history.future = [];
}

/** Step back one edit. Returns the restored plan, or null when there is nothing to undo. */
export function undoPlanHistory(history: PlanHistory, current: PathPlan): PathPlan | null {
  const entry = history.past.pop();
  if (!entry) return null;
  history.future.push(copyPlanForHistory(current));
  if (history.future.length > PLAN_HISTORY_LIMIT) history.future.shift();
  return copyPlanForHistory(entry);
}

/** Step forward one edit. Returns the restored plan, or null when there is nothing to redo. */
export function redoPlanHistory(history: PlanHistory, current: PathPlan): PathPlan | null {
  const entry = history.future.pop();
  if (!entry) return null;
  history.past.push(copyPlanForHistory(current));
  if (history.past.length > PLAN_HISTORY_LIMIT) history.past.shift();
  return copyPlanForHistory(entry);
}

/** Deep-copy a route with new waypoint and mark IDs so edits to the copy stay separate. */
export function copyPathPlan(plan: PathPlan, makeId: () => string, field: FieldSize = V5_FIELD): PathPlan {
  return cleanPathPlan(
    {
      start: { ...plan.start },
      waypoints: plan.waypoints.map((waypoint) => ({ ...waypoint, id: makeId() })),
      finalHeading: plan.finalHeading,
      marks: plan.marks.map((mark) => ({ ...mark, id: makeId() })),
    },
    field,
  );
}

/** Make a loaded value safe to use. Junk becomes the default plan; out-of-range values are clamped to the field. */
export function cleanPathPlan(value: unknown, field: FieldSize = V5_FIELD): PathPlan {
  if (!value || typeof value !== 'object') return defaultPathPlan(field);
  const raw = value as Record<string, unknown>;
  if (!raw.start && !Array.isArray(raw.waypoints) && !Array.isArray(raw.marks)) return defaultPathPlan(field);
  const def = defaultPathPlan(field);
  const startRaw = raw.start && typeof raw.start === 'object' ? (raw.start as Record<string, unknown>) : {};
  const startX = Number(startRaw.x);
  const startY = Number(startRaw.y);
  const startHeading = Number(startRaw.heading);
  const start = {
    x: Number.isFinite(startX) ? clampCoord(startX, field.width) : def.start.x,
    y: Number.isFinite(startY) ? clampCoord(startY, field.height) : def.start.y,
    heading: Number.isFinite(startHeading) ? normHeading(startHeading) : def.start.heading,
  };
  const waypoints: PathPoint[] = [];
  if (Array.isArray(raw.waypoints)) {
    for (const item of raw.waypoints) {
      if (waypoints.length >= MAX_WAYPOINTS) break;
      if (!item || typeof item !== 'object') continue;
      const w = item as Record<string, unknown>;
      const x = Number(w.x);
      const y = Number(w.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      let id = typeof w.id === 'string' && w.id.trim() ? w.id.trim().slice(0, 40) : '';
      if (!id || waypoints.some((p) => p.id === id)) id = `wp-${waypoints.length + 1}`;
      while (waypoints.some((p) => p.id === id)) id = `${id}-b`;
      waypoints.push({
        id,
        x: clampCoord(x, field.width),
        y: clampCoord(y, field.height),
        speed: clampLegSpeed(w.speed),
        reverse: w.reverse === true,
        rollingTurn: w.rollingTurn === true,
      });
    }
  }
  const rawFinal = raw.finalHeading;
  const finalHeading =
    waypoints.length > 0 && typeof rawFinal === 'number' && Number.isFinite(rawFinal) ? normHeading(rawFinal) : null;
  const marks: FieldMark[] = [];
  if (Array.isArray(raw.marks)) {
    for (const item of raw.marks) {
      if (marks.length >= MAX_MARKS) break;
      if (!item || typeof item !== 'object') continue;
      const m = item as Record<string, unknown>;
      if (m.kind !== 'obstacle' && m.kind !== 'piece') continue;
      const kind: FieldMarkKind = m.kind;
      const x = Number(m.x);
      const y = Number(m.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      let id = typeof m.id === 'string' && m.id.trim() ? m.id.trim().slice(0, 40) : '';
      if (!id || marks.some((p) => p.id === id)) id = `mark-${marks.length + 1}`;
      while (marks.some((p) => p.id === id)) id = `${id}-b`;
      marks.push(clampMark({ id, kind, x, y, w: Number(m.w), h: Number(m.h) }, field));
    }
  }
  return { start, waypoints, finalHeading, marks };
}

/** True when stored plan points or marks sit outside the safe bounds for the field. */
export function planOutsideField(value: unknown, field: FieldSize = V5_FIELD): boolean {
  if (!value || typeof value !== 'object') return false;
  const raw = value as Record<string, unknown>;
  const pointOutside = (point: unknown): boolean => {
    if (!point || typeof point !== 'object') return false;
    const p = point as Record<string, unknown>;
    const x = Number(p.x);
    const y = Number(p.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    return (
      x < PATH_MARGIN_IN || x > field.width - PATH_MARGIN_IN || y < PATH_MARGIN_IN || y > field.height - PATH_MARGIN_IN
    );
  };
  if (pointOutside(raw.start)) return true;
  if (Array.isArray(raw.waypoints) && raw.waypoints.some(pointOutside)) return true;
  if (Array.isArray(raw.marks)) {
    for (const item of raw.marks) {
      if (!item || typeof item !== 'object') continue;
      const m = item as Record<string, unknown>;
      if (m.kind !== 'obstacle' && m.kind !== 'piece') continue;
      const x = Number(m.x);
      const y = Number(m.y);
      const w = Number(m.w);
      const h = Number(m.h);
      if (![x, y, w, h].every(Number.isFinite)) continue;
      const size = clampMarkSize(m.kind, w, h);
      if (size.w > field.width || size.h > field.height) return true;
      if (
        x - size.w / 2 < 0 ||
        x + size.w / 2 > field.width ||
        y - size.h / 2 < 0 ||
        y + size.h / 2 > field.height
      ) {
        return true;
      }
    }
  }
  return false;
}

function markOrdinal(marks: FieldMark[], mark: FieldMark): number {
  const sameKind = marks.filter((m) => m.kind === mark.kind);
  const idx = sameKind.findIndex((m) => m.id === mark.id);
  return idx >= 0 ? idx + 1 : 1;
}

/** Full name of a mark, numbered within its own kind (Obstacle 1, Game piece 2). */
export function markLabel(marks: FieldMark[], mark: FieldMark): string {
  const noun = mark.kind === 'piece' ? 'Game piece' : 'Obstacle';
  return `${noun} ${markOrdinal(marks, mark)}`;
}

/** Short name shown inside a mark (O1, G2). */
export function markShortLabel(marks: FieldMark[], mark: FieldMark): string {
  return `${mark.kind === 'piece' ? 'G' : 'O'}${markOrdinal(marks, mark)}`;
}

function pointInMark(point: { x: number; y: number }, mark: FieldMark): boolean {
  if (mark.kind === 'piece') return Math.hypot(point.x - mark.x, point.y - mark.y) <= mark.w / 2;
  return Math.abs(point.x - mark.x) <= mark.w / 2 && Math.abs(point.y - mark.y) <= mark.h / 2;
}

function segmentHitsCircle(a: { x: number; y: number }, b: { x: number; y: number }, mark: FieldMark): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? clamp(((mark.x - a.x) * dx + (mark.y - a.y) * dy) / len2, 0, 1) : 0;
  const x = a.x + dx * t;
  const y = a.y + dy * t;
  return Math.hypot(x - mark.x, y - mark.y) <= mark.w / 2;
}

function segmentHitsRect(a: { x: number; y: number }, b: { x: number; y: number }, mark: FieldMark): boolean {
  const minX = mark.x - mark.w / 2;
  const maxX = mark.x + mark.w / 2;
  const minY = mark.y - mark.h / 2;
  const maxY = mark.y + mark.h / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  return clip(-dx, a.x - minX) && clip(dx, maxX - a.x) && clip(-dy, a.y - minY) && clip(dy, maxY - a.y);
}

function segmentHitsMark(a: { x: number; y: number }, b: { x: number; y: number }, mark: FieldMark): boolean {
  return mark.kind === 'piece' ? segmentHitsCircle(a, b, mark) : segmentHitsRect(a, b, mark);
}

/**
 * Find each marked object that the start point or a real drive leg touches.
 * Touching the edge counts as a hit. Each mark gives one warning, in route order.
 */
export function findRouteHits(plan: PathPlan, marks: FieldMark[]): RouteHit[] {
  const hits: RouteHit[] = [];
  if (!Array.isArray(marks) || marks.length === 0) return hits;
  const hitIds = new Set<string>();
  const addHit = (mark: FieldMark, where: 'start' | number) => {
    if (hitIds.has(mark.id)) return;
    hitIds.add(mark.id);
    const label = markLabel(marks, mark);
    const message =
      where === 'start'
        ? `Start point is inside ${label}.`
        : `The route drives through ${label} on the way to waypoint ${where}.`;
    hits.push({ markId: mark.id, kind: mark.kind, label, where, message });
  };
  for (const mark of marks) {
    if (pointInMark(plan.start, mark)) addHit(mark, 'start');
  }
  let cur = { x: plan.start.x, y: plan.start.y };
  for (let i = 0; i < plan.waypoints.length; i += 1) {
    const wp = plan.waypoints[i];
    if (Math.hypot(wp.x - cur.x, wp.y - cur.y) < MIN_LEG_IN) continue;
    for (const mark of marks) {
      if (!hitIds.has(mark.id) && segmentHitsMark(cur, wp, mark)) addHit(mark, i + 1);
    }
    cur = { x: wp.x, y: wp.y };
  }
  return hits;
}

/** True when two marked shapes overlap. Shapes may touch edge to edge. */
export function marksOverlap(a: FieldMark, b: FieldMark): boolean {
  return Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 0.001 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 - 0.001;
}

/** Resize a mark around its center from a resize-handle pointer position (field inches). */
export function resizeFieldMark(
  mark: FieldMark,
  p: { x: number; y: number },
  field: FieldSize = V5_FIELD,
): FieldMark {
  const limits = MARK_LIMITS[mark.kind];
  const maxW = Math.min(limits.max, 2 * Math.min(mark.x, field.width - mark.x));
  const maxH = Math.min(limits.max, 2 * Math.min(mark.y, field.height - mark.y));
  const hiW = Math.max(limits.min, maxW);
  const hiH = Math.max(limits.min, maxH);
  const wantW = Math.max(0, Math.abs(p.x - mark.x) - MARK_HANDLE_OFFSET) * 2;
  if (mark.kind === 'piece') {
    const want = Math.max(wantW, Math.max(0, Math.abs(p.y - mark.y) - MARK_HANDLE_OFFSET) * 2);
    const size = Math.round(clamp(want, limits.min, Math.max(limits.min, Math.min(hiW, hiH))));
    return { ...mark, w: size, h: size };
  }
  const wantH = Math.max(0, Math.abs(p.y - mark.y) - MARK_HANDLE_OFFSET) * 2;
  return {
    ...mark,
    w: Math.round(clamp(wantW, limits.min, hiW)),
    h: Math.round(clamp(wantH, limits.min, hiH)),
  };
}

function speedNote(speed: number): string {
  return speed === ROUTE_SPEED ? '' : ` at ${speed}%`;
}

function turnLabel(direction: 'left' | 'right', degrees: number, speed: number): string {
  return `${describeTurn(direction, degrees)}${speedNote(speed)}`;
}

function driveLabel(inches: number, direction: 'forward' | 'reverse', speed: number): string {
  return `Drive ${direction} ${formatNum(inches)} in.${speedNote(speed)}`;
}

function arcLabel(direction: 'left' | 'right', degrees: number, radius: number, speed: number): string {
  const arc = radius * Math.abs(degrees) * (Math.PI / 180);
  return `Rolling turn ${direction} ${formatNum(degrees)}° · ${formatNum(arc)} in. arc${speedNote(speed)}`;
}

/** Work out all turns and drives in the plan, using each leg's speed, reverse, and rolling-turn options. */
export function analyzeRoute(plan: PathPlan): RouteAnalysis {
  const steps: RouteStep[] = [];
  const pointCount = plan.waypoints.length + 1;
  const turnsAt: (TurnInfo | null)[] = Array.from({ length: pointCount }, () => null);
  const rollingNotes: (string | null)[] = Array.from({ length: plan.waypoints.length }, () => null);
  let heading = normHeading(plan.start.heading);
  let cur = { x: plan.start.x, y: plan.start.y };
  let totalInches = 0;
  let turnCount = 0;
  let driveCount = 0;
  let lastSpeed = ROUTE_SPEED;
  let prevReverse: boolean | null = null;
  let lastDrive: Extract<RouteStep, { kind: 'drive' }> | null = null;

  for (let i = 0; i < plan.waypoints.length; i += 1) {
    const wp = plan.waypoints[i];
    const options = legOptions(wp);
    const dist = Math.hypot(wp.x - cur.x, wp.y - cur.y);
    if (dist < MIN_LEG_IN) {
      if (options.rollingTurn) rollingNotes[i] = 'This leg is too short for a rolling turn.';
      continue;
    }
    const target = legFacing(cur, wp, options.reverse);
    const turn = shortestTurn(heading, target);
    const absTurn = Math.abs(turn);
    const turned = absTurn >= MIN_TURN_DEG;
    const direction: 'left' | 'right' | null = turned ? (turn > 0 ? 'right' : 'left') : null;

    let rolling = false;
    let rollTangent = 0;
    let rollRadius = 0;
    if (options.rollingTurn) {
      if (i === 0) rollingNotes[i] = 'Rolling turn starts on the second leg.';
      else if (!turned || !direction) rollingNotes[i] = 'There is no turn at the start of this leg.';
      else if (absTurn < ROLL_MIN_TURN_DEG) rollingNotes[i] = 'This turn is too small for a rolling turn.';
      else if (absTurn > ROLL_MAX_TURN_DEG) rollingNotes[i] = 'This turn is too sharp for a rolling turn.';
      else if (prevReverse !== options.reverse) rollingNotes[i] = 'Rolling turn needs the previous leg to drive the same way.';
      else if (!lastDrive) rollingNotes[i] = 'This leg is too short for a rolling turn.';
      else {
        const tangent = Math.min(ROLL_TANGENT_IN, lastDrive.inches * 0.45, dist * 0.45);
        const halfAngle = (absTurn * Math.PI) / 360;
        if (tangent < 0.75 || Math.tan(halfAngle) <= 0.0001) {
          rollingNotes[i] = 'This leg is too short for a rolling turn.';
        } else {
          rolling = true;
          rollTangent = tangent;
          rollRadius = Math.round((tangent / Math.tan(halfAngle)) * 1000) / 1000;
        }
      }
    }

    if (turned && direction) {
      turnsAt[i] = { direction, degrees: absTurn };
      if (rolling && lastDrive) {
        // A rolling turn replaces the last part of the incoming leg, the point turn, and the
        // first part of this leg with one curved arc. The arc starts and ends on the route lines.
        const oldInches = lastDrive.inches;
        const newInches = round1(Math.max(0, oldInches - rollTangent));
        totalInches += newInches - oldInches;
        lastDrive.inches = newInches;
        lastDrive.label = driveLabel(newInches, lastDrive.direction, lastDrive.speed);

        const arcInches = rollRadius * absTurn * (Math.PI / 180);
        steps.push({
          kind: 'arc',
          direction,
          degrees: absTurn,
          radius: rollRadius,
          speed: options.speed,
          reverse: options.reverse,
          legIndex: i,
          label: arcLabel(direction, absTurn, rollRadius, options.speed),
        });
        totalInches += arcInches;
        turnCount += 1;
        heading = target;

        const remaining = round1(Math.max(0, dist - rollTangent));
        const driveDirection = options.reverse ? 'reverse' : 'forward';
        const driveStep: Extract<RouteStep, { kind: 'drive' }> = {
          kind: 'drive',
          inches: remaining,
          direction: driveDirection,
          speed: options.speed,
          label: driveLabel(remaining, driveDirection, options.speed),
        };
        steps.push(driveStep);
        totalInches += remaining;
        lastDrive = driveStep;
        driveCount += 1;
        lastSpeed = options.speed;
        prevReverse = options.reverse;
        cur = { x: wp.x, y: wp.y };
        continue;
      }
      steps.push({
        kind: 'turn',
        direction,
        degrees: absTurn,
        speed: options.speed,
        label: turnLabel(direction, absTurn, options.speed),
      });
      heading = normHeading(heading + turn);
      turnCount += 1;
    } else {
      heading = target;
    }

    const inches = round1(dist);
    const driveDirection = options.reverse ? 'reverse' : 'forward';
    const driveStep: Extract<RouteStep, { kind: 'drive' }> = {
      kind: 'drive',
      inches,
      direction: driveDirection,
      speed: options.speed,
      label: driveLabel(inches, driveDirection, options.speed),
    };
    steps.push(driveStep);
    totalInches += inches;
    driveCount += 1;
    lastSpeed = options.speed;
    prevReverse = options.reverse;
    lastDrive = driveStep;
    cur = { x: wp.x, y: wp.y };
  }

  // A final turn only makes sense when the robot reaches at least one waypoint.
  if (plan.finalHeading !== null && driveCount > 0) {
    const turn = shortestTurn(heading, normHeading(plan.finalHeading));
    if (Math.abs(turn) >= MIN_TURN_DEG) {
      const direction = turn > 0 ? 'right' : 'left';
      const degrees = Math.abs(turn);
      turnsAt[pointCount - 1] = { direction, degrees };
      steps.push({
        kind: 'turn',
        direction,
        degrees,
        speed: lastSpeed,
        label: turnLabel(direction, degrees, lastSpeed),
      });
      heading = normHeading(heading + turn);
      turnCount += 1;
    }
  }

  return { steps, turnsAt, totalInches: round1(totalInches), turnCount, driveCount, rollingNotes };
}

export function buildRoute(plan: PathPlan): RouteStep[] {
  return analyzeRoute(plan).steps;
}

/**
 * Turn parsed steps into screen frames for the field dry run. x and y are field inches.
 * Hardware options scale the drive and turn times; the defaults keep the old times.
 */
export function buildRouteTimeline(plan: PathPlan, options?: HardwareOptions): RouteFrame[] {
  const { steps } = analyzeRoute(plan);
  if (steps.length === 0) return [];
  const platform = options?.platform ?? 'v5';
  const field = fieldForPlatform(platform);
  const hardware = resolveHardware(options?.hardware, platform);
  const scales = dryRunScales(hardware, platform);
  const startX = clamp(Number.isFinite(plan.start.x) ? plan.start.x : field.width / 2, 0, field.width);
  const startY = clamp(Number.isFinite(plan.start.y) ? plan.start.y : field.height / 2, 0, field.height);
  const frames: RouteFrame[] = [
    { x: round1(startX), y: round1(startY), heading: normHeading(plan.start.heading), label: 'Start position', duration: 450 },
  ];
  let x = startX;
  let y = startY;
  let heading = normHeading(plan.start.heading);
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const speedScale = ROUTE_SPEED / step.speed;
    if (step.kind === 'turn') {
      heading = normHeading(heading + (step.direction === 'right' ? step.degrees : -step.degrees));
      frames.push({
        x: round1(x),
        y: round1(y),
        heading,
        label: step.label,
        duration: scaleDuration(clamp(450 + step.degrees * 4, 450, 1300), scales.turn * speedScale),
      });
    } else if (step.kind === 'arc') {
      // A rolling turn is a circular arc that changes heading while the robot moves.
      const motionSign = step.reverse ? -1 : 1;
      const turnSign = step.direction === 'right' ? 1 : -1;
      const delta = turnSign * step.degrees * (Math.PI / 180);
      const startRad = (heading * Math.PI) / 180;
      const centerSide = motionSign * turnSign;
      const cx = x + centerSide * step.radius * Math.cos(startRad);
      const cy = y + centerSide * step.radius * Math.sin(startRad);
      const rx = x - cx;
      const ry = y - cy;
      const arcInches = step.radius * Math.abs(delta);
      const turnBase = clamp(450 + step.degrees * 4, 450, 1300) * scales.turn;
      const driveBase = clamp(500 + (arcInches / 6) * 120, 500, 1800) * scales.drive;
      const duration = scaleDuration(Math.max(turnBase, driveBase), speedScale);
      const pieces = Math.max(3, Math.min(8, Math.ceil(step.degrees / 30)));
      const pieceDuration = Math.max(1, Math.floor(duration / pieces));
      for (let p = 1; p <= pieces; p += 1) {
        const frac = p / pieces;
        const angle = delta * frac;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const px = cx + rx * cos - ry * sin;
        const py = cy + rx * sin + ry * cos;
        frames.push({
          x: round1(px),
          y: round1(py),
          heading: normHeading(heading + turnSign * step.degrees * frac),
          label: step.label,
          duration: p === pieces ? duration - pieceDuration * (pieces - 1) : pieceDuration,
        });
      }
      const cosEnd = Math.cos(delta);
      const sinEnd = Math.sin(delta);
      x = clamp(cx + rx * cosEnd - ry * sinEnd, 0, field.width);
      y = clamp(cy + rx * sinEnd + ry * cosEnd, 0, field.height);
      heading = normHeading(heading + turnSign * step.degrees);
    } else {
      const rad = (heading * Math.PI) / 180;
      const sign = step.direction === 'reverse' ? -1 : 1;
      x = clamp(x + Math.sin(rad) * step.inches * sign, 0, field.width);
      y = clamp(y - Math.cos(rad) * step.inches * sign, 0, field.height);
      frames.push({
        x: round1(x),
        y: round1(y),
        heading,
        label: step.label,
        duration: scaleDuration(clamp(500 + (step.inches / 6) * 120, 500, 1800), scales.drive * speedScale),
      });
    }
  }
  return frames;
}

/**
 * Build the VEXcode Python program for a route. It uses the robot's drive motors and gyro,
 * checks the ports, and returns issues when the robot or route is not ready.
 */
export function buildRouteCode(robot: Robot, plan: PathPlan): RouteCodeResult {
  const platform = robotPlatform(robot);
  const v5 = platform === 'v5';
  const hardware = resolveHardware(robot.hardware, platform);
  const driveValues = driveGeometryArgs(hardware, platform);
  const maxPorts = v5 ? V5_PORT_COUNT : PORT_COUNT;
  const platformLabel = v5 ? 'VEX V5' : 'VEX IQ (2nd gen)';
  const analysis = analyzeRoute(plan);
  const issues: RouteIssue[] = [];
  const assignments = resolveMotorRoles(robot);
  const left = assignments.find((a) => a.role === 'left');
  const right = assignments.find((a) => a.role === 'right');
  const request = `Path planner route (${plan.waypoints.length} waypoint${plan.waypoints.length === 1 ? '' : 's'}, ${analysis.turnCount} turn${analysis.turnCount === 1 ? '' : 's'}, ${formatNum(analysis.totalInches)} in).`;

  if (analysis.steps.length === 0) {
    issues.push({ level: 'error', message: 'Add a waypoint, or move a waypoint away from the last point, to make a route.' });
  }
  if (!left || !right) {
    let message: string;
    if (assignments.length === 0) message = 'This route needs two drive motors. Add two motors in the Builder.';
    else if (assignments.length === 1) message = 'The route needs two drive motors. Add a second motor in the Builder.';
    else message = 'The robot needs a left drive motor and a right drive motor. Set one motor to Left drive and one to Right drive in the Builder.';
    issues.push({ level: 'error', message });
  }

  const motorPort = (m: (typeof assignments)[number], role: 'left' | 'right'): number => {
    const raw = m.placed.port.trim();
    const n = portNumber(raw);
    if (!raw || !n) {
      issues.push({ level: 'error', message: `The ${role} drive motor (${m.placed.label}) has no Brain port. Set its port in the Builder.` });
      return 0;
    }
    if (n > maxPorts) {
      issues.push({ level: 'error', message: `The ${role} drive motor uses Port ${n}. ${platformLabel} has ports 1 to ${maxPorts}.` });
      return 0;
    }
    return n;
  };
  const leftPort = left ? motorPort(left, 'left') : 0;
  const rightPort = right ? motorPort(right, 'right') : 0;

  const reportedConflicts = new Set<number>();
  const portConflict = (port: number): boolean => {
    const owners = robot.parts.filter((p) => {
      const part = getPart(p.partId);
      return Boolean(part?.port) && portNumber(p.port) === port;
    });
    if (owners.length < 2) return false;
    if (!reportedConflicts.has(port)) {
      reportedConflicts.add(port);
      const names = owners.map((o) => o.label || getPart(o.partId)?.name || 'part').join(', ');
      issues.push({ level: 'error', message: `Port ${port} is shared by ${names}. Each part needs its own port. Set the ports in the Builder.` });
    }
    return true;
  };
  if (leftPort) portConflict(leftPort);
  if (rightPort) portConflict(rightPort);

  const gyros = robot.parts.filter((p) => p.partId === (v5 ? 'v5-inertial' : 'iq-gyro'));
  const gyroName = v5 ? 'Inertial Sensor' : 'Gyro Sensor';
  const gyroWarnings: string[] = [];
  let gyroPort = 0;
  for (const gyro of gyros) {
    const raw = gyro.port.trim();
    const gPort = portNumber(raw);
    const gLabel = gyro.label || gyroName;
    if (!raw || !gPort) {
      gyroWarnings.push(`The ${gLabel} has no Brain port. The code uses DriveTrain without a gyro.`);
    } else if (gPort > maxPorts) {
      gyroWarnings.push(`The ${gLabel} uses Port ${gPort}. ${platformLabel} has ports 1 to ${maxPorts}. The code uses DriveTrain without a gyro.`);
    } else if (portConflict(gPort)) {
      // Shared port error already added. The code is blocked until the port is free.
    } else {
      gyroPort = gPort;
      break;
    }
  }
  if (!gyroPort && gyroWarnings.length > 0) {
    for (const message of gyroWarnings) issues.push({ level: 'warn', message });
  }

  for (const item of checkRobot(robot)) {
    if (['brain-none', 'brain-many', 'brain-v5', 'brain-iq', 'battery-v5', 'mixed-kits'].includes(item.id)) {
      issues.push({ level: item.level, message: `${item.title}. ${item.detail}` });
    }
  }

  for (const hit of findRouteHits(plan, plan.marks)) {
    issues.push({ level: 'warn', message: hit.message });
  }

  const ok = issues.every((issue) => issue.level !== 'error');
  if (!ok || !left || !right || !leftPort || !rightPort) {
    return { ok: false, code: '', issues, request };
  }

  const portRef = (n: number) => `Ports.PORT${n}`;
  const gearArg = motorGearArg(hardware, platform);
  const motorCtor = (n: number, reverse: boolean) =>
    `Motor(${portRef(n)}, ${gearArg}, ${reverse ? 'True' : 'False'})`;
  const robotLine = (robot.name || 'Untitled Robot').replace(/[\r\n]+/g, ' ').trim();
  const lines: string[] = [];
  lines.push(`# ${platformName(platform)} - autonomous route from the VEX Lab Path planner for "${robotLine}"`);
  lines.push(`# Route: ${analysis.driveCount} drive(s), ${analysis.turnCount} turn(s), ${formatNum(analysis.totalInches)} in. total`);
  lines.push('# Paste this into a new VEXcode Python project. Do not also add the same');
  lines.push('# devices in the Devices window, or the robot will define them twice.');
  lines.push('from vex import *');
  lines.push('');
  lines.push('brain = Brain()');
  lines.push(
    `left_motor = ${motorCtor(leftPort, hardware.reverseLeft)}${reversedComment('left', hardware.reverseLeft)}`,
  );
  lines.push(
    `right_motor = ${motorCtor(rightPort, hardware.reverseRight)}${reversedComment('right', hardware.reverseRight)}`,
  );
  if (gyroPort) {
    lines.push(v5 ? `gyro = Inertial(${portRef(gyroPort)})` : `gyro = Gyro(${portRef(gyroPort)})`);
    lines.push(`drivetrain = SmartDrive(left_motor, right_motor, gyro, ${driveValues})`);
  } else {
    lines.push(`drivetrain = DriveTrain(left_motor, right_motor, ${driveValues})`);
  }
  if (gyroPort) {
    lines.push('');
    lines.push('gyro.calibrate()  # Keep the robot still during calibration.');
  }
  lines.push('');
  for (const step of analysis.steps) {
    if (step.kind === 'turn') {
      lines.push(
        `drivetrain.turn_for(${step.direction === 'right' ? 'RIGHT' : 'LEFT'}, ${formatNum(step.degrees)}, DEGREES, ${formatNum(step.speed)}, PERCENT)`,
      );
    } else if (step.kind === 'arc') {
      // A rolling turn spins the two drive motors different distances at the same speed.
      const radians = step.degrees * (Math.PI / 180);
      const turnSign = step.direction === 'right' ? 1 : -1;
      const motionSign = step.reverse ? -1 : 1;
      const centerInches = motionSign * step.radius * radians;
      const halfTrackInches = hardware.trackWidth / 25.4 / 2;
      const leftInches = centerInches + halfTrackInches * turnSign * radians;
      const rightInches = centerInches - halfTrackInches * turnSign * radians;
      const wheelDegrees = (inches: number) =>
        (Math.abs(inches) * 25.4 * 360 * hardware.gearRatio) / hardware.wheelSize;
      const leftDeg = wheelDegrees(leftInches);
      const rightDeg = wheelDegrees(rightInches);
      const motorCall = (name: 'left' | 'right', inches: number, deg: number, wait: boolean) => {
        // A reversed motor flips the direction of every spin command.
        const reversed = name === 'left' ? hardware.reverseLeft : hardware.reverseRight;
        const forward = (inches >= 0) !== reversed;
        return `${name}_motor.spin_for(${forward ? 'FORWARD' : 'REVERSE'}, ${formatNum(deg)}, DEGREES, ${formatNum(step.speed)}, PERCENT${wait ? '' : ', False'})`;
      };
      lines.push(
        `# Rolling turn ${step.direction} ${formatNum(step.degrees)}° around a ${formatNum(step.radius)} in. radius`,
      );
      // Start the shorter spin without waiting, then let the longer spin finish.
      if (leftDeg >= rightDeg) {
        if (rightDeg > 0.05) lines.push(motorCall('right', rightInches, rightDeg, false));
        if (leftDeg > 0.05) lines.push(motorCall('left', leftInches, leftDeg, true));
      } else {
        if (leftDeg > 0.05) lines.push(motorCall('left', leftInches, leftDeg, false));
        if (rightDeg > 0.05) lines.push(motorCall('right', rightInches, rightDeg, true));
      }
    } else {
      lines.push(
        `drivetrain.drive_for(${step.direction === 'reverse' ? 'REVERSE' : 'FORWARD'}, ${formatNum(step.inches)}, INCHES, ${formatNum(step.speed)}, PERCENT)`,
      );
    }
  }
  lines.push('drivetrain.stop()');
  lines.push('brain.screen.print("Route done")');
  return { ok: true, code: lines.join('\n'), issues, request };
}
