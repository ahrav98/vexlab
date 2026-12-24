import { ART } from './palette';
import type { PartArtMap } from './types';

/**
 * Drawings for the brains, motors, and battery.
 * Each value is inner SVG markup in a viewBox of 32 units per grid cell.
 */
export const CONTROL_ART: PartArtMap = {
  // 4x3 -> 128x96. Wide dark brain, blue screen, button row, smart-port banks.
  'v5-brain': `
    <rect x="3" y="4" width="122" height="88" rx="11" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="2"/>
    <rect x="8" y="7" width="112" height="4" rx="2" fill="${ART.blue}"/>
    <rect x="10" y="7.5" width="56" height="1.5" rx="0.75" fill="${ART.blueLight}" opacity="0.85"/>
    <rect x="8" y="14" width="60" height="40" rx="5" fill="${ART.ink}" stroke="${ART.blueDark}" stroke-width="2"/>
    <rect x="11" y="17" width="54" height="34" rx="3" fill="${ART.screen}"/>
    <polygon points="12,18 27,18 19,50 12,50" fill="${ART.white}" opacity="0.07"/>
    <rect x="15" y="21" width="18" height="3" rx="1.5" fill="${ART.cyan}"/>
    <rect x="36" y="21" width="12" height="3" rx="1.5" fill="${ART.blueLight}" opacity="0.8"/>
    <rect x="15" y="27" width="12" height="3" rx="1.5" fill="${ART.steelLight}" opacity="0.85"/>
    <rect x="30" y="27" width="22" height="3" rx="1.5" fill="${ART.blueLight}" opacity="0.65"/>
    <rect x="15" y="33" width="26" height="3" rx="1.5" fill="${ART.cyan}" opacity="0.8"/>
    <path d="M15 46 L24 40 L32 43 L41 36 L50 39 L60 32" fill="none" stroke="${ART.cyan}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="60" cy="32" r="2" fill="${ART.white}"/>
    <circle cx="16" cy="62" r="5" fill="${ART.caseLight}" stroke="${ART.metal}" stroke-width="1.5"/>
    <circle cx="34" cy="62" r="5" fill="${ART.caseMid}" stroke="${ART.metal}" stroke-width="1.5"/>
    <circle cx="52" cy="62" r="5" fill="${ART.blue}" stroke="${ART.blueLight}" stroke-width="1.5"/>
    <circle cx="52" cy="62" r="2" fill="${ART.cyan}"/>
    <rect x="76" y="15" width="22" height="12" rx="2.5" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.2"/>
    <rect x="79" y="18" width="16" height="6" rx="1.2" fill="${ART.metal}"/>
    <rect x="81" y="19.5" width="4" height="3" fill="${ART.steelLight}"/>
    <rect x="88" y="19.5" width="4" height="3" fill="${ART.steelLight}"/>
    <rect x="100" y="15" width="22" height="12" rx="2.5" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.2"/>
    <rect x="103" y="18" width="16" height="6" rx="1.2" fill="${ART.metal}"/>
    <rect x="105" y="19.5" width="4" height="3" fill="${ART.steelLight}"/>
    <rect x="112" y="19.5" width="4" height="3" fill="${ART.steelLight}"/>
    <rect x="76" y="32" width="22" height="12" rx="2.5" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.2"/>
    <rect x="79" y="35" width="16" height="6" rx="1.2" fill="${ART.metal}"/>
    <rect x="81" y="36.5" width="4" height="3" fill="${ART.steelLight}"/>
    <rect x="88" y="36.5" width="4" height="3" fill="${ART.steelLight}"/>
    <rect x="100" y="32" width="22" height="12" rx="2.5" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.2"/>
    <rect x="103" y="35" width="16" height="6" rx="1.2" fill="${ART.metal}"/>
    <rect x="105" y="36.5" width="4" height="3" fill="${ART.steelLight}"/>
    <rect x="112" y="36.5" width="4" height="3" fill="${ART.steelLight}"/>
    <rect x="76" y="49" width="22" height="12" rx="2.5" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.2"/>
    <rect x="79" y="52" width="16" height="6" rx="1.2" fill="${ART.metal}"/>
    <rect x="81" y="53.5" width="4" height="3" fill="${ART.steelLight}"/>
    <rect x="88" y="53.5" width="4" height="3" fill="${ART.steelLight}"/>
    <rect x="100" y="49" width="22" height="12" rx="2.5" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.2"/>
    <rect x="103" y="52" width="16" height="6" rx="1.2" fill="${ART.metal}"/>
    <rect x="105" y="53.5" width="4" height="3" fill="${ART.steelLight}"/>
    <rect x="112" y="53.5" width="4" height="3" fill="${ART.steelLight}"/>
    <rect x="12" y="74" width="11" height="11" rx="2" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.1"/>
    <rect x="14.5" y="76.5" width="6" height="6" rx="1" fill="${ART.metal}"/>
    <rect x="25" y="74" width="11" height="11" rx="2" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.1"/>
    <rect x="27.5" y="76.5" width="6" height="6" rx="1" fill="${ART.metal}"/>
    <rect x="38" y="74" width="11" height="11" rx="2" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.1"/>
    <rect x="40.5" y="76.5" width="6" height="6" rx="1" fill="${ART.metal}"/>
    <rect x="51" y="74" width="11" height="11" rx="2" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.1"/>
    <rect x="53.5" y="76.5" width="6" height="6" rx="1" fill="${ART.metal}"/>
    <rect x="64" y="74" width="11" height="11" rx="2" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.1"/>
    <rect x="66.5" y="76.5" width="6" height="6" rx="1" fill="${ART.metal}"/>
    <rect x="77" y="74" width="11" height="11" rx="2" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.1"/>
    <rect x="79.5" y="76.5" width="6" height="6" rx="1" fill="${ART.metal}"/>
    <rect x="90" y="74" width="11" height="11" rx="2" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.1"/>
    <rect x="92.5" y="76.5" width="6" height="6" rx="1" fill="${ART.metal}"/>
    <rect x="103" y="74" width="11" height="11" rx="2" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.1"/>
    <rect x="105.5" y="76.5" width="6" height="6" rx="1" fill="${ART.metal}"/>
    <circle cx="119" cy="79.5" r="4" fill="${ART.cyan}" opacity="0.25"/>
    <circle cx="119" cy="79.5" r="2" fill="${ART.cyan}"/>
  `,

  // 4x3 -> 128x96. Rounded IQ brain, teal trim, screen, round button pad, 12 ports.
  'iq-brain': `
    <rect x="3" y="5" width="122" height="86" rx="18" fill="${ART.caseMid}" stroke="${ART.steel}" stroke-width="2"/>
    <rect x="10" y="7" width="108" height="2.5" rx="1.25" fill="${ART.steelLight}" opacity="0.25"/>
    <rect x="14" y="10" width="15" height="9" rx="2.5" fill="${ART.ink}" stroke="${ART.tealDark}" stroke-width="1.2"/>
    <rect x="17" y="12.5" width="9" height="4" rx="1.2" fill="${ART.metal}"/>
    <rect x="31" y="10" width="15" height="9" rx="2.5" fill="${ART.ink}" stroke="${ART.tealDark}" stroke-width="1.2"/>
    <rect x="34" y="12.5" width="9" height="4" rx="1.2" fill="${ART.metal}"/>
    <rect x="48" y="10" width="15" height="9" rx="2.5" fill="${ART.ink}" stroke="${ART.tealDark}" stroke-width="1.2"/>
    <rect x="51" y="12.5" width="9" height="4" rx="1.2" fill="${ART.metal}"/>
    <rect x="65" y="10" width="15" height="9" rx="2.5" fill="${ART.ink}" stroke="${ART.tealDark}" stroke-width="1.2"/>
    <rect x="68" y="12.5" width="9" height="4" rx="1.2" fill="${ART.metal}"/>
    <rect x="82" y="10" width="15" height="9" rx="2.5" fill="${ART.ink}" stroke="${ART.tealDark}" stroke-width="1.2"/>
    <rect x="85" y="12.5" width="9" height="4" rx="1.2" fill="${ART.metal}"/>
    <rect x="99" y="10" width="15" height="9" rx="2.5" fill="${ART.ink}" stroke="${ART.tealDark}" stroke-width="1.2"/>
    <rect x="102" y="12.5" width="9" height="4" rx="1.2" fill="${ART.metal}"/>
    <rect x="13" y="24" width="53" height="38" rx="9" fill="${ART.ink}" stroke="${ART.teal}" stroke-width="2"/>
    <rect x="16" y="27" width="47" height="32" rx="6" fill="${ART.screen}"/>
    <polygon points="17,28 32,28 23,58 17,58" fill="${ART.white}" opacity="0.07"/>
    <rect x="20" y="31" width="22" height="4" rx="2" fill="${ART.cyan}"/>
    <rect x="20" y="38" width="14" height="4" rx="2" fill="${ART.steelLight}" opacity="0.85"/>
    <rect x="20" y="45" width="29" height="4" rx="2" fill="${ART.teal}"/>
    <circle cx="54" cy="34" r="4.5" fill="${ART.blue}" stroke="${ART.blueLight}" stroke-width="1.2"/>
    <circle cx="54" cy="34" r="1.6" fill="${ART.cyan}"/>
    <rect x="20" y="52" width="8" height="3" rx="1.5" fill="${ART.blueLight}" opacity="0.8"/>
    <rect x="31" y="52" width="8" height="3" rx="1.5" fill="${ART.blueLight}" opacity="0.5"/>
    <rect x="42" y="52" width="8" height="3" rx="1.5" fill="${ART.blueLight}" opacity="0.8"/>
    <circle cx="93" cy="45" r="16" fill="${ART.caseDark}" stroke="${ART.steel}" stroke-width="1.5"/>
    <circle cx="93" cy="45" r="10" fill="${ART.caseMid}"/>
    <circle cx="93" cy="45" r="5.5" fill="${ART.blue}" stroke="${ART.blueLight}" stroke-width="1.2"/>
    <circle cx="93" cy="33.5" r="1.9" fill="${ART.steel}"/>
    <circle cx="104.5" cy="45" r="1.9" fill="${ART.steel}"/>
    <circle cx="93" cy="56.5" r="1.9" fill="${ART.steel}"/>
    <circle cx="81.5" cy="45" r="1.9" fill="${ART.steel}"/>
    <rect x="14" y="70" width="15" height="9" rx="2.5" fill="${ART.ink}" stroke="${ART.tealDark}" stroke-width="1.2"/>
    <rect x="17" y="72.5" width="9" height="4" rx="1.2" fill="${ART.metal}"/>
    <rect x="31" y="70" width="15" height="9" rx="2.5" fill="${ART.ink}" stroke="${ART.tealDark}" stroke-width="1.2"/>
    <rect x="34" y="72.5" width="9" height="4" rx="1.2" fill="${ART.metal}"/>
    <rect x="48" y="70" width="15" height="9" rx="2.5" fill="${ART.ink}" stroke="${ART.tealDark}" stroke-width="1.2"/>
    <rect x="51" y="72.5" width="9" height="4" rx="1.2" fill="${ART.metal}"/>
    <rect x="65" y="70" width="15" height="9" rx="2.5" fill="${ART.ink}" stroke="${ART.tealDark}" stroke-width="1.2"/>
    <rect x="68" y="72.5" width="9" height="4" rx="1.2" fill="${ART.metal}"/>
    <rect x="82" y="70" width="15" height="9" rx="2.5" fill="${ART.ink}" stroke="${ART.tealDark}" stroke-width="1.2"/>
    <rect x="85" y="72.5" width="9" height="4" rx="1.2" fill="${ART.metal}"/>
    <rect x="99" y="70" width="15" height="9" rx="2.5" fill="${ART.ink}" stroke="${ART.tealDark}" stroke-width="1.2"/>
    <rect x="102" y="72.5" width="9" height="4" rx="1.2" fill="${ART.metal}"/>
    <rect x="16" y="84" width="96" height="3" rx="1.5" fill="${ART.teal}" opacity="0.9"/>
  `,

  // 2x2 -> 64x64. Blue V5 11W motor, 4 mounting holes, label, shaft to the right.
  'v5-motor': `
    <rect x="6" y="10" width="38" height="44" rx="8" fill="${ART.blue}" stroke="${ART.blueDeep}" stroke-width="1.5"/>
    <rect x="9" y="13" width="32" height="6" rx="3" fill="${ART.blueLight}" opacity="0.5"/>
    <rect x="9" y="42" width="32" height="8" rx="4" fill="${ART.blueDeep}" opacity="0.4"/>
    <rect x="12" y="25" width="20" height="11" rx="2.5" fill="${ART.steelLight}" opacity="0.92"/>
    <rect x="14" y="28" width="12" height="2" rx="1" fill="${ART.blueDark}"/>
    <rect x="14" y="31.5" width="8" height="1.6" rx="0.8" fill="${ART.metal}"/>
    <circle cx="13" cy="18" r="2.1" fill="${ART.ink}"/>
    <circle cx="37" cy="18" r="2.1" fill="${ART.ink}"/>
    <circle cx="13" cy="46" r="2.1" fill="${ART.ink}"/>
    <circle cx="37" cy="46" r="2.1" fill="${ART.ink}"/>
    <circle cx="39" cy="39" r="3.4" fill="${ART.cyan}" opacity="0.25"/>
    <circle cx="39" cy="39" r="1.8" fill="${ART.cyan}"/>
    <rect x="42" y="14" width="9" height="36" rx="3" fill="${ART.caseDark}"/>
    <rect x="45" y="19" width="3" height="26" rx="1.5" fill="${ART.caseMid}"/>
    <circle cx="46.5" cy="16.5" r="1.3" fill="${ART.steel}"/>
    <circle cx="46.5" cy="47.5" r="1.3" fill="${ART.steel}"/>
    <rect x="50" y="24.5" width="4" height="15" rx="2" fill="${ART.steelLight}"/>
    <rect x="51" y="28" width="10" height="8" rx="2.5" fill="${ART.steel}"/>
    <rect x="52" y="29.5" width="8" height="1.8" rx="0.9" fill="${ART.white}" opacity="0.8"/>
    <rect x="59" y="30.5" width="1.6" height="3" rx="0.8" fill="${ART.ink}" opacity="0.7"/>
  `,

  // 2x2 -> 64x64. Slimmer 5.5W motor, rounded blue housing, small shaft to the right.
  'v5-motor-55w': `
    <rect x="7" y="17" width="37" height="30" rx="10" fill="${ART.blue}" stroke="${ART.blueDeep}" stroke-width="1.5"/>
    <rect x="10" y="19.5" width="28" height="5" rx="2.5" fill="${ART.blueLight}" opacity="0.55"/>
    <circle cx="12.5" cy="29" r="1.9" fill="${ART.ink}"/>
    <circle cx="12.5" cy="40" r="1.9" fill="${ART.ink}"/>
    <rect x="18" y="29" width="16" height="2" rx="1" fill="${ART.blueDeep}" opacity="0.45"/>
    <rect x="18" y="33" width="12" height="2" rx="1" fill="${ART.blueDeep}" opacity="0.45"/>
    <rect x="18" y="38" width="16" height="4" rx="2" fill="${ART.steelLight}" opacity="0.8"/>
    <rect x="20" y="39.2" width="9" height="1.6" rx="0.8" fill="${ART.blueDark}"/>
    <circle cx="39" cy="22" r="1.6" fill="${ART.cyan}"/>
    <rect x="42" y="20" width="9" height="24" rx="3.5" fill="${ART.caseDark}"/>
    <circle cx="46.5" cy="22.5" r="1.2" fill="${ART.steel}"/>
    <circle cx="46.5" cy="41.5" r="1.2" fill="${ART.steel}"/>
    <rect x="50" y="27.5" width="3" height="9" rx="1.5" fill="${ART.steelLight}"/>
    <rect x="51" y="29" width="10" height="6" rx="2.5" fill="${ART.steel}"/>
    <rect x="52" y="30.2" width="8" height="1.4" rx="0.7" fill="${ART.white}" opacity="0.8"/>
    <rect x="59" y="30.8" width="1.4" height="2.4" rx="0.7" fill="${ART.ink}" opacity="0.7"/>
  `,

  // 2x2 -> 64x64. Rounded IQ motor, gray body, teal ring, hub, shaft to the right.
  'iq-motor': `
    <rect x="7" y="10" width="38" height="44" rx="13" fill="${ART.caseMid}" stroke="${ART.metal}" stroke-width="2"/>
    <rect x="11" y="14" width="30" height="36" rx="10" fill="${ART.blueDark}"/>
    <rect x="11" y="14" width="30" height="36" rx="10" fill="none" stroke="${ART.teal}" stroke-width="1.8"/>
    <rect x="14" y="17" width="24" height="30" rx="8" fill="${ART.blue}"/>
    <rect x="16" y="19" width="20" height="5" rx="2.5" fill="${ART.blueLight}" opacity="0.5"/>
    <circle cx="17.5" cy="21.5" r="1.8" fill="${ART.ink}"/>
    <circle cx="34.5" cy="21.5" r="1.8" fill="${ART.ink}"/>
    <circle cx="17.5" cy="42.5" r="1.8" fill="${ART.ink}"/>
    <circle cx="34.5" cy="42.5" r="1.8" fill="${ART.ink}"/>
    <circle cx="26" cy="32" r="6.5" fill="${ART.caseDark}" stroke="${ART.steel}" stroke-width="1.5"/>
    <circle cx="26" cy="32" r="3" fill="${ART.steel}"/>
    <circle cx="26" cy="32" r="1.2" fill="${ART.ink}"/>
    <rect x="43" y="19" width="9" height="26" rx="4" fill="${ART.caseDark}"/>
    <rect x="45.2" y="23" width="4.6" height="18" rx="2.3" fill="${ART.tealDark}"/>
    <rect x="51" y="26" width="3.5" height="12" rx="1.75" fill="${ART.steelLight}"/>
    <rect x="52" y="28.5" width="9" height="7" rx="3" fill="${ART.steel}"/>
    <rect x="53" y="29.6" width="7" height="1.6" rx="0.8" fill="${ART.white}" opacity="0.8"/>
    <circle cx="58.5" cy="32" r="1.4" fill="${ART.ink}" opacity="0.7"/>
  `,

  // 3x2 -> 96x64. Long dark battery pack, blue label, 4-bar gauge, connector and cable.
  'v5-battery': `
    <rect x="2" y="20" width="6" height="9" rx="3" fill="${ART.caseLight}"/>
    <circle cx="5" cy="24.5" r="1.6" fill="${ART.ink}"/>
    <rect x="2" y="35" width="6" height="9" rx="3" fill="${ART.caseLight}"/>
    <circle cx="5" cy="39.5" r="1.6" fill="${ART.ink}"/>
    <rect x="5" y="10" width="73" height="44" rx="9" fill="${ART.caseDark}" stroke="${ART.metal}" stroke-width="2"/>
    <rect x="9" y="12.5" width="65" height="2.5" rx="1.25" fill="${ART.white}" opacity="0.12"/>
    <rect x="11" y="16" width="41" height="27" rx="4" fill="${ART.blueDark}"/>
    <rect x="14" y="19" width="35" height="5" rx="2.5" fill="${ART.blueLight}" opacity="0.85"/>
    <rect x="14" y="27" width="24" height="3.5" rx="1.75" fill="${ART.steelLight}" opacity="0.85"/>
    <rect x="14" y="33" width="30" height="3.5" rx="1.75" fill="${ART.blue}" opacity="0.9"/>
    <circle cx="46" cy="36.5" r="2" fill="${ART.cyan}"/>
    <rect x="56" y="15" width="18" height="17" rx="4" fill="${ART.ink}" stroke="${ART.caseLight}" stroke-width="1.2"/>
    <rect x="58.4" y="18" width="2.7" height="11" rx="1.3" fill="${ART.green}"/>
    <rect x="62.3" y="18" width="2.7" height="11" rx="1.3" fill="${ART.green}"/>
    <rect x="66.2" y="18" width="2.7" height="11" rx="1.3" fill="${ART.green}"/>
    <rect x="70.1" y="18" width="2.7" height="11" rx="1.3" fill="${ART.cyan}"/>
    <rect x="57" y="35" width="16" height="3" rx="1.5" fill="${ART.caseLight}" opacity="0.7"/>
    <rect x="11" y="46.5" width="57" height="2.2" rx="1.1" fill="${ART.ink}" opacity="0.6"/>
    <rect x="11" y="50" width="40" height="2.2" rx="1.1" fill="${ART.ink}" opacity="0.5"/>
    <path d="M87 32 C 91 32 91 24 91 17" fill="none" stroke="${ART.caseDark}" stroke-width="4" stroke-linecap="round"/>
    <path d="M87 32 C 91 32 91 24 91 17" fill="none" stroke="${ART.metal}" stroke-width="1.2" stroke-linecap="round" opacity="0.7"/>
    <rect x="86" y="8" width="8.5" height="8.5" rx="3" fill="${ART.steelLight}" stroke="${ART.steel}" stroke-width="1"/>
    <rect x="88.5" y="10.2" width="3.5" height="2" rx="1" fill="${ART.ink}" opacity="0.6"/>
    <rect x="78" y="23" width="9" height="18" rx="3" fill="${ART.caseLight}" stroke="${ART.steel}" stroke-width="1.5"/>
    <rect x="80.5" y="27" width="4" height="10" rx="2" fill="${ART.ink}"/>
    <rect x="81.3" y="28.5" width="2.4" height="7" rx="1" fill="${ART.steel}"/>
  `,
};
