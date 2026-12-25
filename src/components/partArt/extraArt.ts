import type { PartArtMap } from './types';
import { ART } from './palette';

/**
 * Fallback drawings for controllers, extra sensors, axles, pins, and chain.
 * Shapes only, in palette colors, with 32 units per grid cell.
 */
export const EXTRA_ART: PartArtMap = {
  // 3x2 -> 96x64. Dark gamepad with two joysticks, an LCD screen, and button groups.
  'v5-controller': `
    <rect x="4" y="8" width="88" height="48" rx="20" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="2"/>
    <rect x="9" y="11" width="78" height="5" rx="2.5" fill="${ART.blueDark}" opacity="0.8"/>
    <rect x="34" y="14" width="28" height="15" rx="4" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.2"/>
    <rect x="37" y="17" width="22" height="9" rx="2" fill="${ART.screen}"/>
    <rect x="40" y="19.5" width="10" height="2" rx="1" fill="${ART.cyan}"/>
    <rect x="52" y="19.5" width="4" height="2" rx="1" fill="${ART.blueLight}"/>
    <circle cx="24" cy="35" r="11" fill="${ART.caseMid}" stroke="${ART.metal}" stroke-width="1.5"/>
    <circle cx="24" cy="35" r="7.5" fill="${ART.ink}"/>
    <circle cx="24" cy="35" r="2.4" fill="${ART.blueLight}"/>
    <circle cx="72" cy="35" r="11" fill="${ART.caseMid}" stroke="${ART.metal}" stroke-width="1.5"/>
    <circle cx="72" cy="35" r="7.5" fill="${ART.ink}"/>
    <circle cx="72" cy="35" r="2.4" fill="${ART.blueLight}"/>
    <circle cx="48" cy="42" r="3.2" fill="${ART.caseLight}" stroke="${ART.steel}" stroke-width="1"/>
    <circle cx="58" cy="42" r="3.2" fill="${ART.caseLight}" stroke="${ART.steel}" stroke-width="1"/>
    <rect x="11" y="18" width="8" height="8" rx="4" fill="${ART.caseMid}" stroke="${ART.blue}" stroke-width="1"/>
    <rect x="77" y="18" width="8" height="8" rx="4" fill="${ART.caseMid}" stroke="${ART.red}" stroke-width="1"/>
    <circle cx="48" cy="22" r="1.6" fill="${ART.green}"/>
    <path d="M19 58 C 19 52 29 52 29 58" fill="none" stroke="${ART.caseLight}" stroke-width="3" stroke-linecap="round"/>
    <path d="M67 58 C 67 52 77 52 77 58" fill="none" stroke="${ART.caseLight}" stroke-width="3" stroke-linecap="round"/>
  `,

  // 2x2 -> 64x64. Rounded IQ controller with teal trim, two joysticks, and buttons.
  'iq-controller': `
    <rect x="6" y="7" width="52" height="50" rx="18" fill="${ART.caseMid}" stroke="${ART.steel}" stroke-width="2"/>
    <rect x="12" y="9" width="40" height="3" rx="1.5" fill="${ART.teal}" opacity="0.85"/>
    <circle cx="21" cy="28" r="9" fill="${ART.caseDark}" stroke="${ART.teal}" stroke-width="1.3"/>
    <circle cx="21" cy="28" r="5.5" fill="${ART.ink}"/>
    <circle cx="21" cy="28" r="2" fill="${ART.cyan}"/>
    <circle cx="43" cy="28" r="9" fill="${ART.caseDark}" stroke="${ART.teal}" stroke-width="1.3"/>
    <circle cx="43" cy="28" r="5.5" fill="${ART.ink}"/>
    <circle cx="43" cy="28" r="2" fill="${ART.cyan}"/>
    <rect x="18" y="41" width="10" height="7" rx="2" fill="${ART.caseDark}" stroke="${ART.blueLight}" stroke-width="1"/>
    <rect x="36" y="41" width="10" height="7" rx="2" fill="${ART.caseDark}" stroke="${ART.blueLight}" stroke-width="1"/>
    <circle cx="32" cy="17" r="2.6" fill="${ART.blue}"/>
    <circle cx="32" cy="17" r="1.1" fill="${ART.cyan}"/>
    <rect x="10" y="36" width="6" height="10" rx="3" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="1"/>
    <rect x="48" y="36" width="6" height="10" rx="3" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="1"/>
  `,

  // 1x1 -> 32x32. Small dark radio module with a port, status LED, and antenna tab.
  'v5-radio': `
    <rect x="5" y="7" width="22" height="22" rx="5" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="1.5"/>
    <rect x="7.5" y="9.5" width="17" height="3" rx="1.5" fill="${ART.blue}"/>
    <rect x="8" y="15" width="16" height="9" rx="2" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1"/>
    <rect x="10.5" y="17.5" width="6" height="4" rx="1" fill="${ART.steel}"/>
    <circle cx="21.5" cy="19.5" r="2" fill="${ART.green}"/>
    <circle cx="21.5" cy="19.5" r="0.9" fill="${ART.steelLight}"/>
    <rect x="13" y="3.5" width="6" height="4" rx="1.5" fill="${ART.metal}"/>
    <rect x="3.5" y="13" width="3" height="9" rx="1.5" fill="${ART.caseLight}"/>
  `,

  // 3x2 -> 96x64. Port expander with a smart-port plug and two rows of four 3-wire ports.
  'v5-3wire-expander': `
    <rect x="4" y="9" width="86" height="46" rx="10" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="2"/>
    <rect x="8" y="12" width="54" height="4" rx="2" fill="${ART.blue}"/>
    <rect x="8" y="19" width="20" height="28" rx="4" fill="${ART.ink}" stroke="${ART.blueDeep}" stroke-width="1.5"/>
    <rect x="11" y="23" width="14" height="5" rx="1.5" fill="${ART.metal}"/>
    <rect x="11" y="31" width="14" height="5" rx="1.5" fill="${ART.metal}"/>
    <rect x="11" y="39" width="14" height="5" rx="1.5" fill="${ART.blueDark}"/>
    <rect x="34" y="19" width="12" height="11" rx="2.5" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.2"/>
    <rect x="37" y="22" width="6" height="5" rx="1" fill="${ART.blueLight}"/>
    <rect x="50" y="19" width="12" height="11" rx="2.5" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.2"/>
    <rect x="53" y="22" width="6" height="5" rx="1" fill="${ART.blueLight}"/>
    <rect x="66" y="19" width="12" height="11" rx="2.5" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.2"/>
    <rect x="69" y="22" width="6" height="5" rx="1" fill="${ART.blueLight}"/>
    <rect x="34" y="35" width="12" height="11" rx="2.5" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.2"/>
    <rect x="37" y="38" width="6" height="5" rx="1" fill="${ART.blueLight}"/>
    <rect x="50" y="35" width="12" height="11" rx="2.5" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.2"/>
    <rect x="53" y="38" width="6" height="5" rx="1" fill="${ART.blueLight}"/>
    <rect x="66" y="35" width="12" height="11" rx="2.5" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.2"/>
    <rect x="69" y="38" width="6" height="5" rx="1" fill="${ART.blueLight}"/>
    <rect x="81" y="29" width="6" height="10" rx="2" fill="${ART.steel}"/>
    <rect x="82" y="31" width="4" height="2" rx="1" fill="${ART.caseDark}"/>
  `,

  // 1x1 -> 32x32. Small blue sensor with a rotating shaft hub and a dial arc.
  'v5-potentiometer': `
    <rect x="2" y="2" width="28" height="28" rx="6" fill="${ART.caseDark}"/>
    <rect x="4" y="4" width="24" height="24" rx="5" fill="${ART.blueDark}"/>
    <rect x="6" y="5.5" width="20" height="2.4" rx="1.2" fill="${ART.blueLight}" opacity="0.7"/>
    <circle cx="16" cy="17" r="9.4" fill="${ART.steel}"/>
    <circle cx="16" cy="17" r="7.6" fill="${ART.metal}"/>
    <circle cx="16" cy="17" r="4.8" fill="${ART.steelLight}"/>
    <rect x="14.2" y="15.2" width="3.6" height="3.6" rx="0.7" fill="${ART.ink}"/>
    <path d="M8.2 15.4 A8.4 8.4 0 0 1 13.2 9.4" fill="none" stroke="${ART.cyan}" stroke-width="1.7" stroke-linecap="round"/>
    <circle cx="21.4" cy="22.2" r="1.1" fill="${ART.cyan}"/>
  `,

  // 2x1 -> 64x32. Long narrow light sensor board with an IR LED and a photodetector.
  'v5-line-tracker': `
    <rect x="3" y="7" width="58" height="18" rx="6" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="1.2"/>
    <rect x="6" y="9.5" width="52" height="4" rx="2" fill="${ART.blueDark}"/>
    <circle cx="16" cy="19" r="5" fill="${ART.steel}"/>
    <circle cx="16" cy="19" r="3.2" fill="${ART.ink}"/>
    <circle cx="16" cy="19" r="1.6" fill="${ART.red}"/>
    <circle cx="38" cy="19" r="5" fill="${ART.steel}"/>
    <circle cx="38" cy="19" r="3.2" fill="${ART.ink}"/>
    <circle cx="38" cy="19" r="1.6" fill="${ART.cyan}"/>
    <circle cx="52" cy="19" r="2.6" fill="${ART.caseMid}" stroke="${ART.steel}" stroke-width="0.9"/>
    <rect x="26" y="10" width="3" height="3" rx="0.7" fill="${ART.blueLight}"/>
  `,

  // 2x1 -> 64x32. Dark switch body with a bright steel lever arm at an angle.
  'v5-limit-switch': `
    <rect x="4" y="12" width="34" height="15" rx="4" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="1.2"/>
    <rect x="7" y="14" width="26" height="3" rx="1.5" fill="${ART.blueDark}"/>
    <circle cx="11" cy="21" r="2.4" fill="${ART.steel}"/>
    <circle cx="31" cy="21" r="2.4" fill="${ART.steel}"/>
    <rect x="35" y="16" width="8" height="7" rx="2" fill="${ART.metal}"/>
    <path d="M41 19.5 L58 8" fill="none" stroke="${ART.steelLight}" stroke-width="4" stroke-linecap="round"/>
    <path d="M41 19.5 L58 8" fill="none" stroke="${ART.white}" stroke-width="1.3" stroke-linecap="round" opacity="0.8"/>
    <circle cx="58" cy="8" r="2.4" fill="${ART.steel}"/>
    <circle cx="41" cy="19.5" r="2.6" fill="${ART.caseMid}" stroke="${ART.steel}" stroke-width="1"/>
  `,

  // 1x1 -> 32x32. IQ faceplate with a teal ring and a wide red bumper button.
  'iq-bumper': `
    <rect x="2" y="2" width="28" height="28" rx="9" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="1"/>
    <rect x="4.4" y="4.4" width="23.2" height="23.2" rx="7" fill="${ART.steel}"/>
    <rect x="5.6" y="5.6" width="20.8" height="20.8" rx="6" fill="${ART.steelLight}" opacity="0.55"/>
    <rect x="7.5" y="9" width="17" height="14" rx="4" fill="${ART.redDark}"/>
    <rect x="8.2" y="9.7" width="15.6" height="12.6" rx="3.5" fill="${ART.red}"/>
    <rect x="10.5" y="11.4" width="11" height="2" rx="1" fill="${ART.white}" opacity="0.45"/>
    <circle cx="16" cy="18.2" r="2.7" fill="${ART.caseDark}"/>
    <circle cx="16" cy="18.2" r="1.2" fill="${ART.cyan}"/>
    <rect x="11.6" y="24.4" width="8.8" height="1.5" rx="0.75" fill="${ART.teal}"/>
  `,

  // 2x2 -> 64x64. Two long steel axles crossing, with dark square shaft ends.
  'v5-axle': `
    <g transform="rotate(-28 32 32)">
      <rect x="4" y="27" width="56" height="10" rx="2" fill="${ART.steel}"/>
      <rect x="4" y="29" width="56" height="2.4" rx="1.2" fill="${ART.steelLight}" opacity="0.8"/>
      <rect x="4" y="27" width="6" height="10" rx="1.5" fill="${ART.metal}"/>
      <rect x="54" y="27" width="6" height="10" rx="1.5" fill="${ART.metal}"/>
      <rect x="8" y="29" width="48" height="1.5" fill="${ART.blueDark}" opacity="0.35"/>
    </g>
    <g transform="rotate(24 32 32)">
      <rect x="7" y="28.5" width="50" height="7" rx="2" fill="${ART.metal}"/>
      <rect x="7" y="30" width="50" height="1.8" rx="0.9" fill="${ART.steelLight}" opacity="0.7"/>
      <rect x="7" y="28.5" width="5" height="7" rx="1.4" fill="${ART.caseLight}"/>
      <rect x="52" y="28.5" width="5" height="7" rx="1.4" fill="${ART.caseLight}"/>
    </g>
    <circle cx="32" cy="32" r="4.8" fill="${ART.caseDark}" opacity="0.55"/>
  `,

  // 2x1 -> 64x32. Three horizontal metal motor shafts with darker ends.
  'iq-axle': `
    <rect x="8" y="7" width="48" height="4" rx="2" fill="${ART.steelLight}"/>
    <rect x="8" y="7" width="7" height="4" rx="2" fill="${ART.metal}"/>
    <rect x="49" y="7" width="7" height="4" rx="2" fill="${ART.metal}"/>
    <rect x="4" y="14" width="54" height="4" rx="2" fill="${ART.steel}"/>
    <rect x="4" y="14" width="8" height="4" rx="2" fill="${ART.metal}"/>
    <rect x="50" y="14" width="8" height="4" rx="2" fill="${ART.metal}"/>
    <rect x="11" y="21" width="44" height="4" rx="2" fill="${ART.steel}"/>
    <rect x="11" y="21" width="7" height="4" rx="2" fill="${ART.caseLight}"/>
    <rect x="48" y="21" width="7" height="4" rx="2" fill="${ART.caseLight}"/>
    <path d="M12 26 H53" fill="none" stroke="${ART.caseLight}" stroke-width="1" opacity="0.5"/>
  `,

  // 2x1 -> 64x32. Row of blue IQ connector pins with round heads.
  'connector-pin': `
    <rect x="3" y="13" width="58" height="7" rx="3.5" fill="${ART.blueDark}"/>
    <rect x="6" y="14.7" width="52" height="1.6" rx="0.8" fill="${ART.blueLight}" opacity="0.75"/>
    <circle cx="10" cy="16.5" r="7" fill="${ART.blue}" stroke="${ART.blueDeep}" stroke-width="1.2"/>
    <circle cx="10" cy="16.5" r="3" fill="${ART.blueLight}"/>
    <circle cx="22" cy="16.5" r="7" fill="${ART.blue}" stroke="${ART.blueDeep}" stroke-width="1.2"/>
    <circle cx="22" cy="16.5" r="3" fill="${ART.blueLight}"/>
    <circle cx="34" cy="16.5" r="7" fill="${ART.blue}" stroke="${ART.blueDeep}" stroke-width="1.2"/>
    <circle cx="34" cy="16.5" r="3" fill="${ART.blueLight}"/>
    <circle cx="46" cy="16.5" r="7" fill="${ART.blue}" stroke="${ART.blueDeep}" stroke-width="1.2"/>
    <circle cx="46" cy="16.5" r="3" fill="${ART.blueLight}"/>
    <circle cx="58" cy="16.5" r="4.4" fill="${ART.blueLight}" stroke="${ART.blueDeep}" stroke-width="1.2"/>
  `,

  // 2x2 -> 64x64. A loop of steel chain with dark pin holes at each link.
  chain: `
    <rect x="12" y="10" width="40" height="12" rx="6" fill="${ART.metal}"/>
    <rect x="12" y="14" width="40" height="4" rx="2" fill="${ART.steelLight}" opacity="0.8"/>
    <circle cx="18" cy="16" r="2.4" fill="${ART.caseDark}"/>
    <circle cx="46" cy="16" r="2.4" fill="${ART.caseDark}"/>
    <rect x="44" y="12" width="12" height="38" rx="6" fill="${ART.metal}"/>
    <rect x="48" y="12" width="4" height="38" rx="2" fill="${ART.steelLight}" opacity="0.8"/>
    <circle cx="50" cy="22" r="2.4" fill="${ART.caseDark}"/>
    <circle cx="50" cy="42" r="2.4" fill="${ART.caseDark}"/>
    <rect x="12" y="40" width="40" height="12" rx="6" fill="${ART.metal}"/>
    <rect x="12" y="44" width="40" height="4" rx="2" fill="${ART.steelLight}" opacity="0.8"/>
    <circle cx="18" cy="46" r="2.4" fill="${ART.caseDark}"/>
    <circle cx="46" cy="46" r="2.4" fill="${ART.caseDark}"/>
    <rect x="8" y="12" width="12" height="38" rx="6" fill="${ART.metal}"/>
    <rect x="12" y="12" width="4" height="38" rx="2" fill="${ART.steelLight}" opacity="0.8"/>
    <circle cx="14" cy="22" r="2.4" fill="${ART.caseDark}"/>
    <circle cx="14" cy="42" r="2.4" fill="${ART.caseDark}"/>
    <rect x="24" y="14" width="16" height="4" rx="2" fill="${ART.steel}"/>
    <rect x="24" y="46" width="16" height="4" rx="2" fill="${ART.steel}"/>
    <rect x="46" y="24" width="4" height="16" rx="2" fill="${ART.steel}"/>
    <rect x="14" y="24" width="4" height="16" rx="2" fill="${ART.steel}"/>
  `,
};
