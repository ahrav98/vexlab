import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FIELD_IN,
  IQ_FIELD,
  LEG_SPEED_MAX,
  LEG_SPEED_MIN,
  MARK_HANDLE_OFFSET,
  MARK_LIMITS,
  MAX_MARKS,
  MAX_WAYPOINTS,
  ROUTE_SPEED,
  START_PRESET_IDS,
  V5_FIELD,
  activeStartPreset,
  analyzeRoute,
  buildRoute,
  buildRouteCode,
  buildRouteTimeline,
  clampLegSpeed,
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
  marksOverlap,
  mirrorHeading,
  mirrorPathPlan,
  normHeading,
  pickMarkGesture,
  PLAN_HISTORY_LIMIT,
  recordPlanHistory,
  redoPlanHistory,
  planOutsideField,
  resetRoutePlan,
  resizeFieldMark,
  shortestTurn,
  startPresetAt,
  startPresets,
  undoPlanHistory,
} from '../src/pathPlan.ts';
import type { FieldMark, PathPlan } from '../src/pathPlan.ts';
import { checkCode } from '../src/codeCheck.ts';
import { getPart, partPlatform } from '../src/parts.ts';
import { iqRobot, v5ArmRobot, v5Drive, mkPart, mkRobot, noMotorRobot, oneMotorRobot } from './helpers.ts';

function planWith(
  waypoints: { x: number; y: number; speed?: number; reverse?: boolean; rollingTurn?: boolean }[],
  start = { x: 72, y: 120, heading: 0 },
  finalHeading: number | null = null,
  marks: FieldMark[] = [],
): PathPlan {
  return {
    start,
    waypoints: waypoints.map((w, i) => ({ id: `w${i + 1}`, ...w })),
    finalHeading,
    marks,
  };
}

test('heading helpers use compass directions and take the short turn', () => {
  assert.equal(headingTo({ x: 72, y: 72 }, { x: 72, y: 24 }), 0);
  assert.equal(headingTo({ x: 72, y: 72 }, { x: 120, y: 72 }), 90);
  assert.equal(headingTo({ x: 72, y: 72 }, { x: 72, y: 120 }), 180);
  assert.equal(headingTo({ x: 72, y: 72 }, { x: 24, y: 72 }), 270);
  assert.equal(shortestTurn(0, 90), 90);
  assert.equal(shortestTurn(90, 0), -90);
  assert.equal(shortestTurn(350, 10), 20);
  assert.equal(shortestTurn(10, 350), -20);
  assert.equal(shortestTurn(0, 180), 180);
  assert.equal(normHeading(-90), 270);
  assert.equal(normHeading(360), 0);
  assert.equal(normHeading(359.97), 0);
  assert.equal(formatNum(48), '48');
  assert.equal(formatNum(48.25), '48.3');
  assert.equal(formatNum(-0.01), '0');
});

test('the default plan is a short straight route inside the field', () => {
  const plan = defaultPathPlan();
  assert.equal(plan.waypoints.length, 1);
  assert.equal(plan.finalHeading, null);
  assert.deepEqual(plan.marks, []);
  assert.ok(plan.start.x >= 0 && plan.start.x <= FIELD_IN && plan.start.y >= 0 && plan.start.y <= FIELD_IN);
  const analysis = analyzeRoute(plan);
  assert.equal(analysis.steps.length, 1);
  assert.deepEqual(analysis.steps[0], {
    kind: 'drive',
    inches: 48,
    direction: 'forward',
    speed: ROUTE_SPEED,
    label: 'Drive forward 48 in.',
  });
  assert.equal(analysis.totalInches, 48);
  assert.equal(analysis.turnCount, 0);
  assert.equal(analysis.driveCount, 1);
  assert.deepEqual(analysis.turnsAt, [null, null]);
});

test('a right-angle corner turns at the waypoint before the next drive', () => {
  const plan = planWith([{ x: 72, y: 72 }, { x: 120, y: 72 }]);
  const analysis = analyzeRoute(plan);
  assert.deepEqual(analysis.steps, [
    { kind: 'drive', inches: 48, direction: 'forward', speed: 50, label: 'Drive forward 48 in.' },
    { kind: 'turn', direction: 'right', degrees: 90, speed: 50, label: 'Turn right 90°' },
    { kind: 'drive', inches: 48, direction: 'forward', speed: 50, label: 'Drive forward 48 in.' },
  ]);
  assert.equal(analysis.turnCount, 1);
  assert.equal(analysis.driveCount, 2);
  assert.equal(analysis.totalInches, 96);
  assert.deepEqual(analysis.turnsAt[0], null);
  assert.deepEqual(analysis.turnsAt[1], { direction: 'right', degrees: 90 });
  assert.deepEqual(analysis.turnsAt[2], null);
});

test('start heading and final heading add turns at the start and at the last waypoint', () => {
  const startTurn = planWith([{ x: 72, y: 72 }], { x: 72, y: 120, heading: 90 });
  const a1 = analyzeRoute(startTurn);
  assert.deepEqual(a1.steps[0], {
    kind: 'turn',
    direction: 'left',
    degrees: 90,
    speed: 50,
    label: 'Turn left 90°',
  });
  assert.deepEqual(a1.steps[1], {
    kind: 'drive',
    inches: 48,
    direction: 'forward',
    speed: 50,
    label: 'Drive forward 48 in.',
  });
  assert.deepEqual(a1.turnsAt[0], { direction: 'left', degrees: 90 });

  const finalRight = analyzeRoute(planWith([{ x: 72, y: 72 }, { x: 120, y: 72 }], { x: 72, y: 120, heading: 0 }, 180));
  assert.deepEqual(finalRight.steps[finalRight.steps.length - 1], {
    kind: 'turn',
    direction: 'right',
    degrees: 90,
    speed: 50,
    label: 'Turn right 90°',
  });
  assert.equal(finalRight.turnCount, 2);
  assert.deepEqual(finalRight.turnsAt[2], { direction: 'right', degrees: 90 });

  const finalLeft = analyzeRoute(planWith([{ x: 72, y: 72 }, { x: 120, y: 72 }], { x: 72, y: 120, heading: 0 }, 0));
  assert.deepEqual(finalLeft.steps[finalLeft.steps.length - 1], {
    kind: 'turn',
    direction: 'left',
    degrees: 90,
    speed: 50,
    label: 'Turn left 90°',
  });
  assert.deepEqual(finalLeft.turnsAt[2], { direction: 'left', degrees: 90 });
});

test('a final heading with no waypoints adds no steps', () => {
  const plan = planWith([], { x: 72, y: 120, heading: 0 }, 90);
  const analysis = analyzeRoute(plan);
  assert.deepEqual(analysis.steps, []);
  assert.deepEqual(analysis.turnsAt, [null]);
  assert.equal(analysis.turnCount, 0);
});

test('a final heading is ignored when no leg has a drive', () => {
  const plan = planWith([{ x: 72, y: 120 }], { x: 72, y: 120, heading: 0 }, 90);
  const analysis = analyzeRoute(plan);
  assert.deepEqual(analysis.steps, []);
  assert.deepEqual(analysis.turnsAt, [null, null]);
  assert.equal(analysis.turnCount, 0);
  assert.equal(analysis.driveCount, 0);
  assert.deepEqual(buildRouteTimeline(plan), []);
  const res = buildRouteCode(v5Drive(), plan);
  assert.equal(res.ok, false);
  assert.equal(res.code, '');
  assert.match(res.issues.find((i) => i.level === 'error')!.message, /Add a waypoint/);
});

test('tiny or overlapping legs are skipped without bad numbers', () => {
  const plan = planWith([{ x: 72, y: 120 }, { x: 72, y: 72 }]);
  const steps = buildRoute(plan);
  assert.equal(steps.length, 1);
  assert.deepEqual(steps[0], {
    kind: 'drive',
    inches: 48,
    direction: 'forward',
    speed: 50,
    label: 'Drive forward 48 in.',
  });
  for (const s of steps) {
    assert.ok(s.kind === 'drive' ? Number.isFinite(s.inches) : Number.isFinite(s.degrees));
  }
});

test('dry-run frames start at the start point and follow the turns', () => {
  const plan = planWith([{ x: 72, y: 72 }, { x: 120, y: 72 }]);
  const frames = buildRouteTimeline(plan);
  assert.equal(frames.length, 4);
  assert.deepEqual(frames[0], { x: 72, y: 120, heading: 0, label: 'Start position', duration: 450 });
  assert.deepEqual(frames[1], { x: 72, y: 72, heading: 0, label: 'Drive forward 48 in.', duration: 1460 });
  assert.equal(frames[2].x, 72);
  assert.equal(frames[2].y, 72);
  assert.equal(frames[2].heading, 90);
  assert.equal(frames[2].label, 'Turn right 90°');
  assert.equal(frames[3].x, 120);
  assert.equal(frames[3].y, 72);
  assert.equal(frames[3].heading, 90);
  assert.equal(frames[3].label, 'Drive forward 48 in.');
  for (const f of frames) {
    assert.ok(Number.isFinite(f.x) && Number.isFinite(f.y) && Number.isFinite(f.heading));
    assert.ok(Number.isFinite(f.duration) && f.duration > 0);
    assert.ok(f.x >= 0 && f.x <= FIELD_IN && f.y >= 0 && f.y <= FIELD_IN);
  }
  assert.deepEqual(buildRouteTimeline(planWith([])), []);
});

