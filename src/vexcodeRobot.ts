import { HARDWARE_LIMITS, MOTOR_CARTRIDGES, cleanHardware } from './hardware';
import { V5_PORT_COUNT, firstFree, getPart, threeWirePortLetter } from './parts';
import { newId } from './storage';
import type { MotorCartridge, MotorRole, PlacedPart, RobotHardware, ThreeWirePort } from './types';

/**
 * Rebuild a VEX Lab robot from the device lines in a VEXcode V5 Python project.
 *
 * VEXcode writes the configured devices as simple top-level lines, for example:
 *   left_motor = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)
 *   left_group = MotorGroup(left_motor, left_motor_2)
 *   gyro = Inertial(Ports.PORT3)
 *   bumper = Bumper(brain.three_wire_port.a)
 *   drivetrain = SmartDrive(left_group, right_group, gyro, 319.19, 320, 40, MM, 1)
 *
 * The plan gives the Builder parts and ports, motor roles from the drivetrain,
 * and the drive hardware (wheel size, track width, gear ratio, cartridge, reversal).
 */

const SMART_SENSOR_PARTS: Record<string, string> = {
  Inertial: 'v5-inertial',
  Distance: 'v5-distance',
  Optical: 'v5-optical',
  Rotation: 'v5-rotation',
  Gps: 'v5-gps',
  GPS: 'v5-gps',
  Vision: 'v5-vision',
};

const WIRE_SENSOR_PARTS: Record<string, string> = {
  Bumper: 'bumper',
  Potentiometer: 'v5-potentiometer',
  PotentiometerV2: 'v5-potentiometer',
  Line: 'v5-line-tracker',
  Limit: 'v5-limit-switch',
};

const UNSUPPORTED_DEVICES: Record<string, string> = {
  AiVision: 'AI Vision',
};

const GEAR_CARTRIDGES: Record<string, MotorCartridge> = {
  RATIO_18_1: 'green',
  RATIO_6_1: 'blue',
  RATIO_36_1: 'red',
};

