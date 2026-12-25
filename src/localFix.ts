import { checkCode } from './codeCheck';
import { bumperWirePort, getPart, partPlatform } from './parts';
import type { Platform, Robot } from './types';

export type LocalFixResult =
  | { ok: true; code: string; changes: string[] }
  | { ok: false; reason: string };

const DEVICE_LINE_RE =
  /^[ \t]*[A-Za-z_]\w*\s*=\s*(?:Motor|Inertial|Gyro|Distance|Optical|Rotation|Gps|GPS|Vision|Touchled|TouchLED|Bumper)\s*\(/;

function platformOf(robot: Robot): Platform {
  const kinds = robot.parts.map((p) => {
    const part = getPart(p.partId);
    return part ? partPlatform(part) : null;
  });
  if (kinds.includes('v5')) return 'v5';
  if (kinds.includes('iq')) return 'iq';
  return 'v5';
}

function splitCode(code: string): string[] {
  return code.replace(/\r\n?/g, '\n').split('\n');
}

/** Blank out strings and comments but keep every line and column in place. */
function maskLines(lines: string[]): string[] {
  let triple: string | null = null;
  return lines.map((line) => {
    let out = '';
    let quote: string | null = null;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (triple) {
        if (line.startsWith(triple, i)) {
          triple = null;
          out += '   ';
          i += 2;
        } else {
          out += ' ';
        }
        continue;
      }
      if (quote) {
        if (ch === '\\') {
          out += i + 1 < line.length ? '  ' : ' ';
          i += 1;
          continue;
        }
        if (ch === quote) {
          quote = null;
          out += ch;
          continue;
        }
        out += ' ';
        continue;
      }
      if (ch === '#') {
        out += ' '.repeat(line.length - i);
        break;
      }
      if ((ch === '"' || ch === "'") && line.startsWith(ch.repeat(3), i)) {
        triple = ch.repeat(3);
        out += '   ';
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        out += ch;
        continue;
      }
      out += ch;
    }
    if (out.length === line.length) return out;
    if (out.length > line.length) return out.slice(0, line.length);
    return out + ' '.repeat(line.length - out.length);
  });
}

/** Replace matches that start in Python code, not in strings or comments. */
function replaceInCode(
  code: string,
  pattern: RegExp,
  replacer: (match: RegExpExecArray, lineIndex: number) => string,
): { code: string; count: number } {
  const lines = splitCode(code);
  const masks = maskLines(lines);
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  let count = 0;
  const out = lines.map((line, li) => {
    const re = new RegExp(pattern.source, flags);
    const mask = masks[li];
    let next = '';
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(mask)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      const replacement = replacer(m, li);
      if (replacement === m[0]) continue;
      next += line.slice(last, m.index) + replacement;
      last = m.index + m[0].length;
      count += 1;
    }
    return last === 0 ? line : next + line.slice(last);
  });
  return { code: out.join('\n'), count };
}

function applyReplace(
  lines: string[],
  pattern: RegExp,
  replacer: (match: RegExpExecArray) => string,
): number {
  const res = replaceInCode(lines.join('\n'), pattern, replacer);
  if (res.count === 0) return 0;
  lines.splice(0, lines.length, ...splitCode(res.code));
  return res.count;
}

function addImport(lines: string[]): boolean {
  if (/^\s*from\s+vex\s+import\s+\*/m.test(maskLines(lines).join('\n'))) return false;
  let at = 0;
  while (at < lines.length && (lines[at].trim() === '' || lines[at].trim().startsWith('#'))) at += 1;
  const insert = ['from vex import *'];
  if (at < lines.length && lines[at].trim() !== '') insert.push('');
  lines.splice(at, 0, ...insert);
  return true;
}

function addBrain(lines: string[]): boolean {
  const masks = maskLines(lines);
  if (/^[ \t]*[A-Za-z_]\w*\s*=\s*Brain\s*\(\s*\)/m.test(masks.join('\n'))) return false;
  let lastImport = -1;
  for (let i = 0; i < masks.length; i += 1) {
    if (/^(?:from|import)\s/.test(masks[i])) lastImport = i;
  }
  let at = lastImport + 1;
  if (lastImport < 0) {
    at = 0;
    while (at < lines.length && (lines[at].trim() === '' || lines[at].trim().startsWith('#'))) at += 1;
  }
  const insert: string[] = [];
  if (at > 0 && lines[at - 1].trim() !== '') insert.push('');
  insert.push('brain = Brain()');
  if (at < lines.length && lines[at].trim() !== '') insert.push('');
  lines.splice(at, 0, ...insert);
  return true;
}

