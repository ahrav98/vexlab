import type { PartArtMap } from './types';
import { ART } from './palette';

/**
 * V5 sensors. Each part is 1x1 cell, so every drawing uses a 32x32 viewBox.
 * Shapes only: no text, gradients, ids, or outer <svg> element.
 */
export const SENSOR_V5_ART: PartArtMap = {
  // Compact blue module with a gyro chip and a rotation ring with an arrow.
  'v5-inertial': `
    <rect x="2" y="2" width="28" height="28" rx="6" fill="${ART.caseDark}"/>
    <rect x="4" y="4" width="24" height="24" rx="5" fill="${ART.blueDark}"/>
    <rect x="6" y="5.5" width="20" height="2.4" rx="1.2" fill="${ART.blueLight}" opacity="0.7"/>
    <circle cx="16" cy="16" r="10.6" fill="none" stroke="${ART.blue}" stroke-width="2" opacity="0.6"/>
    <polygon points="25.1 9.8 22.3 9.7 25 7" fill="${ART.cyan}"/>
    <rect x="6.2" y="13" width="2.2" height="1.5" rx="0.6" fill="${ART.steel}"/>
    <rect x="6.2" y="16" width="2.2" height="1.5" rx="0.6" fill="${ART.steel}"/>
    <rect x="23.6" y="13" width="2.2" height="1.5" rx="0.6" fill="${ART.steel}"/>
    <rect x="23.6" y="16" width="2.2" height="1.5" rx="0.6" fill="${ART.steel}"/>
    <rect x="9" y="10" width="14" height="12" rx="2.4" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="1"/>
    <rect x="12.8" y="12.8" width="6.4" height="6.4" rx="1.2" fill="${ART.steelLight}"/>
    <rect x="14.4" y="14.4" width="3.2" height="3.2" rx="0.7" fill="${ART.caseMid}"/>
  `,

  // Two round ultrasonic eyes on a dark front plate.
  'v5-distance': `
    <rect x="2" y="2" width="28" height="28" rx="6" fill="${ART.caseDark}"/>
    <rect x="4" y="4" width="24" height="24" rx="5" fill="${ART.blueDark}"/>
    <rect x="6" y="5.5" width="20" height="2.4" rx="1.2" fill="${ART.blueLight}" opacity="0.7"/>
    <rect x="5" y="9.5" width="22" height="17" rx="4" fill="${ART.caseMid}" stroke="${ART.blue}" stroke-width="0.8"/>
    <circle cx="10.5" cy="18" r="4.9" fill="${ART.steel}"/>
    <circle cx="10.5" cy="18" r="3.9" fill="${ART.metal}"/>
    <circle cx="10.5" cy="18" r="2.7" fill="${ART.ink}"/>
    <circle cx="21.5" cy="18" r="4.9" fill="${ART.steel}"/>
    <circle cx="21.5" cy="18" r="3.9" fill="${ART.metal}"/>
    <circle cx="21.5" cy="18" r="2.7" fill="${ART.ink}"/>
    <circle cx="9.4" cy="16.5" r="1.05" fill="${ART.cyan}"/>
    <circle cx="20.4" cy="16.5" r="1.05" fill="${ART.cyan}"/>
    <rect x="14.4" y="11.4" width="3.2" height="1.3" rx="0.65" fill="${ART.steel}" opacity="0.75"/>
  `,

  // One large clear color-sensing dome with red, green, and blue hints.
  'v5-optical': `
    <rect x="2" y="2" width="28" height="28" rx="6" fill="${ART.caseDark}"/>
    <rect x="4" y="4" width="24" height="24" rx="5" fill="${ART.blueDark}"/>
    <rect x="6" y="5.3" width="20" height="2.2" rx="1.1" fill="${ART.blueLight}" opacity="0.7"/>
    <circle cx="16" cy="17" r="9.6" fill="${ART.caseDark}" opacity="0.9"/>
    <circle cx="16" cy="16.5" r="9.2" fill="${ART.steel}"/>
    <circle cx="16" cy="16.5" r="7.7" fill="${ART.steelLight}"/>
    <circle cx="16" cy="16.5" r="6.2" fill="${ART.screen}"/>
    <circle cx="13.4" cy="16.5" r="1.35" fill="${ART.red}"/>
    <circle cx="16" cy="16.5" r="1.35" fill="${ART.green}"/>
    <circle cx="18.6" cy="16.5" r="1.35" fill="${ART.blueLight}"/>
    <path d="M 11 12.2 A 7.4 7.4 0 0 1 15.6 9.3" fill="none" stroke="${ART.white}" stroke-width="1.5" stroke-linecap="round" opacity="0.85"/>
    <circle cx="20.6" cy="21.4" r="1" fill="${ART.cyan}" opacity="0.8"/>
  `,

  // Rotary encoder: steel hub with a ring and a square shaft hole.
  'v5-rotation': `
    <rect x="2" y="2" width="28" height="28" rx="6" fill="${ART.caseDark}"/>
    <rect x="4" y="4" width="24" height="24" rx="5" fill="${ART.blueDark}"/>
    <rect x="6" y="5.5" width="20" height="2.4" rx="1.2" fill="${ART.blueLight}" opacity="0.7"/>
    <rect x="6.5" y="10" width="19" height="17.5" rx="3.6" fill="${ART.caseMid}"/>
    <circle cx="16" cy="18" r="9.2" fill="${ART.steel}"/>
    <circle cx="16" cy="18" r="7.4" fill="${ART.metal}"/>
    <circle cx="16" cy="18" r="5.5" fill="${ART.steelLight}"/>
    <rect x="13.9" y="15.9" width="4.2" height="4.2" rx="0.8" fill="${ART.ink}"/>
    <rect x="15.2" y="9.6" width="1.6" height="2.6" rx="0.8" fill="${ART.cyan}"/>
    <circle cx="8.6" cy="20.4" r="1.5" fill="${ART.caseDark}"/>
    <circle cx="8.6" cy="20.4" r="0.7" fill="${ART.steel}"/>
  `,

  // Round GPS antenna puck on a small base, with signal arcs on the right.
  'v5-gps': `
    <rect x="2" y="2" width="28" height="28" rx="6" fill="${ART.caseDark}"/>
    <rect x="4" y="4" width="24" height="24" rx="5" fill="${ART.blueDark}"/>
    <rect x="6" y="5.5" width="20" height="2.4" rx="1.2" fill="${ART.blueLight}" opacity="0.7"/>
    <rect x="8" y="21.5" width="16" height="5.2" rx="2.6" fill="${ART.caseMid}"/>
    <circle cx="16" cy="18" r="8.4" fill="${ART.caseDark}"/>
    <circle cx="16" cy="18" r="7.6" fill="${ART.steel}"/>
    <circle cx="16" cy="18" r="6.2" fill="${ART.blueLight}"/>
    <circle cx="16" cy="18" r="4.6" fill="${ART.blue}"/>
    <circle cx="16" cy="18" r="1.9" fill="${ART.steelLight}"/>
    <path d="M 11.6 14.2 A 6.6 6.6 0 0 1 14.6 11.6" fill="none" stroke="${ART.white}" stroke-width="1.2" stroke-linecap="round" opacity="0.8"/>
    <path d="M 24 11.7 A 10.2 10.2 0 0 1 24 24.3" fill="none" stroke="${ART.cyan}" stroke-width="1.5" stroke-linecap="round"/>
    <path d="M 25.2 10.8 A 11.8 11.8 0 0 1 25.2 25.2" fill="none" stroke="${ART.blueLight}" stroke-width="1.2" stroke-linecap="round"/>
  `,

  // Dark camera face with one large lens, a glass glint, and a status LED.
  'v5-vision': `
    <rect x="2" y="2" width="28" height="28" rx="6" fill="${ART.caseDark}"/>
    <rect x="4" y="4" width="24" height="24" rx="5" fill="${ART.blueDark}"/>
    <rect x="6" y="5.5" width="20" height="2.4" rx="1.2" fill="${ART.blueLight}" opacity="0.7"/>
    <rect x="6" y="9" width="20" height="19" rx="4" fill="${ART.caseDark}" stroke="${ART.caseLight}" stroke-width="1"/>
    <circle cx="15.2" cy="18.2" r="7" fill="${ART.metal}"/>
    <circle cx="15.2" cy="18.2" r="5.8" fill="${ART.steel}"/>
    <circle cx="15.2" cy="18.2" r="4.7" fill="${ART.ink}"/>
    <circle cx="15.2" cy="18.2" r="3.3" fill="${ART.screen}"/>
    <circle cx="15.2" cy="18.2" r="1.7" fill="${ART.cyan}"/>
    <circle cx="12.9" cy="15.9" r="1.05" fill="${ART.white}" opacity="0.9"/>
    <rect x="23" y="12.2" width="2.4" height="2.4" rx="1.2" fill="${ART.green}"/>
    <rect x="23" y="16.4" width="2.4" height="1.2" rx="0.6" fill="${ART.caseLight}"/>
  `,
};
