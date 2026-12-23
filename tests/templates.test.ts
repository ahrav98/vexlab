import test from 'node:test';
import assert from 'node:assert/strict';
import { COLS, PORT_COUNT, ROWS, dims, getPart } from '../src/parts.ts';
import { buildRobotFromTemplate, getTemplate, TEMPLATES } from '../src/templates.ts';
import type { Rotation } from '../src/types.ts';

test('there are at least three starter templates with unique ids and names', () => {
  assert.ok(TEMPLATES.length >= 3);
  assert.equal(new Set(TEMPLATES.map((t) => t.id)).size, TEMPLATES.length);
  assert.equal(new Set(TEMPLATES.map((t) => t.name)).size, TEMPLATES.length);
  for (const tpl of TEMPLATES) {
    assert.ok(tpl.description.length > 20, `${tpl.id} needs a helpful description`);
    assert.ok(tpl.parts.length >= 5, `${tpl.id} should be a useful robot`);
    assert.equal(getTemplate(tpl.id)?.name, tpl.name);
  }
  assert.equal(getTemplate('missing-template'), undefined);
});

for (const tpl of TEMPLATES) {
  test(`template ${tpl.id} has valid parts, fits the grid, and has no overlaps`, () => {
    const rects: { id: string; x: number; y: number; w: number; h: number }[] = [];
    const ports = new Map<number, string>();
    const roles = new Map<string, string>();
    for (const tp of tpl.parts) {
      const part = getPart(tp.partId);
      assert.ok(part, `${tpl.id}: unknown part ${tp.partId}`);
      const rotation: Rotation = tp.rotation ?? 0;
      const { w, h } = dims(part, rotation);
      assert.ok(tp.x >= 0 && tp.y >= 0, `${tpl.id}: ${tp.partId} has a negative position`);
      assert.ok(tp.x + w <= COLS, `${tpl.id}: ${tp.partId} is off the right edge`);
      assert.ok(tp.y + h <= ROWS, `${tpl.id}: ${tp.partId} is off the bottom edge`);
      rects.push({ id: `${tp.partId}@${tp.x},${tp.y}`, x: tp.x, y: tp.y, w, h });

      if (part.port) {
        assert.match(tp.port ?? '', /^([1-9]|1[0-2])$/, `${tpl.id}: ${tp.partId} needs a valid port`);
        const n = Number(tp.port);
        assert.ok(n >= 1 && n <= PORT_COUNT);
        assert.ok(!ports.has(n), `${tpl.id}: port ${n} is used twice (${ports.get(n)} and ${tp.partId})`);
        ports.set(n, tp.partId);
      } else {
        assert.equal(tp.port, undefined, `${tpl.id}: ${tp.partId} does not use a port`);
      }

      if (tp.role) {
        assert.ok(['left', 'right', 'arm', 'intake', 'unused'].includes(tp.role));
        assert.ok(!roles.has(tp.role), `${tpl.id}: role ${tp.role} is assigned twice`);
        roles.set(tp.role, tp.partId);
      }
    }
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        const a = rects[i];
        const b = rects[j];
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        assert.ok(!overlap, `${tpl.id}: ${a.id} overlaps ${b.id}`);
      }
    }
  });
}

test('buildRobotFromTemplate makes a new valid robot', () => {
  const tpl = getTemplate('v5-drive');
  assert.ok(tpl);
  const a = buildRobotFromTemplate(tpl!, 'My Drive Bot');
  const b = buildRobotFromTemplate(tpl!, 'Other Drive Bot');
  assert.equal(a.name, 'My Drive Bot');
  assert.deepEqual(a.programs, []);
  assert.equal(a.parts.length, tpl!.parts.length);
  assert.equal(new Set(a.parts.map((p) => p.id)).size, a.parts.length);
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.parts[0].id, b.parts[0].id);

  const left = a.parts.find((p) => p.label === 'Left drive');
  assert.ok(left);
  assert.equal(left?.partId, 'v5-motor');
  assert.equal(left?.port, '1');
  assert.equal(left?.role, 'left');
  assert.equal(left?.rotation, 0);

  const wheel = a.parts.find((p) => p.partId === 'wheel');
  assert.equal(wheel?.label, 'Wheel', 'parts without a template label use the library name');
  assert.equal(wheel?.port, '');
  assert.equal('role' in (wheel as object), false);
});

test('template robots keep their ports and roles exactly', () => {
  const tpl = getTemplate('v5-arm');
  assert.ok(tpl);
  const robot = buildRobotFromTemplate(tpl!, 'Arm Bot');
  const portByPart = Object.fromEntries(robot.parts.filter((p) => p.port).map((p) => [p.label ?? p.partId, p.port]));
  assert.equal(portByPart['Left drive'], '1');
  assert.equal(portByPart['Right drive'], '2');
  assert.equal(portByPart['Arm lift'], '3');
  assert.equal(portByPart['Intake roller'], '4');
  assert.equal(robot.parts.find((p) => p.label === 'Arm lift')?.role, 'arm');
  assert.equal(robot.parts.find((p) => p.label === 'Intake roller')?.role, 'intake');
});

test('unknown parts in a template are skipped safely', () => {
  const robot = buildRobotFromTemplate(
    { id: 'custom', name: 'Custom', short: 'Custom', description: 'Test template with one bad part', parts: [
      { partId: 'v5-brain', x: 0, y: 0 },
      { partId: 'does-not-exist', x: 6, y: 0 },
    ] },
    'Custom Bot',
  );
  assert.equal(robot.parts.length, 1);
  assert.equal(robot.parts[0].partId, 'v5-brain');
});

test('the IQ arm template has an arm motor', () => {
  const tpl = getTemplate('iq-arm');
  assert.ok(tpl);
  const robot = buildRobotFromTemplate(tpl!, 'IQ Arm');
  const arm = robot.parts.find((p) => p.label === 'Arm motor');
  assert.ok(arm, 'IQ arm template needs an arm motor');
  assert.equal(arm?.partId, 'iq-motor');
  assert.equal(arm?.role, 'arm');
  assert.equal(arm?.port, '6');
});
