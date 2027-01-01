import { PORT_COUNT, V5_PORT_COUNT, bumperWirePort, getPart, partPlatform, threeWirePortLetter } from './parts';
import { portNumber, resolveMotorRoles } from './robotCheck';
import type { MotorRole, Part, Platform, PlacedPart, Robot } from './types';

export type CodeWarningLevel = 'error' | 'warn';

export interface CodeWarning {
  /** 1-based line number in the code. */
  line: number;
  level: CodeWarningLevel;
  message: string;
}

export interface CodeCheckResult {
  /** False for Python that is not VEXcode, for example a short web-search snippet. */
  applicable: boolean;
  warnings: CodeWarning[];
}

const EXPECTED_CLASS: Record<string, string> = {
  'v5-motor': 'Motor',
  'v5-motor-55w': 'Motor',
  'iq-motor': 'Motor',
  'v5-inertial': 'Inertial',
  'iq-gyro': 'Gyro',
  'v5-distance': 'Distance',
  'iq-distance': 'Distance',
  'v5-optical': 'Optical',
  'iq-optical': 'Optical',
  'v5-rotation': 'Rotation',
  'v5-gps': 'Gps',
  'v5-vision': 'Vision',
  'iq-touch': 'Touchled',
  'iq-bumper': 'Bumper',
  bumper: 'Bumper',
};

const DEVICE_NAMES = 'Motor|Inertial|Gyro|Distance|Optical|Rotation|Gps|GPS|Vision|Touchled|TouchLED|Bumper';

const VEX_HINT =
  /from\s+vex\s+import|\b(Brain|Motor|Inertial|Gyro|Distance|Optical|Rotation|Gps|GPS|Vision|Touchled|TouchLED|Bumper|Controller|Competition|DriveTrain|SmartDrive)\s*\(|\bPorts\.PORT\d+|\b(brain|drivetrain|controller)\./;

const VEX_METHODS = new Set([
  'spin',
  'spin_for',
  'stop',
  'set_velocity',
  'set_stall',
  'drive_for',
  'turn_for',
  'drive',
  'turn',
  'calibrate',
  'heading',
  'rotation',
  'set_rotation',
  'set_heading',
  'object_distance',
  'is_object_detected',
  'color',
  'brightness',
  'is_color_detected',
  'pressing',
  'angle',
  'position',
  'velocity',
  'x_position',
  'y_position',
  'set_origin',
  'take_snapshot',
  'set_color',
  'set_brightness',
  'on',
  'off',
  'time',
  'clear',
  'event',
]);

const V5_BUTTONS = new Set(['A', 'B', 'X', 'Y', 'Up', 'Down', 'Left', 'Right', 'L1', 'L2', 'R1', 'R2']);
const IQ_BUTTONS = new Set(['EUp', 'EDown', 'FUp', 'FDown', 'LUp', 'LDown', 'RUp', 'RDown', 'L3', 'R3']);
const V5_AXES = new Set(['1', '2', '3', '4']);
const IQ_AXES = new Set(['A', 'B', 'C', 'D']);

function platformOf(robot: Robot): Platform {
  const kinds = robot.parts.map((p) => {
    const part = getPart(p.partId);
    return part ? partPlatform(part) : null;
  });
  if (kinds.includes('v5')) return 'v5';
  if (kinds.includes('iq')) return 'iq';
  return 'v5';
}

/** Remove comments and blank out string contents, keeping line count and indentation. */
function stripPython(source: string): string[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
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
          out += '  ';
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
      if (ch === '#') break;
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
    return out;
  });
}

/** Map each line to the id of the function body that contains it, or null at top level. */
function functionScopesOf(lines: string[]): (number | null)[] {
  const scopes: (number | null)[] = [];
  const stack: { defIndent: number; id: number }[] = [];
  let nextId = 1;
  for (const line of lines) {
    const indent = (line.match(/^\s*/) as RegExpMatchArray)[0].length;
    if (line.trim()) {
      while (stack.length > 0 && indent <= stack[stack.length - 1].defIndent) stack.pop();
    }
    scopes.push(stack.length > 0 ? stack[stack.length - 1].id : null);
    if (/^\s*(?:async\s+)?def\s+[A-Za-z_]\w*\s*\(.*\)\s*:\s*$/.test(line)) {
      stack.push({ defIndent: indent, id: nextId });
      nextId += 1;
    }
  }
  return scopes;
}