test('cleanPathPlan keeps valid plans and repairs junk', () => {
  const def = defaultPathPlan();
  assert.deepEqual(cleanPathPlan(null), def);
  assert.deepEqual(cleanPathPlan('bad'), def);
  assert.deepEqual(cleanPathPlan({}), def);

  const cleaned = cleanPathPlan({
    start: { x: -50, y: 999, heading: 450 },
    waypoints: [
      { id: 'a', x: 50, y: 60 },
      { id: 'a', x: 500, y: -10 },
      { id: '', x: 'bad', y: 20 },
      'junk',
      ...Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, x: 20 + i, y: 30 + i })),
    ],
    finalHeading: -90,
  });
  assert.equal(cleaned.start.x, 12);
  assert.equal(cleaned.start.y, FIELD_IN - 12);
  assert.equal(cleaned.start.heading, 90);
  assert.equal(cleaned.waypoints.length, MAX_WAYPOINTS);
  assert.equal(cleaned.waypoints[0].id, 'a');
  assert.equal(cleaned.waypoints[1].id, 'wp-2');
  assert.equal(cleaned.waypoints[1].x, FIELD_IN - 12);
  assert.equal(cleaned.waypoints[1].y, 12);
  assert.equal(cleaned.waypoints[2].id, 'p0');
  assert.equal(cleaned.waypoints[7].id, 'p5');
  assert.ok(cleaned.waypoints.every((w) => w.x >= 12 && w.x <= FIELD_IN - 12 && w.y >= 12 && w.y <= FIELD_IN - 12));
  const ids = new Set(cleaned.waypoints.map((w) => w.id));
  assert.equal(ids.size, cleaned.waypoints.length);
  assert.equal(cleaned.finalHeading, 270);

  const junkFirst = cleanPathPlan({
    start: { x: 72, y: 124, heading: 0 },
    waypoints: [
      null,
      'junk',
      { id: 'bad', x: 'nope', y: 5 },
      ...Array.from({ length: 10 }, (_, i) => ({ id: `q${i}`, x: 20 + i, y: 30 })),
    ],
    finalHeading: 90,
  });
  assert.equal(junkFirst.waypoints.length, MAX_WAYPOINTS);
  assert.equal(junkFirst.waypoints[0].id, 'q0');
  assert.equal(junkFirst.waypoints[7].id, 'q7');

  const noValid = cleanPathPlan({
    start: { x: 72, y: 124, heading: 0 },
    waypoints: [{ id: 'bad', x: 'x', y: 2 }],
    finalHeading: 90,
  });
  assert.deepEqual(noValid.waypoints, []);
  assert.equal(noValid.finalHeading, null);

  const many = cleanPathPlan({
    start: { x: 72, y: 120, heading: 0 },
    waypoints: Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, x: 20 + i, y: 30 + i })),
    finalHeading: null,
  });
  assert.equal(many.waypoints.length, MAX_WAYPOINTS);
  assert.equal(many.waypoints[0].id, 'p0');

  const empty = cleanPathPlan({ start: { x: 72, y: 120, heading: 0 }, waypoints: [], finalHeading: null });
  assert.deepEqual(empty.waypoints, []);
  assert.equal(empty.finalHeading, null);
});

test('cleanPathPlan keeps valid field marks, clamps them inside the field, and drops junk', () => {
  assert.deepEqual(cleanPathPlan({}).marks, []);
  assert.deepEqual(cleanPathPlan(defaultPathPlan()).marks, []);
  const cleaned = cleanPathPlan({
    start: { x: 72, y: 120, heading: 0 },
    waypoints: [{ id: 'w', x: 72, y: 72 }],
    marks: [
      { id: 'o1', kind: 'obstacle', x: -50, y: 999, w: 500, h: 2 },
      { id: 'g1', kind: 'piece', x: 50, y: 50, w: 99, h: 4 },
      { id: 'g1', kind: 'piece', x: 30, y: 30, w: 0, h: 0 },
      { id: 'bad-kind', kind: 'cone', x: 30, y: 30, w: 10, h: 10 },
      { id: 'bad-pos', kind: 'piece', x: 'nope', y: 30, w: 10, h: 10 },
      null,
      ...Array.from({ length: 20 }, (_, i) => ({
        id: `m${i}`,
        kind: i % 2 ? 'piece' : 'obstacle',
        x: 30 + i,
        y: 30 + i,
        w: 12,
        h: 12,
      })),
    ],
  });
  assert.equal(cleaned.marks.length, MAX_MARKS);
  const [o1, g1, g2] = cleaned.marks;
  assert.equal(o1.kind, 'obstacle');
  assert.equal(o1.w, MARK_LIMITS.obstacle.max);
  assert.equal(o1.h, MARK_LIMITS.obstacle.min);
  assert.equal(o1.x, MARK_LIMITS.obstacle.max / 2);
  assert.equal(o1.y, FIELD_IN - MARK_LIMITS.obstacle.min / 2);
  assert.equal(g1.kind, 'piece');
  assert.equal(g1.w, MARK_LIMITS.piece.max);
  assert.equal(g1.h, MARK_LIMITS.piece.max);
  assert.equal(g2.id, 'mark-3');
  assert.equal(g2.w, MARK_LIMITS.piece.min);
  assert.equal(g2.h, MARK_LIMITS.piece.min);
  assert.equal(new Set(cleaned.marks.map((m) => m.id)).size, cleaned.marks.length);
  for (const mark of cleaned.marks) {
    assert.equal(mark.kind === 'piece' ? mark.w === mark.h : true, true);
    assert.ok(mark.w >= MARK_LIMITS[mark.kind].min && mark.w <= MARK_LIMITS[mark.kind].max);
    assert.ok(mark.h >= MARK_LIMITS[mark.kind].min && mark.h <= MARK_LIMITS[mark.kind].max);
    assert.ok(mark.x - mark.w / 2 >= 0 && mark.x + mark.w / 2 <= FIELD_IN);
    assert.ok(mark.y - mark.h / 2 >= 0 && mark.y + mark.h / 2 <= FIELD_IN);
  }

  const marksOnly = cleanPathPlan({ marks: [{ id: 'keep', kind: 'piece', x: 80, y: 90, w: 12, h: 12 }] });
  assert.equal(marksOnly.marks.length, 1);
  assert.equal(marksOnly.marks[0].x, 80);
  assert.equal(marksOnly.marks[0].y, 90);
  assert.deepEqual(marksOnly.waypoints, []);
});

test('markAtPoint centers a default mark on the tapped spot and clamps it inside the field', () => {
  assert.deepEqual(markAtPoint('obstacle', 'o1', { x: 40, y: 60 }), {
    id: 'o1',
    kind: 'obstacle',
    x: 40,
    y: 60,
    w: 24,
    h: 24,
  });
  assert.deepEqual(markAtPoint('piece', 'g1', { x: 40, y: 60 }), {
    id: 'g1',
    kind: 'piece',
    x: 40,
    y: 60,
    w: 12,
    h: 12,
  });
  const obstacleEdge = markAtPoint('obstacle', 'o2', { x: -20, y: 170 });
  assert.equal(obstacleEdge.x, 12);
  assert.equal(obstacleEdge.y, 132);
  assert.equal(obstacleEdge.w, 24);
  const pieceEdge = markAtPoint('piece', 'g2', { x: 200, y: -5 });
  assert.equal(pieceEdge.x, 138);
  assert.equal(pieceEdge.y, 6);
  assert.equal(pieceEdge.w, 12);
  assert.deepEqual(markAtPoint('piece', 'g3', { x: 30, y: 30 }), {
    id: 'g3',
    kind: 'piece',
    x: 30,
    y: 30,
    w: 12,
    h: 12,
  });
});

test('findRouteHits warns when the start point or a drive leg touches a mark', () => {
  const straight = planWith([{ x: 72, y: 72 }]);
  const obstacle: FieldMark = { id: 'o1', kind: 'obstacle', x: 72, y: 96, w: 24, h: 24 };
  const hits = findRouteHits(straight, [obstacle]);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].markId, 'o1');
  assert.equal(hits[0].label, 'Obstacle 1');
  assert.equal(hits[0].where, 1);
  assert.equal(hits[0].message, 'The route drives through Obstacle 1 on the way to waypoint 1.');

  const safeObstacle: FieldMark = { id: 'o2', kind: 'obstacle', x: 30, y: 96, w: 24, h: 24 };
  assert.deepEqual(findRouteHits(straight, [safeObstacle]), []);
  const edgeTouch: FieldMark = { id: 'o3', kind: 'obstacle', x: 72, y: 78, w: 24, h: 12 };
  // Mark bottom edge is y 84, route ends at y 72; route runs through x 72, so it crosses this mark.
  assert.equal(findRouteHits(straight, [edgeTouch]).length, 1);
  const edgeMiss: FieldMark = { id: 'o4', kind: 'obstacle', x: 85, y: 96, w: 24, h: 24 };
  // Left edge at x 73, route is at x 72, one inch clear.
  assert.deepEqual(findRouteHits(straight, [edgeMiss]), []);

  const piece: FieldMark = { id: 'g1', kind: 'piece', x: 72, y: 96, w: 12, h: 12 };
  const pieceHits = findRouteHits(straight, [piece]);
  assert.equal(pieceHits.length, 1);
  assert.equal(pieceHits[0].label, 'Game piece 1');
  assert.equal(pieceHits[0].message, 'The route drives through Game piece 1 on the way to waypoint 1.');
  const pieceTangent: FieldMark = { ...piece, x: 78 };
  assert.equal(findRouteHits(straight, [pieceTangent]).length, 1, 'touching the circle edge counts');
  const pieceMiss: FieldMark = { ...piece, x: 80 };
  assert.deepEqual(findRouteHits(straight, [pieceMiss]), []);

  const corner = planWith([{ x: 72, y: 72 }, { x: 120, y: 72 }]);
  const wall: FieldMark = { id: 'w1', kind: 'obstacle', x: 108, y: 72, w: 12, h: 24 };
  const cornerHits = findRouteHits(corner, [wall]);
  assert.equal(cornerHits.length, 1);
  assert.equal(cornerHits[0].where, 2);
  assert.equal(cornerHits[0].message, 'The route drives through Obstacle 1 on the way to waypoint 2.');

  const startMark: FieldMark = { id: 'o1', kind: 'obstacle', x: 72, y: 120, w: 24, h: 24 };
  const startHits = findRouteHits(straight, [startMark]);
  assert.equal(startHits.length, 1);
  assert.equal(startHits[0].where, 'start');
  assert.equal(startHits[0].message, 'Start point is inside Obstacle 1.');
  const startAndLeg: FieldMark = { id: 'o1', kind: 'obstacle', x: 72, y: 110, w: 24, h: 24 };
  const oneHit = findRouteHits(straight, [startAndLeg]);
  assert.equal(oneHit.length, 1, 'one mark gives one warning');
  assert.equal(oneHit[0].message, 'Start point is inside Obstacle 1.');

  const marks: FieldMark[] = [
    { id: 'a', kind: 'obstacle', x: 20, y: 20, w: 12, h: 12 },
    { id: 'b', kind: 'piece', x: 40, y: 20, w: 12, h: 12 },
    { id: 'c', kind: 'obstacle', x: 60, y: 20, w: 12, h: 12 },
    { id: 'd', kind: 'piece', x: 80, y: 20, w: 12, h: 12 },
  ];
  assert.deepEqual(marks.map((m) => markLabel(marks, m)), ['Obstacle 1', 'Game piece 1', 'Obstacle 2', 'Game piece 2']);
  assert.deepEqual(marks.map((m) => markShortLabel(marks, m)), ['O1', 'G1', 'O2', 'G2']);
});

