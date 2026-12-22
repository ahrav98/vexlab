import { getPart } from './parts';
import type { PlacedPart, Robot } from './types';

export type Platform = 'v5' | 'iq';

export function robotPlatform(robot: Robot): Platform {
  const kits = robot.parts.map((p) => getPart(p.partId)?.kit || '');
  if (kits.some((k) => k === 'V5')) return 'v5';
  if (kits.some((k) => k.includes('IQ'))) return 'iq';
  return 'v5';
}

export function platformName(p: Platform): string {
  return p === 'v5' ? 'VEXcode V5 Python' : 'VEXcode IQ (2nd gen) Python';
}

/** Plain-text robot description for AI prompts and the context panel. */
export function robotContext(robot: Robot): string {
  const platform = robotPlatform(robot);
  const lines: string[] = [];
  lines.push(`Robot name: ${robot.name || 'Untitled Robot'}`);
  lines.push(`Target platform: ${platformName(platform)}`);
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
    if (part.id === 'bumper') port = platform === 'v5' ? 'V5 3-wire port A' : '3-wire port (not supported by the generator)';
    const place = `col ${p.x + 1}, row ${p.y + 1}`;
    lines.push(`- ${part.name} "${p.label}" (${part.category}, ${part.kit}) at ${place}${port ? `, ${port}` : ''}`);
  }
  return lines.join('\n');
}

