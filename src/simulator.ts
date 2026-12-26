import { COLS, ROWS } from './parts';
import { dryRunScales, resolveHardware, scaleDuration } from './hardware';
import type { HardwareOptions } from './hardware';

/** One motion step found in generated code. */
export type PlanStep =
  | { kind: 'drive'; direction: 'forward' | 'backward'; inches: number; label: string; line?: number }
  | { kind: 'turn'; direction: 'left' | 'right'; degrees: number; label: string; line?: number }
  | { kind: 'heading'; degrees: number; label: string; line?: number }
  | { kind: 'motor'; name: string; direction: 'forward' | 'reverse'; degrees: number; label: string; line?: number }
  | { kind: 'wait'; seconds: number; label: string; line?: number }
  | {
      /** A sensor loop, shown as one step. inches is a rough marker move, or 0 when the robot stays put. */
      kind: 'until';
      direction: 'forward' | 'backward' | null;
      inches: number;
      label: string;
      line?: number;
    }
  | { kind: 'driver'; label: string; line?: number };

/** One frame of the dry-run timeline. x and y are in grid cells. */
export interface SimFrame {
  x: number;
  y: number;
  heading: number;
  label: string;
  /** How long this step takes on screen, in milliseconds. */
  duration: number;
  /** 1-based source code line for this step, when the plan came from parsed code. */
  line?: number;
}

/** Preview scale: 6 inches of driving moves the marker one grid cell. */
export const SIM_INCHES_PER_CELL = 6;
export const SIM_START_X = COLS / 2;
export const SIM_START_Y = ROWS - 2;

const MAX_STEPS = 40;
/** Rough marker move for a sensor drive loop, in inches. The real stop point is unknown. */
const SENSOR_DRIVE_ROUGH_IN = 18;
const SENSOR_BACK_ROUGH_IN = 12;

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function fmtDegrees(n: number): string {
  return Number.isInteger(n) ? String(n) : String(round1(n));
}

/**
 * Read simple motion commands out of VEXcode Python code: drive_for, turn_for, turn_to_heading,
 * spin_for, and wait. A while loop that drives until a sensor triggers becomes one rough step.
 * A joystick loop becomes a clear stop point. Other while loops are read line by line.
 */
function stripCommentsAndStrings(line: string): string {
  let out = '';
  let quote = '';
  let escaped = false;
  for (const ch of line) {
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) {
        quote = '';
        out += '""';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#') {
      break;
    } else {
      out += ch;
    }
  }
  return out;
}

function indentOf(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === ' ') n += 1;
    else if (ch === '\t') n += 4;
    else break;
  }
  return n;
}