test('copyPathPlan copies the route with new waypoint and mark IDs and no shared objects', () => {
  const marks: FieldMark[] = [
    { id: 'o1', kind: 'obstacle', x: 30, y: 30, w: 24, h: 24 },
    { id: 'g1', kind: 'piece', x: 100, y: 100, w: 12, h: 12 },
  ];
  const plan = planWith([{ x: 72, y: 72 }, { x: 120, y: 72 }], { x: 72, y: 120, heading: 90 }, 180, marks);
  let n = 0;
  const copy = copyPathPlan(plan, () => `copy-${(n += 1)}`);

  assert.deepEqual(copy.start, plan.start);
  assert.equal(copy.finalHeading, 180);
  assert.deepEqual(
    copy.waypoints.map(({ x, y }) => ({ x, y })),
    plan.waypoints.map(({ x, y }) => ({ x, y })),
  );
  assert.deepEqual(
    copy.marks.map(({ kind, x, y, w, h }) => ({ kind, x, y, w, h })),
    plan.marks.map(({ kind, x, y, w, h }) => ({ kind, x, y, w, h })),
  );
  assert.deepEqual(copy.waypoints.map((w) => w.id), ['copy-1', 'copy-2']);
  assert.deepEqual(copy.marks.map((m) => m.id), ['copy-3', 'copy-4']);

  copy.start.x = 24;
  copy.waypoints[0].x = 60;
  copy.marks[0].x = 50;
  copy.marks[0].w = 36;
  assert.equal(plan.start.x, 72);
  assert.equal(plan.waypoints[0].x, 72);
  assert.equal(plan.marks[0].x, 30);
  assert.equal(plan.marks[0].w, 24);
  assert.notEqual(copy.start, plan.start);
  assert.notEqual(copy.waypoints, plan.waypoints);
  assert.notEqual(copy.marks, plan.marks);
});

test('resetRoutePlan resets the route and keeps the field marks', () => {
  const marks: FieldMark[] = [
    { id: 'o1', kind: 'obstacle', x: 72, y: 100, w: 24, h: 24 },
    { id: 'g1', kind: 'piece', x: 36, y: 60, w: 12, h: 12 },
  ];
  const plan = planWith([{ x: 100, y: 100 }], { x: 72, y: 124, heading: 90 }, 90, marks);
  const reset = resetRoutePlan(plan);
  assert.deepEqual(reset.start, defaultPathPlan().start);
  assert.deepEqual(reset.waypoints, defaultPathPlan().waypoints);
  assert.equal(reset.finalHeading, null);
  assert.deepEqual(reset.marks, marks);
});

test('leg options default safely, clamp stored values, and copy with the route', () => {
  assert.deepEqual(defaultLegOptions(), { speed: ROUTE_SPEED, reverse: false, rollingTurn: false });
  assert.deepEqual(legOptions(undefined), defaultLegOptions());
  assert.deepEqual(legOptions({}), defaultLegOptions());
  assert.equal(clampLegSpeed(undefined), ROUTE_SPEED);
  assert.equal(clampLegSpeed(''), ROUTE_SPEED);
  assert.equal(clampLegSpeed('abc'), ROUTE_SPEED);
  assert.equal(clampLegSpeed(1), LEG_SPEED_MIN);
  assert.equal(clampLegSpeed(999), LEG_SPEED_MAX);
  assert.equal(clampLegSpeed('62.6'), 63);
  assert.equal(clampLegSpeed(-5, 75), LEG_SPEED_MIN);

  assert.equal(legFacing({ x: 72, y: 72 }, { x: 120, y: 72 }), 90);
  assert.equal(legFacing({ x: 72, y: 72 }, { x: 120, y: 72 }, true), 270);

  const cleaned = cleanPathPlan({
    start: { x: 72, y: 120, heading: 0 },
    waypoints: [
      { id: 'a', x: 72, y: 80, speed: 80, reverse: true, rollingTurn: true },
      { id: 'b', x: 90, y: 80, speed: 500, reverse: 'yes', rollingTurn: 1 },
      { id: 'c', x: 60, y: 80, speed: 2, reverse: false, rollingTurn: false },
    ],
    finalHeading: null,
  });
  assert.deepEqual(legOptions(cleaned.waypoints[0]), { speed: 80, reverse: true, rollingTurn: true });
  assert.deepEqual(legOptions(cleaned.waypoints[1]), { speed: LEG_SPEED_MAX, reverse: false, rollingTurn: false });
  assert.deepEqual(legOptions(cleaned.waypoints[2]), { speed: LEG_SPEED_MIN, reverse: false, rollingTurn: false });

  const plan = planWith([{ x: 72, y: 72, speed: 75, reverse: true, rollingTurn: true }]);
  let n = 0;
  const copy = copyPathPlan(plan, () => `copy-${(n += 1)}`);
  assert.deepEqual(legOptions(copy.waypoints[0]), { speed: 75, reverse: true, rollingTurn: true });
  copy.waypoints[0].speed = 20;
  copy.waypoints[0].reverse = false;
  assert.equal(plan.waypoints[0].speed, 75);
  assert.equal(plan.waypoints[0].reverse, true);
});

test('route analysis applies per-leg speed and reverse, and keeps point turns when a rolling turn cannot apply', () => {
  const plan = planWith(
    [
      { x: 72, y: 72, speed: 30 },
      { x: 120, y: 72, speed: 80, reverse: true, rollingTurn: true },
    ],
    { x: 72, y: 120, heading: 0 },
    0,
  );
  const analysis = analyzeRoute(plan);
  assert.deepEqual(analysis.steps, [
    { kind: 'drive', inches: 48, direction: 'forward', speed: 30, label: 'Drive forward 48 in. at 30%' },
    { kind: 'turn', direction: 'left', degrees: 90, speed: 80, label: 'Turn left 90° at 80%' },
    { kind: 'drive', inches: 48, direction: 'reverse', speed: 80, label: 'Drive reverse 48 in. at 80%' },
    { kind: 'turn', direction: 'right', degrees: 90, speed: 80, label: 'Turn right 90° at 80%' },
  ]);
  assert.deepEqual(analysis.turnsAt, [null, { direction: 'left', degrees: 90 }, { direction: 'right', degrees: 90 }]);
  assert.deepEqual(analysis.rollingNotes, [null, 'Rolling turn needs the previous leg to drive the same way.']);
  assert.equal(analysis.totalInches, 96);
  assert.equal(analysis.turnCount, 2);
  assert.equal(analysis.driveCount, 2);

  const reverseFirst = analyzeRoute(planWith([{ x: 72, y: 72, reverse: true }], { x: 72, y: 120, heading: 0 }));
  assert.equal(reverseFirst.steps[0].kind, 'turn');
  assert.equal(reverseFirst.steps[0].kind === 'turn' ? reverseFirst.steps[0].direction : '', 'right');
  assert.equal(reverseFirst.steps[0].kind === 'turn' ? reverseFirst.steps[0].degrees : 0, 180);
  assert.deepEqual(reverseFirst.steps[1], {
    kind: 'drive',
    inches: 48,
    direction: 'reverse',
    speed: 50,
    label: 'Drive reverse 48 in.',
  });
  assert.deepEqual(reverseFirst.turnsAt[0], { direction: 'right', degrees: 180 });

  const rollingFirst = analyzeRoute(planWith([{ x: 72, y: 72, speed: 70, rollingTurn: true }]));
  assert.equal(rollingFirst.steps.length, 1);
  assert.deepEqual(rollingFirst.steps[0], {
    kind: 'drive',
    inches: 48,
    direction: 'forward',
    speed: 70,
    label: 'Drive forward 48 in. at 70%',
  });
  assert.equal(rollingFirst.rollingNotes[0], 'Rolling turn starts on the second leg.');

  const rollingStraight = analyzeRoute(planWith([{ x: 72, y: 72 }, { x: 72, y: 24, rollingTurn: true }]));
  assert.equal(rollingStraight.steps.length, 2);
  assert.deepEqual(rollingStraight.rollingNotes, [null, 'There is no turn at the start of this leg.']);
});

