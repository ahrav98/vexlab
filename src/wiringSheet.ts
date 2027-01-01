import { robotPlatform } from './codegen';
import { MOTOR_CARTRIDGES, resolveHardware, reversedLabel } from './hardware';
import { CATEGORY_META, COLS, PARTS, PORT_COUNT, ROWS, V5_PORT_COUNT, dims, getPart, isThreeWirePart, robotCounts, threeWirePortLetter } from './parts';
import { checkRobot, motorRoleLabel, portNumber, resolveMotorRoles } from './robotCheck';
import type { MotorAssignment } from './robotCheck';
import type { Category, MotorRole, Part, PlacedPart, Platform, Robot, Rotation } from './types';

// Print colors for the sheet diagram and legend. The app UI uses one accent, but the printed
// sheet needs distinct part-type colors so the legend means something on paper.
const SHEET_COLORS: Record<Category, string> = {
  control: '#3d4652',
  controller: '#5b6470',
  motor: '#9f1024',
  sensor: '#146c43',
  power: '#8a5200',
  motion: '#6b6258',
  structure: '#7a7266',
};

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
  /** 3-wire port note for the Bumper Switch, or empty for other parts. */
  wireLabel: string;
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

/** One row of the build list: all placed parts with the same part id. */
export interface WiringBuildItem {
  partId: string;
  partName: string;
  kit: string;
  categoryLabel: string;
  quantity: number;
  /** Labels of the placed parts, in grid order. */
  labels: string[];
}

/** One placed part as drawn in the printable robot picture. */
export interface WiringLayoutPart {
  id: string;
  partId: string;
  partName: string;
  label: string;
  /** Top-left grid cell. */
  x: number;
  y: number;
  /** Size in grid cells after rotation. */
  w: number;
  h: number;
  rotation: Rotation;
  color: string;
  categoryLabel: string;
  port: number | null;
  /** Short badge text: L, R, ARM, IN, or —. Empty for non-motors. */
  role: string;
  /** Full motor role text for the picture title and legend. */
  roleLabel: string;
  /** 3-wire port badge for a V5 Bumper Switch, or empty. */
  wireLabel: string;
}

