import type { PartArtMap } from './types';
import { ART } from './palette';

/** One beam hole, centered at x = hx and y = 16: steel rim, dark opening, blue inner wall. */
function hole(hx: number): string {
  return (
    `<rect x="${hx - 5}" y="11" width="10" height="10" rx="2.6" fill="${ART.steel}" opacity="0.92"/>` +
    `<rect x="${hx - 3.8}" y="12.2" width="7.6" height="7.6" rx="1.9" fill="${ART.ink}"/>` +
    `<rect x="${hx - 3}" y="17.4" width="6" height="1.4" rx="0.7" fill="${ART.blueDeep}" opacity="0.9"/>`
  );
}

/** A blue VEX beam of the given viewBox width, with holes at half-cell (16 unit) spacing. */
function beam(width: number, count: number): string {
  let holes = '';
  for (let i = 0; i < count; i += 1) holes += hole(8 + i * 16);
  return (
    // Soft shadow under the beam.
    `<rect x="2" y="6.5" width="${width - 4}" height="23" rx="9" fill="${ART.shadow}" opacity="0.55"/>` +
    // Blue body with a darker lower edge and a lighter top face.
    `<rect x="1.5" y="2.5" width="${width - 3}" height="25" rx="9" fill="${ART.blueDark}"/>` +
    `<rect x="3.5" y="19.5" width="${width - 7}" height="6.5" rx="3.25" fill="${ART.blueDeep}" opacity="0.55"/>` +
    `<rect x="4" y="4" width="${width - 8}" height="7" rx="3.5" fill="${ART.blueLight}" opacity="0.55"/>` +
    `<rect x="7" y="5.4" width="${width - 14}" height="1.8" rx="0.9" fill="${ART.steelLight}" opacity="0.5"/>` +
    holes +
    // Thin dark edge so the beam reads as a solid plastic part.
    `<rect x="1.5" y="2.5" width="${width - 3}" height="25" rx="9" fill="none" stroke="${ART.ink}" stroke-width="1" opacity="0.5"/>`
  );
}

export const STRUCTURE_ART: PartArtMap = {
  'beam-16': beam(256, 16),
  'beam-8': beam(128, 8),
  'beam-4': beam(64, 4),
};