const DEVICE_RE =
  /(^|\n)([A-Za-z_]\w*)[ \t]*=[ \t]*(MotorGroup|PotentiometerV2|Potentiometer|SmartDrive|DriveTrain|Inertial|Distance|Optical|Rotation|Vision|AiVision|Bumper|Controller|Motor|Gps|GPS|Limit|Line)[ \t]*\(/g;

export type VexcodeDriveKind = 'SmartDrive' | 'DriveTrain';

export interface VexcodeRobotPlan {
  /** True when at least one motor, sensor, or controller line was found. */
  usable: boolean;
  /** Short count text for the toast: "2 motors, 1 sensor, and a SmartDrive drivetrain". */
  summary: string;
  /** Text for the Programs import panel before saving. */
  preview: string;
  /** Things that were skipped or adjusted while reading the code. */
  notes: string[];
  /** Ready Builder parts, laid out on the grid with no overlaps. Empty when not usable. */
  parts: PlacedPart[];
  /** Drive hardware from the drivetrain line, or undefined when none was found. */
  hardware?: Partial<RobotHardware>;
  motors: number;
  sensors: number;
  drivetrain: VexcodeDriveKind | null;
}

interface MotorDecl {
  varName: string;
  port: number;
  gear?: MotorCartridge;
  reversed?: boolean;
  line: number;
}

interface SensorDecl {
  varName: string;
  partId: string;
  label: string;
  port?: number;
  wire?: ThreeWirePort;
  line: number;
}

interface DriveDecl {
  ctor: VexcodeDriveKind;
  args: string[];
  line: number;
}

interface BuildSpec {
  partId: string;
  label: string;
  port?: string;
  role?: MotorRole;
  threeWirePort?: ThreeWirePort;
}

/** Remove comments and blank out strings while keeping line breaks, so line numbers stay true. */
function stripPython(source: string): string {
  let out = '';
  let quote: string | null = null;
  let triple: string | null = null;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (triple) {
      if (source.startsWith(triple, i)) {
        out += '   ';
        i += 2;
        triple = null;
      } else {
        out += ch === '\n' ? '\n' : ' ';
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
      out += ch === '\n' ? '\n' : ' ';
      continue;
    }
    if (ch === '#') {
      while (i < source.length && source[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      if (i < source.length) out += '\n';
      continue;
    }
    if ((ch === '"' || ch === "'") && source.startsWith(ch.repeat(3), i)) {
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
}

/** Read the arguments of one call that starts at the opening parenthesis. */
function readCallArgs(text: string, open: number): { args: string[]; end: number } | null {
  let depth = 0;
  let cur = '';
  const args: string[] = [];
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
      if (depth > 1) cur += ch;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1;
      if (depth <= 0) {
        if (cur.trim()) args.push(cur.trim());
        return { args, end: i };
      }
      cur += ch;
      continue;
    }
    if (ch === ',' && depth === 1) {
      args.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  return null;
}

function isIdentifier(value: string): boolean {
  return /^[A-Za-z_]\w*$/.test(value.trim());
}

function parsePort(text: string): number | null {
  const m = String(text ?? '').match(/Ports\s*\.\s*PORT\s*(\d+)/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return Number.isInteger(n) && n >= 1 && n <= V5_PORT_COUNT ? n : null;
}

function parseWirePort(text: string): ThreeWirePort | null {
  const m = String(text ?? '').match(/three_wire_port\s*\.\s*([A-Za-z0-9_]+)/i);
  return m ? threeWirePortLetter(m[1]) : null;
}

function numberToken(token: string): number | null {
  const text = String(token ?? '').trim();
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Readable Builder label from a variable name: "left_motor_a" gives "Left motor a". */
function labelFromVar(varName: string, fallback: string): string {
  const words = String(varName ?? '')
    .replace(/[_\s]+/g, ' ')
    .trim();
  if (!words) return fallback;
  return (words[0].toUpperCase() + words.slice(1)).slice(0, 40);
}

function joinAnd(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

/** Turn VEXcode V5 Python code into a Builder robot plan. Never throws. */
export function planVexcodeRobot(code: string): VexcodeRobotPlan {
  const empty = (notes: string[] = []): VexcodeRobotPlan => ({
    usable: false,
    summary: '',
    preview: '',
    notes,
    parts: [],
    hardware: undefined,
    motors: 0,
    sensors: 0,
    drivetrain: null,
  });
  if (typeof code !== 'string' || !code.trim()) return empty();

  const clean = stripPython(code);
  const notes: string[] = [];
  const motors: MotorDecl[] = [];
  const motorByName = new Map<string, MotorDecl>();
  const groups = new Map<string, string[]>();
  const sensors: SensorDecl[] = [];
  let controller: { varName: string; line: number } | null = null;
  const drives: DriveDecl[] = [];
  const smartPortUse = new Map<number, string>();
  const wirePortUse = new Map<ThreeWirePort, string>();

  const claimPort = (port: number, what: string): boolean => {
    const used = smartPortUse.get(port);
    if (used) {
      notes.push(`Port ${port} is used by ${used} and ${what}. Kept ${used}.`);
      return false;
    }
    smartPortUse.set(port, what);
    return true;
  };
  const claimWire = (wire: ThreeWirePort, what: string): boolean => {
    const used = wirePortUse.get(wire);
    if (used) {
      notes.push(`3-wire port ${wire.toUpperCase()} is used by ${used} and ${what}. Kept ${used}.`);
      return false;
    }
    wirePortUse.set(wire, what);
    return true;
  };

  DEVICE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = DEVICE_RE.exec(clean)) !== null) {
    const varName = m[2];
    const ctor = m[3];
    const open = m.index + m[0].length - 1;
    const call = readCallArgs(clean, open);
    if (!call) continue;
    DEVICE_RE.lastIndex = call.end + 1;
    const line = clean.slice(0, m.index + m[1].length).split('\n').length;
    const args = call.args;

    if (ctor === 'MotorGroup') {
      groups.set(varName, args.filter((arg) => isIdentifier(arg)));
      continue;
    }
    if (ctor === 'SmartDrive' || ctor === 'DriveTrain') {
      drives.push({ ctor, args, line });
      continue;
    }
    if (ctor === 'Controller') {
      if (!controller) controller = { varName, line };
      continue;
    }
    if (ctor === 'Motor') {
      const port = parsePort(args.find((arg) => /Ports\s*\.\s*PORT/i.test(arg)) ?? args[0] ?? '');
      if (!port) {
        notes.push(`Motor '${varName}' on line ${line} has no valid Ports.PORTn, so it was not added.`);
        continue;
      }
      const gearKey = args.join(' ').match(/GearSetting\s*\.\s*(RATIO_18_1|RATIO_6_1|RATIO_36_1)/)?.[1];
      const gear = gearKey ? GEAR_CARTRIDGES[gearKey] : undefined;
      const reverseArg = args.slice(1).find((arg) => /^(true|false)$/i.test(arg.trim()));
      const decl: MotorDecl = {
        varName,
        port,
        line,
        ...(gear ? { gear } : {}),
        ...(reverseArg !== undefined ? { reversed: reverseArg.trim().toLowerCase() === 'true' } : {}),
      };
      if (!claimPort(port, labelFromVar(varName, 'Motor'))) continue;
      motors.push(decl);
      motorByName.set(varName, decl);
      continue;
    }
    const unsupported = UNSUPPORTED_DEVICES[ctor];
    if (unsupported) {
      notes.push(`${unsupported} ('${varName}') is not a VEX Lab part, so it was not added to the robot.`);
      continue;
    }
    const smartPart = SMART_SENSOR_PARTS[ctor];
    if (smartPart) {
      const port = parsePort(args.find((arg) => /Ports\s*\.\s*PORT/i.test(arg)) ?? '');
      if (!port) {
        notes.push(`${ctor} '${varName}' on line ${line} has no valid Ports.PORTn, so it was not added.`);
        continue;
      }
      const label = labelFromVar(varName, ctor);
      if (!claimPort(port, label)) continue;
      sensors.push({ varName, partId: smartPart, label, port, line });
      continue;
    }
    const wirePart = WIRE_SENSOR_PARTS[ctor];
    if (wirePart) {
      const wire = parseWirePort(args.find((arg) => /three_wire_port/i.test(arg)) ?? '');
      if (!wire) {
        notes.push(`${ctor} '${varName}' on line ${line} is not on a V5 Brain 3-wire port (A to H), so it was not added.`);
        continue;
      }
      const label = labelFromVar(varName, ctor);
      if (!claimWire(wire, label)) continue;
      sensors.push({ varName, partId: wirePart, label, wire, line });
    }
  }

  if (motors.length === 0 && sensors.length === 0 && !controller) return empty(notes);

  const resolveMotors = (token: string, seen = new Set<string>()): MotorDecl[] => {
    const name = String(token ?? '').trim();
    const direct = motorByName.get(name);
    if (direct) return [direct];
    const members = groups.get(name);
    if (!members || seen.has(name)) return [];
    seen.add(name);
    const out: MotorDecl[] = [];
    for (const member of members) {
      for (const found of resolveMotors(member, seen)) {
        if (!out.includes(found)) out.push(found);
      }
    }
    return out;
  };

  let drivetrain: VexcodeDriveKind | null = null;
  const roleByVar = new Map<string, MotorRole>();
  const hardware: Partial<RobotHardware> = {};
  const drive = drives[0];
  if (drives.length > 1) notes.push(`Only the first drivetrain ('${drives[1].ctor}' on line ${drives[1].line}) was used.`);
  if (drive) {
    drivetrain = drive.ctor;
    const left = resolveMotors(drive.args[0] ?? '');
    const right = resolveMotors(drive.args[1] ?? '');
    if (left.length === 0) notes.push(`Could not match the left side of ${drive.ctor} to a Motor(...) line.`);
    if (right.length === 0) notes.push(`Could not match the right side of ${drive.ctor} to a Motor(...) line.`);
    for (const motor of left) roleByVar.set(motor.varName, 'left');
    for (const motor of right) {
      if (roleByVar.get(motor.varName) === 'left') {
        notes.push(`Motor '${motor.varName}' is on both sides of the drivetrain; it is set to left drive.`);
      } else {
        roleByVar.set(motor.varName, 'right');
      }
    }

    // Motor args come first: two for DriveTrain, three for SmartDrive (the gyro is third).
    const rest = drive.args.slice(drive.ctor === 'SmartDrive' ? 3 : 2).map((arg) => arg.trim());
    const nums = rest.map(numberToken).filter((n): n is number => n !== null);
    const unit = rest.find((arg) => /^(MM|IN|CM|INCHES?)$/i.test(arg))?.toUpperCase() ?? 'MM';
    const factor = unit.startsWith('IN') ? 25.4 : unit === 'CM' ? 10 : 1;
    const wheelSize = nums.length > 0 ? round2(nums[0] * factor) : null;
    const trackWidth = nums.length > 1 ? round2(nums[1] * factor) : null;
    const gearRatio = nums.length > 3 ? round2(nums[3]) : null;

    if (wheelSize !== null) {
      if (wheelSize >= HARDWARE_LIMITS.wheelSize.min && wheelSize <= HARDWARE_LIMITS.wheelSize.max) {
        hardware.wheelSize = wheelSize;
      } else {
        notes.push(
          `${drive.ctor} wheel size ${wheelSize} mm is outside ${HARDWARE_LIMITS.wheelSize.min} to ${HARDWARE_LIMITS.wheelSize.max} mm, so it was not used.`,
        );
      }
    }
    if (trackWidth !== null) {
      if (trackWidth >= HARDWARE_LIMITS.trackWidth.min && trackWidth <= HARDWARE_LIMITS.trackWidth.max) {
        hardware.trackWidth = trackWidth;
      } else {
        notes.push(
          `${drive.ctor} track width ${trackWidth} mm is outside ${HARDWARE_LIMITS.trackWidth.min} to ${HARDWARE_LIMITS.trackWidth.max} mm, so it was not used.`,
        );
      }
    }
    if (gearRatio !== null) {
      if (gearRatio >= HARDWARE_LIMITS.gearRatio.min && gearRatio <= HARDWARE_LIMITS.gearRatio.max) {
        hardware.gearRatio = gearRatio;
      } else {
        notes.push(
          `${drive.ctor} gear ratio ${gearRatio} is outside ${HARDWARE_LIMITS.gearRatio.min} to ${HARDWARE_LIMITS.gearRatio.max}, so it was not used.`,
        );
      }
    }
  }

  // Match the Builder order (lowest port first) so the hardware flags fit the robot check and code generator.
  const motorsByPort = [...motors].sort((a, b) => a.port - b.port);
  const leftMotor = motorsByPort.find((motor) => roleByVar.get(motor.varName) === 'left');
  const rightMotor = motorsByPort.find((motor) => roleByVar.get(motor.varName) === 'right');
  if (leftMotor) hardware.reverseLeft = leftMotor.reversed ?? false;
  if (rightMotor) hardware.reverseRight = rightMotor.reversed ?? false;
  const cartridge = (leftMotor?.gear ? leftMotor : motorsByPort.find((motor) => motor.gear))?.gear;
  if (cartridge) {
    hardware.cartridge = cartridge;
    if (motors.some((motor) => motor.gear && motor.gear !== cartridge)) {
      notes.push(`Motors use more than one gear cartridge. The robot hardware uses the ${MOTOR_CARTRIDGES[cartridge].short} setting.`);
    }
  }
  const cleanHw = cleanHardware(hardware);

  // Build the parts in a fixed order: robot base, controller, drive wheels, motors, then sensors.
  const specs: BuildSpec[] = [
    { partId: 'v5-brain', label: 'Brain' },
    { partId: 'v5-battery', label: 'Battery' },
  ];
  if (controller) specs.push({ partId: 'v5-controller', label: labelFromVar(controller.varName, 'Controller') });
  if (drivetrain) {
    specs.push({ partId: 'wheel', label: 'Wheel' }, { partId: 'wheel', label: 'Wheel' });
  }
  for (const motor of [...motors].sort((a, b) => a.port - b.port)) {
    const role = roleByVar.get(motor.varName);
    specs.push({
      partId: 'v5-motor',
      label: labelFromVar(motor.varName, 'Motor'),
      port: String(motor.port),
      ...(role ? { role } : {}),
    });
  }
  const orderedSensors = [...sensors].sort((a, b) => (a.port ?? 99) - (b.port ?? 99) || a.line - b.line);
  for (const sensor of orderedSensors) {
    specs.push({
      partId: sensor.partId,
      label: sensor.label,
      ...(sensor.port ? { port: String(sensor.port) } : {}),
      ...(sensor.wire ? { threeWirePort: sensor.wire } : {}),
    });
  }

  const parts: PlacedPart[] = [];
  const skipped: string[] = [];
  for (const spec of specs) {
    if (!getPart(spec.partId)) continue;
    const spot = firstFree(parts, spec.partId, 0);
    if (!spot) {
      skipped.push(spec.label);
      continue;
    }
    parts.push({
      id: newId(),
      partId: spec.partId,
      x: spot.x,
      y: spot.y,
      rotation: 0,
      label: spec.label,
      port: spec.port ?? '',
      ...(spec.role ? { role: spec.role } : {}),
      ...(spec.threeWirePort ? { threeWirePort: spec.threeWirePort } : {}),
    });
  }
  if (skipped.length > 0) notes.push(`The grid was full, so these parts were not placed: ${skipped.join(', ')}.`);

  const countLabel = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  const counts: string[] = [];
  if (motors.length > 0) counts.push(countLabel(motors.length, 'motor'));
  if (sensors.length > 0) counts.push(countLabel(sensors.length, 'sensor'));
  if (controller) counts.push(countLabel(1, 'controller'));
  if (drivetrain) counts.push(`a ${drivetrain} drivetrain`);
  const summary = joinAnd(counts);

  const portList: string[] = [];
  const smartPorts = [
    ...new Set([...motors.map((motor) => motor.port), ...sensors.filter((sensor) => sensor.port).map((sensor) => sensor.port as number)]),
  ].sort((a, b) => a - b);
  if (smartPorts.length > 0) portList.push(`Ports ${smartPorts.join(', ')}`);
  const wirePorts = [...new Set(sensors.filter((sensor) => sensor.wire).map((sensor) => sensor.wire as ThreeWirePort))].sort();
  if (wirePorts.length > 0) {
    portList.push(`3-wire port${wirePorts.length === 1 ? '' : 's'} ${wirePorts.map((port) => port.toUpperCase()).join(', ')}`);
  }
  const preview = [
    `Save to rebuild the Builder robot: ${summary}.`,
    portList.length > 0 ? `Parts use ${joinAnd(portList)}.` : '',
    ...notes,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    usable: true,
    summary,
    preview,
    notes,
    parts,
    hardware: cleanHw,
    motors: motors.length,
    sensors: sensors.length,
    drivetrain,
  };
}
