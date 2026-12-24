import type { PartArtMap } from './types';
import { ART } from './palette';

/**
 * VEX IQ sensors and the Bumper Switch. IQ parts use a rounded light faceplate
 * with teal accents so they are easy to tell apart from the blue V5 sensors.
 */
export const SENSOR_IQ_ART: PartArtMap = {
  // IQ Gyro Sensor: light IQ face with a gyro ring and a turn arrow.
  'iq-gyro': `
    <rect x="2" y="2" width="28" height="28" rx="9" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="1"/>
    <rect x="4.4" y="4.4" width="23.2" height="23.2" rx="7" fill="${ART.steel}"/>
    <rect x="5.6" y="5.6" width="20.8" height="20.8" rx="6" fill="${ART.steelLight}" opacity="0.55"/>
    <circle cx="16" cy="15.4" r="8.2" fill="${ART.caseDark}"/>
    <circle cx="16" cy="15.4" r="8.2" fill="none" stroke="${ART.metal}" stroke-width="0.9"/>
    <path d="M17.11 9.1 A6.4 6.4 0 1 1 11.89 10.5" fill="none" stroke="${ART.cyan}" stroke-width="1.8" stroke-linecap="round"/>
    <polygon points="13.4,9.2 12.54,11.92 10.62,9.6" fill="${ART.cyan}"/>
    <circle cx="16" cy="15.4" r="3.4" fill="${ART.caseMid}"/>
    <rect x="13.3" y="12.7" width="5.4" height="5.4" rx="1.2" fill="${ART.blue}" stroke="${ART.blueLight}" stroke-width="0.7"/>
    <circle cx="16" cy="15.4" r="1.1" fill="${ART.cyan}"/>
    <rect x="11.6" y="24.4" width="8.8" height="1.5" rx="0.75" fill="${ART.teal}"/>
    <circle cx="7.2" cy="25.1" r="0.85" fill="${ART.caseDark}" opacity="0.65"/>
    <circle cx="24.8" cy="25.1" r="0.85" fill="${ART.caseDark}" opacity="0.65"/>
  `,

  // IQ Distance Sensor: two round ultrasonic eyes with teal rings.
  'iq-distance': `
    <rect x="2" y="2" width="28" height="28" rx="9" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="1"/>
    <rect x="4.4" y="4.4" width="23.2" height="23.2" rx="7" fill="${ART.steel}"/>
    <rect x="5.6" y="5.6" width="20.8" height="20.8" rx="6" fill="${ART.steelLight}" opacity="0.55"/>
    <circle cx="10.5" cy="15.2" r="5.2" fill="${ART.caseDark}"/>
    <circle cx="10.5" cy="15.2" r="3.7" fill="${ART.ink}"/>
    <circle cx="10.5" cy="15.2" r="2.5" fill="none" stroke="${ART.teal}" stroke-width="0.9" opacity="0.85"/>
    <circle cx="9.2" cy="13.8" r="1" fill="${ART.white}" opacity="0.9"/>
    <circle cx="21.5" cy="15.2" r="5.2" fill="${ART.caseDark}"/>
    <circle cx="21.5" cy="15.2" r="3.7" fill="${ART.ink}"/>
    <circle cx="21.5" cy="15.2" r="2.5" fill="none" stroke="${ART.teal}" stroke-width="0.9" opacity="0.85"/>
    <circle cx="20.2" cy="13.8" r="1" fill="${ART.white}" opacity="0.9"/>
    <rect x="14.8" y="14" width="2.4" height="2.8" rx="1.2" fill="${ART.blue}"/>
    <rect x="11.6" y="24.4" width="8.8" height="1.5" rx="0.75" fill="${ART.teal}"/>
    <circle cx="7.2" cy="25.1" r="0.85" fill="${ART.caseDark}" opacity="0.65"/>
    <circle cx="24.8" cy="25.1" r="0.85" fill="${ART.caseDark}" opacity="0.65"/>
  `,

  // IQ Optical Sensor: big color lens with RGB arcs and a small light sensor.
  'iq-optical': `
    <rect x="2" y="2" width="28" height="28" rx="9" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="1"/>
    <rect x="4.4" y="4.4" width="23.2" height="23.2" rx="7" fill="${ART.steel}"/>
    <rect x="5.6" y="5.6" width="20.8" height="20.8" rx="6" fill="${ART.steelLight}" opacity="0.55"/>
    <circle cx="13.4" cy="15.2" r="8.1" fill="${ART.caseDark}"/>
    <circle cx="13.4" cy="15.2" r="8.1" fill="none" stroke="${ART.metal}" stroke-width="0.9"/>
    <circle cx="13.4" cy="15.2" r="6.6" fill="${ART.ink}"/>
    <path d="M13.4 10.1 A5.1 5.1 0 0 1 18.5 15.2" fill="none" stroke="${ART.cyan}" stroke-width="2" stroke-linecap="round"/>
    <path d="M18.5 15.2 A5.1 5.1 0 0 1 15.95 19.62" fill="none" stroke="${ART.red}" stroke-width="2" stroke-linecap="round"/>
    <path d="M13.4 20.3 A5.1 5.1 0 0 1 8.3 15.2" fill="none" stroke="${ART.green}" stroke-width="2" stroke-linecap="round"/>
    <circle cx="13.4" cy="15.2" r="3.6" fill="${ART.blue}" opacity="0.55"/>
    <circle cx="13.4" cy="15.2" r="2.3" fill="${ART.white}"/>
    <circle cx="23.9" cy="11.9" r="2.4" fill="${ART.caseDark}"/>
    <circle cx="23.9" cy="11.9" r="1.4" fill="${ART.steelLight}"/>
    <circle cx="23.9" cy="20" r="1.8" fill="${ART.teal}"/>
    <circle cx="23.4" cy="19.5" r="0.6" fill="${ART.white}" opacity="0.7"/>
    <rect x="11.4" y="24.4" width="9.2" height="1.5" rx="0.75" fill="${ART.teal}"/>
    <circle cx="7.2" cy="25.1" r="0.85" fill="${ART.caseDark}" opacity="0.65"/>
    <circle cx="24.8" cy="25.1" r="0.85" fill="${ART.caseDark}" opacity="0.65"/>
  `,

  // IQ Touch LED: one big glowing touch button in a round bezel.
  'iq-touch': `
    <rect x="2" y="2" width="28" height="28" rx="9" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="1"/>
    <rect x="4.4" y="4.4" width="23.2" height="23.2" rx="7" fill="${ART.steel}"/>
    <rect x="5.6" y="5.6" width="20.8" height="20.8" rx="6" fill="${ART.steelLight}" opacity="0.55"/>
    <circle cx="16" cy="15.2" r="8.6" fill="${ART.caseDark}"/>
    <circle cx="16" cy="15.2" r="8.6" fill="none" stroke="${ART.metal}" stroke-width="0.9"/>
    <circle cx="16" cy="15.2" r="7.4" fill="${ART.caseMid}"/>
    <circle cx="16" cy="15.2" r="6.5" fill="${ART.tealDark}"/>
    <circle cx="16" cy="15.2" r="5.6" fill="${ART.teal}"/>
    <circle cx="16" cy="15.2" r="4.4" fill="${ART.cyan}" opacity="0.8"/>
    <circle cx="16" cy="15.2" r="2.7" fill="${ART.white}" opacity="0.9"/>
    <circle cx="13.7" cy="12.7" r="1.2" fill="${ART.white}" opacity="0.9"/>
    <rect x="11.6" y="24.4" width="8.8" height="1.5" rx="0.75" fill="${ART.teal}"/>
    <circle cx="7.2" cy="25.1" r="0.85" fill="${ART.caseDark}" opacity="0.65"/>
    <circle cx="24.8" cy="25.1" r="0.85" fill="${ART.caseDark}" opacity="0.65"/>
  `,

  // Bumper Switch: long base with a wide red bumper bar between two silver pivots.
  bumper: `
    <rect x="2.5" y="5.5" width="59" height="21" rx="6" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="1"/>
    <rect x="5" y="8" width="54" height="16" rx="4" fill="${ART.caseMid}"/>
    <rect x="5.8" y="6.6" width="52.4" height="1.2" rx="0.6" fill="${ART.steel}" opacity="0.35"/>
    <rect x="12.5" y="9.6" width="39" height="12.8" rx="5" fill="${ART.redDark}"/>
    <rect x="13" y="9.8" width="38" height="11.6" rx="5" fill="${ART.red}"/>
    <rect x="16.5" y="11.4" width="31" height="2" rx="1" fill="${ART.white}" opacity="0.4"/>
    <rect x="16.5" y="17.4" width="31" height="2.4" rx="1.2" fill="${ART.redDark}" opacity="0.7"/>
    <circle cx="9.8" cy="16" r="4.2" fill="${ART.metal}"/>
    <circle cx="9.8" cy="16" r="3.4" fill="${ART.steel}"/>
    <circle cx="9.8" cy="16" r="1.6" fill="${ART.caseDark}"/>
    <circle cx="8.9" cy="15.1" r="0.8" fill="${ART.steelLight}"/>
    <circle cx="54.2" cy="16" r="4.2" fill="${ART.metal}"/>
    <circle cx="54.2" cy="16" r="3.4" fill="${ART.steel}"/>
    <circle cx="54.2" cy="16" r="1.6" fill="${ART.caseDark}"/>
    <circle cx="53.3" cy="15.1" r="0.8" fill="${ART.steelLight}"/>
    <circle cx="6" cy="23.2" r="0.9" fill="${ART.ink}" opacity="0.75"/>
    <circle cx="58" cy="23.2" r="0.9" fill="${ART.ink}" opacity="0.75"/>
  `,
};
