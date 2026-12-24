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
import type { Robot } from './types';

/** The planner field is a 12 ft square VEX field. All plan coordinates are inches from the top-left corner. */
export const FIELD_IN = 144;
/** Grid square size on the field view, in inches. */
export const FIELD_CELL_IN = 12;
/** Empty space around the field in the SVG viewBox, for handles that extend past the field edge. */
export const FIELD_PAD = 10;
export const FIELD_VIEW = FIELD_IN + FIELD_PAD * 2;
/** Plan points stay this far from the field edge. */
export const PATH_MARGIN_IN = 12;
export const MAX_WAYPOINTS = 8;
export const MAX_MARKS = 12;
export const MIN_LEG_IN = 1;
export const MIN_TURN_DEG = 0.5;
export const ROUTE_SPEED = 50;

export interface PathPoint {
  id: string;
  x: number;
  y: number;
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
  | { kind: 'turn'; direction: 'left' | 'right'; degrees: number; label: string }
  | { kind: 'drive'; inches: number; label: string };

export interface RouteAnalysis {
  steps: RouteStep[];
  /** Turn made at each point before the next leg. Index 0 is the start, then each waypoint. */
  turnsAt: (TurnInfo | null)[];
  totalInches: number;
  turnCount: number;
  driveCount: number;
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

export function clampCoord(n: number): number {
  if (!Number.isFinite(n)) return FIELD_IN / 2;
  return Math.round(clamp(n, PATH_MARGIN_IN, FIELD_IN - PATH_MARGIN_IN));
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
export function clampMark(mark: FieldMark): FieldMark {
  const kind: FieldMarkKind = mark.kind === 'piece' ? 'piece' : 'obstacle';
  const { w, h } = clampMarkSize(kind, mark.w, mark.h);
  const rawX = Number.isFinite(mark.x) ? mark.x : FIELD_IN / 2;
  const rawY = Number.isFinite(mark.y) ? mark.y : FIELD_IN / 2;
  return {
    ...mark,
    kind,
    w,
    h,
    x: Math.round(clamp(rawX, Math.ceil(w / 2), Math.floor(FIELD_IN - w / 2))),
    y: Math.round(clamp(rawY, Math.ceil(h / 2), Math.floor(FIELD_IN - h / 2))),
  };
}

/** Make a default-size mark centered on a tapped field point, kept inside the field. */
export function markAtPoint(kind: FieldMarkKind, id: string, point: { x: number; y: number }): FieldMark {
  const size = MARK_LIMITS[kind].default;
  return clampMark({ id, kind, x: point.x, y: point.y, w: size, h: size });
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

/** Signed turn in degrees from one heading to another. Positive = right, negative = left. */
export function shortestTurn(from: number, to: number): number {
  const delta = ((to - from + 540) % 360) - 180;
  const d = delta === -180 ? 180 : delta;
  return round1(d) || 0;
}

export function describeTurn(direction: 'left' | 'right', degrees: number): string {
  return `Turn ${direction} ${formatNum(degrees)}°`;
}

export function defaultPathPlan(): PathPlan {
  return {
    start: { x: 72, y: 124, heading: 0 },
    waypoints: [{ id: 'wp-1', x: 72, y: 76 }],
    finalHeading: null,
    marks: [],
  };
}

/** Reset the start, waypoints, and turns. Field marks stay on the field. */
export function resetRoutePlan(plan: PathPlan): PathPlan {
  return { ...defaultPathPlan(), marks: plan.marks };
}

/** Deep-copy a route with new waypoint and mark IDs so edits to the copy stay separate. */
export function copyPathPlan(plan: PathPlan, makeId: () => string): PathPlan {
  return cleanPathPlan({
    start: { ...plan.start },
    waypoints: plan.waypoints.map((waypoint) => ({ ...waypoint, id: makeId() })),
    finalHeading: plan.finalHeading,
    marks: plan.marks.map((mark) => ({ ...mark, id: makeId() })),
  });
}

/** Make a loaded value safe to use. Junk becomes the default plan; out-of-range values are clamped. */
export function cleanPathPlan(value: unknown): PathPlan {
  if (!value || typeof value !== 'object') return defaultPathPlan();
  const raw = value as Record<string, unknown>;
  if (!raw.start && !Array.isArray(raw.waypoints) && !Array.isArray(raw.marks)) return defaultPathPlan();
  const def = defaultPathPlan();
  const startRaw = raw.start && typeof raw.start === 'object' ? (raw.start as Record<string, unknown>) : {};
  const startX = Number(startRaw.x);
  const startY = Number(startRaw.y);
  const startHeading = Number(startRaw.heading);
  const start = {
    x: Number.isFinite(startX) ? clampCoord(startX) : def.start.x,
    y: Number.isFinite(startY) ? clampCoord(startY) : def.start.y,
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
      waypoints.push({ id, x: clampCoord(x), y: clampCoord(y) });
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
      marks.push(clampMark({ id, kind, x, y, w: Number(m.w), h: Number(m.h) }));
    }
  }
  return { start, waypoints, finalHeading, marks };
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
export function resizeFieldMark(mark: FieldMark, p: { x: number; y: number }): FieldMark {
  const limits = MARK_LIMITS[mark.kind];
  const maxW = Math.min(limits.max, 2 * Math.min(mark.x, FIELD_IN - mark.x));
  const maxH = Math.min(limits.max, 2 * Math.min(mark.y, FIELD_IN - mark.y));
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

/** Work out all turns and drives in the plan. */
export function analyzeRoute(plan: PathPlan): RouteAnalysis {
  const steps: RouteStep[] = [];
  const pointCount = plan.waypoints.length + 1;
  const turnsAt: (TurnInfo | null)[] = Array.from({ length: pointCount }, () => null);
  let heading = normHeading(plan.start.heading);
  let cur = { x: plan.start.x, y: plan.start.y };
  let totalInches = 0;
  let turnCount = 0;
  let driveCount = 0;

  for (let i = 0; i < plan.waypoints.length; i += 1) {
    const wp = plan.waypoints[i];
    const dist = Math.hypot(wp.x - cur.x, wp.y - cur.y);
    if (dist < MIN_LEG_IN) continue;
    const target = headingTo(cur, wp);
    const turn = shortestTurn(heading, target);
    if (Math.abs(turn) >= MIN_TURN_DEG) {
      const direction = turn > 0 ? 'right' : 'left';
      const degrees = Math.abs(turn);
      turnsAt[i] = { direction, degrees };
      steps.push({ kind: 'turn', direction, degrees, label: describeTurn(direction, degrees) });
      heading = normHeading(heading + turn);
      turnCount += 1;
    } else {
      heading = target;
    }
    const inches = round1(dist);
    steps.push({ kind: 'drive', inches, label: `Drive forward ${formatNum(inches)} in.` });
    totalInches += inches;
    driveCount += 1;
    cur = { x: wp.x, y: wp.y };
  }

  // A final turn only makes sense when the robot reaches at least one waypoint.
  if (plan.finalHeading !== null && driveCount > 0) {
    const turn = shortestTurn(heading, normHeading(plan.finalHeading));
    if (Math.abs(turn) >= MIN_TURN_DEG) {
      const direction = turn > 0 ? 'right' : 'left';
      const degrees = Math.abs(turn);
      turnsAt[pointCount - 1] = { direction, degrees };
      steps.push({ kind: 'turn', direction, degrees, label: describeTurn(direction, degrees) });
      heading = normHeading(heading + turn);
      turnCount += 1;
    }
  }

  return { steps, turnsAt, totalInches: round1(totalInches), turnCount, driveCount };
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
  const hardware = resolveHardware(options?.hardware, platform);
  const scales = dryRunScales(hardware, platform);
  const frames: RouteFrame[] = [{ x: round1(plan.start.x), y: round1(plan.start.y), heading: normHeading(plan.start.heading), label: 'Start position', duration: 450 }];
  let x = plan.start.x;
  let y = plan.start.y;
  let heading = normHeading(plan.start.heading);
  for (const step of steps) {
    if (step.kind === 'turn') {
      heading = normHeading(heading + (step.direction === 'right' ? step.degrees : -step.degrees));
      frames.push({
        x: round1(x),
        y: round1(y),
        heading,
        label: step.label,
        duration: scaleDuration(clamp(450 + step.degrees * 4, 450, 1300), scales.turn),
      });
    } else {
      const rad = (heading * Math.PI) / 180;
      x = clamp(x + Math.sin(rad) * step.inches, 0, FIELD_IN);
      y = clamp(y - Math.cos(rad) * step.inches, 0, FIELD_IN);
      frames.push({
        x: round1(x),
        y: round1(y),
        heading,
        label: step.label,
        duration: scaleDuration(clamp(500 + (step.inches / 6) * 120, 500, 1800), scales.drive),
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
        `drivetrain.turn_for(${step.direction === 'right' ? 'RIGHT' : 'LEFT'}, ${formatNum(step.degrees)}, DEGREES, ${ROUTE_SPEED}, PERCENT)`,
      );
    } else {
      lines.push(`drivetrain.drive_for(FORWARD, ${formatNum(step.inches)}, INCHES, ${ROUTE_SPEED}, PERCENT)`);
    }
  }
  lines.push('drivetrain.stop()');
  lines.push('brain.screen.print("Route done")');
  return { ok: true, code: lines.join('\n'), issues, request };
}
