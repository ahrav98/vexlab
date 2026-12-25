import { COLS, ROWS } from './parts';
import { dryRunScales, resolveHardware, scaleDuration } from './hardware';
import type { HardwareOptions } from './hardware';

/** One motion step found in generated code. */
export type PlanStep =
  | { kind: 'drive'; direction: 'forward' | 'backward'; inches: number; label: string; line?: number }
  | { kind: 'turn'; direction: 'left' | 'right'; degrees: number; label: string; line?: number }
  | { kind: 'heading'; degrees: number; label: string; line?: number }
  | { kind: 'motor'; name: string; direction: 'forward' | 'reverse'; degrees: number; label: string; line?: number }
  | { kind: 'wait'; seconds: number; label: string; line?: number };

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
 * spin_for, and wait. Sensor loops and joystick loops are not simulated.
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

export function parseProgramPlan(code: string): PlanStep[] {
  const steps: PlanStep[] = [];
  if (!code) return steps;
  const lines = code.replace(/\r\n?/g, '\n').split('\n');
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    if (steps.length >= MAX_STEPS) break;
    const rawLine = lines[lineIndex];
    const sourceLine = lineIndex + 1;
    // Remove comments and string literals so text inside print(...) is never read as motion.
    const noComment = stripCommentsAndStrings(rawLine);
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
