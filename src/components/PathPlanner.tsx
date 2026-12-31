import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { Robot } from '../types';
import { downloadText, safeFilename } from '../backup';
import { loadState, newId } from '../storage';
import {
  FIELD_CELL_IN,
  FIELD_PAD,
  LEG_SPEED_MAX,
  LEG_SPEED_MIN,
  LEG_SPEED_STEP,
  MARK_HANDLE_OFFSET,
  MAX_MARKS,
  MAX_WAYPOINTS,
  activeStartPreset,
  analyzeRoute,
  buildRouteCode,
  buildRouteTimeline,
  clampLegSpeed,
  clampMark,
  clampPoint,
  cleanPathPlan,
  copyPathPlan,
  createPlanHistory,
  defaultLegOptions,
  defaultPathPlan,
  fieldForPlatform,
  findRouteHits,
  formatNum,
  headingTo,
  legFacing,
  legOptions,
  markAtPoint,
  markHandlePoint,
  markLabel,
  markShortLabel,
  mirrorPathPlan,
  normHeading,
  pickHeadingGesture,
  pickMarkGesture,
  recordPlanHistory,
  redoPlanHistory,
  resetRoutePlan,
  resizeFieldMark,
  startPresets,
  undoPlanHistory,
} from '../pathPlan';
import type { FieldMarkKind, FieldSize, LegOptions, PlanHistory, PathPlan, RouteHit, StartPresetId } from '../pathPlan';
import {
  MAX_NAMED_ROUTES,
  ROUTE_NAME_MAX,
  buildRouteFile,
  loadPathBookReport,
  nextDuplicateRouteName,
  nextRouteName,
  parseRouteFile,
  savePathBook,
  uniqueRouteName,
} from '../pathStore';
import type { NamedPathRoute, PathRouteBook } from '../pathStore';
import {
  ROUTE_TRASH_RETENTION_DAYS,
  addRouteTrashEntry,
  clearRouteTrash,
  loadRouteTrash,
  planRouteRestore,
  removeRouteFromTrash,
  routeTrashDaysLeft,
} from '../routeTrash';
import type { RouteTrashEntry } from '../routeTrash';
import { robotPlatform } from '../codegen';
import { hardwareNote, resolveHardware } from '../hardware';
import { useDryRun } from '../builder/useDryRun';
import { DryRunBar } from './DryRunBar';
import { CodeBlock } from './CodeBlock';
import './routeTrash.css';

interface Props {
  robot: Robot;
  onSaveProgram: (code: string, request: string) => boolean;
  onOpenBuilder: () => void;
  onNotify?: (text: string) => void;
  /** Called when a route dry run starts, so the guide can mark its dry run step done. */
  onRouteDryRun?: () => void;
}

type DragTarget =
  | { kind: 'start' }
  | { kind: 'waypoint'; id: string }
  | { kind: 'start-heading' }
  | { kind: 'turn'; id: string; radius?: number }
  | { kind: 'mark'; id: string }
  | { kind: 'mark-resize'; id: string };

const START_HANDLE_IN = 12;
const TURN_HANDLE_IN = 11;
/** Short arrows keep handles apart from the next waypoint marker on short legs. */
const MIN_HANDLE_IN = 5.4;
const HANDLE_HIT_R = 5;
const MARKER_HIT_R = 7.5;
const RESIZE_HIT_R = 5.2;
/** Smallest touch target in CSS pixels for drag and resize controls. */
const MIN_TOUCH_TARGET_PX = 44;

const PLACING_COPY = {
  obstacle: { article: 'an', noun: 'obstacle', button: '+ Obstacle' },
  piece: { article: 'a', noun: 'game piece', button: '+ Game piece' },
} satisfies Record<FieldMarkKind, { article: 'a' | 'an'; noun: string; button: string }>;
const PLACING_KINDS = Object.keys(PLACING_COPY) as FieldMarkKind[];

