import { bumperWirePort, getPart, partPlatform } from './parts';
import {
  driveGeometryArgs,
  hardwareSummary,
  motorGearArg,
  resolveHardware,
  reversedComment,
} from './hardware';
import { motorRoleLabel, portNumber, resolveMotorRoles } from './robotCheck';
import type { MotorRole, Platform, PlacedPart, Robot } from './types';

export type { Platform } from './types';

export function robotPlatform(robot: Robot): Platform {
  // Shared parts (wheels, beams, gears) fit both kits. Only kit-specific parts pick the platform.
  const kinds = robot.parts.map((p) => {
    const part = getPart(p.partId);
    return part ? partPlatform(part) : null;
  });
  if (kinds.includes('v5')) return 'v5';
  if (kinds.includes('iq')) return 'iq';
  return 'v5';
}

export function platformName(p: Platform): string {
  return p === 'v5' ? 'VEXcode V5 Python' : 'VEXcode IQ (2nd gen) Python';
}

/** Plain-text robot description for AI prompts and the context panel. */
export function robotContext(robot: Robot): string {
  const platform = robotPlatform(robot);
  const hardware = resolveHardware(robot.hardware, platform);
  const assignments = new Map(resolveMotorRoles(robot).map((a) => [a.placed.id, a]));
  const lines: string[] = [];
  lines.push(`Robot name: ${robot.name || 'Untitled Robot'}`);
  lines.push(`Target platform: ${platformName(platform)}`);
  lines.push(`Hardware: ${hardwareSummary(hardware, platform)}`);
  if (robot.parts.length === 0) {
    lines.push('Parts on grid: none yet.');
    return lines.join('\n');
  }
  lines.push('Parts on grid:');
  for (const p of robot.parts) {
    const part = getPart(p.partId);
    if (!part) continue;
    let port = '';
    if (part.port) port = p.port ? `port ${p.port}` : 'port not set';
    if (part.id === 'bumper') port = platform === 'v5' ? `V5 3-wire port ${bumperWirePort(p).toUpperCase()}` : '3-wire port (not supported by the generator)';
    let role = '';
    if (part.category === 'motor') {
      const a = assignments.get(p.id);
      if (a) role = `, role ${motorRoleLabel(a.role).toLowerCase()}${a.auto ? ' (auto)' : ''}`;
    }
    const place = `col ${p.x + 1}, row ${p.y + 1}`;
    lines.push(`- ${part.name} "${p.label}" (${part.category}, ${part.kit}) at ${place}${port ? `, ${port}` : ''}${role}`);
  }
  return lines.join('\n');
}

/* ------------------------------------------------------------------ */
/* Built-in code generator (works with no AI key)                      */
/* ------------------------------------------------------------------ */

export interface LocalCodeResult {
  code: string;
  explanation: string;
  platform: Platform;
  platformName: string;
}

export interface LocalCodeOptions {
  /** Write a VEX V5 competition program with autonomous() and driver_control(). */
  match?: boolean;
}

interface Entry {
  placed: PlacedPart;
  part: NonNullable<ReturnType<typeof getPart>>;
}

interface Step {
  code: string;
  desc: string;
}

const RESERVED = new Set([
  'brain', 'gyro', 'distance_sensor', 'optical_sensor', 'bumper', 'drivetrain', 'controller', 'competition',
  'autonomous', 'driver_control', 'from', 'import', 'while', 'wait', 'color', 'true', 'false', 'none', 'primary',
]);

function snake(label: string, fallback: string, used: Set<string>): string {
  let s = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!s || /^[0-9]/.test(s) || RESERVED.has(s)) s = fallback;
  s = s.slice(0, 28);
  let name = s;
  let i = 2;
  while (used.has(name)) {
    name = `${s}_${i}`;
    i += 1;
  }
  used.add(name);
  return name;
}

function clampSpeed(n: number): number {
  if (!Number.isFinite(n)) return 50;
  return Math.max(10, Math.min(100, Math.round(n)));
}

interface DistanceSpec {
  value: number;
  unit: 'INCHES' | 'MM';
}

