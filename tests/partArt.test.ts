import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PARTS, getPart } from '../src/parts.ts';
import { ART } from '../src/components/partArt/palette.ts';
import { PART_ART } from '../src/components/partArt/allArt.ts';
import { CELL_UNITS, artFrame } from '../src/components/partArt/frame.ts';

const PALETTE = new Set<string>(Object.values(ART).map((color) => color.toLowerCase()));
const PARTS_DIR = fileURLToPath(new URL('../src/assets/parts/', import.meta.url));

/** Read size and alpha flag from a WebP file header. */
function webpInfo(bytes: Buffer): { w: number; h: number; alpha: boolean } {
  assert.equal(bytes.subarray(0, 4).toString('ascii'), 'RIFF', 'not a RIFF file');
  assert.equal(bytes.subarray(8, 12).toString('ascii'), 'WEBP', 'not a WebP file');
  const chunk = bytes.subarray(12, 16).toString('ascii');
  if (chunk === 'VP8X') {
    return {
      alpha: (bytes[20] & 0x10) !== 0,
      w: 1 + bytes.readUIntLE(24, 3),
      h: 1 + bytes.readUIntLE(27, 3),
    };
  }
  if (chunk === 'VP8L') {
    const b = bytes.subarray(21, 25);
    return {
      alpha: true,
      w: 1 + ((b[0] | (b[1] << 8)) & 0x3fff),
      h: 1 + (((b[1] >> 6) | (b[2] << 2) | (b[3] << 10)) & 0x3fff),
    };
  }
  if (chunk === 'VP8 ') {
    return { alpha: false, w: bytes.readUInt16LE(26) & 0x3fff, h: bytes.readUInt16LE(28) & 0x3fff };
  }
  throw new Error(`unknown WebP chunk ${chunk}`);
}

test('every part has a real transparent product photo and no photo is for an unknown part', () => {
  const files = readdirSync(PARTS_DIR)
    .filter((name) => name.endsWith('.webp'))
    .sort();
  const expected = PARTS.map((p) => `${p.id}.webp`).sort();
  assert.deepEqual(files, expected, 'part photo folder and part list must match');

  for (const part of PARTS) {
    const file = `${part.id}.webp`;
    const path = PARTS_DIR + file;
    assert.ok(existsSync(path), `${file} is missing`);
    const bytes = readFileSync(path);
    assert.ok(bytes.length > 3000, `${file} is too small or empty`);
    const { w, h, alpha } = webpInfo(bytes);
    assert.ok(alpha, `${file} has no transparency`);
    assert.ok(Math.max(w, h) >= 200, `${file} is too small: ${w}x${h}`);
    assert.ok(Math.min(w, h) >= 40, `${file} is too thin: ${w}x${h}`);
  }
});

test('beam photos have the same visual height in their grid cells', () => {
  const fillHeights: Record<string, number> = {};
  for (const id of ['beam-16', 'beam-8', 'beam-4']) {
    const part = getPart(id)!;
    const bytes = readFileSync(PARTS_DIR + `${id}.webp`);
    const { w, h, alpha } = webpInfo(bytes);
    assert.ok(alpha, `${id} has no transparency`);
    assert.ok(w > h * 2.5, `${id} photo must be long and flat`);
    // How much of the cell height the photo covers when it fits the cell width.
    fillHeights[id] = part.w / part.h / (w / h);
  }
  assert.ok(
    fillHeights['beam-16'] > 0.55 && fillHeights['beam-16'] < 0.75,
    `beam-16 fills ${fillHeights['beam-16']} of the cell height`,
  );
  assert.ok(
    fillHeights['beam-8'] > 0.55 && fillHeights['beam-8'] < 0.75,
    `beam-8 fills ${fillHeights['beam-8']} of the cell height`,
  );
  assert.ok(
    fillHeights['beam-4'] > 0.55 && fillHeights['beam-4'] < 0.75,
    `beam-4 fills ${fillHeights['beam-4']} of the cell height`,
  );
});

test('every part has a fallback SVG picture and no picture is for an unknown part', () => {
  const partIds = new Set(PARTS.map((p) => p.id));
  for (const part of PARTS) {
    const art = PART_ART[part.id];
    assert.equal(typeof art, 'string', `${part.id} has no fallback picture`);
    assert.ok(art.trim().length > 80, `${part.id} fallback picture is too small`);
    assert.ok(art.includes('<'), `${part.id} fallback picture has no SVG shapes`);
  }
  for (const id of Object.keys(PART_ART)) {
    assert.ok(partIds.has(id), `${id} is not a real part`);
  }
  assert.equal(Object.keys(PART_ART).length, PARTS.length);
});

test('fallback pictures use only palette colors and safe static SVG shapes', () => {
  for (const [id, art] of Object.entries(PART_ART)) {
    const colors = [...art.matchAll(/\b(?:fill|stroke)="([^"]+)"/g)].map((m) => m[1].toLowerCase());
    for (const color of colors) {
      assert.ok(color === 'none' || PALETTE.has(color), `${id} uses a color outside the palette: ${color}`);
    }
    assert.doesNotMatch(art, /<svg\b/i, `${id} must not include an outer svg element`);
    assert.doesNotMatch(art, /<text\b/i, `${id} must not use lettering`);
    assert.doesNotMatch(art, /<script\b|<image\b|<foreignObject\b|\bon[a-z]+\s*=|href\s*=|xlink:/i, `${id} has unsafe markup`);
  }
});

test('part pictures turn with the part and stay inside the viewBox', () => {
  const W = 3 * CELL_UNITS;
  const H = 2 * CELL_UNITS;
  for (const rotation of [0, 90, 180, 270] as const) {
    const frame = artFrame(3, 2, rotation);
    const [vx, vy, vw, vh] = frame.viewBox.split(' ').map(Number);
    assert.deepEqual([vx, vy], [0, 0]);
    const turned = rotation === 90 || rotation === 270;
    assert.equal(vw, turned ? H : W, `${rotation}: viewBox width`);
    assert.equal(vh, turned ? W : H, `${rotation}: viewBox height`);
    if (rotation === 0) {
      assert.equal(frame.transform, '');
      continue;
    }
    const match = frame.transform.match(/^translate\(([-\d.]+) ([-\d.]+)\) rotate\((\d+)\)$/);
    assert.ok(match, `${rotation}: unexpected transform ${frame.transform}`);
    const tx = Number(match![1]);
    const ty = Number(match![2]);
    const deg = Number(match![3]);
    assert.equal(deg, rotation);
    const rad = (deg * Math.PI) / 180;
    for (const [x, y] of [
      [0, 0],
      [W, 0],
      [W, H],
      [0, H],
    ]) {
      const px = x * Math.cos(rad) - y * Math.sin(rad) + tx;
      const py = x * Math.sin(rad) + y * Math.cos(rad) + ty;
      assert.ok(px >= -1e-9 && px <= vw + 1e-9, `${rotation}: x ${px} is outside ${vw}`);
      assert.ok(py >= -1e-9 && py <= vh + 1e-9, `${rotation}: y ${py} is outside ${vh}`);
    }
  }
});