function lineStartsOf(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function lineAt(starts: number[], index: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (starts[mid] <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

interface Call {
  ctor: string;
  line: number;
  args: string;
  closed: boolean;
  varName: string | null;
}

function findCallClose(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function scanCalls(text: string, names: string, starts: number[]): Call[] {
  const re = new RegExp(`\\b(${names})\\s*\\(`, 'g');
  const calls: Call[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const open = m.index + m[0].length - 1;
    const close = findCallClose(text, open);
    const closed = close >= 0;
    const args = text.slice(open + 1, closed ? close : text.length);
    const start = text.lastIndexOf('\n', m.index) + 1;
    const before = text.slice(start, m.index);
    const assign = before.match(/([A-Za-z_]\w*)\s*=\s*$/);
    calls.push({ ctor: m[1], line: lineAt(starts, m.index), args, closed, varName: assign ? assign[1] : null });
    if (!closed) break;
    re.lastIndex = close + 1;
  }
  return calls;
}

function splitArgs(args: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of args) {
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function isIdentifier(value: string): boolean {
  return /^[A-Za-z_]\w*$/.test(value);
}

/**
 * Compare a VEXcode Python program with the robot's parts, ports, and platform.
 * Returns line warnings sorted by line number.
 */
export function checkCode(robot: Robot, code: string): CodeCheckResult {
  const cleanLines = stripPython(code);
  const cleanText = cleanLines.join('\n');
  if (!cleanText.trim() || !VEX_HINT.test(cleanText)) return { applicable: false, warnings: [] };

  const platform = platformOf(robot);
  const isV5 = platform === 'v5';
  const platformLabel = isV5 ? 'V5' : 'IQ (2nd gen)';
  const maxPorts = isV5 ? V5_PORT_COUNT : PORT_COUNT;
  const starts = lineStartsOf(cleanText);
  const warnings: CodeWarning[] = [];
  const add = (line: number, level: CodeWarningLevel, message: string) => {
    warnings.push({ line: Math.max(1, line), level, message });
  };

  /** First line where a device variable is created, if the code creates one. */
  const createdAt = new Map<string, number>();
  const noteCreation = (name: string | null, line: number) => {
    if (!name) return;
    const first = createdAt.get(name);
    if (first === undefined || line < first) createdAt.set(name, line);
  };

  if (!/^\s*from\s+vex\s+import\s+\*/m.test(cleanText)) {
    add(1, 'error', "Start the program with 'from vex import *'.");
  }
  const brainRe = /^[ \t]*([A-Za-z_]\w*)\s*=\s*Brain\s*\(\s*\)/gm;
  let brainFound = false;
  let brainMatch: RegExpExecArray | null;
  while ((brainMatch = brainRe.exec(cleanText)) !== null) {
    brainFound = true;
    noteCreation(brainMatch[1], lineAt(starts, brainMatch.index));
  }
  if (!brainFound) {
    add(1, 'error', "Create the Brain with 'brain = Brain()'.");
  }

  // Brackets and parentheses.
  const stack: { ch: string; line: number }[] = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  const endDepth: number[] = [];
  let bracketDepth = 0;
  for (let li = 0; li < cleanLines.length; li += 1) {
    for (const ch of cleanLines[li]) {
      if (ch === '(' || ch === '[' || ch === '{') {
        stack.push({ ch, line: li + 1 });
        bracketDepth += 1;
      } else if (ch === ')' || ch === ']' || ch === '}') {
        const top = stack[stack.length - 1];
        if (top && top.ch === pairs[ch]) stack.pop();
        else add(li + 1, 'error', `Unexpected '${ch}' with no matching '${pairs[ch]}'.`);
        if (bracketDepth > 0) bracketDepth -= 1;
      }
    }
    endDepth.push(bracketDepth);
  }
  for (const open of stack.slice(0, 4)) add(open.line, 'error', `This '${open.ch}' is never closed.`);

  // Blocks after a colon must be indented. Colons inside brackets are dict keys or lambdas, not blocks.
  const indentOf = (s: string) => (s.match(/^\s*/) as RegExpMatchArray)[0].length;
  for (let li = 0; li < cleanLines.length; li += 1) {
    const line = cleanLines[li];
    if (!/:\s*$/.test(line) || endDepth[li] !== 0) continue;
    let next = li + 1;
    while (next < cleanLines.length && !cleanLines[next].trim()) next += 1;
    if (next >= cleanLines.length) add(li + 1, 'error', "This line ends with ':', but the block below is empty.");
    else if (indentOf(cleanLines[next]) <= indentOf(line)) add(li + 1, 'error', "This line ends with ':', but the next line is not indented.");
  }

  // Robot ports.
  const assignments = resolveMotorRoles(robot);
  const roleById = new Map<string, MotorRole>(assignments.map((a) => [a.placed.id, a.role]));
  interface PortInfo {
    placed: PlacedPart;
    part: Part;
    expected: string;
  }
  const portMap = new Map<number, PortInfo>();
  for (const placed of robot.parts) {
    const part = getPart(placed.partId);
    if (!part || !part.port) continue;
    const n = portNumber(placed.port);
    if (!n || portMap.has(n)) continue;
    portMap.set(n, { placed, part, expected: EXPECTED_CLASS[part.id] ?? '' });
  }

  // Device lines.
  interface Decl {
    canonical: string;
    line: number;
    port: number | null;
    /** Motor ports when the variable is a MotorGroup. */
    ports?: number[];
  }
  const decls = new Map<string, Decl>();
  const isMotorSide = (d: Decl | undefined): d is Decl =>
    Boolean(d && (d.canonical === 'Motor' || (d.canonical === 'MotorGroup' && (d.ports?.length ?? 0) > 0)));
  const declPorts = (d: Decl): number[] =>
    (d.ports && d.ports.length > 0 ? d.ports : d.port ? [d.port] : []).slice().sort((a, b) => a - b);
  const portFirst = new Map<number, number>();
  for (const call of scanCalls(cleanText, DEVICE_NAMES, starts)) {
    if (!call.closed) continue;
    let canonical = call.ctor;
    if (call.ctor === 'GPS') {
      canonical = 'Gps';
      add(call.line, 'error', "The V5 GPS class is 'Gps', not 'GPS'.");
    } else if (call.ctor === 'TouchLED') {
      canonical = 'Touchled';
      add(call.line, 'error', "The IQ Touch LED class is 'Touchled', not 'TouchLED'.");
    }

    if (canonical === 'Bumper' && isV5) {
      const bumpers = robot.parts.filter((p) => p.partId === 'bumper');
      if (bumpers.length === 0) {
        add(call.line, 'error', 'This robot has no Bumper Switch. Add one in the Builder or remove this line.');
      } else {
        const wireMatch = call.args.match(/three_wire_port\s*\.\s*([A-Za-z0-9_]+)/);
        if (!wireMatch) {
          const wire = bumperWirePort(bumpers[0]);
          add(call.line, 'warn', `The V5 Bumper Switch plugs into a 3-wire port: 'Bumper(brain.three_wire_port.${wire})'.`);
        } else {
          const used = threeWirePortLetter(wireMatch[1]);
          if (!used) {
            add(call.line, 'error', `3-wire port '${wireMatch[1]}' does not exist. V5 has 3-wire ports A to H.`);
          } else if (!bumpers.some((p) => bumperWirePort(p) === used)) {
            const set = bumperWirePort(bumpers[0]);
            add(
              call.line,
              'error',
              `Bumper Switch is set to 3-wire port ${set.toUpperCase()} in the Builder, but this line uses port ${used.toUpperCase()}. Change one to match.`,
            );
          }
        }
      }
      if (call.varName) {
        decls.set(call.varName, { canonical, line: call.line, port: null });
        noteCreation(call.varName, call.line);
      }
      continue;
    }
    if (canonical === 'Bumper') {
      if (/three_wire_port/.test(call.args)) {
        add(call.line, 'error', "Bumper(...) uses 'brain.three_wire_port', which V5 only has. On VEX IQ use 'Bumper(Ports.PORTn)'.");
        if (call.varName) {
          decls.set(call.varName, { canonical, line: call.line, port: null });
          noteCreation(call.varName, call.line);
        }
        continue;
      }
      if (!robot.parts.some((p) => p.partId === 'iq-bumper')) {
        add(call.line, 'error', 'This robot has no IQ Bumper Switch. Add one in the Builder or remove this line.');
        if (call.varName) {
          decls.set(call.varName, { canonical, line: call.line, port: null });
          noteCreation(call.varName, call.line);
        }
        continue;
      }
      // IQ Bumper Switch is a smart-port device: check it through the normal port checks below.
    }

    let skipPort = false;
    if (canonical === 'Gyro' && isV5) {
      add(call.line, 'error', "V5 robots use 'Inertial(Ports.PORTn)' for the gyro, not 'Gyro(...)'.");
      skipPort = true;
    }
    if (canonical === 'Motor' && !isV5 && /GearSetting/.test(call.args)) {
      add(call.line, 'error', "IQ motors use a ratio number, for example 'Motor(Ports.PORT1, 1.0, False)', not 'GearSetting'.");
    }

    const portMatch = call.args.match(/Ports\.PORT(\d+)/);
    let port: number | null = null;
    if (!portMatch) {
      // Only the IQ (2nd gen) Brain has a built-in Inertial() with no port.
      if (!(canonical === 'Inertial' && !isV5)) {
        add(call.line, 'error', `Add a Brain port to this ${canonical}, for example 'Ports.PORT1'.`);
      }
    } else {
      const n = parseInt(portMatch[1], 10);
      port = n;
      if (skipPort) {
        // The platform error above already explains this line.
      } else if (n < 1 || n > maxPorts) {
        add(call.line, 'error', `Port ${n} does not exist. ${platformLabel} has ports 1 to ${maxPorts}.`);
      } else {
        const firstLine = portFirst.get(n);
        if (firstLine !== undefined) {
          add(call.line, 'error', `Port ${n} is already used on line ${firstLine}.`);
        } else {
          portFirst.set(n, call.line);
          const info = portMap.get(n);
          if (!info) {
            add(call.line, 'error', `No part is set to Port ${n} on this robot. Change this line or set a part to Port ${n} in the Builder.`);
          } else if (info.expected && info.expected !== canonical) {
            add(
              call.line,
              'error',
              `Port ${n} has ${info.part.name}. '${canonical}(...)' does not match that part; use '${info.expected}(Ports.PORT${n})' instead.`,
            );
          }
        }
      }
    }

    if (call.varName) {
      decls.set(call.varName, { canonical, line: call.line, port });
      noteCreation(call.varName, call.line);
    }
    if (canonical === 'Motor' && port && portMap.has(port)) {
      const info = portMap.get(port) as PortInfo;
      if (roleById.get(info.placed.id) === 'unused') {
        // An inline Motor(...).spin(...) is always a use. A named motor is a use when the name appears again.
        const uses = call.varName ? (cleanText.match(new RegExp(`\\b${call.varName}\\b`, 'g')) || []).length : 2;
        if (uses > 1) {
          add(
            call.line,
            'warn',
            `The motor on Port ${port} is set to Unused in the Builder, but this code uses it. Change its role or remove this motor code.`,
          );
        }
      }
    }
  }

  // Motor groups hold several motors and stand in for one side of a drivetrain.
  for (const call of scanCalls(cleanText, 'MotorGroup', starts)) {
    if (!call.closed || !call.varName) continue;
    const ports: number[] = [];
    for (const member of splitArgs(call.args)) {
      if (!isIdentifier(member)) continue;
      const memberDecl = decls.get(member);
      if (!memberDecl) continue;
      if (memberDecl.canonical === 'Motor' && memberDecl.port) ports.push(memberDecl.port);
      else if (memberDecl.canonical === 'MotorGroup' && memberDecl.ports) ports.push(...memberDecl.ports);
    }
    decls.set(call.varName, { canonical: 'MotorGroup', line: call.line, port: ports[0] ?? null, ports });
    noteCreation(call.varName, call.line);
  }

  // Competition template and IQ limits.
  for (const call of scanCalls(cleanText, 'Competition', starts)) {
    if (!isV5) add(call.line, 'error', "This robot uses VEX IQ. VEX IQ has no 'Competition' class; write a normal IQ program.");
  }
  for (const call of scanCalls(cleanText, 'Controller', starts)) {
    if (!isV5 && call.closed && call.args.trim() !== '') {
      add(call.line, 'error', "IQ controllers use 'Controller()' with no argument.");
    }
  }

  // Controller declarations, axes, and buttons.
  const controllerDeclared = /^\s*controller\s*=\s*Controller\s*\(/m.test(cleanText);
  if (!controllerDeclared) {
    const useIndex = cleanText.search(/\bcontroller\./);
    if (useIndex >= 0) {
      add(lineAt(starts, useIndex), 'error', `Create the controller first: 'controller = Controller(${isV5 ? 'PRIMARY' : ''})'.`);
    }
  }
  const axisRe = /\bcontroller\.axis([A-Za-z0-9]+)\b/g;
  let am: RegExpExecArray | null;
  while ((am = axisRe.exec(cleanText)) !== null) {
    const name = am[1];
    if (isV5 && !V5_AXES.has(name)) add(lineAt(starts, am.index), 'error', "V5 controller axes are 'axis1' to 'axis4'.");
    else if (!isV5 && !IQ_AXES.has(name)) add(lineAt(starts, am.index), 'error', "IQ controller axes are 'axisA', 'axisB', 'axisC', and 'axisD'.");
  }
  const buttonRe = /\bcontroller\.button([A-Za-z0-9]+)\b/g;
  let bm: RegExpExecArray | null;
  while ((bm = buttonRe.exec(cleanText)) !== null) {
    const name = bm[1];
    if (isV5 && !V5_BUTTONS.has(name)) {
      add(
        lineAt(starts, bm.index),
        'error',
        `V5 controllers have no 'button${name}'. Use buttonA, buttonB, buttonX, buttonY, buttonUp, buttonDown, buttonLeft, buttonRight, or buttonL1, buttonL2, buttonR1, buttonR2.`,
      );
    } else if (!isV5 && !IQ_BUTTONS.has(name)) {
      add(
        lineAt(starts, bm.index),
        'error',
        `IQ controllers have no 'button${name}'. Use buttonEUp, buttonEDown, buttonFUp, buttonFDown, buttonLUp, buttonLDown, buttonRUp, buttonRDown, buttonL3, or buttonR3.`,
      );
    }
  }

  // DriveTrain and SmartDrive motor roles and gyro.
  const constructorUses: { name: string; line: number }[] = [];
  for (const call of scanCalls(cleanText, 'DriveTrain|SmartDrive', starts)) {
    if (!call.closed) continue;
    const kind = call.ctor;
    const args = splitArgs(call.args);
    const first = args[0] ?? '';
    const second = args[1] ?? '';
    if (call.varName) noteCreation(call.varName, call.line);
    const argsToCheck = kind === 'SmartDrive' ? args.slice(0, 3) : args.slice(0, 2);
    for (const arg of argsToCheck) {
      if (isIdentifier(arg)) constructorUses.push({ name: arg, line: call.line });
    }
    const d1 = isIdentifier(first) ? decls.get(first) : undefined;
    const d2 = isIdentifier(second) ? decls.get(second) : undefined;
    if (!isMotorSide(d1) || !isMotorSide(d2)) {
      add(
        call.line,
        'error',
        `The first two arguments of '${kind}' must be motor variables, for example '${kind}(left_motor, right_motor, ...)'.`,
      );
    } else {
      const left = assignments.find((a) => a.role === 'left');
      const right = assignments.find((a) => a.role === 'right');
      if (!left || !right) {
        add(call.line, 'warn', `'${kind}' needs a left drive motor and a right drive motor on the robot. Set motor roles in the Builder.`);
      } else {
        const lp = portNumber(left.placed.port);
        const rp = portNumber(right.placed.port);
        const sidePorts = (role: MotorRole): number[] =>
          assignments
            .filter((a) => a.role === role)
            .map((a) => portNumber(a.placed.port))
            .filter(Boolean)
            .sort((a, b) => a - b);
        const samePorts = (a: number[], b: number[]) => a.length === b.length && a.every((p, i) => p === b[i]);
        if (lp && rp && (!samePorts(declPorts(d1), sidePorts('left')) || !samePorts(declPorts(d2), sidePorts('right')))) {
          add(
            call.line,
            'warn',
            `'${kind}' should use the left drive motor (Port ${lp}) and the right drive motor (Port ${rp}) from the robot.`,
          );
        }
      }
    }
    if (kind === 'SmartDrive') {
      const third = args[2] ?? '';
      const d3 = isIdentifier(third) ? decls.get(third) : undefined;
      const robotHasGyro = robot.parts.some((p) => p.partId === 'v5-inertial' || p.partId === 'iq-gyro');
      if (!robotHasGyro) {
        add(call.line, 'warn', "This robot has no gyro sensor. Use 'DriveTrain' instead of 'SmartDrive'.");
      } else if (!d3 || (d3.canonical !== 'Inertial' && d3.canonical !== 'Gyro')) {
        add(
          call.line,
          'warn',
          "SmartDrive needs the gyro variable as its third argument, for example 'SmartDrive(left_motor, right_motor, gyro, ...)'.",
        );
      }
    }
  }

  // Device objects must be created before they are used.
  const assigned = new Set<string>();
  const assignRe = /^\s*([A-Za-z_]\w*)\s*=/gm;
  let asg: RegExpExecArray | null;
  while ((asg = assignRe.exec(cleanText)) !== null) assigned.add(asg[1]);
  const params = new Set<string>();
  const paramRe = /\bdef\s+[A-Za-z_]\w*\s*\(([^)]*)\)/g;
  let pm: RegExpExecArray | null;
  while ((pm = paramRe.exec(cleanText)) !== null) {
    for (const raw of pm[1].split(',')) {
      const name = raw.trim().replace(/^\*+/, '').split(/[:=]/)[0].trim();
      if (isIdentifier(name)) {
        assigned.add(name);
        params.add(name);
      }
    }
  }

  // Report each device that is used before its creation line once, at its first early use.
  const lineScopes = functionScopesOf(cleanLines);
  const earlyUse = new Map<string, { line: number; creationLine: number }>();
  const noteEarlyUse = (name: string, line: number) => {
    const creationLine = createdAt.get(name);
    if (creationLine === undefined || line >= creationLine || params.has(name)) return;
    // A function body runs later, so a top-level device line after the def is not too late.
    const useScope = lineScopes[line - 1] ?? null;
    const creationScope = lineScopes[creationLine - 1] ?? null;
    if (useScope !== null && useScope !== creationScope) return;
    const prev = earlyUse.get(name);
    if (!prev || line < prev.line) earlyUse.set(name, { line, creationLine });
  };
  for (const use of constructorUses) noteEarlyUse(use.name, use.line);

  const reportedUse = new Set<string>();
  const useRe = /\b([A-Za-z_]\w*)\.([A-Za-z_]\w*)\s*\(/g;
  let um: RegExpExecArray | null;
  while ((um = useRe.exec(cleanText)) !== null) {
    const recv = um[1];
    const method = um[2];
    if (recv === 'brain' || recv === 'controller' || recv === 'self') continue;
    if (um.index > 0 && cleanText[um.index - 1] === '.') continue;
    const useLine = lineAt(starts, um.index);
    if (createdAt.has(recv)) {
      noteEarlyUse(recv, useLine);
      continue;
    }
    if (!VEX_METHODS.has(method) || assigned.has(recv) || decls.has(recv) || reportedUse.has(recv)) continue;
    reportedUse.add(recv);
    if (recv === 'drivetrain') {
      add(
        useLine,
        'error',
        'The drivetrain is used here, but no line creates it. Add a DriveTrain(...) or SmartDrive(...) line first.',
      );
    } else {
      add(useLine, 'error', `'${recv}' is used here, but no line creates it. Add the device line first.`);
    }
  }
  for (const [name, use] of earlyUse) {
    const isDrive = name === 'drivetrain';
    const subject = isDrive ? 'The drivetrain' : `'${name}'`;
    const action = isDrive
      ? 'Move the DriveTrain(...) or SmartDrive(...) line above this use.'
      : 'Move the device line above this use.';
    add(
      use.line,
      'warn',
      `${subject} is used before its creation line. It is created on line ${use.creationLine}. ${action}`,
    );
  }

  const seen = new Set<string>();
  const unique = warnings.filter((w) => {
    const key = `${w.line}|${w.level}|${w.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  unique.sort((a, b) => a.line - b.line || (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
  return { applicable: true, warnings: unique };
}
