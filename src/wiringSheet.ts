import { robotPlatform } from './codegen';
import { MOTOR_CARTRIDGES, resolveHardware, reversedLabel } from './hardware';
import { CATEGORY_META, PORT_COUNT, V5_PORT_COUNT, getPart, robotCounts } from './parts';
import { checkRobot, motorRoleLabel, portNumber, resolveMotorRoles } from './robotCheck';
import type { MotorAssignment } from './robotCheck';
import type { MotorRole, Part, PlacedPart, Platform, Robot } from './types';

export interface WiringPortRow {
  /** Brain port number, or null when the part has no valid port set. */
  port: number | null;
  label: string;
  partId: string;
  partName: string;
  /** Motor role for motors; empty for sensors. */
  role: string;
}

export interface WiringOtherPart {
  label: string;
  partName: string;
  typeLabel: string;
}

export interface WiringCheck {
  level: 'error' | 'warn';
  title: string;
  detail: string;
}

export interface WiringStep {
  title: string;
  detail: string;
  items: string[];
}

export interface WiringSheet {
  robotName: string;
  platform: Platform;
  platformLabel: string;
  counts: { parts: number; motors: number; sensors: number };
  maxPorts: number;
  drive: {
    wheelSize: number;
    trackWidth: number;
    gearRatio: number;
    cartridge: string;
    reversed: string;
  };
  ports: WiringPortRow[];
  freePorts: number[];
  otherParts: WiringOtherPart[];
  checks: WiringCheck[];
  steps: WiringStep[];
}

interface SheetEntry {
  placed: PlacedPart;
  part: Part;
  index: number;
}

const TURN_TEST = 'Turn the robot by hand and check that the heading changes.';
const DISTANCE_TEST = 'Move a hand or an object in front of the sensor and check that the distance changes.';
const OPTICAL_TEST = 'Change the light or show a colored object and check that the reading changes.';

const SENSOR_ACTIONS: Record<string, string> = {
  'v5-inertial': TURN_TEST,
  'iq-gyro': TURN_TEST,
  'v5-distance': DISTANCE_TEST,
  'iq-distance': DISTANCE_TEST,
  'v5-optical': OPTICAL_TEST,
  'iq-optical': OPTICAL_TEST,
  'v5-rotation': 'Turn the shaft by hand and check that the position changes.',
  'v5-gps': 'Move the robot on the field and check that the position changes.',
  'v5-vision': 'Show a colored object to the camera and check that the sensor sees it.',
  'iq-touch': 'Press the touch button and check that the value changes.',
  bumper: 'Press the bumper and check that the switch changes state.',
};

const MOTOR_ACTIONS: Record<MotorRole, string> = {
  left: 'run it forward and check that the left wheel rolls the robot forward',
  right: 'run it forward and check that the right wheel rolls the robot forward',
  arm: 'run it and check that the arm moves up and down',
  intake: 'run it and check that the intake moves',
  unused: 'skip it; the generated code does not use this motor',
};

function displayLabel(placed: PlacedPart, part: Part): string {
  return placed.label.trim() || part.name;
}

/** Turn port numbers into short ranges for the printable sheet: 1-3, 5, 8-9. */
export function formatPortList(ports: number[]): string {
  const sorted = [...new Set(ports)].sort((a, b) => a - b);
  if (sorted.length === 0) return 'none';
  const ranges: string[] = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    const n = sorted[i];
    if (n === end + 1) {
      end = n;
    } else {
      ranges.push(start === end ? String(start) : `${start}–${end}`);
      start = n;
      end = n;
    }
  }
  ranges.push(start === end ? String(start) : `${start}–${end}`);
  return ranges.join(', ');
}

function platformTitle(platform: Platform): string {
  return platform === 'v5' ? 'VEX V5' : 'VEX IQ (2nd gen)';
}