export function robotSummaryLine(robot: Robot): string {
  let motors = 0;
  let sensors = 0;
  for (const p of robot.parts) {
    const part = getPart(p.partId);
    if (!part) continue;
    if (part.category === 'motor') motors += 1;
    if (part.category === 'sensor') sensors += 1;
  }
  const partsLabel = robot.parts.length === 1 ? '1 part' : `${robot.parts.length} parts`;
  const mLabel = motors === 1 ? '1 motor' : `${motors} motors`;
  const sLabel = sensors === 1 ? '1 sensor' : `${sensors} sensors`;
  return `${partsLabel} · ${mLabel} · ${sLabel} · ${platformName(robotPlatform(robot))}`;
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

interface Entry {
  placed: PlacedPart;
  part: NonNullable<ReturnType<typeof getPart>>;
}

interface Step {
  code: string;
  desc: string;
}

const RESERVED = new Set([
  'brain', 'gyro', 'distance_sensor', 'optical_sensor', 'bumper', 'drivetrain', 'controller',
  'from', 'import', 'while', 'wait', 'color', 'true', 'false', 'none',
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

function portNum(port: string): number {
  const n = parseInt(port, 10);
  return Number.isFinite(n) && n >= 1 && n <= 21 ? n : 0;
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

export function localGenerateCode(robot: Robot, request: string): LocalCodeResult {
  const platform = robotPlatform(robot);
  const v5 = platform === 'v5';
  const entries: Entry[] = robot.parts
    .map((placed) => ({ placed, part: getPart(placed.partId) }))
    .filter((x): x is Entry => Boolean(x.part));

  const notes: string[] = [];
  const req = (request || '').trim();
  const reqLower = req.toLowerCase();

  const sortByPort = (a: Entry, b: Entry) => (portNum(a.placed.port) || 99) - (portNum(b.placed.port) || 99);
  const motors = entries.filter((x) => x.part.category === 'motor').sort(sortByPort);
  const gyro = entries.find((x) => x.part.id === (v5 ? 'v5-inertial' : 'iq-gyro')) || entries.find((x) => x.part.id === 'v5-inertial' || x.part.id === 'iq-gyro');
  const distance = entries.find((x) => x.part.id === 'v5-distance' || x.part.id === 'iq-distance');
  const optical = entries.find((x) => x.part.id === 'v5-optical' || x.part.id === 'iq-optical');
  const bumper = entries.find((x) => x.part.id === 'bumper');
  const kits = new Set(entries.map((x) => x.part.kit));

  // Check ports and mixed kits.
  const portUse = new Map<number, string[]>();
  for (const e of entries) {
    if (!e.part.port) continue;
    const n = portNum(e.placed.port);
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
  if (!v5 && bumper) notes.push('The Bumper Switch is not wired in IQ code by the generator. Use the V5 platform for bumper examples.');

  const portRef = (port: string): string => {
    const n = portNum(port);
    return `Ports.PORT${n || 1}`;
  };
  const motorCtor = (port: string, reverse: boolean): string =>
    v5
      ? `Motor(${portRef(port)}, GearSetting.RATIO_18_1, ${reverse ? 'True' : 'False'})`
      : `Motor(${portRef(port)}, 1.0, ${reverse ? 'True' : 'False'})`;

  const used = new Set<string>(RESERVED);
  const motorNames: string[] = motors.map((e, i) => snake(e.placed.label, `motor_${i + 1}`, used));
  const leftName = motorNames[0];
  const rightName = motorNames[1];
  const armName = motorNames[2];
  const intakeName = motorNames[3];
  const gyroName = gyro ? 'gyro' : '';
  const distName = distance ? 'distance_sensor' : '';
  const optName = optical ? 'optical_sensor' : '';
  const bumpName = bumper && v5 ? 'bumper' : '';

  const speedMatch = reqLower.match(/(\d{1,3})\s*(?:%|percent)/);
  const speed = clampSpeed(speedMatch ? parseInt(speedMatch[1], 10) : 50);
  const driveSpeed = Math.min(speed, 60);
  if (motors.length > 0 && /\btiles?\b/i.test(reqLower)) {
    notes.push(
      `Tiles were converted to inches (${v5 ? '24' : '12'} inches per tile for ${v5 ? 'V5' : 'IQ'}). Change the distance in the code if your field uses a different tile size.`,
    );
  }

  const lines: string[] = [];
  lines.push(`# ${platformName(platform)} - generated by VEX Lab for "${robot.name || 'Untitled Robot'}"`);
  lines.push(`# Request: ${req || '(no request given - basic test routine)'}`);
  lines.push('# Paste this into a new VEXcode Python project. Do not also add the same');
  lines.push('# devices in the Devices window, or the robot will define them twice.');
  lines.push('from vex import *');
  lines.push('');
  lines.push('brain = Brain()');

  motors.forEach((e, i) => {
    lines.push(`${motorNames[i]} = ${motorCtor(e.placed.port, i === 1)}${i === 1 ? '  # right side is reversed' : ''}`);
  });
  if (gyro) {
    lines.push(v5 ? `gyro = Inertial(${portRef(gyro.placed.port)})` : `gyro = Gyro(${portRef(gyro.placed.port)})`);
  }
  if (distance) lines.push(`distance_sensor = Distance(${portRef(distance.placed.port)})`);
  if (optical) lines.push(`optical_sensor = Optical(${portRef(optical.placed.port)})`);
  if (bumpName) lines.push('bumper = Bumper(brain.three_wire_port.a)  # Bumper Switch in V5 3-wire port A');
  if (bumpName) notes.push('VEXcode V5: plug the Bumper Switch into 3-wire port A (or change brain.three_wire_port.a in the code).');

  const hasDrive = motors.length >= 2;
  if (hasDrive) {
    if (gyro) {
      lines.push(
        v5
          ? `drivetrain = SmartDrive(${leftName}, ${rightName}, gyro, 319.19, 295, 40, MM, 1)`
          : `drivetrain = SmartDrive(${leftName}, ${rightName}, gyro, 200, 173, 76, MM, 1)`,
      );
    } else {
      lines.push(
        v5
          ? `drivetrain = DriveTrain(${leftName}, ${rightName}, 319.19, 295, 40, MM, 1)`
          : `drivetrain = DriveTrain(${leftName}, ${rightName}, 200, 173, 76, MM, 1)`,
      );
    }
  }

  if (motors.length > 4) {
    notes.push(`${motors.length - 4} extra motor(s) are created in the code but not used by this request.`);
  }
  if (motors.length === 1) notes.push('Only one motor is on the robot, so the code spins that motor directly instead of using a drivetrain.');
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
    if (motors.length === 1) return { code: `${motorNames[0]}.stop()`, desc: `Stop ${motorNames[0]}.` };
    return null;
  };

  for (const clause of clauses) {
    if (!clause) continue;
    const cDist = parseDistance(clause, platform);
    const cDeg = parseDegrees(clause);
    const hasTurnWord = /\b(turn|rotate|face|point|spin)\b/.test(clause);
    const hasArmWord = /\b(arm|lift|raise|lower|claw|hook)\b/.test(clause);
    const hasIntakeWord = /\b(intake|roller|conveyor|collect|pick up|eject|release)\b/.test(clause);
    const hasDriveWord = /\b(drive|forward|backward|back|reverse|move|go|advance|straight)\b/.test(clause);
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
    const bumperClause = Boolean(bumper) && v5 && /(bump|press|touch|button)/.test(clause);
    const untilStopClause =
      /(until|distance|wall|object|approach|near)/.test(clause) &&
      (hasDriveWord || hasStopWord || /until/.test(clause));

    // A "drive until" request with no Distance Sensor on the grid: do not fall back to a plain drive.
    if (!distance && !mentionsBumper && !mentionsOptical && !bumperClause && untilStopClause) {
      addMissing('distance', 'The request needs a Distance Sensor for a "drive until" stop, but none is on the grid.');
      continue;
    }

    // Distance sensor: drive until an object is close.
    const wantsDistanceStop = Boolean(distance) && untilStopClause;
    if (wantsDistanceStop && distance) {
      let stopMm = 200;
      const dmm = clause.match(/(\d+(?:\.\d+)?)\s*(mm|cm|inches|inch|in\b)/i);
      if (dmm) {
        const n = parseFloat(dmm[1]);
        const u = dmm[2].toLowerCase();
        stopMm = u === 'cm' ? n * 10 : u === 'mm' ? n : n * 25.4;
      }
      stopMm = Math.round(stopMm);
      const inner = hasDrive
        ? [
            `while distance_sensor.object_distance(MM) > ${stopMm}:`,
            `    drivetrain.drive(FORWARD, ${Math.min(driveSpeed, 40)}, PERCENT)`,
            '    wait(20, MSEC)',
            'drivetrain.stop()',
          ].join('\n')
        : [
            `while distance_sensor.object_distance(MM) > ${stopMm}:`,
            `    ${motorNames[0]}.spin(FORWARD, ${Math.min(driveSpeed, 40)}, PERCENT)`,
            '    wait(20, MSEC)',
            `${motorNames[0]}.stop()`,
          ].join('\n');
      if (motors.length > 0) {
        steps.push({ code: inner, desc: `Drive forward until an object is closer than ${stopMm} mm, then stop.` });
        continue;
      }
    }

    // Bumper: drive until pressed.
    if (bumperClause) {
      if (hasDrive) {
        steps.push({
          code: [
            'while not bumper.pressing():',
            `    drivetrain.drive(FORWARD, ${Math.min(driveSpeed, 40)}, PERCENT)`,
            '    wait(20, MSEC)',
            'drivetrain.stop()',
          ].join('\n'),
          desc: 'Drive forward until the Bumper Switch is pressed, then stop.',
        });
      }
      continue;
    }
    if (mentionsBumper) {
      if (!bumper) addMissing('bumper', 'The request needs a Bumper Switch, but none is on the grid.');
      // On IQ, a Bumper Switch is not wired by the generator (see the note above). Skip the clause.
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
            `    drivetrain.drive(FORWARD, ${Math.min(driveSpeed, 35)}, PERCENT)`,
            '    wait(20, MSEC)',
            'drivetrain.stop()',
          ].join('\n'),
          desc: `Drive forward until the Optical Sensor sees ${colorName.toLowerCase()}, then stop.`,
        });
        continue;
      }
    }

    // Arm or lift motor (third motor).
    if (hasArmWord) {
      if (armName) {
        const dir = /(lower|down|drop|reverse|back)/.test(clause) ? 'REVERSE' : 'FORWARD';
        const deg = cDeg ?? 360;
        steps.push({
          code: `${armName}.spin_for(${dir}, ${deg}, DEGREES, ${Math.min(speed, 60)}, PERCENT)`,
          desc: `Turn the arm motor (${armName}) ${dir === 'FORWARD' ? 'up' : 'down'} for ${deg} degrees.`,
        });
      } else {
        addMissing('arm', 'The request needs an arm motor (a third motor), but the robot has none. No arm step was written.');
      }
      if (!hasDriveWord && !hasTurnWord) continue;
    }

    // Intake or roller motor (fourth motor).
    if (hasIntakeWord) {
      if (intakeName) {
        const dir = /(eject|release|reverse|out|spit)/.test(clause) ? 'REVERSE' : 'FORWARD';
        steps.push({
          code: `${intakeName}.spin_for(${dir}, 720, DEGREES, ${Math.min(speed, 60)}, PERCENT)`,
          desc: `Spin the intake motor (${intakeName}) ${dir === 'FORWARD' ? 'to collect' : 'in reverse'} for two turns.`,
        });
      } else {
        addMissing('intake', 'The request needs an intake motor (a fourth motor), but the robot has none. No intake step was written.');
      }
      if (!hasDriveWord && !hasTurnWord) continue;
    }

    // Turn.
    if (hasTurnWord) {
      const dir = /\bleft\b/.test(clause) ? 'LEFT' : 'RIGHT';
      const deg = cDeg ?? 90;
      if (hasDrive) {
        steps.push({
          code: `drivetrain.turn_for(${dir}, ${deg}, DEGREES, ${Math.min(speed, 60)}, PERCENT)`,
          desc: `Turn ${dir.toLowerCase()} ${deg} degrees${gyro ? ' (the gyro keeps the turn accurate)' : ''}.`,
        });
      } else if (motors.length === 1) {
        const singleDeg = cDeg ?? 360;
        steps.push({
          code: `${motorNames[0]}.spin_for(${dir === 'LEFT' ? 'REVERSE' : 'FORWARD'}, ${singleDeg}, DEGREES, ${Math.min(speed, 60)}, PERCENT)`,
          desc: `Spin the single motor for ${singleDeg} degrees.`,
        });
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
          code: `drivetrain.drive_for(${dir}, ${dist.value}, ${dist.unit}, ${driveSpeed}, PERCENT)`,
          desc: `Drive ${dir.toLowerCase()} ${dist.value} ${dist.unit === 'MM' ? 'mm' : 'inches'}.`,
        });
      } else {
        steps.push({
          code: `${motorNames[0]}.spin_for(${dir}, 360, DEGREES, ${Math.min(speed, 60)}, PERCENT)`,
          desc: `Spin the single motor ${dir.toLowerCase()} for one full turn.`,
        });
      }
      continue;
    }

    // Plain stop.
    if (hasStopWord && !hasDriveWord && !hasTurnWord) {
      const stop = addStop();
      if (stop) steps.push(stop);
    }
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
    } else if (motors.length === 1) {
      steps.push({
        code: `${motorNames[0]}.spin_for(FORWARD, 360, DEGREES, 40, PERCENT)`,
        desc: 'Spin the motor forward one full turn.',
      });
      steps.push({ code: 'wait(0.5, SECONDS)', desc: 'Wait half a second.' });
      steps.push({
        code: `${motorNames[0]}.spin_for(REVERSE, 360, DEGREES, 40, PERCENT)`,
        desc: 'Spin the motor back one full turn.',
      });
      notes.push('The request did not name a clear action, so the code runs a simple motor test. Describe what the robot should do for a custom program.');
    } else {
      steps.push({ code: `brain.screen.print("${(robot.name || 'Robot').replace(/"/g, "'")}")`, desc: 'Show the robot name on the Brain screen.' });
      steps.push({
        code: ['while True:', '    wait(1, SECONDS)'].join('\n'),
        desc: 'Keep the program running on the Brain.',
      });
    }
  }

  const loop = /\b(forever|loop|repeat|again|continuous|nonstop|non-stop|keep going)\b/.test(reqLower);
  const indent = (code: string, spaces: number): string =>
    code
      .split('\n')
      .map((l) => ' '.repeat(spaces) + l)
      .join('\n');

  if (gyro) {
    lines.push('');
    lines.push('gyro.calibrate()  # Keep the robot still during calibration.');
  }

  lines.push('');
  if (loop && steps.length > 0 && !noMotion) {
    lines.push('while True:');
    lines.push(indent(steps.map((s) => s.code).join('\n'), 4));
    lines.push('    wait(0.5, SECONDS)');
  } else {
    lines.push(steps.map((s) => s.code).join('\n'));
    if (motors.length > 0 && !noMotion) {
      lines.push('brain.screen.print("Done")');
    }
  }

  const code = lines.join('\n') + '\n';

  const explanation: string[] = [];
  explanation.push(`**Target:** ${platformName(platform)}`);
  const robotParts = robot.parts.length === 0 ? 'none' : `${robot.parts.length} part(s)`;
  explanation.push(`**Robot:** ${robot.name || 'Untitled Robot'} (${robotParts})`);
  explanation.push(`**How it works**\n${steps.map((s) => `- ${s.desc}`).join('\n')}`);
  if (noMotion) {
    explanation.push(
      '**No motion code was written**\nThe request needs a part that is not on the grid. Add the part in the Builder, then ask again. No motor commands were generated, so the robot will not move by mistake.',
    );
  }
  if (loop && !noMotion) explanation.push('- The program repeats forever because the request asked for a loop.');
  if (notes.length > 0) explanation.push(`**Notes**\n${notes.map((n) => `- ${n}`).join('\n')}`);

  return { code, explanation: explanation.join('\n\n'), platform, platformName: platformName(platform) };
}