export interface WiringSheet {
  robotName: string;
  platform: Platform;
  platformLabel: string;
  counts: { parts: number; motors: number; sensors: number };
  /** Counts of placed parts grouped by part id, in library order. */
  buildList: WiringBuildItem[];
  /** Placed parts with grid positions, sizes, ports, and roles for the robot picture. */
  layout: WiringLayoutPart[];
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

const TURN_TEST = 'Turn it by hand; the heading changes.';
const DISTANCE_TEST = 'Move a hand in front; the distance reading changes.';
const OPTICAL_TEST = 'Change the light or color; the reading changes.';

const SENSOR_ACTIONS: Record<string, string> = {
  'v5-inertial': TURN_TEST,
  'iq-gyro': TURN_TEST,
  'v5-distance': DISTANCE_TEST,
  'iq-distance': DISTANCE_TEST,
  'v5-optical': OPTICAL_TEST,
  'iq-optical': OPTICAL_TEST,
  'v5-rotation': 'Turn the shaft; the position changes.',
  'v5-gps': 'Move the robot; the position changes.',
  'v5-vision': 'Show a colored object; the camera sees it.',
  'iq-touch': 'Press it; the value changes.',
  'iq-bumper': 'Press it; the switch value changes.',
  bumper: 'Press it; the switch value changes.',
};
const SENSOR_FALLBACK_ACTION = 'Change the input; the reading changes in the Devices window.';

const MOTOR_ACTIONS: Record<MotorRole, string> = {
  left: 'run it forward and check that the left wheel rolls the robot forward',
  right: 'run it forward and check that the right wheel rolls the robot forward',
  arm: 'run it and check that the arm moves up and down',
  intake: 'run it and check that the intake moves',
  unused: 'skip it; the generated code does not use this motor',
};

/** Short badge text used in the robot picture. */
const ROLE_BADGE: Record<MotorRole, string> = {
  left: 'L',
  right: 'R',
  arm: 'ARM',
  intake: 'IN',
  unused: '—',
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
      const details = [entry.part.name];
      if (entry.part.port) {
        const n = portNumber(entry.placed.port);
        details.push(n ? `Port ${n}` : 'no Brain port set');
      } else if (isThreeWirePart(entry.part)) {
        if (v5) {
          const wire = threeWirePortLetter(entry.placed.threeWirePort);
          details.push(wire ? `3-wire port ${wire.toUpperCase()}` : '3-wire port A (default)');
        } else {
          details.push('not in IQ code');
        }
      }
      const action = SENSOR_ACTIONS[entry.part.id] ?? SENSOR_FALLBACK_ACTION;
      return `${label} (${details.join(', ')}): ${action}`;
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
    .map((entry) => {
      let wireLabel = '';
      if (isThreeWirePart(entry.part)) {
        if (platform === 'v5') {
          const wire = threeWirePortLetter(entry.placed.threeWirePort);
          wireLabel = wire ? `Port ${wire.toUpperCase()}` : 'Port A (default)';
        } else {
          wireLabel = 'Not in IQ code';
        }
      }
      return {
        label: displayLabel(entry.placed, entry.part),
        partName: entry.part.name,
        typeLabel: CATEGORY_META[entry.part.category].label,
        wireLabel,
      };
    });
  const checks = checkRobot(robot).map(({ level, title, detail }) => ({ level, title, detail }));

  // Build list: group all placed parts by part id, in the same order as the part library.
  const partOrder = new Map(PARTS.map((part, index) => [part.id, index]));
  const buildMap = new Map<string, WiringBuildItem>();
  for (const entry of entries) {
    const meta = CATEGORY_META[entry.part.category];
    const label = displayLabel(entry.placed, entry.part);
    const item = buildMap.get(entry.part.id);
    if (item) {
      item.quantity += 1;
      item.labels.push(label);
    } else {
      buildMap.set(entry.part.id, {
        partId: entry.part.id,
        partName: entry.part.name,
        kit: entry.part.kit,
        categoryLabel: meta.label,
        quantity: 1,
        labels: [label],
      });
    }
  }
  const buildList = [...buildMap.values()].sort(
    (a, b) => (partOrder.get(a.partId) ?? 9999) - (partOrder.get(b.partId) ?? 9999) || a.partName.localeCompare(b.partName),
  );

  // Robot picture: one grid-aligned rectangle per placed part, with its rotated size.
  const layout: WiringLayoutPart[] = entries.map((entry) => {
    const { w, h } = dims(entry.part, entry.placed.rotation);
    const meta = CATEGORY_META[entry.part.category];
    const assignment = assignmentById.get(entry.placed.id);
    let wireLabel = '';
    if (isThreeWirePart(entry.part) && platform === 'v5') {
      const wire = threeWirePortLetter(entry.placed.threeWirePort);
      wireLabel = `3W ${wire ? wire.toUpperCase() : 'A'}`;
    }
    return {
      id: entry.placed.id,
      partId: entry.part.id,
      partName: entry.part.name,
      label: displayLabel(entry.placed, entry.part),
      x: Math.max(0, Math.min(COLS - w, Math.round(entry.placed.x))),
      y: Math.max(0, Math.min(ROWS - h, Math.round(entry.placed.y))),
      w,
      h,
      rotation: entry.placed.rotation,
      color: SHEET_COLORS[entry.part.category],
      categoryLabel: meta.label,
      port: entry.part.port ? portNumber(entry.placed.port) || null : null,
      role: assignment ? ROLE_BADGE[assignment.role] : '',
      roleLabel: assignment
        ? `${motorRoleLabel(assignment.role)}${assignment.auto && assignment.role !== 'unused' ? ' (auto)' : ''}`
        : '',
      wireLabel,
    };
  });

  return {
    robotName: robot.name.trim() || 'Untitled Robot',
    platform,
    platformLabel: platformTitle(platform),
    counts: robotCounts(robot),
    buildList,
    layout,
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