function addController(lines: string[], platform: Platform): boolean {
  const masks = maskLines(lines);
  const text = masks.join('\n');
  if (/^[ \t]*controller\s*=\s*Controller\s*\(/m.test(text)) return false;
  if (!/\bcontroller\./.test(text)) return false;
  const decl = platform === 'v5' ? 'controller = Controller(PRIMARY)' : 'controller = Controller()';
  let at = -1;
  for (let i = 0; i < masks.length; i += 1) {
    if (/^[ \t]*[A-Za-z_]\w*\s*=\s*Brain\s*\(\s*\)/.test(masks[i])) {
      at = i + 1;
      break;
    }
  }
  if (at < 0) {
    let lastImport = -1;
    for (let i = 0; i < masks.length; i += 1) {
      if (/^(?:from|import)\s/.test(masks[i])) lastImport = i;
    }
    at = lastImport + 1;
  }
  if (at < 0) {
    at = 0;
    while (at < lines.length && (lines[at].trim() === '' || lines[at].trim().startsWith('#'))) at += 1;
  }
  lines.splice(at, 0, decl);
  return true;
}

function splitArgs(args: string): string[] {
  return args
    .split(',')
    .map((arg) => arg.trim())
    .filter(Boolean);
}

function isIdentifier(value: string): boolean {
  return /^[A-Za-z_]\w*$/.test(value);
}

/** Turn SmartDrive into DriveTrain when the robot has no gyro. Only single-line calls are changed. */
function fixSmartDriveNoGyro(lines: string[], robot: Robot): string | null {
  if (robot.parts.some((p) => p.partId === 'v5-inertial' || p.partId === 'iq-gyro')) return null;
  const res = replaceInCode(lines.join('\n'), /\bSmartDrive\s*\(([^()]*)\)/g, (m) => {
    const args = splitArgs(m[1]);
    if (args.length < 4 || !isIdentifier(args[2])) return m[0];
    return `DriveTrain(${[args[0], args[1], ...args.slice(3)].join(', ')})`;
  });
  if (res.count === 0) return null;
  lines.splice(0, lines.length, ...splitCode(res.code));
  return "Changed 'SmartDrive' to 'DriveTrain' (this robot has no gyro).";
}

/** Match the Bumper line to the 3-wire port set in the Builder (V5 only). */
function fixBumperWire(lines: string[], robot: Robot): string | null {
  const bumper = robot.parts.find((p) => p.partId === 'bumper');
  if (!bumper) return null;
  const wire = bumperWirePort(bumper);
  const res = replaceInCode(
    lines.join('\n'),
    /(brain\s*\.\s*three_wire_port\s*\.\s*)([A-Za-z0-9_]+)/g,
    (m) => (m[2] === wire ? m[0] : `${m[1]}${wire}`),
  );
  if (res.count === 0) return null;
  lines.splice(0, lines.length, ...splitCode(res.code));
  return `Set the Bumper Switch line to 3-wire port ${wire.toUpperCase()}.`;
}

/** Use the class name that the checker says belongs to the part on that port. */
function fixMismatchedClasses(lines: string[], robot: Robot): string[] {
  const notes: string[] = [];
  for (let round = 0; round < 8; round += 1) {
    const warnings = checkCode(robot, lines.join('\n')).warnings;
    let fixedOne = false;
    for (const w of warnings) {
      const m = w.message.match(
        /^Port \d+ has .*?\. '([A-Za-z]+)\(\.\.\.\)' does not match that part; use '([A-Za-z]+)\(/,
      );
      if (!m) continue;
      const [, from, to] = m;
      const index = w.line - 1;
      if (index < 0 || index >= lines.length) continue;
      const res = replaceInCode(lines[index], new RegExp(`\\b${from}(\\s*)\\(`, 'g'), (mm) => `${to}${mm[1]}(`);
      if (res.count === 0) continue;
      lines[index] = splitCode(res.code)[0] ?? lines[index];
      notes.push(`Changed '${from}' to '${to}' on line ${w.line}.`);
      fixedOne = true;
      break;
    }
    if (!fixedOne) break;
  }
  return notes;
}

/** Move a single-line device declaration above its first use. */
function moveEarlyDeclarations(lines: string[], robot: Robot): string[] {
  const notes: string[] = [];
  for (let round = 0; round < 8; round += 1) {
    const warnings = checkCode(robot, lines.join('\n')).warnings;
    let moved = false;
    for (const w of warnings) {
      if (!/is used before its creation line\. It is created on line \d+\. Move the device line above this use\./.test(w.message)) {
        continue;
      }
      const m = w.message.match(/created on line (\d+)\./);
      if (!m) continue;
      const creation = parseInt(m[1], 10) - 1;
      const use = w.line - 1;
      if (creation <= use || creation >= lines.length || use < 0) continue;
      const decl = lines[creation];
      if (!DEVICE_LINE_RE.test(decl)) continue;
      let depth = 0;
      let hasCall = false;
      for (const ch of maskLines([decl])[0]) {
        if (ch === '(') {
          depth += 1;
          hasCall = true;
        } else if (ch === ')') {
          depth -= 1;
          if (depth < 0) break;
        }
      }
      if (!hasCall || depth !== 0 || !maskLines([decl])[0].trim().endsWith(')')) continue;
      lines.splice(creation, 1);
      lines.splice(use, 0, decl);
      notes.push(`Moved '${decl.trim()}' above its first use.`);
      moved = true;
      break;
    }
    if (!moved) break;
  }
  return notes;
}

/**
 * Fix simple, clear code check problems without AI. Every change is checked again:
 * the result must have fewer problems and no more errors than the input.
 */
export function localFixCode(robot: Robot, code: string): LocalFixResult {
  const before = checkCode(robot, code);
  if (!before.applicable) return { ok: false, reason: 'This is not VEXcode Python, so there is nothing to fix.' };
  if (before.warnings.length === 0) return { ok: false, reason: 'The code check found no problems.' };

  const platform = platformOf(robot);
  const lines = splitCode(code);
  const changes: string[] = [];

  if (addImport(lines)) changes.push("Added 'from vex import *'.");
  if (addBrain(lines)) changes.push("Added 'brain = Brain()'.");
  if (applyReplace(lines, /\bGPS(\s*)\(/g, (m) => `Gps${m[1]}(`)) changes.push("Changed 'GPS' to 'Gps'.");
  if (applyReplace(lines, /\bTouchLED(\s*)\(/g, (m) => `Touchled${m[1]}(`)) changes.push("Changed 'TouchLED' to 'Touchled'.");
  if (platform === 'v5' && applyReplace(lines, /\bGyro(\s*)\(/g, (m) => `Inertial${m[1]}(`)) {
    changes.push("Changed 'Gyro' to 'Inertial' for V5.");
  }
  if (platform === 'iq') {
    if (applyReplace(lines, /\bGearSetting\.[A-Za-z_]\w*/g, () => '1.0')) {
      changes.push('Changed the IQ motor gear setting to a number.');
    }
    if (applyReplace(lines, /\bController\s*\(([^()]*)\)/g, (m) => (m[1].trim() === '' ? m[0] : 'Controller()'))) {
      changes.push('Removed the IQ Controller argument.');
    }
  }
  if (addController(lines, platform)) changes.push('Added the controller declaration.');
  const smart = fixSmartDriveNoGyro(lines, robot);
  if (smart) changes.push(smart);
  if (platform === 'v5') {
    const bumper = fixBumperWire(lines, robot);
    if (bumper) changes.push(bumper);
  }
  changes.push(...fixMismatchedClasses(lines, robot));
  changes.push(...moveEarlyDeclarations(lines, robot));

  const fixed = lines.join('\n');
  if (fixed === code || changes.length === 0) {
    return { ok: false, reason: 'No simple automatic fix was found. Use Fix with AI or edit the code by hand.' };
  }
  const after = checkCode(robot, fixed);
  const errorsBefore = before.warnings.filter((w) => w.level === 'error').length;
  const errorsAfter = after.warnings.filter((w) => w.level === 'error').length;
  if (!after.applicable || after.warnings.length >= before.warnings.length || errorsAfter > errorsBefore) {
    return {
      ok: false,
      reason: 'The simple fix would not fix the problems safely. Use Fix with AI or edit the code by hand.',
    };
  }
  return { ok: true, code: fixed, changes };
}