function parseDistance(clause: string, platform: Platform): DistanceSpec | null {
  const m = clause.match(/(\d+(?:\.\d+)?)\s*(inches|inch|in\b|"|tiles?|feet|foot|ft\b|mm\b|cm\b)/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const unitWord = m[2].toLowerCase();
  const round = (v: number) => Math.round(v * 10) / 10;
  if (unitWord.startsWith('tile')) return { value: round(n * (platform === 'v5' ? 24 : 12)), unit: 'INCHES' };
  if (unitWord.startsWith('feet') || unitWord.startsWith('foot') || unitWord.startsWith('ft')) {
    return { value: round(n * 12), unit: 'INCHES' };
  }
  if (unitWord.startsWith('mm')) return { value: round(n), unit: 'MM' };
  if (unitWord.startsWith('cm')) return { value: round(n * 10), unit: 'MM' };
  return { value: round(n), unit: 'INCHES' };
}

function parseDegrees(clause: string): number | null {
  const m = clause.match(/(\d+(?:\.\d+)?)\s*(?:degrees?|deg\b|°)/i);
  if (m) return parseFloat(m[1]);
  if (/quarter\s*turn/i.test(clause)) return 90;
  if (/half\s*turn|turn\s*around|about\s*face/i.test(clause)) return 180;
  if (/full\s*turn/i.test(clause)) return 360;
  return null;
}

function oneLine(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').trim();
}

export function localGenerateCode(robot: Robot, request: string, options?: LocalCodeOptions): LocalCodeResult {
  const platform = robotPlatform(robot);
  const v5 = platform === 'v5';
  const hardware = resolveHardware(robot.hardware, platform);
  const driveValues = driveGeometryArgs(hardware, platform);
  const entries: Entry[] = robot.parts
    .map((placed) => ({ placed, part: getPart(placed.partId) }))
    .filter((x): x is Entry => Boolean(x.part));

  const notes: string[] = [];
  const req = oneLine(request || '');
  const reqLower = req.toLowerCase();

  const sortByPort = (a: Entry, b: Entry) => (portNumber(a.placed.port) || 99) - (portNumber(b.placed.port) || 99);
  const motors = entries.filter((x) => x.part.category === 'motor').sort(sortByPort);
  const gyro = entries.find((x) => x.part.id === (v5 ? 'v5-inertial' : 'iq-gyro')) || entries.find((x) => x.part.id === 'v5-inertial' || x.part.id === 'iq-gyro');
  const distance = entries.find((x) => x.part.id === 'v5-distance' || x.part.id === 'iq-distance');
  const optical = entries.find((x) => x.part.id === 'v5-optical' || x.part.id === 'iq-optical');
  const v5Bumper = entries.find((x) => x.part.id === 'bumper');
  const iqBumper = entries.find((x) => x.part.id === 'iq-bumper');
  // V5 uses the 3-wire Bumper Switch; IQ uses the smart-port IQ Bumper Switch.
  const bumper = v5 ? v5Bumper : iqBumper;
  const kits = new Set(entries.map((x) => x.part.kit));

  // Check ports and mixed kits.
  const portUse = new Map<number, string[]>();
  for (const e of entries) {
    if (!e.part.port) continue;
    const n = portNumber(e.placed.port);
    if (!n) {
      notes.push(`"${e.placed.label}" has no port set. The code uses Port 1. Set its port in the builder.`);
      continue;
    }
    const list = portUse.get(n) || [];
    list.push(e.placed.label);
    portUse.set(n, list);
  }
  for (const [n, names] of portUse) {
    if (names.length > 1) notes.push(`Port ${n} is used by more than one part (${names.join(', ')}). Check the ports in the builder.`);
  }
  if (kits.has('V5') && [...kits].some((k) => k.includes('IQ'))) {
    notes.push(`The robot mixes V5 and IQ parts. The code targets ${platformName(platform)}.`);
  }
  if (!v5 && v5Bumper && !iqBumper) notes.push('VEX IQ code from the generator does not support the Bumper Switch (V5 3-wire part). Add the IQ Bumper Switch for IQ bumper programs.');

  const portRef = (port: string): string => {
    const n = portNumber(port);
    return `Ports.PORT${n || 1}`;
  };
  const gearArg = motorGearArg(hardware, platform);
  const motorCtor = (port: string, reverse: boolean): string =>
    `Motor(${portRef(port)}, ${gearArg}, ${reverse ? 'True' : 'False'})`;

  const used = new Set<string>(RESERVED);
  const motorNames: string[] = motors.map((e, i) => snake(e.placed.label, `motor_${i + 1}`, used));
  const motorNameById = new Map<string, string>();
  motors.forEach((e, i) => motorNameById.set(e.placed.id, motorNames[i]));

  const assignments = resolveMotorRoles(robot);
  const entryById = new Map(entries.map((e) => [e.placed.id, e]));
  const roleEntry = (role: MotorRole): Entry | undefined => {
    const a = assignments.find((x) => x.role === role);
    return a ? entryById.get(a.placed.id) : undefined;
  };
  const nameOf = (e: Entry | undefined): string => (e ? motorNameById.get(e.placed.id) || '' : '');
  const leftEntry = roleEntry('left');
  const rightEntry = roleEntry('right');
  const armEntry = roleEntry('arm');
  const intakeEntry = roleEntry('intake');
  const hasDrive = Boolean(leftEntry && rightEntry);
  const leftName = nameOf(leftEntry);
  const rightName = nameOf(rightEntry);
  const armName = nameOf(armEntry);
  const intakeName = nameOf(intakeEntry);
  // A single motor drives directly only when its role is a drive role. An arm, intake, or
  // unused motor must not be spun as a drive motor.
  const singleRole = motors.length === 1 ? assignments.find((a) => a.placed.id === motors[0].placed.id)?.role : undefined;
  const singleName = singleRole === 'left' || singleRole === 'right' ? motorNames[0] : '';
  const singleRoleLabel = singleRole ? motorRoleLabel(singleRole).toLowerCase() : '';
  const bumpWire = bumper && v5 ? bumperWirePort(bumper.placed) : 'a';

  const speedMatch = reqLower.match(/(\d{1,3})\s*(?:%|percent)/);
  const askedSpeed = speedMatch ? clampSpeed(parseInt(speedMatch[1], 10)) : null;
  const speed = askedSpeed ?? 50;
  if (motors.length > 0 && /\btiles?\b/i.test(reqLower)) {
    notes.push(
      `Tiles were converted to inches (${v5 ? '24' : '12'} inches per tile for ${v5 ? 'V5' : 'IQ'}). Change the distance in the code if your field uses a different tile size.`,
    );
  }

  const lines: string[] = [];
  const robotLine = oneLine(robot.name || '') || 'Untitled Robot';
  lines.push(`# ${platformName(platform)} - generated by VEX Lab for "${robotLine}"`);
  lines.push(`# Request: ${req || '(no request given - basic test routine)'}`);
  lines.push('# Paste this into a new VEXcode Python project. Do not also add the same');
  lines.push('# devices in the Devices window, or the robot will define them twice.');
  lines.push('from vex import *');
  lines.push('');
  lines.push('brain = Brain()');

  motors.forEach((e) => {
    const name = motorNameById.get(e.placed.id) || snake('motor', 'motor', used);
    const role = assignments.find((a) => a.placed.id === e.placed.id)?.role;
    // Reverse only the motor that the generator uses for each role (for example the first of duplicate roles).
    const id = e.placed.id;
    const reversed =
      role === 'left'
        ? leftEntry?.placed.id === id && hardware.reverseLeft
        : role === 'right'
          ? rightEntry?.placed.id === id && hardware.reverseRight
          : role === 'arm'
            ? armEntry?.placed.id === id && hardware.reverseArm
            : role === 'intake'
              ? intakeEntry?.placed.id === id && hardware.reverseIntake
              : false;
    lines.push(`${name} = ${motorCtor(e.placed.port, reversed)}${reversedComment(role, reversed)}`);
  });
  if (gyro) {
    lines.push(v5 ? `gyro = Inertial(${portRef(gyro.placed.port)})` : `gyro = Gyro(${portRef(gyro.placed.port)})`);
  }
  if (distance) lines.push(`distance_sensor = Distance(${portRef(distance.placed.port)})`);
  if (optical) lines.push(`optical_sensor = Optical(${portRef(optical.placed.port)})`);
  if (bumper) {
    if (v5) {
      lines.push(`bumper = Bumper(brain.three_wire_port.${bumpWire})  # Bumper Switch in V5 3-wire port ${bumpWire.toUpperCase()}`);
      notes.push(`VEXcode V5: plug the Bumper Switch into 3-wire port ${bumpWire.toUpperCase()} (or change brain.three_wire_port.${bumpWire} in the code).`);
    } else {
      const n = portNumber(bumper.placed.port) || 1;
      lines.push(`bumper = Bumper(Ports.PORT${n})  # IQ Bumper Switch on smart port ${n}`);
      notes.push(`VEXcode IQ: plug the IQ Bumper Switch into smart port ${n}.`);
    }
  }

  if (hasDrive) {
    lines.push(
      gyro
        ? `drivetrain = SmartDrive(${leftName}, ${rightName}, gyro, ${driveValues})`
        : `drivetrain = DriveTrain(${leftName}, ${rightName}, ${driveValues})`,
    );
  }

  const unusedMotors = assignments.filter((a) => a.role === 'unused');
  if (unusedMotors.length > 0) {
    notes.push(`${unusedMotors.length} motor(s) have no role in the code. Set motor roles in the Builder if you want them used.`);
  }
  if (singleName) notes.push('Only one motor is on the robot, so the code spins that motor directly instead of using a drivetrain.');
  else if (motors.length === 1) notes.push(`The only motor is set to ${singleRoleLabel}. It is not used for driving.`);
  if (motors.length === 0) notes.push('No motors are on the grid. Add motors in the Builder to get driving code.');

  const steps: Step[] = [];
  const clauses = reqLower
    .split(/(?:,|;|\.\s+|\bthen\b|\band\b|\bafter that\b)/i)
    .map((c) => c.trim())
    .filter(Boolean);

  // Parts the request names that are not on the robot. These stop the generator from
  // writing motion the user did not ask for.
  const missing: string[] = [];
  const addMissing = (item: string, note: string) => {
    if (missing.includes(item)) return;
    missing.push(item);
    notes.push(note);
  };

  const addStop = (): Step | null => {
    if (hasDrive) return { code: 'drivetrain.stop()', desc: 'Stop the drivetrain.' };
    if (singleName) return { code: `${singleName}.stop()`, desc: `Stop ${singleName}.` };
    return null;
  };

  for (const clause of clauses) {
    if (!clause) continue;
    const cDist = parseDistance(clause, platform);
    const cDeg = parseDegrees(clause);
    const hasArmWord = /\b(arm|lift|raise|lower|claw|hook)\b/.test(clause);
    const hasIntakeWord = /\b(intake|roller|conveyor|collect|pick up|eject|release)\b/.test(clause);
    const hasDriveWord = /\b(drive|driving|forward|backward|back|reverse|move|go|advance|straight)\b/.test(clause);
    // With an arm or intake in the clause, only an explicit robot-drive word also moves the robot.
    // "move the arm", "spin the arm forward", and "drive the arm" are motor commands, not robot moves.
    const drivesMotor = /\bdrive\s+(?:the\s+)?(?:arm|lift|claw|hook|intake|roller|conveyor)\b/.test(clause);
    const hasRobotDrive = hasArmWord || hasIntakeWord
      ? !drivesMotor && /\b(drive|driving|go|advance|straight)\b/.test(clause)
      : hasDriveWord;
    // "Turn the arm" or "spin the intake" is a motor command, not a robot turn.
    const hasTurnWord = /\b(turn|rotate|face|point|spin)\b/.test(clause) && !hasArmWord && !hasIntakeWord;
    const hasStopWord = /\b(stop|halt|brake)\b/.test(clause);
    const hasWaitWord = /\bwait\b/.test(clause);

    // "wait 1 second"
    if (hasWaitWord && !hasTurnWord && !hasDriveWord && !hasArmWord && !hasIntakeWord) {
      const w = clause.match(/(\d+(?:\.\d+)?)\s*(seconds?|secs?|s\b|milliseconds?|ms\b)/i);
      if (w) {
        const secs = /^m/i.test(w[2]) ? parseFloat(w[1]) / 1000 : parseFloat(w[1]);
        steps.push({ code: `wait(${Math.max(0.05, secs)}, SECONDS)`, desc: `Wait ${secs} second(s).` });
        continue;
      }
    }

    // Shared checks for "drive until a sensor triggers" clauses.
    const mentionsBumper = /(bumper|bump)/.test(clause);
    const mentionsOptical = /(optical|color sensor|colour sensor|until.*\b(line|light|color|colour)\b)/.test(clause);
    const bumperClause = Boolean(bumper) && /(bump|press|touch|button)/.test(clause);
    const untilStopClause =
      /(until|distance|wall|object|approach|near)/.test(clause) &&
      (hasDriveWord || hasStopWord || /until/.test(clause));

    // A "drive until" request with no Distance Sensor on the grid: do not fall back to a plain drive.
    if (!distance && !mentionsBumper && !mentionsOptical && !bumperClause && untilStopClause) {
      addMissing('distance', 'The request needs a Distance Sensor for a "drive until" stop, but none is on the grid.');
      continue;
    }

    const needDriveNote = 'The request needs a left and right drive motor. Set motor roles in the Builder, or use a robot with two motors.';
    const driveNeed = (): string =>
      motors.length === 1 && !singleName
        ? `The only motor is set to ${singleRoleLabel}, so it cannot drive the robot. Set its role to Left drive or Right drive, or add a second drive motor.`
        : needDriveNote;

    // Distance sensor: drive until an object is close.
    // A bumper or optical request must not be taken over by a Distance Sensor on the same robot.
    const wantsDistanceStop = Boolean(distance) && untilStopClause && !mentionsBumper && !mentionsOptical && !bumperClause;
    if (wantsDistanceStop && distance) {
      let stopMm = 200;
      const dmm = clause.match(/(\d+(?:\.\d+)?)\s*(mm|cm|inches|inch|in\b)/i);
      if (dmm) {
        const n = parseFloat(dmm[1]);
        const u = dmm[2].toLowerCase();
        stopMm = u === 'cm' ? n * 10 : u === 'mm' ? n : n * 25.4;
      }
      stopMm = Math.round(stopMm);
      if (hasDrive) {
        steps.push({
          code: [
            `while distance_sensor.object_distance(MM) > ${stopMm}:`,
            `    drivetrain.drive(FORWARD, ${askedSpeed ?? 40}, PERCENT)`,
            '    wait(20, MSEC)',
            'drivetrain.stop()',
          ].join('\n'),
          desc: `Drive forward until an object is closer than ${stopMm} mm, then stop.`,
        });
        continue;
      }
      if (singleName) {
        steps.push({
          code: [
            `while distance_sensor.object_distance(MM) > ${stopMm}:`,
            `    ${singleName}.spin(FORWARD, ${askedSpeed ?? 40}, PERCENT)`,
            '    wait(20, MSEC)',
            `${singleName}.stop()`,
          ].join('\n'),
          desc: `Spin the motor until an object is closer than ${stopMm} mm, then stop.`,
        });
        continue;
      }
      if (motors.length > 0) addMissing('drive', driveNeed());
      continue;
    }

    // Bumper: drive until pressed.
    if (bumperClause) {
      if (hasDrive) {
        steps.push({
          code: [
            'while not bumper.pressing():',
            `    drivetrain.drive(FORWARD, ${askedSpeed ?? 40}, PERCENT)`,
            '    wait(20, MSEC)',
            'drivetrain.stop()',
          ].join('\n'),
          desc: 'Drive forward until the Bumper Switch is pressed, then stop.',
        });
      } else if (singleName) {
        steps.push({
          code: [
            'while not bumper.pressing():',
            `    ${singleName}.spin(FORWARD, ${askedSpeed ?? 40}, PERCENT)`,
            '    wait(20, MSEC)',
            `${singleName}.stop()`,
          ].join('\n'),
          desc: 'Spin the single motor until the Bumper Switch is pressed, then stop.',
        });
      } else if (motors.length > 0) {
        addMissing('drive', driveNeed());
      }
      continue;
    }
    if (mentionsBumper) {
      if (!bumper) {
        if (!v5 && v5Bumper) {
          // V5 3-wire Bumper Switch on an IQ robot: never fall back to a demo drive.
          addMissing(
            'bumper',
            'VEX IQ code from the generator does not support the Bumper Switch (V5 3-wire part). Add the IQ Bumper Switch, or use V5. No bumper step was written.',
          );
        } else {
          addMissing(
            'bumper',
            v5
              ? 'The request needs a Bumper Switch, but none is on the grid.'
              : 'The request needs an IQ Bumper Switch, but none is on the grid.',
          );
        }
      }
      if (bumper || /(until|press|pressed|hit|bump)/.test(clause)) continue;
    }

    // Optical sensor: drive until a color is seen.
    if (!optical && /(optical sensor|color sensor|colour sensor)/.test(clause)) {
      addMissing('optical', 'The request needs an Optical Sensor, but none is on the grid.');
      continue;
    }
    if (optical && /(color|colour|line|optical|light)/.test(clause)) {
      const colorMatch = clause.match(/\b(red|green|blue|yellow|orange|purple|cyan|black|white)\b/);
      const colorName = (colorMatch ? colorMatch[1] : 'red').toUpperCase();
      if (hasDrive) {
        steps.push({
          code: [
            `while optical_sensor.color() != Color.${colorName}:`,
            `    drivetrain.drive(FORWARD, ${askedSpeed ?? 35}, PERCENT)`,
            '    wait(20, MSEC)',
            'drivetrain.stop()',
          ].join('\n'),
          desc: `Drive forward until the Optical Sensor sees ${colorName.toLowerCase()}, then stop.`,
        });
        continue;
      }
      if (motors.length > 0) addMissing('drive', driveNeed());
      continue;
    }

    // Arm or lift motor.
    if (hasArmWord) {
      if (armName) {
        if (hasStopWord) {
          steps.push({ code: `${armName}.stop()`, desc: `Stop the arm motor (${armName}).` });
        } else {
          const dir = /(lower|down|drop|reverse|back)/.test(clause) ? 'REVERSE' : 'FORWARD';
          const deg = cDeg ?? 360;
          steps.push({
            code: `${armName}.spin_for(${dir}, ${deg}, DEGREES, ${speed}, PERCENT)`,
            desc: `Turn the arm motor (${armName}) ${dir === 'FORWARD' ? 'up' : 'down'} for ${deg} degrees.`,
          });
        }
      } else {
        addMissing('arm', 'The request needs an arm motor, but no motor has the Arm / lift role. Add a motor or set a motor role to Arm / lift in the Builder. No arm step was written.');
      }
      if (!hasRobotDrive && !hasIntakeWord) continue;
    }

    // Intake or roller motor.
    if (hasIntakeWord) {
      if (intakeName) {
        if (hasStopWord) {
          steps.push({ code: `${intakeName}.stop()`, desc: `Stop the intake motor (${intakeName}).` });
        } else {
          const dir = /(eject|release|reverse|out|spit)/.test(clause) ? 'REVERSE' : 'FORWARD';
          steps.push({
            code: `${intakeName}.spin_for(${dir}, 720, DEGREES, ${speed}, PERCENT)`,
            desc: `Spin the intake motor (${intakeName}) ${dir === 'FORWARD' ? 'to collect' : 'in reverse'} for two turns.`,
          });
        }
      } else {
        addMissing('intake', 'The request needs an intake motor, but no motor has the Intake / roller role. Add a motor or set a motor role to Intake / roller in the Builder. No intake step was written.');
      }
      if (!hasRobotDrive) continue;
    }

    // Turn.
    if (hasTurnWord) {
      const dir = /\bleft\b/.test(clause) ? 'LEFT' : 'RIGHT';
      const deg = cDeg ?? 90;
      if (hasDrive) {
        steps.push({
          code: `drivetrain.turn_for(${dir}, ${deg}, DEGREES, ${speed}, PERCENT)`,
          desc: `Turn ${dir.toLowerCase()} ${deg} degrees${gyro ? ' (the gyro keeps the turn accurate)' : ''}.`,
        });
      } else if (singleName) {
        const singleDeg = cDeg ?? 360;
        steps.push({
          code: `${singleName}.spin_for(${dir === 'LEFT' ? 'REVERSE' : 'FORWARD'}, ${singleDeg}, DEGREES, ${speed}, PERCENT)`,
          desc: `Spin the single motor for ${singleDeg} degrees.`,
        });
      } else if (motors.length === 1 && singleRole) {
        addMissing('turn', `The only motor is set to ${singleRoleLabel}, so the robot cannot turn. Turning needs two drive motors, one on each side.`);
      } else if (motors.length > 1) {
        addMissing('turn', 'Turning needs two drive motors (one left, one right). Set motor roles in the Builder.');
      } else {
        addMissing('turn', 'Turning needs two drive motors (one on each side). The robot has fewer than two.');
      }
      if (!hasDriveWord && cDist === null) continue;
    }

    // Drive.
    if (hasDriveWord && motors.length > 0) {
      const dir = /\b(backward|reverse|back|away)\b/.test(clause) ? 'REVERSE' : 'FORWARD';
      const dist = cDist ?? { value: 12, unit: 'INCHES' as const };
      if (hasDrive) {
        steps.push({
          code: `drivetrain.drive_for(${dir}, ${dist.value}, ${dist.unit}, ${speed}, PERCENT)`,
          desc: `Drive ${dir.toLowerCase()} ${dist.value} ${dist.unit === 'MM' ? 'mm' : 'inches'}.`,
        });
      } else if (singleName) {
        steps.push({
          code: `${singleName}.spin_for(${dir}, 360, DEGREES, ${speed}, PERCENT)`,
          desc: `Spin the single motor ${dir.toLowerCase()} for one full turn.`,
        });
      } else {
        addMissing('drive', driveNeed());
        continue;
      }
      continue;
    }

    // Plain stop.
    if (hasStopWord && !hasDriveWord && !hasTurnWord) {
      const stop = addStop();
      if (stop) steps.push(stop);
    }
  }

  const wantsMatch = options?.match === true;
  const match = wantsMatch && v5;
  if (wantsMatch && !v5) {
    notes.push('Match programs use the V5 Competition template. The VEX IQ API has no Competition class, so this is a normal IQ program.');
  }

  // No clear action: give a safe default routine. If the request named a part that is
  // missing, write a safe program with no motion instead of an unrelated drive routine.
  let noMotion = false;
  if (steps.length === 0) {
    if (missing.length > 0) {
      noMotion = true;
      steps.push({
        code: 'brain.screen.print("Add the missing part in VEX Lab")',
        desc: 'No motion code was written. The Brain shows a reminder instead of moving the robot.',
      });
    } else if (hasDrive) {
      steps.push({
        code: `drivetrain.drive_for(FORWARD, 300, MM, 50, PERCENT)`,
        desc: 'Drive forward 300 mm.',
      });
      steps.push({ code: 'wait(0.5, SECONDS)', desc: 'Wait half a second.' });
      steps.push({
        code: `drivetrain.turn_for(RIGHT, 90, DEGREES, 40, PERCENT)`,
        desc: `Turn right 90 degrees${gyro ? ' (gyro-assisted)' : ''}.`,
      });
      steps.push({ code: 'wait(0.5, SECONDS)', desc: 'Wait half a second.' });
      steps.push({
        code: `drivetrain.drive_for(FORWARD, 300, MM, 50, PERCENT)`,
        desc: 'Drive forward another 300 mm.',
      });
    } else if (singleName) {
      steps.push({
        code: `${singleName}.spin_for(FORWARD, 360, DEGREES, 40, PERCENT)`,
        desc: 'Spin the motor forward one full turn.',
      });
      steps.push({ code: 'wait(0.5, SECONDS)', desc: 'Wait half a second.' });
      steps.push({
        code: `${singleName}.spin_for(REVERSE, 360, DEGREES, 40, PERCENT)`,
        desc: 'Spin the motor back one full turn.',
      });
      notes.push('The request did not name a clear action, so the code runs a simple motor test. Describe what the robot should do for a custom program.');
    } else {
      steps.push({ code: `brain.screen.print(${JSON.stringify(oneLine(robot.name || '') || 'Robot')})`, desc: 'Show the robot name on the Brain screen.' });
      steps.push({
        code: ['while True:', '    wait(1, SECONDS)'].join('\n'),
        desc: 'Keep the program running on the Brain.',
      });
    }
  }

  const askedLoop = /\b(forever|loop|repeat|again|continuous|nonstop|non-stop|keep going)\b/.test(reqLower);
  const wrapLoop = askedLoop && !match;
  if (askedLoop && match && !noMotion) {
    notes.push('The loop was skipped because autonomous code must finish. Put repeating driver moves in driver_control().');
  }

  const indent = (code: string, spaces: number): string =>
    code
      .split('\n')
      .map((l) => ' '.repeat(spaces) + l)
      .join('\n');

  const body = steps.map((s) => s.code).join('\n');
  const doneLine = motors.length > 0 && !noMotion ? 'brain.screen.print("Done")' : '';

  if (match) {
    lines.push('');
    lines.push('controller = Controller(PRIMARY)');
    lines.push('');
    lines.push('def autonomous():');
    if (gyro) lines.push('    gyro.calibrate()  # Keep the robot still during calibration.');
    lines.push(indent(body || 'pass', 4));
    if (doneLine) lines.push(`    ${doneLine}`);
    lines.push('');
    lines.push('def driver_control():');
    if (hasDrive) {
      const driver = [
        'while True:',
        `    ${leftName}.set_velocity(controller.axis3.position(), PERCENT)`,
        `    ${rightName}.set_velocity(controller.axis2.position(), PERCENT)`,
        `    ${leftName}.spin(FORWARD)`,
        `    ${rightName}.spin(FORWARD)`,
        '    wait(20, MSEC)',
      ].join('\n');
      lines.push(indent(driver, 4));
    } else if (singleName) {
      const driver = [
        'while True:',
        `    ${singleName}.set_velocity(controller.axis3.position(), PERCENT)`,
        `    ${singleName}.spin(FORWARD)`,
        '    wait(20, MSEC)',
      ].join('\n');
      lines.push(indent(driver, 4));
    } else {
      lines.push(indent(['while True:', '    wait(20, MSEC)'].join('\n'), 4));
    }
    lines.push('');
    lines.push('competition = Competition(driver_control, autonomous)');
  } else {
    if (gyro) {
      lines.push('');
      lines.push('gyro.calibrate()  # Keep the robot still during calibration.');
    }
    lines.push('');
    if (wrapLoop && steps.length > 0 && !noMotion) {
      lines.push('while True:');
      lines.push(indent(body, 4));
      lines.push('    wait(0.5, SECONDS)');
    } else {
      lines.push(body);
      if (doneLine) lines.push(doneLine);
    }
  }

  const code = lines.join('\n') + '\n';

  const explanation: string[] = [];
  explanation.push(`**Target:** ${platformName(platform)}`);
  const robotParts = entries.length === 0 ? 'none' : `${entries.length} part(s)`;
  explanation.push(`**Robot:** ${robot.name || 'Untitled Robot'} (${robotParts})`);
  explanation.push(`**Hardware:** ${hardwareSummary(hardware, platform)}`);
  explanation.push(`**How it works**\n${steps.map((s) => `- ${s.desc}`).join('\n')}`);
  if (match) {
    explanation.push(
      '**Match program (VEX V5)**\n`autonomous()` runs the steps above. `driver_control()` drives with both sticks (axis 3 for the left motor, axis 2 for the right motor). `competition = Competition(driver_control, autonomous)` starts both parts at a match.',
    );
  }
  if (noMotion) {
    explanation.push(
      '**No motion code was written**\nThe request needs a part that is not on the grid. Add the part in the Builder, then ask again. No motor commands were generated, so the robot will not move by mistake.',
    );
  }
  if (askedLoop && !match && !noMotion) explanation.push('- The program repeats forever because the request asked for a loop.');
  if (notes.length > 0) explanation.push(`**Notes**\n${notes.map((n) => `- ${n}`).join('\n')}`);

  return { code, explanation: explanation.join('\n\n'), platform, platformName: platformName(platform) };
}