const SENSOR_CONDITION =
  /\b(distance_sensor|optical_sensor|bumper|touch|line_tracker|limit_switch|potentiometer|vision|gps|gyro|inertial|rotation|color\(\)|object_distance|is_object_detected|is_color_detected|pressing\(\)|brightness\(|heading\(|angle\(\))/i;
const CONTROLLER_CONDITION = /\bcontroller\b|\.axis\d|\.button/i;

/** A friendly name for the device in a sensor condition. */
function sensorName(raw: string): string {
  const clean = raw.trim();
  if (/^button/i.test(clean)) {
    const key = clean.replace(/^button/i, '').toUpperCase();
    return key ? `the Controller button ${key}` : 'a Controller button';
  }
  if (/bumper/i.test(clean)) return 'the Bumper Switch';
  if (/touch/i.test(clean)) return 'the Touch Sensor';
  if (/limit/i.test(clean)) return 'the Limit Switch';
  if (/line.?tracker/i.test(clean)) return 'the Line Tracker';
  if (/potentiometer/i.test(clean)) return 'the Potentiometer';
  if (/gyro|inertial/i.test(clean)) return 'the Gyro Sensor';
  if (/rotation/i.test(clean)) return 'the Rotation Sensor';
  if (/vision/i.test(clean)) return 'the Vision Sensor';
  if (/gps/i.test(clean)) return 'the GPS Sensor';
  return clean.replace(/_/g, ' ') || 'the sensor';
}

/** Plain words for the stop condition of a sensor while loop. */
function describeCondition(condition: string): string {
  const text = condition.trim();
  if (CONTROLLER_CONDITION.test(text) && !SENSOR_CONDITION.test(text)) return 'the controller input changes';

  const distance = text.match(/object_distance\s*\(\s*([A-Za-z]+)\s*\)\s*(>=|>|<=|<)\s*(-?[\d.]+)/i);
  if (distance) {
    const unitRaw = distance[1].toUpperCase();
    const unit = unitRaw.startsWith('INCH') ? 'in.' : unitRaw.startsWith('CM') ? 'cm' : 'mm';
    const value = round1(Math.abs(parseFloat(distance[3])));
    const op = distance[2];
    if (op === '>' || op === '>=') return `an object is closer than ${fmtDegrees(value)} ${unit}`;
    return `the Distance Sensor reads farther than ${fmtDegrees(value)} ${unit}`;
  }
  if (/is_object_detected\s*\(/i.test(text)) {
    return /^\s*not\b/i.test(text) ? 'the Distance Sensor sees an object' : 'the path is clear';
  }

  const color = text.match(/color\s*\(\s*\)\s*!=\s*Color\.([A-Za-z_]+)/i);
  if (color) return `the Optical Sensor sees ${color[1].toLowerCase()}`;
  const seen = text.match(/is_color_detected\s*\(\s*Color\.([A-Za-z_]+)/i);
  if (seen) return `the Optical Sensor sees ${seen[1].toLowerCase()}`;
  if (/color\s*\(\s*\)/i.test(text)) return 'the Optical Sensor color changes';

  const press = text.match(/(not\s+)?([A-Za-z_]\w*)\.pressing\s*\(\s*\)/i);
  if (press) {
    const name = sensorName(press[2]);
    // "while not bumper.pressing()" loops until the bumper is pressed.
    return press[1] ? `${name} is pressed` : `${name} is released`;
  }
  return 'the sensor condition is met';
}

interface LoopMotion {
  name: string;
  verb: 'drive' | 'spin';
  direction: 'forward' | 'backward' | 'reverse';
}

/** The first continuous drive or spin command inside a loop body. */
function loopMotion(bodyLines: string[]): LoopMotion | null {
  for (const line of bodyLines) {
    const drive = line.match(/([A-Za-z_]\w*)\.(?:drive|drive_for)\s*\(\s*(FORWARD|REVERSE)\b/i);
    if (drive) {
      return {
        name: drive[1],
        verb: 'drive',
        direction: drive[2].toUpperCase() === 'REVERSE' ? 'backward' : 'forward',
      };
    }
    const spin = line.match(/([A-Za-z_]\w*)\.(?:spin|spin_for)\s*\(\s*(FORWARD|REVERSE)\b/i);
    if (spin) {
      return {
        name: spin[1],
        verb: 'spin',
        direction: spin[2].toUpperCase() === 'REVERSE' ? 'reverse' : 'forward',
      };
    }
  }
  return null;
}

/** True for a motor name that drives an arm or an intake, not the robot. */
function isMechanismName(name: string): boolean {
  return /arm|lift|claw|hook|intake|roller|conveyor/i.test(name);
}

/** One rough sensor stop step for a drive or motor that runs until the condition is met. */
function motionStepFor(motion: LoopMotion, what: string, sourceLine: number): PlanStep {
  const direction = motion.direction === 'backward' || motion.direction === 'reverse' ? 'backward' : 'forward';
  if (motion.verb === 'drive' || !isMechanismName(motion.name)) {
    // A sensor drive loop has no fixed distance, so move the marker a short, clearly rough amount.
    const inches = direction === 'backward' ? SENSOR_BACK_ROUGH_IN : SENSOR_DRIVE_ROUGH_IN;
    return {
      kind: 'until',
      direction,
      inches,
      label: `Drive ${direction} until ${what}, then stop (rough)`,
      line: sourceLine,
    };
  }
  const pretty = motion.name.replace(/_+/g, ' ').trim() || 'motor';
  return {
    kind: 'until',
    direction: null,
    inches: 0,
    label: `${pretty} runs until ${what}, then stops (rough)`,
    line: sourceLine,
  };
}

/**
 * Turn one while loop into a single step, or return null when it is not a loop worth showing.
 * motionBefore is a continuous drive started just before this loop, as in generated robot code.
 */
function planLoop(
  condition: string,
  bodyLines: string[],
  sourceLine: number,
  motionBefore?: LoopMotion,
): PlanStep | null {
  const cond = condition.trim();
  const bodyText = bodyLines.join('\n');

  // A joystick or controller loop (driver control) is a clear stop point for the dry run.
  if (/^(true|1)$/i.test(cond) && (CONTROLLER_CONDITION.test(bodyText) || /set_velocity\s*\(/i.test(bodyText))) {
    return { kind: 'driver', label: 'Driver control loop (joystick moves are not simulated)', line: sourceLine };
  }

  // Gyro calibration loops are setup, not a motion step.
  if (/is_calibrating/i.test(cond)) return null;
  if (!SENSOR_CONDITION.test(cond) && !CONTROLLER_CONDITION.test(cond)) return null;

  const what = describeCondition(cond);
  const motion = loopMotion(bodyLines) ?? motionBefore;
  if (motion) return motionStepFor(motion, what, sourceLine);
  return { kind: 'until', direction: null, inches: 0, label: `Wait until ${what}`, line: sourceLine };
}

/** Lines of a loop body: the lines after the while line that are indented deeper. */
function readLoopBody(lines: string[], whileIndex: number, cleanWhile: string): { body: string[]; end: number } {
  const indent = indentOf(cleanWhile);
  let end = whileIndex + 1;
  const body: string[] = [];
  while (end < lines.length) {
    const clean = stripCommentsAndStrings(lines[end]);
    if (!clean.trim()) {
      end += 1;
      continue;
    }
    if (indentOf(clean) <= indent) break;
    body.push(clean);
    end += 1;
  }
  return { body, end };
}

/** Index of the next line with code on it, or -1 when only blank lines and comments are left. */
function nextCodeLine(lines: string[], from: number): number {
  for (let i = from; i < lines.length; i += 1) {
    if (stripCommentsAndStrings(lines[i]).trim()) return i;
  }
  return -1;
}

export function parseProgramPlan(code: string): PlanStep[] {
  const steps: PlanStep[] = [];
  if (!code) return steps;
  const lines = code.replace(/\r\n?/g, '\n').split('\n');
  let lineIndex = 0;
  while (lineIndex < lines.length) {
    if (steps.length >= MAX_STEPS) break;
    const rawLine = lines[lineIndex];
    const sourceLine = lineIndex + 1;
    // Remove comments and string literals so text inside print(...) is never read as motion.
    const noComment = stripCommentsAndStrings(rawLine);
    const trimmed = noComment.trim();

    // A while loop can become one labelled step: a sensor stop loop or a driver-control loop.
    const whileLine = trimmed.match(/^while\s+(.+):\s*$/);
    if (whileLine) {
      const { body, end } = readLoopBody(lines, lineIndex, noComment);
      const loopStep = planLoop(whileLine[1], body, sourceLine);
      if (loopStep) {
        steps.push(loopStep);
        lineIndex = end;
        continue;
      }
      // Not a loop we show. Read the loop body line by line, as before.
      lineIndex += 1;
      continue;
    }

    // Generated robot code often starts a drive, then waits in a sensor while loop. Show the pair as one step.
    const driving = trimmed.match(/([A-Za-z_]\w*)\.(drive|spin)\s*\(\s*(FORWARD|REVERSE)\b/i);
    if (driving) {
      const next = nextCodeLine(lines, lineIndex + 1);
      const nextClean = next >= 0 ? stripCommentsAndStrings(lines[next]) : '';
      const nextWhile = nextClean.trim().match(/^while\s+(.+):\s*$/);
      if (nextWhile) {
        const { body, end } = readLoopBody(lines, next, nextClean);
        const verb: LoopMotion['verb'] = driving[2].toLowerCase() === 'spin' ? 'spin' : 'drive';
        const reverse = driving[3].toUpperCase() === 'REVERSE';
        const motionBefore: LoopMotion = {
          name: driving[1],
          verb,
          direction: reverse ? (verb === 'spin' ? 'reverse' : 'backward') : 'forward',
        };
        const loopStep = planLoop(nextWhile[1], body, next + 1, motionBefore);
        if (loopStep && loopStep.kind === 'until') {
          steps.push(loopStep);
          lineIndex = end;
          continue;
        }
      }
    }

    for (const piece of noComment.split(';')) {
      if (steps.length >= MAX_STEPS) break;
      const line = piece.trim();
      if (!line) continue;

      const drive = line.match(
        /([A-Za-z_]\w*)\.drive_for\s*\(\s*(FORWARD|REVERSE)\s*,\s*(-?[\d.]+)\s*(?:,\s*(MM|CM|INCHES?)\b)?/i,
      );
      if (drive) {
        const dir = drive[2].toUpperCase() === 'REVERSE' ? 'backward' : 'forward';
        const value = Math.abs(parseFloat(drive[3]));
        const unit = (drive[4] || 'INCHES').toUpperCase();
        const inches = unit === 'MM' ? value / 25.4 : unit === 'CM' ? value / 2.54 : value;
        if (Number.isFinite(inches) && inches > 0) {
          const shown = round1(Math.min(inches, 240));
          steps.push({
            kind: 'drive',
            direction: dir,
            inches: shown,
            label: `Drive ${dir} ${shown} in.`,
            line: sourceLine,
          });
        }
        continue;
      }

      const heading = line.match(/\.turn_to_heading\s*\(\s*(-?[\d.]+)\s*(?:,\s*(?:DEGREES|DEG)\b)?/i);
      if (heading) {
        const deg = parseFloat(heading[1]);
        if (Number.isFinite(deg)) {
          const norm = ((deg % 360) + 360) % 360;
          steps.push({ kind: 'heading', degrees: norm, label: `Turn to heading ${fmtDegrees(round1(norm))}°`, line: sourceLine });
        }
        continue;
      }

      const turn = line.match(/([A-Za-z_]\w*)\.turn_for\s*\(\s*(LEFT|RIGHT)\s*,\s*(-?[\d.]+)\s*(?:,\s*(?:DEGREES|DEG)\b)?/i);
      if (turn) {
        const dir = turn[2].toUpperCase() === 'LEFT' ? 'left' : 'right';
        const deg = Math.min(Math.abs(parseFloat(turn[3])), 1080);
        if (Number.isFinite(deg)) {
          const shown = round1(deg);
          steps.push({ kind: 'turn', direction: dir, degrees: shown, label: `Turn ${dir} ${fmtDegrees(shown)}°`, line: sourceLine });
        }
        continue;
      }

      const spin = line.match(/([A-Za-z_]\w*)\.spin_for\s*\(\s*(FORWARD|REVERSE)\s*,\s*(-?[\d.]+)\s*(?:,\s*(?:DEGREES|DEG)\b)?/i);
      if (spin) {
        const name = spin[1];
        const dir = spin[2].toUpperCase() === 'REVERSE' ? 'reverse' : 'forward';
        const deg = Math.min(Math.abs(parseFloat(spin[3])), 10000);
        if (!Number.isFinite(deg)) continue;
        if (/drivetrain$/i.test(name)) continue;
        const shown = round1(deg);
        let label: string;
        if (/arm|lift|claw|hook/i.test(name)) {
          label = `Arm ${dir === 'forward' ? 'up' : 'down'} ${fmtDegrees(shown)}°`;
        } else if (/intake|roller|conveyor/i.test(name)) {
          label = `Intake ${dir === 'forward' ? 'collects' : 'ejects'} (${fmtDegrees(shown)}°)`;
        } else {
          label = `${name} spins ${dir} ${fmtDegrees(shown)}°`;
        }
        steps.push({ kind: 'motor', name, direction: dir, degrees: shown, label, line: sourceLine });
        continue;
      }

      const wait = line.match(/\bwait\s*\(\s*([\d.]+)\s*,\s*(SECONDS?|SECS?|MSEC|MS)\s*\)/i);
      if (wait) {
        const value = parseFloat(wait[1]);
        const secs = /^m/i.test(wait[2]) ? value / 1000 : value;
        // Tiny waits (like wait(20, MSEC) in joystick loops) are loop pacing, not a step to show.
        if (Number.isFinite(secs) && secs >= 0.1) {
          steps.push({ kind: 'wait', seconds: Math.min(secs, 60), label: `Wait ${round1(secs)} s`, line: sourceLine });
        }
      }
    }
    lineIndex += 1;
  }
  return steps;
}

/**
 * Turn parsed steps into screen positions. The first frame is the start position.
 * Hardware options scale the step times: faster robots animate faster, slower robots animate slower.
 */
export function buildTimeline(plan: PlanStep[], options?: HardwareOptions): SimFrame[] {
  if (plan.length === 0) return [];
  const platform = options?.platform ?? 'v5';
  const hardware = resolveHardware(options?.hardware, platform);
  const scales = dryRunScales(hardware, platform);
  let x = SIM_START_X;
  let y = SIM_START_Y;
  let heading = 0;
  const frames: SimFrame[] = [{ x, y, heading, label: 'Start position', duration: 450 }];

  for (const step of plan) {
    let label = step.label;
    let duration = 650;
    if (step.kind === 'drive') {
      const cells = step.inches / SIM_INCHES_PER_CELL;
      const rad = (heading * Math.PI) / 180;
      const sign = step.direction === 'backward' ? -1 : 1;
      const nx = x + Math.sin(rad) * cells * sign;
      const ny = y - Math.cos(rad) * cells * sign;
      const cx = clamp(nx, 0.8, COLS - 0.8);
      const cy = clamp(ny, 0.8, ROWS - 0.8);
      if (Math.abs(cx - nx) > 0.02 || Math.abs(cy - ny) > 0.02) label += ' (at the grid edge)';
      x = cx;
      y = cy;
      duration = scaleDuration(clamp(500 + cells * 120, 500, 1500), scales.drive);
    } else if (step.kind === 'turn') {
      const sign = step.direction === 'left' ? -1 : 1;
      heading += sign * step.degrees;
      duration = scaleDuration(clamp(450 + step.degrees * 4, 450, 1300), scales.turn);
    } else if (step.kind === 'heading') {
      const current = ((heading % 360) + 360) % 360;
      let delta = ((step.degrees - current + 540) % 360) - 180;
      if (delta === -180) delta = 180;
      heading += delta;
      duration = scaleDuration(clamp(450 + Math.abs(delta) * 4, 450, 1300), scales.turn);
    } else if (step.kind === 'motor') {
      // Arm and intake steps follow the V5 cartridge speed. Drive geometry does not apply.
      duration = scaleDuration(700, scales.motor);
    } else if (step.kind === 'until') {
      if (step.inches > 0 && step.direction) {
        const cells = step.inches / SIM_INCHES_PER_CELL;
        const rad = (heading * Math.PI) / 180;
        const sign = step.direction === 'backward' ? -1 : 1;
        const nx = x + Math.sin(rad) * cells * sign;
        const ny = y - Math.cos(rad) * cells * sign;
        const cx = clamp(nx, 0.8, COLS - 0.8);
        const cy = clamp(ny, 0.8, ROWS - 0.8);
        if (Math.abs(cx - nx) > 0.02 || Math.abs(cy - ny) > 0.02) label += ' (at the grid edge)';
        x = cx;
        y = cy;
        duration = scaleDuration(clamp(700 + cells * 160, 700, 1800), scales.drive);
      } else {
        // A sensor wait or a mechanism loop keeps the robot where it is.
        duration = 800;
      }
    } else if (step.kind === 'driver') {
      // A driver-control loop marks where the automatic part ends.
      duration = 900;
    } else {
      duration = Math.round(clamp(step.seconds * 1000, 350, 1600));
    }
    frames.push({
      x: round1(x * 100) / 100,
      y: round1(y * 100) / 100,
      heading: round1(heading * 100) / 100,
      label,
      duration,
      ...(step.line !== undefined ? { line: step.line } : {}),
    });
  }
  return frames;
}