test('a forward rolling turn rounds the corner with an arc and shortens both drives', () => {
  const plan = planWith(
    [
      { x: 72, y: 72, speed: 30 },
      { x: 120, y: 72, speed: 80, rollingTurn: true },
    ],
    { x: 72, y: 120, heading: 0 },
    0,
  );
  const analysis = analyzeRoute(plan);
  assert.deepEqual(analysis.rollingNotes, [null, null]);
  assert.equal(analysis.steps.length, 4);
  assert.deepEqual(analysis.steps[0], {
    kind: 'drive',
    inches: 36,
    direction: 'forward',
    speed: 30,
    label: 'Drive forward 36 in. at 30%',
  });
  const arc = analysis.steps[1];
  assert.equal(arc.kind, 'arc');
  if (arc.kind !== 'arc') assert.fail('expected a rolling arc');
  assert.equal(arc.direction, 'right');
  assert.equal(arc.degrees, 90);
  assert.ok(Math.abs(arc.radius - 12) < 1e-9);
  assert.equal(arc.speed, 80);
  assert.equal(arc.reverse, false);
  assert.equal(arc.legIndex, 1);
  assert.equal(arc.label, 'Rolling turn right 90° · 18.8 in. arc at 80%');
  assert.deepEqual(analysis.steps[2], {
    kind: 'drive',
    inches: 36,
    direction: 'forward',
    speed: 80,
    label: 'Drive forward 36 in. at 80%',
  });
  assert.deepEqual(analysis.steps[3], {
    kind: 'turn',
    direction: 'left',
    degrees: 90,
    speed: 80,
    label: 'Turn left 90° at 80%',
  });
  assert.deepEqual(analysis.turnsAt, [null, { direction: 'right', degrees: 90 }, { direction: 'left', degrees: 90 }]);
  assert.equal(analysis.totalInches, 90.8);
  assert.equal(analysis.turnCount, 2);
  assert.equal(analysis.driveCount, 2);
});

test('a reverse rolling turn uses the same arc geometry while backing', () => {
  const plan = planWith(
    [
      { x: 72, y: 120, reverse: true },
      { x: 120, y: 120, reverse: true, rollingTurn: true, speed: 60 },
    ],
    { x: 72, y: 72, heading: 0 },
  );
  const analysis = analyzeRoute(plan);
  assert.deepEqual(analysis.rollingNotes, [null, null]);
  assert.deepEqual(analysis.steps, [
    { kind: 'drive', inches: 36, direction: 'reverse', speed: 50, label: 'Drive reverse 36 in.' },
    {
      kind: 'arc',
      direction: 'left',
      degrees: 90,
      radius: 12,
      speed: 60,
      reverse: true,
      legIndex: 1,
      label: 'Rolling turn left 90° · 18.8 in. arc at 60%',
    },
    { kind: 'drive', inches: 36, direction: 'reverse', speed: 60, label: 'Drive reverse 36 in. at 60%' },
  ]);
  assert.deepEqual(analysis.turnsAt, [null, { direction: 'left', degrees: 90 }, null]);
  assert.equal(analysis.totalInches, 90.8);
  assert.equal(analysis.turnCount, 1);
  assert.equal(analysis.driveCount, 2);
});