/** Keep a handle's hit circle clear of its own marker and the next marker at the other end of the leg. */
function handleHitRadius(len: number, legLen: number): number {
  return Math.min(HANDLE_HIT_R, Math.max(2, Math.min(len, legLen - len) - 1));
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/** A point along a heading, in field inches. */
function along(point: { x: number; y: number }, heading: number, length: number): { x: number; y: number } {
  const rad = (heading * Math.PI) / 180;
  return { x: point.x + Math.sin(rad) * length, y: point.y - Math.cos(rad) * length };
}

/** One clear warning sentence for a set of route hits, before a save or dry run. */
function hitWarning(hits: RouteHit[], ending: string): string {
  if (hits.length === 1) {
    const hit = hits[0];
    return `${hit.message} Move ${hit.where === 'start' ? 'the start point' : 'the route'} or the mark ${ending}.`;
  }
  const startHits = hits.filter((hit) => hit.where === 'start');
  const legHits = hits.length - startHits.length;
  if (startHits.length > 0) {
    const inside = startHits.length === 1 ? startHits[0].label : `${startHits.length} marked objects`;
    if (legHits === 0) return `The start point is inside ${inside}. Move the start point or the marks ${ending}.`;
    return `The start point is inside ${inside}, and the route hits ${legHits} more marked object${legHits === 1 ? '' : 's'}. Move the start point, route, or marks ${ending}.`;
  }
  return `The route drives through ${hits.length} marked objects. Move the route or the marks ${ending}.`;
}

const ROUTE_STORAGE_ERROR =
  'This tab is read-only, or browser storage is blocked or full. Route changes are not saved. Free up space or allow storage, then try again.';

function cleanRouteName(value: string, fallback: string): string {
  return value.trim().slice(0, ROUTE_NAME_MAX) || fallback;
}

/** Short date and time for a deleted route. */
function deletedWhen(ts: number): string {
  const date = new Date(ts);
  return (
    date.toLocaleDateString([], { month: 'short', day: 'numeric' }) +
    ' ' +
    date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  );
}

function routeWithDraft(
  routes: NamedPathRoute[],
  activeId: string,
  name: string,
  plan: PathPlan,
  field: FieldSize,
): NamedPathRoute[] {
  return routes.map((route) => (route.id === activeId ? { ...route, name, plan: cleanPathPlan(plan, field) } : route));
}

/** Speed box that lets the user type a value, then clamps it when the box loses focus. */
function LegSpeedInput({ speed, label, onChange }: { speed: number; label: string; onChange: (speed: number) => void }) {
  const [draft, setDraft] = useState(String(speed));

  useEffect(() => {
    setDraft(String(speed));
  }, [speed]);

  function commit(raw: string) {
    if (raw.trim() === '') {
      setDraft(String(speed));
      return;
    }
    const next = clampLegSpeed(Number(raw), speed);
    setDraft(String(next));
    if (next !== speed) onChange(next);
  }

  return (
    <input
      className="planner-leg-speed-input"
      type="number"
      inputMode="numeric"
      min={LEG_SPEED_MIN}
      max={LEG_SPEED_MAX}
      step={LEG_SPEED_STEP}
      value={draft}
      aria-label={label}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const n = Number(raw);
        if (raw.trim() !== '' && Number.isFinite(n) && n >= LEG_SPEED_MIN && n <= LEG_SPEED_MAX) {
          const next = clampLegSpeed(n, speed);
          if (next !== speed) onChange(next);
        }
      }}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export function PathPlanner({ robot, onSaveProgram, onOpenBuilder, onNotify, onRouteDryRun }: Props) {
  const platform = robotPlatform(robot);
  const field = fieldForPlatform(platform);
  const fieldViewW = field.width + FIELD_PAD * 2;
  const fieldViewH = field.height + FIELD_PAD * 2;
  const [initialLoad] = useState(() => loadPathBookReport(robot.id, field));
  const initialBook = initialLoad.book;
  const fieldNotice = initialLoad.adjusted
    ? `Saved routes that went outside the ${field.label} field were moved inside.`
    : null;
  const [routes, setRoutes] = useState<NamedPathRoute[]>(initialBook.routes);
  const [activeId, setActiveId] = useState(initialBook.activeId);
  const firstRoute = initialBook.routes.find((route) => route.id === initialBook.activeId) ?? initialBook.routes[0];
  const [plan, setPlan] = useState<PathPlan>(firstRoute.plan);
  const [routeName, setRouteName] = useState(firstRoute.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletedRoutes, setDeletedRoutes] = useState<RouteTrashEntry[]>(() => loadRouteTrash(robot.id));
  const [deletedOpen, setDeletedOpen] = useState(false);
  const [confirmPurgeId, setConfirmPurgeId] = useState<string | null>(null);
  const [placingMark, setPlacingMark] = useState<FieldMarkKind | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [fieldScale, setFieldScale] = useState(4);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const routeFileRef = useRef<HTMLInputElement | null>(null);
  const dragRef = useRef<DragTarget | null>(null);
  // A touch tap waits for pointerup, so a swipe that scrolls the page adds nothing.
  const fieldTapRef = useRef<{ pointerId: number; x: number; y: number; point: { x: number; y: number } } | null>(null);
  const pendingMarkFocusRef = useRef<string | null>(null);
  const dryRun = useDryRun();
  const planRef = useRef(plan);
  planRef.current = plan;
  const historyRef = useRef<PlanHistory>(createPlanHistory());
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
  const dragStartPlanRef = useRef<PathPlan | null>(null);
  const undoRef = useRef<() => void>(() => {});
  const redoRef = useRef<() => void>(() => {});
  undoRef.current = undoPlan;
  redoRef.current = redoPlan;

  useEffect(() => {
    // Runs once for the loaded book. Later changes are saved by their route actions.
    if (!savePathBook(robot.id, { activeId, routes }, field)) setStorageError(ROUTE_STORAGE_ERROR);
  }, []);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const update = () => {
      const width = svg.getBoundingClientRect().width;
      if (width > 0) setFieldScale(width / fieldViewW);
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(svg);
    return () => observer.disconnect();
  }, [fieldViewW]);

  const analysis = analyzeRoute(plan);
  const points = [plan.start, ...plan.waypoints];
  const codeResult = buildRouteCode(robot, plan);
  const hits = findRouteHits(plan, plan.marks);
  const hitMarkIds = new Set(hits.map((hit) => hit.markId));
  const canDryRun = analysis.steps.length > 0;
  const canAdd = plan.waypoints.length < MAX_WAYPOINTS;
  const canAddMark = plan.marks.length < MAX_MARKS;
  const finalTurn = plan.waypoints.length > 0 ? analysis.turnsAt[analysis.turnsAt.length - 1] : null;
  const firstError = codeResult.issues.find((issue) => issue.level === 'error')?.message;
  const routeSummary = `${plan.waypoints.length} waypoint${plan.waypoints.length === 1 ? '' : 's'} · ${analysis.turnCount} turn${analysis.turnCount === 1 ? '' : 's'} · ${formatNum(analysis.totalInches)} in`;
  const activeRoute = routes.find((route) => route.id === activeId) ?? routes[0];
  const cleanPlan = cleanPathPlan(plan, field);
  const dirty = routeName !== activeRoute.name || JSON.stringify(cleanPlan) !== JSON.stringify(activeRoute.plan);
  const presetSpots = startPresets(field);
  const activePreset = activeStartPreset(plan, field, presetSpots);
  const canMirror = JSON.stringify(mirrorPathPlan(plan, field)) !== JSON.stringify(cleanPlan);
  const activeDisplayName = routeName.trim() || 'Unnamed route';
  const atRouteLimit = routes.length >= MAX_NAMED_ROUTES;
  const placing = placingMark ? { kind: placingMark, ...PLACING_COPY[placingMark] } : null;

  const latestRouteRef = useRef({ routes, activeId, plan, routeName, dirty });
  latestRouteRef.current = { routes, activeId, plan, routeName, dirty };
  const robotIdRef = useRef(robot.id);
  robotIdRef.current = robot.id;
  const notifyRef = useRef(onNotify);
  notifyRef.current = onNotify;

  useEffect(() => {
    setPlacingMark(null);
  }, [activeId]);

  useEffect(() => {
    if (!placingMark) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setPlacingMark(null);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [placingMark]);

  // Ctrl/Cmd+Z steps back one route edit. Ctrl/Cmd+Shift+Z or Ctrl+Y steps forward.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      // A dialog on top, such as Restore points or Trash, handles its own keys.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const key = e.key.toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redoRef.current();
        else undoRef.current();
      } else if (key === 'y' && !e.shiftKey) {
        e.preventDefault();
        redoRef.current();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const id = pendingMarkFocusRef.current;
    if (!id) return;
    pendingMarkFocusRef.current = null;
    svgRef.current?.querySelector<SVGElement>(`[data-mark-id="${id}"]`)?.focus();
  }, [plan.marks]);

  useEffect(() => {
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (!latestRouteRef.current.dirty) return;
      e.preventDefault();
      e.returnValue = '';
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  useEffect(() => {
    return () => {
      const latest = latestRouteRef.current;
      if (!latest.dirty) return;
      const saved = latest.routes.find((route) => route.id === latest.activeId);
      if (!saved) return;
      // Do not bring routes back if the robot was deleted.
      if (!loadState().robots.some((r) => r.id === robotIdRef.current)) return;
      const name = cleanRouteName(latest.routeName, saved.name);
      const nextRoutes = routeWithDraft(latest.routes, latest.activeId, name, latest.plan, field);
      if (!savePathBook(robotIdRef.current, { activeId: latest.activeId, routes: nextRoutes }, field)) {
        notifyRef.current?.('Could not save your route changes before leaving. This tab is read-only, or browser storage is blocked or full.');
      }
    };
  }, []);

  function persistBook(nextRoutes: NamedPathRoute[], nextActiveId: string): boolean {
    const ok = savePathBook(robot.id, { activeId: nextActiveId, routes: nextRoutes }, field);
    setStorageError(ok ? null : ROUTE_STORAGE_ERROR);
    return ok;
  }

  function applyPlan(next: PathPlan) {
    planRef.current = next;
    setPlan(next);
  }

  function refreshHistory() {
    setHistoryState({
      canUndo: historyRef.current.past.length > 0,
      canRedo: historyRef.current.future.length > 0,
    });
  }

  function recordBefore(before: PathPlan) {
    recordPlanHistory(historyRef.current, before);
    refreshHistory();
  }

  function resetHistory() {
    historyRef.current = createPlanHistory();
    refreshHistory();
  }

  function commit(updater: (prev: PathPlan) => PathPlan) {
    if (dryRun.bar) dryRun.close();
    setPlacingMark(null);
    const prev = planRef.current;
    const next = updater(prev);
    if (next === prev) return;
    recordBefore(prev);
    applyPlan(next);
  }

  function undoPlan() {
    const restored = undoPlanHistory(historyRef.current, planRef.current);
    if (!restored) return;
    refreshHistory();
    if (dryRun.bar) dryRun.close();
    setPlacingMark(null);
    setConfirmDelete(false);
    applyPlan(restored);
  }

  function redoPlan() {
    const restored = redoPlanHistory(historyRef.current, planRef.current);
    if (!restored) return;
    refreshHistory();
    if (dryRun.bar) dryRun.close();
    setPlacingMark(null);
    setConfirmDelete(false);
    applyPlan(restored);
  }

  function saveRoute() {
    const cleanName = routeName.trim().slice(0, ROUTE_NAME_MAX);
    if (!cleanName) {
      onNotify?.('Enter a route name before you save.');
      return;
    }
    if (!dirty) return;
    const nextRoutes = routeWithDraft(routes, activeId, cleanName, plan, field);
    if (!persistBook(nextRoutes, activeId)) {
      onNotify?.('Could not save this route. This tab is read-only, or browser storage is blocked or full.');
      return;
    }
    setRoutes(nextRoutes);
    setRouteName(cleanName);
    setConfirmDelete(false);
    onNotify?.(`Saved route “${cleanName}”.`);
  }

  function switchRoute(id: string) {
    if (id === activeId) return;
    const target = routes.find((route) => route.id === id);
    if (!target) return;
    if (dirty) {
      const savedName = cleanRouteName(routeName, activeRoute.name);
      const nextRoutes = routeWithDraft(routes, activeId, savedName, plan, field);
      if (!persistBook(nextRoutes, target.id)) {
        onNotify?.(`Could not save “${savedName}” before switching. This tab is read-only, or browser storage is blocked or full.`);
        return;
      }
      if (dryRun.bar) dryRun.close();
      setRoutes(nextRoutes);
      setActiveId(target.id);
      applyPlan(target.plan);
      resetHistory();
      setRouteName(target.name);
      setConfirmDelete(false);
      onNotify?.(`Saved “${savedName}” and switched to “${target.name}”.`);
      return;
    }
    if (!persistBook(routes, target.id)) {
      onNotify?.(`Could not switch to “${target.name}”. This tab is read-only, or browser storage is blocked or full.`);
      return;
    }
    if (dryRun.bar) dryRun.close();
    setActiveId(target.id);
    applyPlan(target.plan);
    resetHistory();
    setRouteName(target.name);
    setConfirmDelete(false);
  }

  function newRoute() {
    if (routes.length >= MAX_NAMED_ROUTES) {
      onNotify?.(`This robot has the most routes (${MAX_NAMED_ROUTES}).`);
      return;
    }
    const savedDraft = dirty ? cleanRouteName(routeName, activeRoute.name) : null;
    const baseRoutes = savedDraft ? routeWithDraft(routes, activeId, savedDraft, plan, field) : routes;
    const name = nextRouteName(baseRoutes);
    const fresh: NamedPathRoute = { id: newId(), name, plan: defaultPathPlan(field) };
    const nextRoutes = [...baseRoutes, fresh];
    if (!persistBook(nextRoutes, fresh.id)) {
      onNotify?.(
        savedDraft
          ? `Could not save “${savedDraft}” before starting a new route. This tab is read-only, or browser storage is blocked or full.`
          : 'Could not start a new route. This tab is read-only, or browser storage is blocked or full.',
      );
      return;
    }
    if (dryRun.bar) dryRun.close();
    setRoutes(nextRoutes);
    setActiveId(fresh.id);
    applyPlan(fresh.plan);
    resetHistory();
    setRouteName(fresh.name);
    setConfirmDelete(false);
    onNotify?.(
      savedDraft
        ? `Saved “${savedDraft}” and started “${name}”.`
        : `Started “${name}”. Add waypoints, then press Save route.`,
    );
  }

  function duplicateRoute() {
    if (routes.length >= MAX_NAMED_ROUTES) {
      onNotify?.(`This robot has the most routes (${MAX_NAMED_ROUTES}).`);
      return;
    }
    const savedDraft = dirty ? cleanRouteName(routeName, activeRoute.name) : null;
    const baseRoutes = savedDraft ? routeWithDraft(routes, activeId, savedDraft, plan, field) : routes;
    const name = nextDuplicateRouteName(baseRoutes, savedDraft ?? activeRoute.name);
    const copy: NamedPathRoute = { id: newId(), name, plan: copyPathPlan(plan, () => newId(), field) };
    const nextRoutes = [...baseRoutes, copy];
    if (!persistBook(nextRoutes, copy.id)) {
      onNotify?.(
        savedDraft
          ? `Could not save “${savedDraft}” before duplicating it. This tab is read-only, or browser storage is blocked or full.`
          : `Could not duplicate “${activeDisplayName}”. This tab is read-only, or browser storage is blocked or full.`,
      );
      return;
    }
    if (dryRun.bar) dryRun.close();
    setRoutes(nextRoutes);
    setActiveId(copy.id);
    applyPlan(copy.plan);
    resetHistory();
    setRouteName(copy.name);
    setConfirmDelete(false);
    onNotify?.(
      savedDraft
        ? `Saved “${savedDraft}” and duplicated it as “${name}”.`
        : `Duplicated “${activeDisplayName}” as “${name}”.`,
    );
  }

  function deleteActiveRoute() {
    if (routes.length <= 1) {
      setConfirmDelete(false);
      return;
    }
    const index = routes.findIndex((route) => route.id === activeId);
    const deletedName = activeDisplayName;
    const deletedPlan = cleanPathPlan(plan, field);
    const remaining = routes.filter((route) => route.id !== activeId);
    const next = remaining[Math.min(Math.max(index, 0), remaining.length - 1)];
    if (!next) {
      setConfirmDelete(false);
      return;
    }
    if (!persistBook(remaining, next.id)) {
      onNotify?.(`Could not delete “${deletedName}”. This tab is read-only, or browser storage is blocked or full.`);
      return;
    }
    // Keep a copy in Deleted routes, so a route deleted before a match can come back.
    const trashed = addRouteTrashEntry(
      { robotId: robot.id, name: deletedName, plan: deletedPlan, field, routeId: activeId },
      Date.now(),
    );
    setDeletedRoutes(loadRouteTrash(robot.id));
    setConfirmPurgeId(null);
    if (dryRun.bar) dryRun.close();
    setRoutes(remaining);
    setActiveId(next.id);
    applyPlan(next.plan);
    resetHistory();
    setRouteName(next.name);
    setConfirmDelete(false);
    onNotify?.(
      trashed
        ? `Deleted “${deletedName}”. You can restore it from Deleted routes for ${ROUTE_TRASH_RETENTION_DAYS} days. Active route is “${next.name}”.`
        : `Deleted “${deletedName}”. Active route is “${next.name}”.`,
    );
  }

  function toggleDeletedRoutes() {
    setDeletedOpen((open) => !open);
    setConfirmPurgeId(null);
  }

  function restoreDeletedRoute(entryId: string) {
    if (routes.length >= MAX_NAMED_ROUTES) {
      onNotify?.(`This robot has the most routes (${MAX_NAMED_ROUTES}). Delete a route before restoring one.`);
      return;
    }
    const entry = deletedRoutes.find((item) => item.id === entryId);
    if (!entry) {
      setDeletedRoutes(loadRouteTrash(robot.id));
      onNotify?.('That deleted route is no longer in Deleted routes.');
      return;
    }
    // Keep unsaved edits on the open route before switching to the restored one.
    const savedDraft = dirty ? cleanRouteName(routeName, activeRoute.name) : null;
    const baseRoutes = savedDraft ? routeWithDraft(routes, activeId, savedDraft, plan, field) : routes;
    const result = planRouteRestore(baseRoutes, entry, () => newId(), field);
    if (!result.ok) {
      onNotify?.(result.reason);
      return;
    }
    if (!persistBook(result.routes, result.route.id)) {
      onNotify?.(
        savedDraft
          ? `Could not save “${savedDraft}” before restoring. This tab is read-only, or browser storage is blocked or full.`
          : `Could not restore “${entry.name}”. This tab is read-only, or browser storage is blocked or full.`,
      );
      return;
    }
    removeRouteFromTrash(robot.id, entryId);
    setDeletedRoutes(loadRouteTrash(robot.id));
    setConfirmPurgeId(null);
    if (dryRun.bar) dryRun.close();
    setRoutes(result.routes);
    setActiveId(result.route.id);
    applyPlan(result.route.plan);
    resetHistory();
    setRouteName(result.route.name);
    setConfirmDelete(false);
    const restored = result.renamed
      ? `Restored “${entry.name}” as “${result.route.name}”.`
      : `Restored “${result.route.name}”.`;
    onNotify?.(savedDraft ? `${restored} Saved “${savedDraft}” first.` : restored);
  }

  function purgeDeletedRoute(entryId: string) {
    const removed = removeRouteFromTrash(robot.id, entryId);
    setDeletedRoutes(loadRouteTrash(robot.id));
    setConfirmPurgeId(null);
    onNotify?.(removed ? 'Deleted route removed for good.' : 'That deleted route was already gone.');
  }

  function emptyDeletedRoutes() {
    const removed = clearRouteTrash(robot.id);
    setDeletedRoutes(loadRouteTrash(robot.id));
    setConfirmPurgeId(null);
    onNotify?.(
      removed > 0
        ? `Removed ${removed} deleted route${removed === 1 ? '' : 's'} for good.`
        : 'No deleted routes to remove.',
    );
  }

  function exportRoute() {
    const name = cleanRouteName(routeName, activeRoute.name);
    downloadText(`vex-route-${safeFilename(name, 'route')}.json`, buildRouteFile(name, plan, field), 'application/json');
    onNotify?.(`Exported route “${name}”.`);
  }

  async function importRouteFile(file: File) {
    if (file.size > 500_000) {
      onNotify?.('That route file is too large. Use a VEX Lab route file under 500 KB.');
      return;
    }
    let text = '';
    try {
      text = await file.text();
    } catch {
      onNotify?.('The app could not read that route file.');
      return;
    }
    const parsed = parseRouteFile(text, field);
    if (!parsed.ok) {
      onNotify?.(parsed.error);
      return;
    }
    const latest = latestRouteRef.current;
    if (latest.routes.length >= MAX_NAMED_ROUTES) {
      onNotify?.(`This robot has the most routes (${MAX_NAMED_ROUTES}). Delete a route before importing.`);
      return;
    }
    const latestActive = latest.routes.find((route) => route.id === latest.activeId) ?? latest.routes[0];
    const savedDraft = latest.dirty ? cleanRouteName(latest.routeName, latestActive?.name ?? 'Route') : null;
    const baseRoutes = savedDraft ? routeWithDraft(latest.routes, latest.activeId, savedDraft, latest.plan, field) : latest.routes;
    const name = uniqueRouteName(parsed.name, baseRoutes.map((route) => route.name));
    const imported: NamedPathRoute = { id: newId(), name, plan: parsed.plan };
    const nextRoutes = [...baseRoutes, imported];
    if (!persistBook(nextRoutes, imported.id)) {
      onNotify?.(
        savedDraft
          ? `Could not save “${savedDraft}” before importing. This tab is read-only, or browser storage is blocked or full.`
          : `Could not import “${name}”. This tab is read-only, or browser storage is blocked or full.`,
      );
      return;
    }
    if (dryRun.bar) dryRun.close();
    setRoutes(nextRoutes);
    setActiveId(imported.id);
    applyPlan(imported.plan);
    resetHistory();
    setRouteName(imported.name);
    setConfirmDelete(false);
    let message = name === parsed.name ? `Imported “${name}”.` : `Imported “${parsed.name}” as “${name}”.`;
    if (parsed.adjusted) message += ` Points outside the ${field.label} field were moved inside.`;
    onNotify?.(message);
  }

  function pointerPoint(clientX: number, clientY: number): { x: number; y: number } {
    const svg = svgRef.current;
    if (!svg) return { x: field.width / 2, y: field.height / 2 };
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: field.width / 2, y: field.height / 2 };
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const out = pt.matrixTransform(ctm.inverse());
    return { x: out.x, y: out.y };
  }

  function applyTurnHeading(prev: PathPlan, idx: number, dir: number, fixedRadius?: number): PathPlan {
    const base = prev.waypoints[idx];
    if (!base) return prev;
    if (idx < prev.waypoints.length - 1) {
      const next = prev.waypoints[idx + 1];
      const radius = fixedRadius ?? Math.max(1, Math.hypot(next.x - base.x, next.y - base.y));
      const rad = (dir * Math.PI) / 180;
      const point = clampPoint(
        { x: base.x + Math.sin(rad) * radius, y: base.y - Math.cos(rad) * radius },
        field,
      );
      return { ...prev, waypoints: prev.waypoints.map((w, i) => (i === idx + 1 ? { ...w, x: point.x, y: point.y } : w)) };
    }
    return { ...prev, finalHeading: normHeading(dir) };
  }

  function turnPlanTo(
    prev: PathPlan,
    waypointId: string,
    target: { x: number; y: number },
    fixedRadius?: number,
  ): PathPlan {
    const idx = prev.waypoints.findIndex((w) => w.id === waypointId);
    if (idx < 0) return prev;
    const dir = normHeading(Math.round(headingTo(prev.waypoints[idx], target)));
    return applyTurnHeading(prev, idx, dir, fixedRadius);
  }

  function placeMarkAtPointer(e: ReactPointerEvent<SVGElement>, point: { x: number; y: number }): boolean {
    if (!placingMark) return false;
    e.preventDefault();
    placeMarkAt(placingMark, point);
    return true;
  }

  function startDrag(e: ReactPointerEvent<SVGElement>, target: DragTarget) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (placeMarkAtPointer(e, pointerPoint(e.clientX, e.clientY))) return;
    let dragTarget = target;
    if (target.kind === 'mark-resize') {
      const mark = plan.marks.find((m) => m.id === target.id);
      if (mark && pickMarkGesture(mark, pointerPoint(e.clientX, e.clientY)) === 'drag') {
        dragTarget = { kind: 'mark', id: target.id };
      }
    }
    if (dragTarget.kind === 'start-heading' || dragTarget.kind === 'turn') {
      // Big touch targets overlap the marker: nearer the dot moves the marker, nearer the tip turns the arrow.
      const headingTarget = dragTarget;
      const idx = headingTarget.kind === 'turn' ? plan.waypoints.findIndex((w) => w.id === headingTarget.id) : -1;
      const marker = headingTarget.kind === 'start-heading' ? plan.start : plan.waypoints[idx];
      const tip = headingTarget.kind === 'start-heading' ? startTip : handleTips[idx]?.tip;
      const press = pointerPoint(e.clientX, e.clientY);
      if (marker && tip && pickHeadingGesture(marker, tip, press) === 'move') {
        dragTarget = headingTarget.kind === 'turn' ? { kind: 'waypoint', id: headingTarget.id } : { kind: 'start' };
      }
    }
    if (dragTarget.kind === 'turn') {
      const idx = plan.waypoints.findIndex((w) => w.id === dragTarget.id);
      const next = idx >= 0 ? plan.waypoints[idx + 1] : undefined;
      const base = plan.waypoints[idx];
      const radius = next && base ? Math.max(1, Math.hypot(next.x - base.x, next.y - base.y)) : undefined;
      dragRef.current = { ...dragTarget, radius };
    } else {
      dragRef.current = dragTarget;
    }
    // One Undo step covers the whole drag. Nothing is recorded until the pointer is released.
    dragStartPlanRef.current = planRef.current;
    svgRef.current?.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: ReactPointerEvent<SVGSVGElement>) {
    const tap = fieldTapRef.current;
    if (tap && tap.pointerId === e.pointerId && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 10) {
      fieldTapRef.current = null;
    }
    const target = dragRef.current;
    if (!target) return;
    const p = pointerPoint(e.clientX, e.clientY);
    const prev = planRef.current;
    let next = prev;
    // Keep the dry-run bar in place until the drag ends. Removing it mid-drag would shift
    // the field under the pointer and move the drop point.
    if (target.kind === 'start') {
      const point = clampPoint(p, field);
      next = { ...prev, start: { ...prev.start, x: point.x, y: point.y } };
    } else if (target.kind === 'waypoint') {
      const point = clampPoint(p, field);
      next = {
        ...prev,
        waypoints: prev.waypoints.map((w) => (w.id === target.id ? { ...w, x: point.x, y: point.y } : w)),
      };
    } else if (target.kind === 'start-heading') {
      next = {
        ...prev,
        start: { ...prev.start, heading: normHeading(Math.round(headingTo(prev.start, p))) },
      };
    } else if (target.kind === 'mark') {
      next = {
        ...prev,
        marks: prev.marks.map((m) => (m.id === target.id ? clampMark({ ...m, x: p.x, y: p.y }, field) : m)),
      };
    } else if (target.kind === 'mark-resize') {
      next = {
        ...prev,
        marks: prev.marks.map((m) => (m.id === target.id ? resizeFieldMark(m, p, field) : m)),
      };
    } else {
      next = turnPlanTo(prev, target.id, p, target.radius);
    }
    if (next !== prev) applyPlan(next);
  }

  function endDrag(e: ReactPointerEvent<SVGSVGElement>) {
    const tap = fieldTapRef.current;
    if (tap && tap.pointerId === e.pointerId) {
      fieldTapRef.current = null;
      if (svgRef.current?.hasPointerCapture(e.pointerId)) svgRef.current.releasePointerCapture(e.pointerId);
      if (e.type === 'pointerup') {
        if (placingMark) placeMarkAt(placingMark, tap.point);
        else addWaypointAt(tap.point);
      }
    }
    if (!dragRef.current) return;
    dragRef.current = null;
    if (svgRef.current?.hasPointerCapture(e.pointerId)) svgRef.current.releasePointerCapture(e.pointerId);
    if (dryRun.bar) dryRun.close();
    const start = dragStartPlanRef.current;
    dragStartPlanRef.current = null;
    if (start && JSON.stringify(start) !== JSON.stringify(planRef.current)) recordBefore(start);
  }

  function addWaypointAt(p: { x: number; y: number }) {
    if (!canAdd) {
      onNotify?.(`This route has the most waypoints (${MAX_WAYPOINTS}).`);
      return;
    }
    const { x, y } = clampPoint(p, field);
    if (plan.waypoints.some((w) => Math.hypot(w.x - x, w.y - y) < 4)) {
      onNotify?.('A waypoint is here already. Drag it to move it.');
      return;
    }
    commit((prev) =>
      prev.waypoints.length >= MAX_WAYPOINTS
        ? prev
        : { ...prev, waypoints: [...prev.waypoints, { id: newId(), x, y, ...defaultLegOptions() }] },
    );
  }

  function onFieldPointerDown(e: ReactPointerEvent<SVGRectElement>) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const p = pointerPoint(e.clientX, e.clientY);
    if (e.pointerType !== 'mouse') {
      // On touch, wait for pointerup. A swipe then scrolls the page instead of adding a waypoint.
      fieldTapRef.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, point: p };
      svgRef.current?.setPointerCapture(e.pointerId);
      return;
    }
    if (placeMarkAtPointer(e, p)) return;
    addWaypointAt(p);
  }

  function addWaypoint() {
    if (!canAdd) return;
    const last = points[points.length - 1] ?? plan.start;
    const prev = points.length >= 2 ? points[points.length - 2] : null;
    const heading = prev ? headingTo(prev, last) : plan.start.heading;
    let spot: { x: number; y: number } | null = null;
    for (const dist of [24, 36, 48, 18, 12]) {
      const p = clampPoint(along(last, heading, dist), field);
      const { x, y } = p;
      if (Math.hypot(x - last.x, y - last.y) < 8) continue;
      if (plan.waypoints.some((w) => Math.hypot(w.x - x, w.y - y) < 8)) continue;
      spot = { x, y };
      break;
    }
    if (!spot) {
      for (const [dx, dy] of [[24, 0], [-24, 0], [0, 24], [0, -24]]) {
        const { x, y } = clampPoint({ x: last.x + dx, y: last.y + dy }, field);
        if (plan.waypoints.some((w) => Math.hypot(w.x - x, w.y - y) < 8)) continue;
        spot = { x, y };
        break;
      }
    }
    if (!spot) {
      onNotify?.('No free space for another waypoint. Drag a waypoint first.');
      return;
    }
    const add = spot;
    commit((prevPlan) =>
      prevPlan.waypoints.length >= MAX_WAYPOINTS
        ? prevPlan
        : { ...prevPlan, waypoints: [...prevPlan.waypoints, { id: newId(), x: add.x, y: add.y, ...defaultLegOptions() }] },
    );
  }

  function removeWaypoint(id: string) {
    commit((prev) => {
      const waypoints = prev.waypoints.filter((w) => w.id !== id);
      return { ...prev, waypoints, finalHeading: waypoints.length === 0 ? null : prev.finalHeading };
    });
  }

  function updateLegOptions(id: string, patch: Partial<LegOptions>) {
    commit((prev) => ({
      ...prev,
      waypoints: prev.waypoints.map((w) => {
        if (w.id !== id) return w;
        const next = { ...legOptions(w), ...patch };
        return { ...w, ...next, speed: clampLegSpeed(next.speed) };
      }),
    }));
  }

  function addFinalTurn() {
    if (plan.waypoints.length === 0 || analysis.driveCount === 0) return;
    const last = plan.waypoints[plan.waypoints.length - 1];
    const prevPoint = plan.waypoints.length >= 2 ? plan.waypoints[plan.waypoints.length - 2] : plan.start;
    const arrival = legFacing(prevPoint, last, legOptions(last).reverse);
    commit((prev) => ({ ...prev, finalHeading: normHeading(Math.round(arrival + 90)) }));
  }

  function removeFinalTurn() {
    commit((prev) => ({ ...prev, finalHeading: null }));
  }

  function resetPlan() {
    commit((prev) => resetRoutePlan(prev, field));
  }

  function setStartPreset(id: StartPresetId) {
    const spot = presetSpots.find((item) => item.id === id);
    if (!spot) return;
    commit((prev) => ({ ...prev, start: { x: spot.x, y: spot.y, heading: spot.heading } }));
  }

  function mirrorRoute() {
    if (!canMirror) {
      onNotify?.('This route is already the same on both sides.');
      return;
    }
    commit((prev) => mirrorPathPlan(prev, field));
    onNotify?.('Mirrored the route for the other color side.');
  }

  function toggleMarkPlacement(kind: FieldMarkKind) {
    if (!canAddMark) {
      onNotify?.(`This field has the most marks (${MAX_MARKS}).`);
      return;
    }
    if (placingMark === kind) {
      setPlacingMark(null);
      return;
    }
    if (dryRun.bar) dryRun.close();
    setPlacingMark(kind);
  }

  function placeMarkAt(kind: FieldMarkKind, point: { x: number; y: number }) {
    if (plan.marks.length >= MAX_MARKS) {
      onNotify?.(`This field has the most marks (${MAX_MARKS}).`);
      setPlacingMark(null);
      return;
    }
    const mark = markAtPoint(kind, newId(), point, field);
    pendingMarkFocusRef.current = mark.id;
    commit((prev) => (prev.marks.length >= MAX_MARKS ? prev : { ...prev, marks: [...prev.marks, mark] }));
  }

  function removeMark(id: string) {
    commit((prev) => ({ ...prev, marks: prev.marks.filter((m) => m.id !== id) }));
  }

  function onMarkKey(e: ReactKeyboardEvent<SVGElement>, id: string) {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeMark(id);
      return;
    }
    const step = e.shiftKey ? 6 : 2;
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const d = delta[e.key];
    if (!d) return;
    e.preventDefault();
    commit((prev) => ({
      ...prev,
      marks: prev.marks.map((m) => (m.id === id ? clampMark({ ...m, x: m.x + d[0], y: m.y + d[1] }, field) : m)),
    }));
  }

  function onMarkResizeKey(e: ReactKeyboardEvent<SVGGElement>, id: string) {
    const grow = e.key === '+' || e.key === '=';
    const shrink = e.key === '-' || e.key === '_';
    if (!grow && !shrink) return;
    e.preventDefault();
    const delta = (e.shiftKey ? 12 : 3) * (grow ? 1 : -1);
    commit((prev) => ({
      ...prev,
      marks: prev.marks.map((m) =>
        m.id === id
          ? resizeFieldMark(m, {
              x: m.x + (m.w + delta) / 2 + MARK_HANDLE_OFFSET,
              y: m.y + (m.h + delta) / 2 + MARK_HANDLE_OFFSET,
            }, field)
          : m,
      ),
    }));
  }

  function runDryRun() {
    setPlacingMark(null);
    if (hits.length > 0) {
      onNotify?.(hitWarning(hits, 'before the dry run'));
      return;
    }
    const hardware = resolveHardware(robot.hardware, platform);
    const frames = buildRouteTimeline(plan, { hardware: robot.hardware, platform });
    if (frames.length === 0) return;
    dryRun.start(frames, `${hardwareNote(hardware, platform)} · route in inches · field view`);
    onRouteDryRun?.();
  }

  function nudgeTurn(waypointId: string, delta: number) {
    commit((prev) => {
      const idx = prev.waypoints.findIndex((w) => w.id === waypointId);
      if (idx < 0) return prev;
      const wp = prev.waypoints[idx];
      let current: number;
      if (idx < prev.waypoints.length - 1) current = headingTo(wp, prev.waypoints[idx + 1]);
      else if (prev.finalHeading !== null) current = prev.finalHeading;
      else {
        const prevPoint = idx === 0 ? prev.start : prev.waypoints[idx - 1];
        current = legFacing(prevPoint, wp, legOptions(wp).reverse);
      }
      return applyTurnHeading(prev, idx, normHeading(current + delta));
    });
  }

  function onPointKey(e: ReactKeyboardEvent<SVGGElement>, kind: 'start' | 'waypoint', id?: string) {
    if ((e.key === 'Delete' || e.key === 'Backspace') && kind === 'waypoint' && id) {
      e.preventDefault();
      removeWaypoint(id);
      return;
    }
    const step = e.shiftKey ? 6 : 2;
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const d = delta[e.key];
    if (!d) return;
    e.preventDefault();
    if (kind === 'start') {
      commit((prev) => {
        const next = clampPoint({ x: prev.start.x + d[0], y: prev.start.y + d[1] }, field);
        return { ...prev, start: { ...prev.start, x: next.x, y: next.y } };
      });
    } else {
      commit((prev) => ({
        ...prev,
        waypoints: prev.waypoints.map((w) => {
          if (w.id !== id) return w;
          const next = clampPoint({ x: w.x + d[0], y: w.y + d[1] }, field);
          return { ...w, x: next.x, y: next.y };
        }),
      }));
    }
  }

  function onHeadingKey(e: ReactKeyboardEvent<SVGGElement>, kind: 'start' | 'turn', id?: string) {
    const step = e.shiftKey ? 15 : 5;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? step : -step;
    if (kind === 'start') {
      commit((prev) => ({ ...prev, start: { ...prev.start, heading: normHeading(Math.round(prev.start.heading + delta)) } }));
    } else if (id) {
      nudgeTurn(id, delta);
    }
  }

  const finalTurnReady = plan.waypoints.length > 0 && analysis.driveCount > 0;
  // Markers and drag handles are at least 44 px across, so fingers can grab them on a phone.
  const minTouchIn = MIN_TOUCH_TARGET_PX / Math.max(fieldScale, 0.01);
  const touchHitR = minTouchIn / 2;
  const markerHitR = Math.max(MARKER_HIT_R, touchHitR);
  const firstLeg = plan.waypoints[0]
    ? Math.hypot(plan.waypoints[0].x - plan.start.x, plan.waypoints[0].y - plan.start.y)
    : START_HANDLE_IN * 2;
  const startLen = clamp(firstLeg * 0.5, MIN_HANDLE_IN, START_HANDLE_IN);
  const startR = Math.max(handleHitRadius(startLen, firstLeg), touchHitR);
  const startTip = along(plan.start, plan.start.heading, startLen);
  const handleTips = plan.waypoints.map((wp, i) => {
    const prev = i === 0 ? plan.start : plan.waypoints[i - 1];
    const last = i === plan.waypoints.length - 1;
    const next = plan.waypoints[i + 1];
    const heading = last
      ? plan.finalHeading !== null
        ? plan.finalHeading
        : legFacing(prev, wp, legOptions(wp).reverse)
      : next
        ? headingTo(wp, next)
        : headingTo(prev, wp);
    const legLen = last ? Math.hypot(wp.x - prev.x, wp.y - prev.y) : next ? Math.hypot(next.x - wp.x, next.y - wp.y) : 0;
    const len = clamp(legLen * 0.5, MIN_HANDLE_IN, TURN_HANDLE_IN);
    return {
      heading,
      tip: along(wp, heading, len),
      lineStart: along(wp, heading, 4.6),
      hitR: Math.max(handleHitRadius(len, legLen), touchHitR),
      final: last && plan.finalHeading !== null,
      pending: last && plan.finalHeading === null,
    };
  });

  const verticalGridLines = Array.from({ length: field.width / FIELD_CELL_IN - 1 }, (_, i) => (i + 1) * FIELD_CELL_IN);
  const horizontalGridLines = Array.from({ length: field.height / FIELD_CELL_IN - 1 }, (_, i) => (i + 1) * FIELD_CELL_IN);
  const resizeHitR = Math.max(RESIZE_HIT_R, touchHitR);

  return (
    <main className="planner-view">
      <div className="planner-head">
        <div>
          <h1>Path planner</h1>
          <p>
            Plan an autonomous route on a top-down field. Keep several named routes for this robot, then switch, duplicate,
            save, or delete them. Drag the start point, waypoints, and turn arrows. Tap the field to add a waypoint. Set each
            leg's speed, reverse, and rolling turn in Leg options. Choose Obstacle or Game piece, then tap the field where it
            should go. Use Export route to download the current route, including unsaved changes, and its field marks. Use
            Import route to add one from a file. Undo and Redo (Ctrl+Z and Ctrl+Shift+Z) step through route edits.
          </p>
        </div>
        <div className="planner-actions">
          <button
            type="button"
            className="btn"
            onClick={undoPlan}
            disabled={!historyState.canUndo}
            title="Undo the last route edit (Ctrl+Z)"
            aria-label="Undo last route edit"
          >
            Undo
          </button>
          <button
            type="button"
            className="btn"
            onClick={redoPlan}
            disabled={!historyState.canRedo}
            title="Redo the last undone route edit (Ctrl+Shift+Z or Ctrl+Y)"
            aria-label="Redo route edit"
          >
            Redo
          </button>
          <button type="button" className="btn accent" onClick={addWaypoint} disabled={!canAdd}>
            + Add waypoint
          </button>
          {PLACING_KINDS.map((kind) => {
            const copy = PLACING_COPY[kind];
            const active = placingMark === kind;
            return (
              <button
                key={kind}
                type="button"
                className={`btn${active ? ' placing' : ''}`}
                onClick={() => toggleMarkPlacement(kind)}
                disabled={!canAddMark}
                aria-pressed={active}
                title={
                  !canAddMark
                    ? `This field has the most marks (${MAX_MARKS}).`
                    : active
                      ? `Cancel placing ${copy.article} ${copy.noun}`
                      : `Choose a spot on the field for a new ${copy.noun}`
                }
              >
                {copy.button}
              </button>
            );
          })}
          <button
            type="button"
            className="btn"
            onClick={resetPlan}
            title="Reset the start, waypoints, and turns. Field marks stay."
          >
            Reset route
          </button>
        </div>
      </div>

      <section className="panel planner-routes-panel" aria-label="Saved routes">
        <div className="planner-routes-top">
          <div className="planner-routes-heading">
            <h2>Routes</h2>
            <p role="status">
              {routes.length} route{routes.length === 1 ? '' : 's'} · {dirty ? 'Unsaved changes' : 'Saved'}
            </p>
          </div>
          <label className="field planner-route-name-field">
            <span className="field-label">Route name</span>
            <input
              className="text-input"
              value={routeName}
              maxLength={ROUTE_NAME_MAX}
              placeholder="Route name"
              onChange={(e) => {
                setRouteName(e.target.value);
                if (confirmDelete) setConfirmDelete(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  saveRoute();
                }
              }}
            />
          </label>
          <div className="planner-route-actions">
            <button type="button" className="btn accent" onClick={saveRoute} disabled={!dirty}>
              {dirty ? 'Save route' : 'Saved'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={newRoute}
              disabled={atRouteLimit}
              aria-describedby={atRouteLimit ? 'planner-route-limit' : undefined}
              title={
                atRouteLimit
                  ? `This robot has the most routes (${MAX_NAMED_ROUTES}).`
                  : 'Start a new route for this robot'
              }
            >
              + New route
            </button>
            <button
              type="button"
              className="btn"
              onClick={duplicateRoute}
              disabled={atRouteLimit}
              aria-describedby={atRouteLimit ? 'planner-route-limit' : undefined}
              title={
                atRouteLimit
                  ? `This robot has the most routes (${MAX_NAMED_ROUTES}).`
                  : `Copy “${activeDisplayName}” and switch to the copy`
              }
            >
              Duplicate route
            </button>
            <button
              type="button"
              className="btn"
              onClick={exportRoute}
              title={`Download “${activeDisplayName}” and its field marks as a route file. Unsaved changes on this route are included.`}
            >
              Export route
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => routeFileRef.current?.click()}
              disabled={atRouteLimit}
              aria-describedby={atRouteLimit ? 'planner-route-limit' : undefined}
              title={atRouteLimit ? `This robot has the most routes (${MAX_NAMED_ROUTES}).` : 'Add a saved route from a route file'}
            >
              Import route
            </button>
            <input
              ref={routeFileRef}
              className="visually-hidden"
              type="file"
              accept=".json,application/json"
              aria-label="Import route file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void importRouteFile(file);
              }}
            />
            <button
              type="button"
              className="btn danger"
              onClick={() => {
                setPlacingMark(null);
                setConfirmDelete(true);
              }}
              disabled={routes.length <= 1 || confirmDelete}
              title={routes.length <= 1 ? 'Keep at least one route for this robot.' : `Delete “${activeDisplayName}”`}
            >
              Delete route
            </button>
          </div>
        </div>

        {atRouteLimit && (
          <p id="planner-route-limit" className="planner-route-limit" role="status">
            Route limit reached ({MAX_NAMED_ROUTES} routes). Delete a route to add, duplicate, or import one.
          </p>
        )}

        {storageError && (
          <p className="planner-route-error" role="alert">
            {storageError}
          </p>
        )}

        {fieldNotice && (
          <p className="planner-route-notice" role="status">
            {fieldNotice}
          </p>
        )}

        {confirmDelete && (
          <div
            className="planner-route-confirm"
            role="alert"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setConfirmDelete(false);
              }
            }}
          >
            <p>
              Delete “{activeDisplayName}”? You can restore it from Deleted routes for {ROUTE_TRASH_RETENTION_DAYS} days.
              {dirty ? ' Unsaved changes are kept in the deleted copy.' : ''}
            </p>
            <div className="planner-route-confirm-actions">
              <button type="button" className="btn danger solid" onClick={deleteActiveRoute}>
                Yes, delete
              </button>
              <button type="button" className="btn" onClick={() => setConfirmDelete(false)} autoFocus>
                Cancel
              </button>
            </div>
          </div>
        )}

        <div className="planner-route-list" role="group" aria-label="Robot routes">
          {routes.map((route) => {
            const isActive = route.id === activeId;
            const routePlan = isActive ? plan : route.plan;
            const routeAnalysis = isActive ? analysis : analyzeRoute(routePlan);
            return (
              <button
                key={route.id}
                type="button"
                className={`planner-route-tab${isActive ? ' active' : ''}`}
                aria-pressed={isActive}
                onClick={() => switchRoute(route.id)}
                title={isActive ? `Active route: ${activeDisplayName}` : `Switch to ${route.name}`}
              >
                <span className="planner-route-tab-name">{isActive ? activeDisplayName : route.name}</span>
                <span className="planner-route-tab-meta">
                  {routePlan.waypoints.length} waypoint{routePlan.waypoints.length === 1 ? '' : 's'} ·{' '}
                  {formatNum(routeAnalysis.totalInches)} in
                </span>
              </button>
            );
          })}
        </div>

        <div className="planner-route-trash">
          <div className="planner-trash-head">
            <button
              type="button"
              className="planner-trash-toggle"
              aria-expanded={deletedOpen}
              aria-controls="planner-route-trash-list"
              onClick={toggleDeletedRoutes}
            >
              <span className="planner-trash-caret" aria-hidden="true">
                {deletedOpen ? '▾' : '▸'}
              </span>
              Deleted routes
              <span className="planner-trash-count">{deletedRoutes.length}</span>
            </button>
            {deletedOpen && deletedRoutes.length > 0 && (
              <button type="button" className="btn planner-trash-empty-btn" onClick={emptyDeletedRoutes}>
                Empty deleted routes
              </button>
            )}
          </div>
          {deletedOpen && (
            <div id="planner-route-trash-list" className="planner-trash-body">
              {deletedRoutes.length === 0 ? (
                <p className="planner-trash-note">
                  No deleted routes. When you delete a route, it stays here for {ROUTE_TRASH_RETENTION_DAYS} days so you
                  can restore it.
                </p>
              ) : (
                <ul className="planner-trash-list" aria-label="Deleted routes">
                  {deletedRoutes.map((entry) => {
                    const count = entry.plan.waypoints.length;
                    const days = routeTrashDaysLeft(entry);
                    const stays = days <= 0 ? 'last day' : `${days} day${days === 1 ? '' : 's'} left`;
                    const confirming = confirmPurgeId === entry.id;
                    return (
                      <li key={entry.id} className="planner-trash-item">
                        <div className="planner-trash-info">
                          <strong className="planner-trash-name">{entry.name}</strong>
                          <span className="planner-trash-meta">
                            Deleted {deletedWhen(entry.deletedAt)} · {count} waypoint{count === 1 ? '' : 's'} · {stays}
                          </span>
                        </div>
                        <div className="planner-trash-actions">
                          {confirming ? (
                            <>
                              <button
                                type="button"
                                className="btn danger solid"
                                onClick={() => purgeDeletedRoute(entry.id)}
                              >
                                Yes, delete forever
                              </button>
                              <button type="button" className="btn" onClick={() => setConfirmPurgeId(null)} autoFocus>
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="btn accent"
                                onClick={() => restoreDeletedRoute(entry.id)}
                                title={`Restore “${entry.name}” as a route for this robot`}
                              >
                                Restore
                              </button>
                              <button
                                type="button"
                                className="btn danger"
                                onClick={() => setConfirmPurgeId(entry.id)}
                                title={`Delete “${entry.name}” for good`}
                              >
                                Delete forever
                              </button>
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
      </section>

      <div className="planner-layout">
        <section className="panel planner-field-panel" aria-label="Field view">
          <div className="planner-field-head">
            <span className="planner-field-title">
              Field <span className="muted">· {field.label} · start at bottom</span>
            </span>
            <button
              type="button"
              className="btn accent"
              onClick={runDryRun}
              disabled={!canDryRun}
              title={hits.length > 0 ? 'Move the route or marked objects to clear the warning first.' : undefined}
            >
              Dry run route
            </button>
          </div>

          <div className="planner-field-tools">
            <div
              className="planner-start-presets"
              role="group"
              aria-label="Starting position presets"
              title="Start presets move the start point only. Waypoints and marks stay in place."
            >
              <span className="planner-tool-label">Start</span>
              {presetSpots.map((spot) => (
                <button
                  key={spot.id}
                  type="button"
                  className={`planner-mini-btn${activePreset === spot.id ? ' active' : ''}`}
                  aria-pressed={activePreset === spot.id}
                  onClick={() => setStartPreset(spot.id)}
                  title={`Start at the bottom ${spot.id}, facing up (x ${spot.x}, y ${spot.y} in). Moves the start point only.`}
                >
                  {spot.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn"
              onClick={mirrorRoute}
              disabled={!canMirror}
              title={
                canMirror
                  ? 'Mirror the start, route, and marks left to right for the other color side.'
                  : 'This route is already the same on both sides.'
              }
              aria-label="Mirror for the other color side"
            >
              Mirror for other color side
            </button>
          </div>
          <p className="planner-tool-hint">
            Start presets move the start point only. Mirror flips the start, route, and marks left to right for the other
            color side.
          </p>

          {placing && (
            <div className="planner-place-hint">
              <p role="status">
                Tap the field where the new {placing.noun} should go. Press Escape or choose {placing.button} again to
                cancel.
              </p>
              <button
                type="button"
                className="planner-mini-btn"
                onClick={() => placeMarkAt(placing.kind, { x: field.width / 2, y: field.height / 2 })}
              >
                Place at center
              </button>
            </div>
          )}

          {dryRun.bar && (
            <DryRunBar
              label={dryRun.bar.label}
              index={dryRun.bar.index}
              steps={dryRun.bar.steps}
              playing={dryRun.bar.playing}
              atEnd={dryRun.bar.atEnd}
              onTogglePlay={dryRun.togglePlay}
              onRestart={dryRun.restart}
              onClose={dryRun.close}
              note={dryRun.bar.note ?? 'route in inches · field view'}
            />
          )}

          <div className="planner-canvas">
            <svg
              ref={svgRef}
              className={`planner-svg${placingMark ? ' placing' : ''}`}
              viewBox={`${-FIELD_PAD} ${-FIELD_PAD} ${fieldViewW} ${fieldViewH}`}
              style={{ aspectRatio: `${fieldViewW} / ${fieldViewH}` }}
              aria-label={
                placing
                  ? `Placing ${placing.article} ${placing.noun}. Tap the field at the spot for the new ${placing.noun}.`
                  : 'Top-down field. Drag the start point, waypoints, turn arrows, obstacles, and game pieces. Tap empty field to add a waypoint.'
              }
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <rect
                className="planner-bg"
                x={0}
                y={0}
                width={field.width}
                height={field.height}
                rx={2}
                onPointerDown={onFieldPointerDown}
              />
              <g pointerEvents="none" aria-hidden="true">
                {verticalGridLines.map((v) => (
                  <line key={`v${v}`} className="planner-grid-line" x1={v} y1={0} x2={v} y2={field.height} />
                ))}
                {horizontalGridLines.map((v) => (
                  <line key={`h${v}`} className="planner-grid-line" x1={0} y1={v} x2={field.width} y2={v} />
                ))}
                <line className="planner-grid-center" x1={field.width / 2} y1={0} x2={field.width / 2} y2={field.height} />
                <line className="planner-grid-center" x1={0} y1={field.height / 2} x2={field.width} y2={field.height / 2} />
                <rect className="planner-border" x={0} y={0} width={field.width} height={field.height} rx={2} />
                <text className="planner-field-scale" x={0} y={field.height + 8}>
                  {field.label} field · 1 square = 12 in.
                </text>
              </g>

              <polyline
                className={`planner-path${hits.length > 0 ? ' hit' : ''}`}
                points={points.map((p) => `${p.x},${p.y}`).join(' ')}
                pointerEvents="none"
              />

              {plan.marks.map((m) => {
                const label = markLabel(plan.marks, m);
                const short = markShortLabel(plan.marks, m);
                const hit = hitMarkIds.has(m.id);
                const obstacle = m.kind === 'obstacle';
                const cornerX = m.x + m.w / 2;
                const cornerY = m.y + m.h / 2;
                const handle = markHandlePoint(m);
                const handleX = handle.x;
                const handleY = handle.y;
                const sizeText = `${formatNum(m.w)} × ${formatNum(m.h)} in`;
                const aria = `${label} at x ${Math.round(m.x)}, y ${Math.round(m.y)} inches, ${sizeText}. Drag or use arrow keys to move. Delete removes it.`;
                const hitW = Math.max(m.w, minTouchIn);
                const hitH = Math.max(m.h, minTouchIn);
                return (
                  <g key={m.id} className={`planner-mark-group ${m.kind}${hit ? ' hit' : ''}`}>
                    {obstacle ? (
                      <rect
                        className="planner-mark-hit obstacle"
                        aria-hidden="true"
                        x={m.x - hitW / 2}
                        y={m.y - hitH / 2}
                        width={hitW}
                        height={hitH}
                        pointerEvents="all"
                        onPointerDown={(e) => startDrag(e, { kind: 'mark', id: m.id })}
                      />
                    ) : (
                      <ellipse
                        className="planner-mark-hit piece"
                        aria-hidden="true"
                        cx={m.x}
                        cy={m.y}
                        rx={hitW / 2}
                        ry={hitH / 2}
                        pointerEvents="all"
                        onPointerDown={(e) => startDrag(e, { kind: 'mark', id: m.id })}
                      />
                    )}
                    {obstacle ? (
                      <rect
                        className="planner-mark-shape obstacle"
                        data-mark-id={m.id}
                        x={m.x - m.w / 2}
                        y={m.y - m.h / 2}
                        width={m.w}
                        height={m.h}
                        rx={1.8}
                        role="button"
                        tabIndex={0}
                        aria-label={aria}
                        onPointerDown={(e) => startDrag(e, { kind: 'mark', id: m.id })}
                        onKeyDown={(e) => onMarkKey(e, m.id)}
                      >
                        <title>{`${label}: ${sizeText}`}</title>
                      </rect>
                    ) : (
                      <ellipse
                        className="planner-mark-shape piece"
                        data-mark-id={m.id}
                        cx={m.x}
                        cy={m.y}
                        rx={m.w / 2}
                        ry={m.h / 2}
                        role="button"
                        tabIndex={0}
                        aria-label={aria}
                        onPointerDown={(e) => startDrag(e, { kind: 'mark', id: m.id })}
                        onKeyDown={(e) => onMarkKey(e, m.id)}
                      >
                        <title>{`${label}: ${sizeText}`}</title>
                      </ellipse>
                    )}
                    <text
                      className="planner-mark-text"
                      x={m.x}
                      y={m.y + 1.4}
                      textAnchor="middle"
                      pointerEvents="none"
                    >
                      {short}
                    </text>
                    <g
                      className={`planner-mark-resize ${m.kind}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`Resize ${label}. Drag the handle or use the plus and minus keys.`}
                      onPointerDown={(e) => startDrag(e, { kind: 'mark-resize', id: m.id })}
                      onKeyDown={(e) => onMarkResizeKey(e, m.id)}
                    >
                      <line
                        className="planner-mark-resize-link"
                        x1={cornerX}
                        y1={cornerY}
                        x2={handleX}
                        y2={handleY}
                        pointerEvents="none"
                      />
                      <circle
                        className="planner-mark-resize-hit"
                        cx={handleX}
                        cy={handleY}
                        r={resizeHitR}
                        pointerEvents="all"
                      />
                      <rect
                        className="planner-mark-resize-handle"
                        x={handleX - 1.7}
                        y={handleY - 1.7}
                        width={3.4}
                        height={3.4}
                        rx={0.8}
                        pointerEvents="none"
                      />
                    </g>
                  </g>
                );
              })}

              <g
                className="planner-marker start"
                role="button"
                tabIndex={0}
                aria-label={`Start point at x ${Math.round(plan.start.x)}, y ${Math.round(plan.start.y)} inches, heading ${formatNum(plan.start.heading)} degrees. Drag or use arrow keys to move.`}
                onKeyDown={(e) => onPointKey(e, 'start')}
              >
                <circle
                  className="planner-hit"
                  cx={plan.start.x}
                  cy={plan.start.y}
                  r={markerHitR}
                  pointerEvents="all"
                  onPointerDown={(e) => startDrag(e, { kind: 'start' })}
                />
                <circle className="planner-marker-body start" cx={plan.start.x} cy={plan.start.y} r={4.6} pointerEvents="none" />
                <text className="planner-marker-text" x={plan.start.x} y={plan.start.y + 1.8} textAnchor="middle" pointerEvents="none">
                  S
                </text>
              </g>

              {plan.waypoints.map((wp, i) => (
                <g
                  key={wp.id}
                  className="planner-marker waypoint"
                  role="button"
                  tabIndex={0}
                  aria-label={`Waypoint ${i + 1} at x ${Math.round(wp.x)}, y ${Math.round(wp.y)} inches. Drag or use arrow keys to move. Delete removes it.`}
                  onKeyDown={(e) => onPointKey(e, 'waypoint', wp.id)}
                >
                  <circle
                    className="planner-hit"
                    cx={wp.x}
                    cy={wp.y}
                    r={markerHitR}
                    pointerEvents="all"
                    onPointerDown={(e) => startDrag(e, { kind: 'waypoint', id: wp.id })}
                  />
                  <circle className="planner-marker-body waypoint" cx={wp.x} cy={wp.y} r={4.6} pointerEvents="none" />
                  <text className="planner-marker-text" x={wp.x} y={wp.y + 1.8} textAnchor="middle" pointerEvents="none">
                    {i + 1}
                  </text>
                </g>
              ))}

              <g
                className="planner-handle-group"
                role="button"
                tabIndex={0}
                aria-label="Start heading handle. Drag or use Left and Right arrow keys to turn the first move."
                onKeyDown={(e) => onHeadingKey(e, 'start')}
              >
                <line
                  className="planner-arrow start"
                  x1={along(plan.start, plan.start.heading, 4.6).x}
                  y1={along(plan.start, plan.start.heading, 4.6).y}
                  x2={startTip.x}
                  y2={startTip.y}
                  pointerEvents="none"
                />
                <circle
                  className="planner-hit"
                  cx={startTip.x}
                  cy={startTip.y}
                  r={startR}
                  pointerEvents="all"
                  onPointerDown={(e) => startDrag(e, { kind: 'start-heading' })}
                />
                <circle className="planner-handle start" cx={startTip.x} cy={startTip.y} r={3.1} pointerEvents="none" />
              </g>

              {plan.waypoints.map((wp, i) => {
                const h = handleTips[i];
                if (!h) return null;
                const last = i === plan.waypoints.length - 1;
                return (
                  <g
                    key={`handle-${wp.id}`}
                    className={`planner-handle-group${h.final ? ' final' : ''}${h.pending ? ' pending' : ''}`}
                    role="button"
                    tabIndex={0}
                    aria-label={
                      last
                        ? `Final turn handle at waypoint ${i + 1}. Drag or use Left and Right arrow keys to set the last heading.`
                        : `Turn handle at waypoint ${i + 1}. Drag or use Left and Right arrow keys to turn the next leg.`
                    }
                    onKeyDown={(e) => onHeadingKey(e, 'turn', wp.id)}
                  >
                    <line
                      className="planner-arrow"
                      x1={h.lineStart.x}
                      y1={h.lineStart.y}
                      x2={h.tip.x}
                      y2={h.tip.y}
                      pointerEvents="none"
                    />
                    <circle
                      className="planner-hit"
                      cx={h.tip.x}
                      cy={h.tip.y}
                      r={h.hitR}
                      pointerEvents="all"
                      onPointerDown={(e) => startDrag(e, { kind: 'turn', id: wp.id })}
                    />
                    <circle className="planner-handle" cx={h.tip.x} cy={h.tip.y} r={3.1} pointerEvents="none" />
                  </g>
                );
              })}

              <g pointerEvents="none" aria-hidden="true">
                {analysis.turnsAt.map((turn, i) => {
                  const p = points[i];
                  if (!turn || !p) return null;
                  const text = `${turn.direction === 'right' ? 'R' : 'L'} ${formatNum(turn.degrees)}°`;
                  const w = text.length * 2.5 + 5;
                  const bx = clamp(p.x + 7, 2, field.width - w - 2);
                  const by = clamp(p.y - 13, 2, field.height - 10);
                  return (
                    <g key={`turn-badge-${i}`} className={`planner-turn-label ${turn.direction}`}>
                      <rect x={bx} y={by} width={w} height={8} rx={2.5} />
                      <text x={bx + w / 2} y={by + 5.7} textAnchor="middle">
                        {text}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>

            {dryRun.marker && (
              <div
                className="planner-robot"
                aria-hidden="true"
                style={{
                  left: `${((dryRun.marker.x + FIELD_PAD) / fieldViewW) * 100}%`,
                  top: `${((dryRun.marker.y + FIELD_PAD) / fieldViewH) * 100}%`,
                  transform: `translate(-50%, -50%) rotate(${dryRun.marker.heading}deg)`,
                  transitionDuration: `${dryRun.marker.duration}ms`,
                }}
              >
                <span className="planner-robot-arrow" />
              </div>
            )}
          </div>

          {hits.length > 0 && (
            <p className="planner-hit-warning" role="status">
              {hitWarning(hits, 'before you run the dry run or save the code')}
            </p>
          )}

          <div className="planner-legend" aria-hidden="true">
            <span className="planner-legend-item">
              <span className="planner-dot start" /> Start
            </span>
            <span className="planner-legend-item">
              <span className="planner-dot waypoint" /> Waypoint
            </span>
            <span className="planner-legend-item">
              <span className="planner-dot handle" /> Turn handle
            </span>
            <span className="planner-legend-item">
              <span className="planner-dot path" /> Route
            </span>
            <span className="planner-legend-item">
              <span className="planner-dot obstacle" /> Obstacle
            </span>
            <span className="planner-legend-item">
              <span className="planner-dot piece" /> Game piece
            </span>
          </div>
          <p className="canvas-foot">
            Drag the start point and its blue arrow to set where the robot starts and which way it faces. Drag a waypoint or
            its arrow to change the next leg and turn.             Each leg has its own speed, reverse, and rolling-turn option. Reverse
            legs face away from the waypoint. A rolling turn rounds the corner at the start of a leg while the robot drives.
            Choose an obstacle or game piece, tap the field to place it, then drag it to move it. Drag its handle to resize it.
            Arrow keys make small moves; hold Shift for 6 in. or 15°. Delete removes a focused waypoint or mark.
          </p>
        </section>

        <div className="planner-side">
          <section className="panel planner-route-panel" aria-label="Route">
            <div className="planner-panel-head">
              <h2>Route</h2>
              <p>{routeSummary}</p>
            </div>

            {analysis.steps.length > 0 ? (
              <ol className="planner-steps">
                {analysis.steps.map((step, i) => (
                  <li key={i} className={`planner-step ${step.kind}`}>
                    <span className="planner-step-num">{i + 1}</span>
                    <span>{step.label}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="planner-empty">No drive steps yet. Add a waypoint to make a route.</p>
            )}

            {plan.waypoints.length > 0 && (
              <div className="planner-points-wrap">
                <h3>Leg options</h3>
                <ul className="planner-legs">
                  {plan.waypoints.map((wp, i) => {
                    const options = legOptions(wp);
                    const from = i === 0 ? plan.start : plan.waypoints[i - 1];
                    const fromPoint = from ?? plan.start;
                    const legLength = Math.hypot(wp.x - fromPoint.x, wp.y - fromPoint.y);
                    return (
                      <li key={wp.id} className="planner-leg-row">
                        <div className="planner-leg-head">
                          <strong>Leg {i + 1}</strong>
                          <span className="planner-leg-path">
                            {i === 0 ? 'Start' : `Waypoint ${i}`} → Waypoint {i + 1}
                          </span>
                          <span className="planner-leg-distance">
                            {legLength < 1 ? 'Under 1 in.' : `${formatNum(legLength)} in.`}
                          </span>
                        </div>
                        <div className="planner-leg-fields">
                          <label className="planner-leg-field">
                            <span>Speed</span>
                            <LegSpeedInput
                              key={`${activeId}-${wp.id}`}
                              speed={options.speed}
                              label={`Leg ${i + 1} speed percent`}
                              onChange={(speed) => updateLegOptions(wp.id, { speed })}
                            />
                            <span>%</span>
                          </label>
                          <label className="planner-leg-field planner-leg-check">
                            <input
                              type="checkbox"
                              checked={options.reverse}
                              aria-label={`Leg ${i + 1} reverse`}
                              onChange={(e) => updateLegOptions(wp.id, { reverse: e.target.checked })}
                            />
                            Reverse
                          </label>
                          <label
                            className="planner-leg-field planner-leg-check"
                            title="Round the corner at the start of this leg while driving. Needs a turn and the same drive direction as the previous leg."
                          >
                            <input
                              type="checkbox"
                              checked={options.rollingTurn}
                              aria-label={`Leg ${i + 1} rolling turn`}
                              onChange={(e) => updateLegOptions(wp.id, { rollingTurn: e.target.checked })}
                            />
                            Rolling turn
                          </label>
                        </div>
                        {options.rollingTurn && analysis.rollingNotes[i] && (
                          <p className="planner-leg-note" role="status">
                            {analysis.rollingNotes[i]}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <p className="planner-leg-hint">
                  Reverse backs the robot along the leg. A rolling turn rounds the corner at the start of a leg while driving.
                  It starts on leg 2 and needs a turn with the same drive direction as the leg before it.
                </p>
              </div>
            )}

            {plan.waypoints.length > 0 && (
              <div className="planner-points-wrap">
                <h3>Waypoints and turns</h3>
                <ul className="planner-points">
                  {plan.waypoints.map((wp, i) => (
                    <li key={wp.id} className="planner-point-row">
                      <span>
                        <strong>Waypoint {i + 1}</strong> · x {Math.round(wp.x)} in, y {Math.round(wp.y)} in
                      </span>
                      <button
                        type="button"
                        className="planner-mini-btn"
                        onClick={() => removeWaypoint(wp.id)}
                        aria-label={`Remove waypoint ${i + 1}`}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                  <li className="planner-point-row">
                    <span>
                      {plan.finalHeading === null
                        ? finalTurnReady
                          ? 'Final turn: none'
                          : 'Final turn: add a drive leg first'
                        : finalTurn
                          ? `Final turn: turn ${finalTurn.direction} ${formatNum(finalTurn.degrees)}°`
                          : 'Final turn: no turn needed'}
                    </span>
                    {plan.finalHeading === null ? (
                      finalTurnReady ? (
                        <button type="button" className="planner-mini-btn" onClick={addFinalTurn}>
                          + Final turn
                        </button>
                      ) : null
                    ) : (
                      <button type="button" className="planner-mini-btn" onClick={removeFinalTurn}>
                        Remove
                      </button>
                    )}
                  </li>
                </ul>
              </div>
            )}

            {plan.marks.length > 0 && (
              <div className="planner-points-wrap">
                <h3>Field marks</h3>
                <ul className="planner-points">
                  {plan.marks.map((m) => {
                    const label = markLabel(plan.marks, m);
                    const hit = hitMarkIds.has(m.id);
                    return (
                      <li key={m.id} className={`planner-point-row${hit ? ' hit' : ''}`}>
                        <span>
                          <strong>{label}</strong> · x {Math.round(m.x)} in, y {Math.round(m.y)} in ·{' '}
                          {formatNum(m.w)} × {formatNum(m.h)} in
                          {hit && (
                            <>
                              {' '}
                              <span className="planner-hit-tag">Route hits this</span>
                            </>
                          )}
                        </span>
                        <button
                          type="button"
                          className="planner-mini-btn"
                          onClick={() => removeMark(m.id)}
                          aria-label={`Remove ${label}`}
                        >
                          Remove
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {codeResult.issues.length > 0 && (
              <ul className="planner-issues" aria-label="Route issues">
                {codeResult.issues.map((issue, i) => (
                  <li key={i} className={`planner-issue ${issue.level}`}>
                    {issue.message}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel planner-code-panel" aria-label="Route code">
            <div className="planner-panel-head">
              <h2>VEXcode Python</h2>
              <p>
                {codeResult.ok
                  ? hits.length > 0
                    ? 'A mark is on the route. Move the route, start point, or mark before you save or dry run.'
                    : 'Code for this route and this robot. Save it to Programs or copy it to VEXcode.'
                  : 'Fix the route issues to get the code.'}
              </p>
            </div>
            {codeResult.ok ? (
              <CodeBlock
                code={codeResult.code}
                lang="python"
                robot={robot}
                onSave={(code) => {
                  if (hits.length > 0) {
                    onNotify?.(hitWarning(hits, 'before you save'));
                    return false;
                  }
                  return onSaveProgram(code, codeResult.request);
                }}
              />
            ) : (
              <div className="planner-code-blocked">
                <p>{firstError || 'The code will show here when the route is ready.'}</p>
                <button type="button" className="btn" onClick={onOpenBuilder}>
                  Open Builder
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
