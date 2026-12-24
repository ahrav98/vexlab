import type { PartArtMap } from './types';
import { ART } from './palette';

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Repeat one SVG shape around a circle. The shape is drawn at the top of the
 * circle in local space, with `turnDeg` added to its rotation.
 */
function ring(
  count: number,
  cx: number,
  cy: number,
  radius: number,
  startDeg: number,
  turnDeg: number,
  shape: () => string,
): string {
  return Array.from({ length: count }, (_, i) => {
    const angle = startDeg + (360 / count) * i;
    const rad = (angle * Math.PI) / 180;
    const x = round(cx + radius * Math.cos(rad));
    const y = round(cy + radius * Math.sin(rad));
    return `<g transform="translate(${x} ${y}) rotate(${round(angle + turnDeg)})">${shape()}</g>`;
  }).join('');
}

export const MOTION_ART: PartArtMap = {
  // 2x2: black tire with tread notches, bright blue 5-spoke rim, steel hub.
  wheel: [
    `<circle cx="32" cy="32" r="29" fill="${ART.tire}"/>`,
    `<circle cx="32" cy="32" r="27.1" fill="none" stroke="${ART.tread}" stroke-width="3.4" stroke-dasharray="3.6 4.2"/>`,
    `<circle cx="32" cy="32" r="23.4" fill="${ART.tireLight}"/>`,
    `<circle cx="32" cy="32" r="19.2" fill="${ART.blueDark}"/>`,
    `<circle cx="32" cy="32" r="17.6" fill="${ART.blue}"/>`,
    ring(5, 32, 32, 10.8, -90, 0, () => `<circle r="3.5" fill="${ART.ink}"/>`),
    `<circle cx="32" cy="32" r="6.2" fill="${ART.steel}"/>`,
    `<circle cx="32" cy="32" r="4.4" fill="${ART.blueDeep}"/>`,
    `<circle cx="32" cy="32" r="2.4" fill="${ART.ink}"/>`,
    `<path d="M 10.2 23.4 A 23 23 0 0 1 22.6 9.6" fill="none" stroke="${ART.steelLight}" stroke-width="1.5" stroke-linecap="round" opacity="0.4"/>`,
    `<path d="M 19.4 26.2 A 14.6 14.6 0 0 1 27.2 17.8" fill="none" stroke="${ART.blueLight}" stroke-width="1.5" stroke-linecap="round" opacity="0.8"/>`,
    `<circle cx="28.4" cy="27.6" r="1.1" fill="${ART.steelLight}" opacity="0.85"/>`,
  ].join(''),

  // 2x2: black tire ring with 10 steel barrel rollers around the rim, blue hub.
  'omni-wheel': [
    `<circle cx="32" cy="32" r="29" fill="${ART.tire}"/>`,
    `<circle cx="32" cy="32" r="21.6" fill="${ART.tireLight}"/>`,
    ring(10, 32, 32, 25, -90, 90, () => `<rect x="-6.3" y="-2.8" width="12.6" height="5.6" rx="2.8" fill="${ART.steel}" stroke="${ART.steelLight}" stroke-width="0.9"/>`),
    `<circle cx="32" cy="32" r="17.4" fill="${ART.blueDark}"/>`,
    `<circle cx="32" cy="32" r="15.8" fill="${ART.blue}"/>`,
    ring(6, 32, 32, 8.9, 0, 0, () => `<circle r="1.7" fill="${ART.steel}"/>`),
    `<circle cx="32" cy="32" r="5.4" fill="${ART.steel}"/>`,
    `<circle cx="32" cy="32" r="2.6" fill="${ART.ink}"/>`,
    `<path d="M 19.2 24.8 A 15.4 15.4 0 0 1 28 16.6" fill="none" stroke="${ART.blueLight}" stroke-width="1.5" stroke-linecap="round" opacity="0.8"/>`,
    `<circle cx="29" cy="27.8" r="1" fill="${ART.steelLight}" opacity="0.9"/>`,
  ].join(''),

  // 2x2: black tire with 8 wide angled light rollers around the rim, blue hub.
  'mecanum-wheel': [
    `<circle cx="32" cy="32" r="29" fill="${ART.tire}"/>`,
    `<circle cx="32" cy="32" r="25.4" fill="${ART.tread}"/>`,
    `<circle cx="32" cy="32" r="22.8" fill="${ART.tireLight}"/>`,
    ring(8, 32, 32, 21.4, -90, 135, () => `<rect x="-6.8" y="-3.4" width="13.6" height="6.8" rx="3.2" fill="${ART.steelLight}" stroke="${ART.metal}" stroke-width="0.8"/>`),
    `<circle cx="32" cy="32" r="15.4" fill="${ART.blueDark}"/>`,
    `<circle cx="32" cy="32" r="14" fill="${ART.blue}"/>`,
    ring(4, 32, 32, 9.6, 45, 0, () => `<circle r="1.6" fill="${ART.steelLight}"/>`),
    `<circle cx="32" cy="32" r="5.2" fill="${ART.steel}"/>`,
    `<circle cx="32" cy="32" r="2.5" fill="${ART.ink}"/>`,
    `<path d="M 20.4 25.6 A 13.8 13.8 0 0 1 28.6 18.2" fill="none" stroke="${ART.blueLight}" stroke-width="1.5" stroke-linecap="round" opacity="0.8"/>`,
    `<circle cx="29" cy="27.8" r="1" fill="${ART.steelLight}" opacity="0.9"/>`,
  ].join(''),

  // 1x1: bright blue gear with 12 rounded teeth, dark inner ring, square hole.
  gear: [
    ring(12, 16, 16, 0, 0, 0, () => `<rect x="-2.6" y="-14.5" width="5.2" height="4.8" rx="1.2" fill="${ART.blue}"/>`),
    `<circle cx="16" cy="16" r="11.7" fill="${ART.blueDark}"/>`,
    `<circle cx="16" cy="16" r="10.8" fill="${ART.blue}"/>`,
    `<circle cx="16" cy="16" r="8.5" fill="${ART.blueDark}"/>`,
    `<circle cx="16" cy="16" r="5.4" fill="${ART.blueDeep}"/>`,
    `<rect x="14.2" y="14.2" width="3.6" height="3.6" rx="0.7" fill="${ART.ink}"/>`,
    `<path d="M 7.4 14.4 A 9.6 9.6 0 0 1 13.2 7.2" fill="none" stroke="${ART.blueLight}" stroke-width="1.5" stroke-linecap="round" opacity="0.9"/>`,
  ].join(''),

  // 1x1: dark steel-blue sprocket with 12 sharp teeth, lightening holes, steel hub.
  sprocket: [
    ring(12, 16, 16, 0, 0, 0, () => `<path d="M -2.2 -8 L 0 -14.6 L 2.2 -8 Z" fill="${ART.steel}"/>`),
    `<circle cx="16" cy="16" r="11.6" fill="${ART.metal}"/>`,
    `<circle cx="16" cy="16" r="9.4" fill="${ART.blueDeep}"/>`,
    ring(4, 16, 16, 7.2, 45, 0, () => `<circle r="1.4" fill="${ART.ink}"/>`),
    `<circle cx="16" cy="16" r="5.3" fill="${ART.steel}"/>`,
    `<circle cx="16" cy="16" r="2.7" fill="${ART.ink}"/>`,
    `<path d="M 7.8 14.2 A 8.8 8.8 0 0 1 12.8 7.6" fill="none" stroke="${ART.steelLight}" stroke-width="1.3" stroke-linecap="round" opacity="0.65"/>`,
  ].join(''),
};