test('route code uses rolling arcs with motor spins for V5 and IQ', () => {
  const forwardPlan = planWith(
    [
      { x: 72, y: 72, speed: 30 },
      { x: 120, y: 72, speed: 80, rollingTurn: true },
    ],
    { x: 72, y: 120, heading: 0 },
    0,
  );
  const v5 = buildRouteCode(v5Drive(), forwardPlan);
  assert.equal(v5.ok, true);
  assert.deepEqual(v5.issues, []);
  assert.match(v5.code, /drivetrain\.drive_for\(FORWARD, 36, INCHES, 30, PERCENT\)/);
  assert.match(v5.code, /# Rolling turn right 90° around a 12 in\. radius/);
  assert.match(v5.code, /right_motor = Motor\(Ports\.PORT2, GearSetting\.RATIO_18_1, True\).*reversed/);
  assert.match(v5.code, /right_motor\.spin_for\(REVERSE, [\d.]+, DEGREES, 80, PERCENT, False\)/);
  assert.match(v5.code, /left_motor\.spin_for\(FORWARD, [\d.]+, DEGREES, 80, PERCENT\)\n/);
  assert.match(v5.code, /drivetrain\.drive_for\(FORWARD, 36, INCHES, 80, PERCENT\)/);
  assert.match(v5.code, /drivetrain\.turn_for\(LEFT, 90, DEGREES, 80, PERCENT\)\n/);
  assert.equal(/drivetrain\.turn_for\(RIGHT, 90/.test(v5.code), false);
  assert.equal(v5.code.includes('drive_for(FORWARD, 48, INCHES'), false);
  assert.deepEqual(checkCode(v5Drive(), v5.code).warnings, []);
  // V5 defaults: track 295 mm, wheel 319.19 mm. The left wheel is on the outside of a right turn.
  const v5Left = Number(/left_motor\.spin_for\(FORWARD, ([\d.]+), DEGREES, 80/.exec(v5.code)![1]);
  const v5Right = Number(/right_motor\.spin_for\(REVERSE, ([\d.]+), DEGREES, 80/.exec(v5.code)![1]);
  assert.ok(Math.abs(v5Left - 801) < 2);
  assert.ok(Math.abs(v5Right - 279) < 2);
  assert.ok(v5Left > v5Right);

  const iq = buildRouteCode(iqRobot(), forwardPlan);
  assert.equal(iq.ok, true);
  assert.match(iq.code, /right_motor\.spin_for\(REVERSE, [\d.]+, DEGREES, 80, PERCENT, False\)/);
  assert.match(iq.code, /left_motor\.spin_for\(FORWARD, [\d.]+, DEGREES, 80, PERCENT\)\n/);
  assert.deepEqual(checkCode(iqRobot(), iq.code).warnings, []);

  const reversePlan = planWith(
    [
      { x: 72, y: 120, reverse: true },
      { x: 120, y: 120, reverse: true, rollingTurn: true, speed: 60 },
    ],
    { x: 72, y: 72, heading: 0 },
  );
  const reverse = buildRouteCode(v5Drive(), reversePlan);
  assert.equal(reverse.ok, true);
  assert.match(reverse.code, /right_motor\.spin_for\(FORWARD, [\d.]+, DEGREES, 60, PERCENT, False\)/);
  assert.match(reverse.code, /left_motor\.spin_for\(REVERSE, [\d.]+, DEGREES, 60, PERCENT\)\n/);
  assert.match(reverse.code, /drivetrain\.drive_for\(REVERSE, 36, INCHES, 60, PERCENT\)/);
  assert.equal(/drivetrain\.turn_for\(LEFT, 90/.test(reverse.code), false);
  assert.deepEqual(checkCode(v5Drive(), reverse.code).warnings, []);

  const straight = buildRouteCode(v5Drive(), planWith([{ x: 72, y: 72, speed: 70, rollingTurn: true }]));
  assert.equal(straight.ok, true);
  assert.equal(straight.code.includes('spin_for'), false, 'a straight rolling leg has no arc');
  assert.equal(straight.code.includes('turn_for'), false);

  // Reversed motor flags flip the command direction, and the gear ratio scales motor degrees.
  const geared = v5Drive();
  geared.hardware = { reverseLeft: true, reverseRight: false, gearRatio: 2 };
  const custom = buildRouteCode(geared, forwardPlan);
  assert.equal(custom.ok, true);
  assert.match(custom.code, /right_motor\.spin_for\(FORWARD, [\d.]+, DEGREES, 80, PERCENT, False\)/);
  assert.match(custom.code, /left_motor\.spin_for\(REVERSE, [\d.]+, DEGREES, 80, PERCENT\)\n/);
  const gearedLeft = Number(/left_motor\.spin_for\(REVERSE, ([\d.]+), DEGREES, 80/.exec(custom.code)![1]);
  const gearedRight = Number(/right_motor\.spin_for\(FORWARD, ([\d.]+), DEGREES, 80/.exec(custom.code)![1]);
  assert.ok(Math.abs(gearedLeft - v5Left * 2) < 1);
  assert.ok(Math.abs(gearedRight - v5Right * 2) < 1);
  assert.deepEqual(checkCode(geared, custom.code).warnings, []);
});

test('route dry run uses per-leg speed and reverse, and curves through rolling turns', () => {
  const base = buildRouteTimeline(planWith([{ x: 72, y: 72 }]));
  const fast = buildRouteTimeline(planWith([{ x: 72, y: 72, speed: 100 }]));
  const slow = buildRouteTimeline(planWith([{ x: 72, y: 72, speed: 25 }]));
  assert.equal(base[1].duration, 1460);
  assert.equal(fast[1].duration, 730);
  assert.equal(slow[1].duration, 2920);
  assert.equal(fast[1].label, 'Drive forward 48 in. at 100%');
  assert.equal(slow[1].label, 'Drive forward 48 in. at 25%');

  const reverse = buildRouteTimeline(planWith([{ x: 120, y: 72, reverse: true }], { x: 72, y: 72, heading: 90 }));
  assert.equal(reverse.length, 3);
  assert.deepEqual(reverse[1], { x: 72, y: 72, heading: 270, label: 'Turn right 180°', duration: 1170 });
  assert.deepEqual(reverse[2], { x: 120, y: 72, heading: 270, label: 'Drive reverse 48 in.', duration: 1460 });

  const rollingPlan = planWith(
    [
      { x: 72, y: 72, speed: 30 },
      { x: 120, y: 72, speed: 80, rollingTurn: true },
    ],
    { x: 72, y: 120, heading: 0 },
    0,
  );
  const rolling = buildRouteTimeline(rollingPlan);
  assert.equal(rolling.length, 7);
  assert.deepEqual(rolling[0], { x: 72, y: 120, heading: 0, label: 'Start position', duration: 450 });
  assert.deepEqual(rolling[1], { x: 72, y: 84, heading: 0, label: 'Drive forward 36 in. at 30%', duration: 2033 });
  const arcLabel = 'Rolling turn right 90° · 18.8 in. arc at 80%';
  assert.deepEqual(rolling[2], { x: 73.6, y: 78, heading: 30, label: arcLabel, duration: 182 });
  assert.deepEqual(rolling[3], { x: 78, y: 73.6, heading: 60, label: arcLabel, duration: 182 });
  assert.deepEqual(rolling[4], { x: 84, y: 72, heading: 90, label: arcLabel, duration: 184 });
  assert.equal(rolling[3].y, 73.6, 'the midpoint of the arc is off the straight line between its ends');
  assert.deepEqual(rolling[5], { x: 120, y: 72, heading: 90, label: 'Drive forward 36 in. at 80%', duration: 763 });
  assert.deepEqual(rolling[6], { x: 120, y: 72, heading: 0, label: 'Turn left 90° at 80%', duration: 506 });
  for (const frame of rolling) {
    assert.ok(Number.isFinite(frame.x) && Number.isFinite(frame.y) && Number.isFinite(frame.heading));
    assert.ok(Number.isFinite(frame.duration) && frame.duration > 0);
  }

  const reverseRolling = buildRouteTimeline(
    planWith(
      [
        { x: 72, y: 120, reverse: true },
        { x: 120, y: 120, reverse: true, rollingTurn: true, speed: 60 },
      ],
      { x: 72, y: 72, heading: 0 },
    ),
  );
  assert.equal(reverseRolling.length, 6);
  assert.deepEqual(reverseRolling[0], { x: 72, y: 72, heading: 0, label: 'Start position', duration: 450 });
  assert.deepEqual(reverseRolling[1], { x: 72, y: 108, heading: 0, label: 'Drive reverse 36 in.', duration: 1220 });
  const reverseArc = 'Rolling turn left 90° · 18.8 in. arc at 60%';
  assert.deepEqual(reverseRolling[2], { x: 73.6, y: 114, heading: 330, label: reverseArc, duration: 243 });
  assert.deepEqual(reverseRolling[3], { x: 78, y: 118.4, heading: 300, label: reverseArc, duration: 243 });
  assert.deepEqual(reverseRolling[4], { x: 84, y: 120, heading: 270, label: reverseArc, duration: 245 });
  assert.deepEqual(reverseRolling[5], { x: 120, y: 120, heading: 270, label: 'Drive reverse 36 in. at 60%', duration: 1017 });
});

test('markHandlePoint and pickMarkGesture keep drag and resize gestures apart', () => {
  const piece: FieldMark = { id: 'g1', kind: 'piece', x: 100, y: 48, w: 12, h: 12 };
  assert.deepEqual(markHandlePoint(piece), { x: 108.5, y: 56.5 });
  assert.equal(pickMarkGesture(piece, { x: 100, y: 48 }), 'drag');
  assert.equal(pickMarkGesture(piece, { x: 109, y: 48 }), 'drag');
  assert.equal(pickMarkGesture(piece, markHandlePoint(piece)), 'resize');
  assert.equal(pickMarkGesture(piece, { x: 116, y: 56.5 }), 'resize');
  assert.equal(pickMarkGesture(piece, { x: 106, y: 54 }), 'resize');

  const tiny: FieldMark = { id: 'g2', kind: 'piece', x: 100, y: 60, w: 6, h: 6 };
  assert.equal(pickMarkGesture(tiny, { x: 100, y: 60 }), 'drag');
  assert.equal(pickMarkGesture(tiny, { x: 94, y: 54 }), 'drag');
  assert.equal(pickMarkGesture(tiny, markHandlePoint(tiny)), 'resize');
  assert.equal(pickMarkGesture(tiny, { x: 107.5, y: 65.5 }), 'resize');

  const obstacle: FieldMark = { id: 'o1', kind: 'obstacle', x: 40, y: 48, w: 24, h: 24 };
  assert.deepEqual(markHandlePoint(obstacle), { x: 54.5, y: 62.5 });
  assert.equal(pickMarkGesture(obstacle, { x: 40, y: 48 }), 'drag');
  assert.equal(pickMarkGesture(obstacle, markHandlePoint(obstacle)), 'resize');
});

test('mark overlap and resize helpers keep marks inside the field and inside their limits', () => {
  const obstacle: FieldMark = { id: 'o1', kind: 'obstacle', x: 72, y: 72, w: 24, h: 24 };
  assert.equal(marksOverlap(obstacle, { ...obstacle, x: 96 }), false, 'touching edges do not overlap');
  assert.equal(marksOverlap(obstacle, { ...obstacle, x: 95 }), true);
  assert.equal(marksOverlap(obstacle, { ...obstacle, y: 96 }), false);
  assert.equal(marksOverlap(obstacle, { ...obstacle, x: 72, y: 95 }), true);

  const same = resizeFieldMark(obstacle, {
    x: obstacle.x + obstacle.w / 2 + MARK_HANDLE_OFFSET,
    y: obstacle.y + obstacle.h / 2 + MARK_HANDLE_OFFSET,
  });
  assert.deepEqual(same, obstacle, 'the handle start point keeps the current size');
  const bigger = resizeFieldMark(obstacle, {
    x: obstacle.x + 18 + MARK_HANDLE_OFFSET,
    y: obstacle.y + 20 + MARK_HANDLE_OFFSET,
  });
  assert.equal(bigger.w, 36);
  assert.equal(bigger.h, 40);
  assert.equal(bigger.x, 72);
  assert.equal(bigger.y, 72);
  const tiny = resizeFieldMark(obstacle, { x: obstacle.x, y: obstacle.y });
  assert.equal(tiny.w, MARK_LIMITS.obstacle.min);
  assert.equal(tiny.h, MARK_LIMITS.obstacle.min);
  const huge = resizeFieldMark(obstacle, { x: 500, y: 500 });
  assert.equal(huge.w, MARK_LIMITS.obstacle.max);
  assert.equal(huge.h, MARK_LIMITS.obstacle.max);
  const edge = { ...obstacle, x: 24 };
  assert.equal(resizeFieldMark(edge, { x: 500, y: 500 }).w, 48, 'an edge mark cannot grow past the field edge');

  const piece: FieldMark = { id: 'g1', kind: 'piece', x: 80, y: 70, w: 12, h: 12 };
  const pieceGrow = resizeFieldMark(piece, { x: piece.x + 10 + MARK_HANDLE_OFFSET, y: piece.y });
  assert.deepEqual(pieceGrow, { ...piece, w: 20, h: 20 }, 'a game piece stays round');
  const pieceHuge = resizeFieldMark(piece, { x: 500, y: 500 });
  assert.equal(pieceHuge.w, MARK_LIMITS.piece.max);
  assert.equal(pieceHuge.h, MARK_LIMITS.piece.max);
});

test('route code stays valid but warns when the route drives through a mark', () => {
  const obstacle: FieldMark = { id: 'o1', kind: 'obstacle', x: 72, y: 100, w: 24, h: 24 };
  const res = buildRouteCode(v5Drive(), planWith([{ x: 72, y: 72 }], { x: 72, y: 120, heading: 0 }, null, [obstacle]));
  assert.equal(res.ok, true);
  assert.match(res.code, /drivetrain\.drive_for\(FORWARD, 48, INCHES, 50, PERCENT\)/);
  const warnings = res.issues.filter((i) => i.level === 'warn');
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].message, 'The route drives through Obstacle 1 on the way to waypoint 1.');
  assert.deepEqual(checkCode(v5Drive(), res.code).warnings, []);

  const safe: FieldMark = { id: 'o2', kind: 'obstacle', x: 30, y: 96, w: 24, h: 24 };
  const clear = buildRouteCode(v5Drive(), planWith([{ x: 72, y: 72 }], { x: 72, y: 120, heading: 0 }, null, [safe]));
  assert.equal(clear.ok, true);
  assert.deepEqual(clear.issues, []);
});

test('V5 route code matches the drive motors, gyro, ports, and turns', () => {
  const plan = planWith([{ x: 72, y: 72 }, { x: 120, y: 72 }], { x: 72, y: 120, heading: 0 }, 180);
  const res = buildRouteCode(v5Drive(), plan);
  assert.equal(res.ok, true);
  assert.deepEqual(res.issues, []);
  assert.match(res.code, /^# VEXcode V5 Python - autonomous route from the VEX Lab Path planner for "V5 Drive"/);
  assert.match(res.code, /from vex import \*/);
  assert.match(res.code, /brain = Brain\(\)/);
  assert.match(res.code, /left_motor = Motor\(Ports\.PORT1, GearSetting\.RATIO_18_1, False\)/);
  assert.match(res.code, /right_motor = Motor\(Ports\.PORT2, GearSetting\.RATIO_18_1, True\)  # right side is reversed/);
  assert.match(res.code, /gyro = Inertial\(Ports\.PORT3\)/);
  assert.match(res.code, /drivetrain = SmartDrive\(left_motor, right_motor, gyro, 319\.19, 295, 40, MM, 1\)/);
  assert.match(res.code, /gyro\.calibrate\(\)/);
  assert.equal((res.code.match(/drivetrain\.drive_for\(FORWARD, 48, INCHES, 50, PERCENT\)/g) || []).length, 2);
  assert.equal((res.code.match(/drivetrain\.turn_for\(RIGHT, 90, DEGREES, 50, PERCENT\)/g) || []).length, 2);
  assert.equal(res.code.indexOf('gyro.calibrate()') < res.code.indexOf('drivetrain.drive_for'), true);
  assert.equal(res.code.indexOf('drivetrain.drive_for') < res.code.indexOf('drivetrain.turn_for'), true);
  assert.ok(res.code.endsWith('drivetrain.stop()\nbrain.screen.print("Route done")'));
  assert.match(res.request, /^Path planner route \(2 waypoints, 2 turns, 96 in\)\./);
  assert.deepEqual(checkCode(v5Drive(), res.code).warnings, []);
});

test('IQ route code uses IQ motor, Gyro, and SmartDrive settings', () => {
  const robot = iqRobot();
  const plan = planWith([{ x: 72, y: 72 }], { x: 72, y: 120, heading: 0 });
  const res = buildRouteCode(robot, plan);
  assert.equal(res.ok, true);
  assert.match(res.code, /# VEXcode IQ \(2nd gen\) Python/);
  assert.match(res.code, /left_motor = Motor\(Ports\.PORT1, 1\.0, False\)/);
  assert.match(res.code, /right_motor = Motor\(Ports\.PORT2, 1\.0, True\)/);
  assert.match(res.code, /gyro = Gyro\(Ports\.PORT3\)/);
  assert.match(res.code, /drivetrain = SmartDrive\(left_motor, right_motor, gyro, 200, 173, 76, MM, 1\)/);
  assert.deepEqual(checkCode(robot, res.code).warnings, []);
  for (const p of robot.parts) {
    const part = getPart(p.partId);
    assert.ok(part);
    assert.notEqual(partPlatform(part), 'v5');
  }
});

test('a robot without a gyro gets DriveTrain code', () => {
  const robot = mkRobot('Two Motor Bot', [
    mkPart('v5-brain', { id: 'b', label: 'Brain' }),
    mkPart('v5-motor', { id: 'l', port: '1', label: 'Left' }),
    mkPart('v5-motor', { id: 'r', port: '2', label: 'Right' }),
  ]);
  const res = buildRouteCode(robot, planWith([{ x: 72, y: 72 }]));
  assert.equal(res.ok, true);
  assert.match(res.code, /drivetrain = DriveTrain\(left_motor, right_motor, 319\.19, 295, 40, MM, 1\)/);
  assert.ok(!res.code.includes('gyro'));
  assert.deepEqual(checkCode(robot, res.code).warnings, []);
});

test('a gyro with no port gives a warning and the code uses DriveTrain', () => {
  const robot = mkRobot('Gyro No Port', [
    mkPart('v5-brain', { id: 'b', label: 'Brain' }),
    mkPart('v5-motor', { id: 'l', port: '1', label: 'Left' }),
    mkPart('v5-motor', { id: 'r', port: '2', label: 'Right' }),
    mkPart('v5-inertial', { id: 'g', port: '', label: 'Gyro' }),
  ]);
  const res = buildRouteCode(robot, planWith([{ x: 72, y: 72 }]));
  assert.equal(res.ok, true);
  assert.match(res.code, /drivetrain = DriveTrain\(/);
  assert.ok(!res.code.includes('SmartDrive'));
  assert.equal(res.issues.some((i) => i.level === 'warn' && /has no Brain port/.test(i.message)), true);
});

test('route code is blocked with clear issues for a missing or invalid drive base', () => {
  const plan = planWith([{ x: 72, y: 72 }]);

  const noMotor = buildRouteCode(noMotorRobot(), plan);
  assert.equal(noMotor.ok, false);
  assert.equal(noMotor.code, '');
  assert.match(noMotor.issues.find((i) => i.level === 'error')!.message, /needs two drive motors/);

  const oneMotor = buildRouteCode(oneMotorRobot(), plan);
  assert.equal(oneMotor.ok, false);
  assert.match(oneMotor.issues.find((i) => i.level === 'error')!.message, /needs two drive motors\. Add a second motor/);

  const swapped = mkRobot('No Drive Pair', [
    mkPart('v5-brain', { id: 'b', label: 'Brain' }),
    mkPart('v5-motor', { id: 'a', port: '1', label: 'Arm', role: 'arm' }),
    mkPart('v5-motor', { id: 'i', port: '2', label: 'Intake', role: 'intake' }),
  ]);
  const noPair = buildRouteCode(swapped, plan);
  assert.equal(noPair.ok, false);
  assert.match(noPair.issues.find((i) => i.level === 'error')!.message, /needs a left drive motor and a right drive motor/);

  const noPort = mkRobot('No Port', [
    mkPart('v5-brain', { id: 'b', label: 'Brain' }),
    mkPart('v5-motor', { id: 'l', port: '', label: 'Left', role: 'left' }),
    mkPart('v5-motor', { id: 'r', port: '2', label: 'Right', role: 'right' }),
  ]);
  const noPortRes = buildRouteCode(noPort, plan);
  assert.equal(noPortRes.ok, false);
  assert.match(noPortRes.issues.find((i) => i.level === 'error')!.message, /left drive motor \(Left\) has no Brain port/);

  const samePort = mkRobot('Same Port', [
    mkPart('v5-brain', { id: 'b', label: 'Brain' }),
    mkPart('v5-motor', { id: 'l', port: '1', label: 'Left' }),
    mkPart('v5-motor', { id: 'r', port: '1', label: 'Right' }),
  ]);
  const sameRes = buildRouteCode(samePort, plan);
  assert.equal(sameRes.ok, false);
  const sameErrors = sameRes.issues.filter((i) => i.level === 'error');
  assert.equal(sameErrors.length, 1, 'one shared-port fault gives one message');
  assert.match(sameErrors[0].message, /^Port 1 is shared by Left, Right\./);

  const iqPorts = mkRobot('IQ Bad Ports', [
    mkPart('iq-brain', { id: 'b', label: 'IQ Brain' }),
    mkPart('iq-motor', { id: 'l', port: '13', label: 'Left' }),
    mkPart('iq-motor', { id: 'r', port: '2', label: 'Right' }),
  ]);
  const iqRes = buildRouteCode(iqPorts, plan);
  assert.equal(iqRes.ok, false);
  assert.match(iqRes.issues.find((i) => i.level === 'error')!.message, /VEX IQ \(2nd gen\) has ports 1 to 12/);
});

test('route code is blocked for an empty route or a shared port', () => {
  const empty = buildRouteCode(v5Drive(), planWith([]));
  assert.equal(empty.ok, false);
  assert.match(empty.issues.find((i) => i.level === 'error')!.message, /Add a waypoint/);

  const overlap = buildRouteCode(v5Drive(), planWith([{ x: 72, y: 120 }]));
  assert.equal(overlap.ok, false);
  assert.match(overlap.issues.find((i) => i.level === 'error')!.message, /Add a waypoint/);

  const shared = mkRobot('Shared Port', [
    mkPart('v5-brain', { id: 'b', label: 'Brain' }),
    mkPart('v5-motor', { id: 'l', port: '1', label: 'Left' }),
    mkPart('v5-motor', { id: 'r', port: '2', label: 'Right' }),
    mkPart('v5-distance', { id: 'd', port: '1', label: 'Distance' }),
  ]);
  const sharedRes = buildRouteCode(shared, planWith([{ x: 72, y: 72 }]));
  assert.equal(sharedRes.ok, false);
  const sharedErrors = sharedRes.issues.filter((i) => i.level === 'error');
  assert.equal(sharedErrors.length, 1);
  assert.match(sharedErrors[0].message, /Port 1 is shared by Left, Distance/);
});

test('a gyro that shares a drive port gives one shared-port error and blocks the code', () => {
  const robot = mkRobot('Gyro Shared', [
    mkPart('v5-brain', { id: 'b', label: 'Brain' }),
    mkPart('v5-motor', { id: 'l', port: '1', label: 'Left' }),
    mkPart('v5-motor', { id: 'r', port: '2', label: 'Right' }),
    mkPart('v5-inertial', { id: 'g', port: '1', label: 'Gyro' }),
  ]);
  const res = buildRouteCode(robot, planWith([{ x: 72, y: 72 }]));
  assert.equal(res.ok, false);
  assert.equal(res.code, '');
  const errors = res.issues.filter((i) => i.level === 'error');
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /^Port 1 is shared by Left, Gyro\./);
  assert.equal(res.issues.some((i) => /DriveTrain without a gyro/.test(i.message)), false);
});

test('the planner uses the first gyro with a valid, free port', () => {
  const base = [
    mkPart('v5-brain', { id: 'b', label: 'Brain' }),
    mkPart('v5-motor', { id: 'l', port: '1', label: 'Left' }),
    mkPart('v5-motor', { id: 'r', port: '2', label: 'Right' }),
  ];
  const twoGyros = mkRobot('Two Gyros', [
    ...base,
    mkPart('v5-inertial', { id: 'g1', port: '', label: 'Gyro A' }),
    mkPart('v5-inertial', { id: 'g2', port: '3', label: 'Gyro B' }),
  ]);
  const res = buildRouteCode(twoGyros, planWith([{ x: 72, y: 72 }]));
  assert.equal(res.ok, true);
  assert.match(res.code, /gyro = Inertial\(Ports\.PORT3\)/);
  assert.match(res.code, /SmartDrive\(left_motor, right_motor, gyro, 319\.19/);
  assert.equal(res.issues.some((i) => /DriveTrain without a gyro/.test(i.message)), false);

  const badPorts = mkRobot('Gyro Bad Port', [
    ...base,
    mkPart('v5-inertial', { id: 'g1', port: '25', label: 'Gyro A' }),
    mkPart('v5-inertial', { id: 'g2', port: '', label: 'Gyro B' }),
  ]);
  const fallback = buildRouteCode(badPorts, planWith([{ x: 72, y: 72 }]));
  assert.equal(fallback.ok, true);
  assert.match(fallback.code, /drivetrain = DriveTrain\(/);
  assert.ok(!fallback.code.includes('SmartDrive'));
  const gyroWarnings = fallback.issues.filter((i) => i.level === 'warn' && /DriveTrain without a gyro/.test(i.message));
  assert.equal(gyroWarnings.length, 2);
  assert.match(gyroWarnings[0].message, /has no Brain port/);
  assert.match(gyroWarnings[1].message, /has no Brain port/);

  const iqBad = mkRobot('IQ Gyro Bad Port', [
    mkPart('iq-brain', { id: 'b', label: 'IQ Brain' }),
    mkPart('iq-motor', { id: 'l', port: '1', label: 'Left' }),
    mkPart('iq-motor', { id: 'r', port: '2', label: 'Right' }),
    mkPart('iq-gyro', { id: 'g1', port: '13', label: 'IQ Gyro A' }),
    mkPart('iq-gyro', { id: 'g2', port: '', label: 'IQ Gyro B' }),
  ]);
  const iqFallback = buildRouteCode(iqBad, planWith([{ x: 72, y: 72 }]));
  assert.equal(iqFallback.ok, true);
  assert.match(iqFallback.code, /drivetrain = DriveTrain\(left_motor, right_motor, 200, 173/);
  const iqWarnings = iqFallback.issues.filter((i) => i.level === 'warn' && /DriveTrain without a gyro/.test(i.message));
  assert.equal(iqWarnings.length, 2);
  assert.match(iqWarnings[0].message, /uses Port 13\. VEX IQ \(2nd gen\) has ports 1 to 12/);
  assert.match(iqWarnings[1].message, /has no Brain port/);
});

test('a mixed-kit robot still gets platform-valid gyro handling and a builder warning', () => {
  const robot = mkRobot('Mixed', [
    mkPart('v5-brain', { id: 'b', label: 'Brain' }),
    mkPart('v5-motor', { id: 'l', port: '1', label: 'Left' }),
    mkPart('v5-motor', { id: 'r', port: '2', label: 'Right' }),
    mkPart('iq-gyro', { id: 'g', port: '3', label: 'IQ Gyro' }),
    mkPart('v5-battery', { id: 'bat', label: 'Battery' }),
  ]);
  const res = buildRouteCode(robot, planWith([{ x: 72, y: 72 }]));
  assert.equal(res.ok, true);
  assert.match(res.code, /drivetrain = DriveTrain\(/);
  assert.ok(!res.code.includes('Gyro('));
  assert.equal(res.issues.some((i) => i.level === 'warn' && /V5 and IQ parts are mixed/.test(i.message)), true);
  assert.deepEqual(checkCode(robot, res.code).warnings, []);
});

test('route code uses the robot hardware settings', () => {
  const robot = v5Drive();
  robot.hardware = {
    wheelSize: 259.33,
    trackWidth: 250,
    gearRatio: 1.5,
    cartridge: 'blue',
    reverseLeft: true,
    reverseRight: false,
  };
  const res = buildRouteCode(robot, planWith([{ x: 72, y: 72 }]));
  assert.equal(res.ok, true);
  const lines = res.code.split('\n');
  assert.equal(
    lines.find((line) => line.startsWith('left_motor = ')),
    'left_motor = Motor(Ports.PORT1, GearSetting.RATIO_6_1, True)  # left side is reversed',
  );
  assert.equal(
    lines.find((line) => line.startsWith('right_motor = ')),
    'right_motor = Motor(Ports.PORT2, GearSetting.RATIO_6_1, False)',
  );
  assert.match(res.code, /drivetrain = SmartDrive\(left_motor, right_motor, gyro, 259\.33, 250, 40, MM, 1\.5\)/);
});

test('route code with a red cartridge and no gyro uses DriveTrain hardware values', () => {
  const robot = v5Drive();
  robot.parts = robot.parts.filter((p) => p.partId !== 'v5-inertial');
  robot.hardware = { wheelSize: 400, trackWidth: 310, gearRatio: 2, cartridge: 'red' };
  const res = buildRouteCode(robot, planWith([{ x: 72, y: 72 }]));
  assert.equal(res.ok, true);
  assert.match(res.code, /left_motor = Motor\(Ports\.PORT1, GearSetting\.RATIO_36_1, False\)/);
  assert.match(res.code, /right_motor = Motor\(Ports\.PORT2, GearSetting\.RATIO_36_1, True\)  # right side is reversed/);
  assert.match(res.code, /drivetrain = DriveTrain\(left_motor, right_motor, 400, 310, 40, MM, 2\)/);
  assert.ok(!res.code.includes('SmartDrive'));
});

test('IQ route code keeps 1.0 motors and uses hardware drivetrain values', () => {
  const robot = iqRobot();
  robot.hardware = {
    wheelSize: 250,
    trackWidth: 180,
    gearRatio: 0.5,
    cartridge: 'blue',
    reverseLeft: true,
    reverseRight: false,
  };
  const res = buildRouteCode(robot, planWith([{ x: 72, y: 72 }]));
  assert.equal(res.ok, true);
  const lines = res.code.split('\n');
  assert.equal(
    lines.find((line) => line.startsWith('left_motor = ')),
    'left_motor = Motor(Ports.PORT1, 1.0, True)  # left side is reversed',
  );
  assert.equal(
    lines.find((line) => line.startsWith('right_motor = ')),
    'right_motor = Motor(Ports.PORT2, 1.0, False)',
  );
  assert.match(res.code, /drivetrain = SmartDrive\(left_motor, right_motor, gyro, 250, 180, 76, MM, 0\.5\)/);
  assert.ok(!res.code.includes('GearSetting'));
});

test('route dry run uses hardware timing and keeps default timing unchanged', () => {
  const plan = planWith([{ x: 72, y: 72 }, { x: 120, y: 72 }]);
  const base = buildRouteTimeline(plan);
  assert.deepEqual(base, buildRouteTimeline(plan, { platform: 'v5' }));
  assert.deepEqual(base, buildRouteTimeline(plan, { hardware: {}, platform: 'v5' }));
  assert.equal(base[1].duration, 1460);
  assert.equal(base[2].duration, 810);

  const fast = buildRouteTimeline(plan, { hardware: { cartridge: 'blue' }, platform: 'v5' });
  assert.equal(fast[1].duration, Math.round(1460 / 3));
  assert.equal(fast[2].duration, 270);
  assert.ok(fast[1].duration < base[1].duration);

  const slow = buildRouteTimeline(plan, { hardware: { cartridge: 'red', gearRatio: 1 }, platform: 'v5' });
  assert.equal(slow[1].duration, 2920);
  assert.equal(slow[2].duration, 1620);

  const wide = buildRouteTimeline(plan, { hardware: { trackWidth: 590 }, platform: 'v5' });
  assert.equal(wide[1].duration, 1460);
  assert.equal(wide[2].duration, 1620);

  const iqPlan = planWith([{ x: 12, y: 28 }, { x: 60, y: 28 }], { x: 12, y: 76, heading: 0 });
  const iqBase = buildRouteTimeline(iqPlan, { platform: 'iq' });
  const iqFast = buildRouteTimeline(iqPlan, { hardware: { cartridge: 'blue' }, platform: 'iq' });
  assert.deepEqual(iqFast, iqBase, 'IQ ignores the V5 cartridge and keeps default timing');
  assert.deepEqual(
    iqBase.map((frame) => [frame.label, frame.duration]),
    base.map((frame) => [frame.label, frame.duration]),
  );
  for (const frame of iqBase) {
    assert.ok(frame.x >= 0 && frame.x <= IQ_FIELD.width);
    assert.ok(frame.y >= 0 && frame.y <= IQ_FIELD.height);
  }
});

test('a route code can use the arm robot drive pair and extra parts do not block it', () => {
  const res = buildRouteCode(v5ArmRobot(), planWith([{ x: 72, y: 72 }]));
  assert.equal(res.ok, true);
  assert.match(res.code, /left_motor = Motor\(Ports\.PORT1/);
  assert.match(res.code, /right_motor = Motor\(Ports\.PORT2/);
  assert.match(res.code, /gyro = Inertial\(Ports\.PORT5\)/);
  assert.match(res.code, /SmartDrive\(left_motor, right_motor, gyro, 319\.19/);
  assert.deepEqual(checkCode(v5ArmRobot(), res.code).warnings, []);
});

test('field sizes match each kit and default plans stay inside the field', () => {
  assert.deepEqual(fieldForPlatform('v5'), { width: 144, height: 144, label: '12 ft × 12 ft' });
  assert.deepEqual(fieldForPlatform('iq'), { width: 72, height: 96, label: '6 ft × 8 ft' });
  assert.deepEqual(defaultPathPlan(fieldForPlatform('v5')), defaultPathPlan());
  assert.equal(defaultPathPlan().start.x, 72);
  assert.equal(defaultPathPlan().start.y, 124);

  const iq = defaultPathPlan(fieldForPlatform('iq'));
  assert.deepEqual(iq.start, { x: 36, y: 76, heading: 0 });
  assert.equal(iq.waypoints[0].x, 36);
  assert.equal(iq.waypoints[0].y, 28);
  const iqSteps = analyzeRoute(iq).steps;
  assert.equal(iqSteps[0].kind, 'drive');
  assert.equal(iqSteps[0].kind === 'drive' ? iqSteps[0].inches : 0, 48);

  const cleaned = cleanPathPlan(
    {
      start: { x: 140, y: 140, heading: 450 },
      waypoints: [
        { id: 'a', x: 10, y: 95 },
        { id: 'b', x: 90, y: 10 },
      ],
      finalHeading: 90,
      marks: [
        { id: 'o', kind: 'obstacle', x: 5, y: 95, w: 96, h: 96 },
        { id: 'g', kind: 'piece', x: 70, y: 5, w: 12, h: 12 },
      ],
    },
    IQ_FIELD,
  );
  assert.deepEqual(cleaned.start, { x: 60, y: 84, heading: 90 });
  assert.deepEqual(
    cleaned.waypoints.map((w) => [w.x, w.y]),
    [
      [12, 84],
      [60, 12],
    ],
  );
  assert.deepEqual(
    cleaned.marks.map((m) => [m.x, m.y, m.w, m.h]),
    [
      [36, 48, 72, 96],
      [66, 6, 12, 12],
    ],
  );

  assert.equal(markAtPoint('piece', 'g1', { x: 70, y: 5 }, IQ_FIELD).x, 66);
  const resized = resizeFieldMark({ id: 'o1', kind: 'obstacle', x: 36, y: 48, w: 24, h: 24 }, { x: 200, y: 200 }, IQ_FIELD);
  assert.equal(resized.w, 72);
  assert.equal(resized.h, 96);

  assert.deepEqual(clampPoint({ x: 70, y: 95 }, IQ_FIELD), { x: 60, y: 84 });
  assert.deepEqual(clampPoint({ x: 150, y: -5 }, V5_FIELD), { x: 132, y: 12 });
  assert.equal(planOutsideField(defaultPathPlan(IQ_FIELD), IQ_FIELD), false);
  assert.equal(planOutsideField({ start: { x: 120, y: 130, heading: 0 }, waypoints: [], marks: [] }, IQ_FIELD), true);
  assert.equal(planOutsideField({ start: { x: 120, y: 130, heading: 0 }, waypoints: [], marks: [] }, V5_FIELD), false);
  assert.equal(planOutsideField({ start: { x: 24, y: 124 }, waypoints: [{ x: 120, y: 124 }], marks: [] }, IQ_FIELD), true);
  assert.equal(
    planOutsideField(
      { start: { x: 24, y: 124 }, waypoints: [], marks: [{ id: 'm', kind: 'obstacle', x: 60, y: 48, w: 48, h: 24 }] },
      IQ_FIELD,
    ),
    true,
  );
  assert.equal(
    planOutsideField(
      { start: { x: 24, y: 76 }, waypoints: [], marks: [{ id: 'm', kind: 'obstacle', x: 36, y: 48, w: 72, h: 96 }] },
      IQ_FIELD,
    ),
    false,
  );
});

test('start presets sit at the bottom left, center, and right for each field', () => {
  assert.deepEqual(START_PRESET_IDS, ['left', 'center', 'right']);
  assert.deepEqual(
    startPresets(V5_FIELD).map((s) => [s.id, s.label, s.x, s.y, s.heading]),
    [
      ['left', 'Left', 24, 124, 0],
      ['center', 'Center', 72, 124, 0],
      ['right', 'Right', 120, 124, 0],
    ],
  );
  assert.deepEqual(
    startPresets(IQ_FIELD).map((s) => [s.id, s.label, s.x, s.y, s.heading]),
    [
      ['left', 'Left', 12, 76, 0],
      ['center', 'Center', 36, 76, 0],
      ['right', 'Right', 60, 76, 0],
    ],
  );
  assert.deepEqual(startPresetAt(IQ_FIELD, 'left'), { id: 'left', label: 'Left', x: 12, y: 76, heading: 0 });
  assert.equal(activeStartPreset(defaultPathPlan(V5_FIELD), V5_FIELD), 'center');
  assert.equal(activeStartPreset(defaultPathPlan(IQ_FIELD), IQ_FIELD), 'center');
  const iqLeft = { ...defaultPathPlan(IQ_FIELD), start: startPresetAt(IQ_FIELD, 'left') };
  assert.equal(activeStartPreset(iqLeft, IQ_FIELD), 'left');
  const v5Right = { ...defaultPathPlan(V5_FIELD), start: startPresetAt(V5_FIELD, 'right') };
  assert.equal(activeStartPreset(v5Right, V5_FIELD), 'right');
  const turned = { ...iqLeft, start: { ...iqLeft.start, heading: 90 } };
  assert.equal(activeStartPreset(turned, IQ_FIELD), null);
  const dragged = { ...iqLeft, start: { ...iqLeft.start, x: 20 } };
  assert.equal(activeStartPreset(dragged, IQ_FIELD), null);
  for (const spot of [...startPresets(V5_FIELD), ...startPresets(IQ_FIELD)]) {
    const field = spot.y > 96 ? V5_FIELD : IQ_FIELD;
    assert.ok(spot.x >= 12 && spot.x <= field.width - 12);
    assert.ok(spot.y >= 12 && spot.y <= field.height - 12);
  }
});

test('mirrorPathPlan flips the start, route, headings, options, and marks to the other side', () => {
  assert.equal(mirrorHeading(0), 0);
  assert.equal(mirrorHeading(45), 315);
  assert.equal(mirrorHeading(90), 270);
  assert.equal(mirrorHeading(180), 180);
  assert.equal(mirrorHeading(270), 90);

  const plan = planWith(
    [
      { x: 36, y: 96, speed: 40, reverse: true, rollingTurn: true },
      { x: 108, y: 60, speed: 70 },
    ],
    { x: 48, y: 120, heading: 45 },
    315,
    [
      { id: 'o1', kind: 'obstacle', x: 30, y: 40, w: 36, h: 18 },
      { id: 'g1', kind: 'piece', x: 100, y: 100, w: 12, h: 12 },
    ],
  );
  const mirrored = mirrorPathPlan(plan, V5_FIELD);
  assert.deepEqual(mirrored.start, { x: 96, y: 120, heading: 315 });
  assert.deepEqual(mirrored.waypoints, [
    { id: 'w1', x: 108, y: 96, speed: 40, reverse: true, rollingTurn: true },
    { id: 'w2', x: 36, y: 60, speed: 70, reverse: false, rollingTurn: false },
  ]);
  assert.equal(mirrored.finalHeading, 45);
  assert.deepEqual(mirrored.marks, [
    { id: 'o1', kind: 'obstacle', x: 114, y: 40, w: 36, h: 18 },
    { id: 'g1', kind: 'piece', x: 44, y: 100, w: 12, h: 12 },
  ]);
  assert.deepEqual(mirrorPathPlan(mirrored, V5_FIELD), cleanPathPlan(plan, V5_FIELD));

  const iqPlan = planWith(
    [{ x: 18, y: 48, speed: 65 }],
    { x: 60, y: 76, heading: 90 },
    null,
    [{ id: 'g', kind: 'piece', x: 60, y: 48, w: 12, h: 12 }],
  );
  const iqMirror = mirrorPathPlan(iqPlan, IQ_FIELD);
  assert.deepEqual(iqMirror.start, { x: 12, y: 76, heading: 270 });
  assert.equal(iqMirror.waypoints[0].x, 54);
  assert.equal(iqMirror.waypoints[0].y, 48);
  assert.equal(iqMirror.marks[0].x, 12);
  assert.deepEqual(
    mirrorPathPlan(defaultPathPlan(IQ_FIELD), IQ_FIELD),
    cleanPathPlan(defaultPathPlan(IQ_FIELD), IQ_FIELD),
    'the default center route is already the same on both sides',
  );
});

test('IQ dry run keeps frames inside the 6 ft × 8 ft field', () => {
  const frames = buildRouteTimeline(defaultPathPlan(IQ_FIELD), { platform: 'iq' });
  assert.equal(frames.length, 2);
  assert.equal(frames[0].x, 36);
  assert.equal(frames[0].y, 76);
  assert.equal(frames[1].x, 36);
  assert.equal(frames[1].y, 28);
  for (const frame of frames) {
    assert.ok(frame.x >= 0 && frame.x <= IQ_FIELD.width);
    assert.ok(frame.y >= 0 && frame.y <= IQ_FIELD.height);
  }
  const wide = planWith([{ x: 90, y: 48 }], { x: 60, y: 48, heading: 90 });
  const clipped = buildRouteTimeline(wide, { platform: 'iq' });
  assert.equal(clipped[1].x, 72, 'the dry run stops at the IQ field edge, not the V5 width');
  assert.equal(clipped[1].y, 48);
  const rawStart = planWith([{ x: 36, y: 28 }], { x: 90, y: 150, heading: 0 });
  const rawFrames = buildRouteTimeline(rawStart, { platform: 'iq' });
  assert.equal(rawFrames[0].x, 72);
  assert.equal(rawFrames[0].y, 96);
});

test('plan history records edits, undoes, redoes, and clears Redo on a new edit', () => {
  const history = createPlanHistory();
  const a = defaultPathPlan();
  const b: PathPlan = {
    ...a,
    waypoints: [...a.waypoints, { id: 'wp-2', x: 30, y: 60, ...defaultLegOptions() }],
  };
  const c: PathPlan = { ...b, marks: [markAtPoint('obstacle', 'o1', { x: 60, y: 60 })] };
  recordPlanHistory(history, a);
  recordPlanHistory(history, b);
  assert.equal(history.past.length, 2);

  const backToB = undoPlanHistory(history, c);
  assert.deepEqual(backToB, b);
  assert.equal(history.past.length, 1);
  assert.equal(history.future.length, 1);
  const backToA = undoPlanHistory(history, backToB!);
  assert.deepEqual(backToA, a);
  assert.equal(undoPlanHistory(history, backToA!), null);

  const forwardB = redoPlanHistory(history, backToA!);
  assert.deepEqual(forwardB, b);
  const forwardC = redoPlanHistory(history, forwardB!);
  assert.deepEqual(forwardC, c);
  assert.equal(redoPlanHistory(history, forwardC!), null);

  // A new edit after Undo clears the Redo stack.
  undoPlanHistory(history, c);
  assert.equal(history.future.length, 1);
  recordPlanHistory(history, a);
  assert.equal(history.future.length, 0);
  assert.equal(history.past.length, 2);
});

test('plan history keeps a deep copy and caps its length', () => {
  const history = createPlanHistory();
  const plan = defaultPathPlan();
  recordPlanHistory(history, plan);
  plan.start.x = 10;
  plan.waypoints[0].x = 11;
  assert.equal(history.past[0].start.x, 72, 'stored start is a copy');
  assert.notEqual(history.past[0].waypoints[0].x, 11, 'stored waypoints are copies');

  for (let i = 0; i < PLAN_HISTORY_LIMIT + 10; i += 1) recordPlanHistory(history, defaultPathPlan());
  assert.equal(history.past.length, PLAN_HISTORY_LIMIT);

  const restored = undoPlanHistory(history, defaultPathPlan());
  assert.ok(restored);
  restored!.start.x = 20;
  const redo = redoPlanHistory(history, restored!);
  assert.ok(redo);
  assert.equal(history.future.length, 0);
});