function buildSteps(
  platform: Platform,
  entries: SheetEntry[],
  assignments: MotorAssignment[],
  ports: WiringPortRow[],
  checkCount: number,
): WiringStep[] {
  const v5 = platform === 'v5';
  const hasParts = entries.length > 0;
  const steps: WiringStep[] = [];

  steps.push({
    title: 'Check power and clear the wheels',
    detail: v5
      ? 'Charge the V5 Robot Battery, connect it to the Brain, and turn the Brain on. Put the robot on blocks so the wheels can turn freely.'
      : 'Charge the IQ Brain and turn it on. Put the robot on blocks so the wheels can turn freely.',
    items: [],
  });

  const deviceItems = ports.map((row) => {
    const connection = row.port === null ? 'no Brain port set' : `Port ${row.port}`;
    const role = row.role ? ` — ${row.role}` : '';
    return `${row.label} (${row.partName}): ${connection}${role}`;
  });
  steps.push({
    title: `Connect the Brain and check devices in ${v5 ? 'VEXcode V5' : 'VEXcode IQ (2nd gen)'}`,
    detail:
      ports.length === 0
        ? 'Add a motor or sensor, set its Brain port in the Builder, and check that it appears in the Devices window.'
        : 'Connect the Brain with USB, open the Devices window, and match every device to the list below.',
    items: deviceItems,
  });

  if (assignments.length === 0) {
    steps.push({
      title: 'Add and test a motor',
      detail: 'No motors are on the robot yet. Add a motor, set its Brain port, and print a new sheet.',
      items: [],
    });
  } else {
    const motorItems = assignments.map((assignment) => {
      const label = displayLabel(assignment.placed, assignment.part);
      const n = portNumber(assignment.placed.port);
      const portText = n ? `Port ${n}` : 'no Brain port set';
      const auto = assignment.auto && assignment.role !== 'unused' ? ' (auto)' : '';
      return `${motorRoleLabel(assignment.role)}${auto}: ${label} on ${portText} — ${MOTOR_ACTIONS[assignment.role]}`;
    });
    steps.push({
      title: 'Test the motors one at a time',
      detail:
        'In the Devices window, run each motor briefly. Stop at once if a wheel hits a stop or a part binds.',
      items: motorItems,
    });
  }

  const sensors = entries.filter((entry) => entry.part.category === 'sensor');
  if (sensors.length > 0) {
    const sensorItems = sensors.map((entry) => {
      const label = displayLabel(entry.placed, entry.part);
      let portText = '';
      if (entry.part.port) {
        const n = portNumber(entry.placed.port);
        portText = n ? ` on Port ${n}` : ' (no Brain port set)';
      } else if (entry.part.id === 'bumper') {
        portText = v5 ? ' (V5 3-wire port, not set in Builder)' : ' (3-wire input, not in IQ code)';
      }
      const action =
        SENSOR_ACTIONS[entry.part.id] ?? 'Change its input and check that the reading changes in the Devices window.';
      return `${label}${portText} — ${entry.part.name}: ${action}`;
    });
    steps.push({
      title: 'Test each sensor',
      detail: 'Keep the Devices window open. Move or press each sensor and watch its value change.',
      items: sensorItems,
    });
  }

  const finalTitle =
    checkCount > 0
      ? 'Fix the robot check items before the first run'
      : !hasParts
        ? 'Add robot parts first'
        : assignments.length === 0
          ? 'Add a motor before the first run'
          : 'Ready for the first run';
  const finalDetail =
    checkCount > 0
      ? 'Fix the errors and warnings in the Robot check section above, then print a new sheet. Run the first program with the wheels off the ground.'
      : !hasParts
        ? 'Add parts in the Builder, set their Brain ports, and print a new sheet.'
        : assignments.length === 0
          ? 'Add a motor to the robot, set its Brain port, and print a new sheet. A robot with no motors cannot move.'
          : 'The robot check found no problems. Keep this sheet with the robot and test one part at a time.';
  steps.push({ title: finalTitle, detail: finalDetail, items: [] });

  return steps;
}

/** Build the data shown on the printable wiring map and first-test sheet. */
export function buildWiringSheet(robot: Robot): WiringSheet {
  const platform = robotPlatform(robot);
  const maxPorts = platform === 'v5' ? V5_PORT_COUNT : PORT_COUNT;
  const hardware = resolveHardware(robot.hardware, platform);
  const assignments = resolveMotorRoles(robot);
  const assignmentById = new Map(assignments.map((assignment) => [assignment.placed.id, assignment]));
  const entries = robot.parts
    .map((placed, index) => ({ placed, part: getPart(placed.partId), index }))
    .filter((entry): entry is SheetEntry => Boolean(entry.part));

  const ports = entries
    .filter((entry) => entry.part.port)
    .map((entry) => {
      const n = portNumber(entry.placed.port);
      const assignment = assignmentById.get(entry.placed.id);
      let role = '';
      if (assignment) {
        role = motorRoleLabel(assignment.role);
        if (assignment.auto && assignment.role !== 'unused') role += ' (auto)';
      }
      return {
        port: n || null,
        label: displayLabel(entry.placed, entry.part),
        partId: entry.placed.id,
        partName: entry.part.name,
        role,
        index: entry.index,
      };
    })
    .sort((a, b) => (a.port ?? 999) - (b.port ?? 999) || a.index - b.index)
    .map(({ index: _index, ...row }) => row);

  const usedPorts = new Set(ports.filter((row) => row.port !== null).map((row) => row.port as number));
  const freePorts = Array.from({ length: maxPorts }, (_, i) => i + 1).filter((n) => !usedPorts.has(n));
  const otherParts = entries
    .filter((entry) => !entry.part.port)
    .map((entry) => ({
      label: displayLabel(entry.placed, entry.part),
      partName: entry.part.name,
      typeLabel: CATEGORY_META[entry.part.category].label,
    }));
  const checks = checkRobot(robot).map(({ level, title, detail }) => ({ level, title, detail }));

  return {
    robotName: robot.name.trim() || 'Untitled Robot',
    platform,
    platformLabel: platformTitle(platform),
    counts: robotCounts(robot),
    maxPorts,
    drive: {
      wheelSize: hardware.wheelSize,
      trackWidth: hardware.trackWidth,
      gearRatio: hardware.gearRatio,
      cartridge:
        platform === 'v5' ? MOTOR_CARTRIDGES[hardware.cartridge].label : 'IQ Smart Motor (built-in gearing)',
      reversed: reversedLabel(hardware),
    },
    ports,
    freePorts,
    otherParts,
    checks,
    steps: buildSteps(platform, entries, assignments, ports, checks.length),
  };
}
