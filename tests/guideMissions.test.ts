import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GUIDE_DEFAULT_MISSION,
  GUIDE_DISTANCE_SENSOR_IDS,
  GUIDE_EXAMPLE_REQUEST,
  GUIDE_MISSIONS,
  GUIDE_MISSION_KEY,
  GUIDE_STEPS,
  PATH_PROGRAM_REQUEST_PREFIX,
  autoSetupDriveRobot,
  brokenExampleProgram,
  getGuideMission,
  guideDistanceSensors,
  guideDryRunProgram,
  guideFacts,
  guidePlanFacts,
  guideProgress,
  guideStopSensors,
  isMissionId,
  loadGuideMission,
  missionProgress,
  programHasCodeProblems,
  programHasDistanceStop,
  programHasMatchShape,
  programHasSensorStop,
  programIsFixed,
  saveGuideMission,
} from '../src/guide.ts';
import type { GuideStorage, MissionId } from '../src/guide.ts';
import { checkCode } from '../src/codeCheck.ts';
import { localFixCode } from '../src/localFix.ts';
import { defaultPathPlan } from '../src/pathPlan.ts';
import { savePathBook } from '../src/pathStore.ts';
import { getPart } from '../src/parts.ts';
import type { Robot, SavedProgram } from '../src/types.ts';
import { iqRobot, mkPart, mkRobot } from './helpers.ts';

function memoryStorage(initial: Record<string, string> = {}): GuideStorage & { dump: () => Record<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, String(value));
    },
    removeItem: (key) => {
      data.delete(key);
    },
    dump: () => Object.fromEntries(data),
  };
}

const SIGNAL_CODE = 'from vex import *\nbrain = Brain()\nwait(1, SECONDS)\n';

const SENSOR_STOP_CODE = [
  'from vex import *',
  'distance = Distance(Ports.PORT3)',
  'while distance.object_distance(MM) > 100:',
  '    drivetrain.drive(FORWARD)',
  'drivetrain.stop()',
].join('\n');

const WAIT_SENSOR_CODE = ['from vex import *', 'bumper = Bumper(Ports.PORT2)', 'while not bumper.pressing():', '    wait(20, MSEC)'].join(
  '\n',
);

const BUMPER_STOP_CODE = [
  'from vex import *',
  'brain = Brain()',
  'bumper = Bumper(brain.three_wire_port.a)',
  'drivetrain = DriveTrain(left_motor, right_motor)',
  'drivetrain.drive(FORWARD)',
  'while not bumper.pressing():',
  '    wait(20, MSEC)',
  'drivetrain.stop()',
].join('\n');

const MATCH_CODE = [
  'from vex import *',
  'left = Motor(Ports.PORT1)',
  'right = Motor(Ports.PORT2)',
  'controller = Controller(PRIMARY)',
  '',
  'def autonomous():',
  '    drivetrain.drive_for(FORWARD, 2, INCHES)',
  '',
  'def driver_control():',
  '    while True:',
  '        left.set_velocity(controller.axis3.position(), PERCENT)',
  '        left.spin(FORWARD)',
  '        wait(20, MSEC)',
  '',
  'competition = Competition(driver_control, autonomous)',
].join('\n');

const AUTO_ONLY_CODE = ['from vex import *', 'drivetrain.drive_for(FORWARD, 12, INCHES)'].join('\n');

const JOYSTICK_ONLY_CODE = [
  'from vex import *',
  'while True:',
  '    left.set_velocity(controller.axis3.position(), PERCENT)',
  '    left.spin(FORWARD)',
  '    wait(20, MSEC)',
].join('\n');

function program(name: string, code: string, platform: 'v5' | 'iq' = 'v5'): SavedProgram {
  return {
    id: `prog-${name}`,
    name,
    code,
    platform,
    request: '',
    createdAt: 1700000000000,
  };
}

/** V5 Brain, two drive motors (ports 1 and 2, Left and Right roles), two wheels, and a Distance Sensor. */
function sensorStopRobot(opts: { roles?: boolean; sensorPort?: string; sensor?: string } = {}): Robot {
  const roles = opts.roles ?? true;
  const sensorPort = opts.sensorPort ?? '3';
  const sensor = opts.sensor ?? 'v5-distance';
  return mkRobot('Sensor bot', [
    mkPart('v5-brain', { id: 'brain' }),
    mkPart('v5-motor', { id: 'left', port: '1', role: roles ? 'left' : undefined, label: 'Left drive' }),
    mkPart('v5-motor', { id: 'right', port: '2', role: roles ? 'right' : undefined, label: 'Right drive' }),
    mkPart('wheel', { id: 'wheel-l', x: 1, y: 4 }),
    mkPart('wheel', { id: 'wheel-r', x: 5, y: 4 }),
    mkPart(sensor, { id: 'sensor', port: sensorPort }),
  ]);
}

/** V5 Brain, two V5 drive motors (ports 1 and 2, Left and Right roles), and two wheels. */
function matchRobot(opts: { roles?: boolean } = {}): Robot {
  const roles = opts.roles ?? true;
  return mkRobot('Match bot', [
    mkPart('v5-brain', { id: 'brain' }),
    mkPart('v5-motor', { id: 'left', port: '1', role: roles ? 'left' : undefined, label: 'Left drive' }),
    mkPart('v5-motor', { id: 'right', port: '2', role: roles ? 'right' : undefined, label: 'Right drive' }),
    mkPart('wheel', { id: 'wheel-l', x: 1, y: 4 }),
    mkPart('wheel', { id: 'wheel-r', x: 5, y: 4 }),
  ]);
}

/** IQ Brain, two IQ motors, two wheels, and an IQ Distance Sensor. */
function iqMissionRobot(opts: { roles?: boolean; leftPort?: string; rightPort?: string } = {}): Robot {
  const roles = opts.roles ?? false;
  return mkRobot('IQ Mission bot', [
    mkPart('iq-brain', { id: 'iqbrain' }),
    mkPart('iq-motor', { id: 'iqleft', port: opts.leftPort ?? '1', role: roles ? 'left' : undefined, label: 'Left drive' }),
    mkPart('iq-motor', { id: 'iqright', port: opts.rightPort ?? '2', role: roles ? 'right' : undefined, label: 'Right drive' }),
    mkPart('wheel', { id: 'wheel-l', x: 1, y: 6 }),
    mkPart('wheel', { id: 'wheel-r', x: 4, y: 6 }),
    mkPart('iq-distance', { id: 'iqdistance', port: '3' }),
  ]);
}

test('GUIDE_MISSIONS has seven missions with unique ids, real steps, and valid next missions', () => {
  assert.deepEqual(
    GUIDE_MISSIONS.map((mission) => mission.id),
    ['first', 'sensor', 'distance', 'iq', 'match', 'plan', 'fix'],
  );
  assert.equal(GUIDE_DEFAULT_MISSION, 'first');
  const first = getGuideMission('first');
  assert.deepEqual(
    first.steps.map((step) => step.id),
    ['brain', 'drive', 'ports', 'code', 'dryrun'],
  );
  assert.equal(first.steps, GUIDE_STEPS, 'first robot mission keeps the original steps');
  assert.deepEqual(
    getGuideMission('distance').steps.map((step) => step.id),
    ['distance-add', 'distance-drive', 'distance-ports', 'distance-code', 'distance-dryrun'],
  );
  assert.deepEqual(
    getGuideMission('plan').steps.map((step) => step.id),
    ['plan-robot', 'plan-ports', 'plan-route', 'plan-code', 'plan-dryrun'],
  );
  assert.deepEqual(
    getGuideMission('fix').steps.map((step) => step.id),
    ['fix-robot', 'fix-ports', 'fix-code', 'fix-dryrun'],
  );

  for (const mission of GUIDE_MISSIONS) {
    assert.ok(mission.title.length > 2, `${mission.id} needs a short title`);
    assert.ok(mission.goal.length > 10, `${mission.id} needs a goal`);
    assert.ok(mission.steps.length >= 4, `${mission.id} needs several steps`);
    assert.ok(mission.steps.length <= 6, `${mission.id} must fit the step dots`);
    const ids = mission.steps.map((step) => step.id);
    assert.equal(new Set(ids).size, ids.length, `${mission.id} step ids must be unique`);
    for (const step of mission.steps) {
      assert.ok(step.title.length > 3);
      assert.ok(step.summary.length > 20);
    }
    if (mission.next) {
      assert.ok(isMissionId(mission.next), `${mission.id} points to a real mission`);
      assert.notEqual(mission.next, mission.id, `${mission.id} does not suggest itself`);
    }
  }
});

test('getGuideMission and isMissionId handle known and unknown ids', () => {
  assert.equal(isMissionId('sensor'), true);
  assert.equal(isMissionId('distance'), true);
  assert.equal(isMissionId('iq'), true);
  assert.equal(isMissionId('match'), true);
  assert.equal(isMissionId('plan'), true);
  assert.equal(isMissionId('fix'), true);
  assert.equal(isMissionId('first'), true);
  assert.equal(isMissionId('nope'), false);
  assert.equal(isMissionId(''), false);
  assert.equal(isMissionId(null), false);
  assert.equal(getGuideMission('match').title, 'Match program');
  assert.equal(getGuideMission('distance').title, 'Distance stop');
  assert.equal(getGuideMission('plan').title, 'Path planner');
  assert.equal(getGuideMission('fix').title, 'Fix a program');
  assert.equal(getGuideMission('unknown' as MissionId).id, 'first');
});

test('guide mission storage remembers the pick and falls back safely', () => {
  const storage = memoryStorage();
  assert.equal(loadGuideMission(storage), 'first');
  assert.equal(saveGuideMission('iq', storage), true);
  assert.equal(storage.dump()[GUIDE_MISSION_KEY], 'iq');
  assert.equal(loadGuideMission(storage), 'iq');
  assert.equal(saveGuideMission('match', storage), true);
  assert.equal(loadGuideMission(storage), 'match');

  const bad = memoryStorage({ [GUIDE_MISSION_KEY]: 'unknown-mission' });
  assert.equal(loadGuideMission(bad), 'first');

  const blocked: GuideStorage = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  assert.equal(loadGuideMission(blocked), 'first');
  assert.equal(saveGuideMission('sensor', blocked), false);
  assert.equal(loadGuideMission(null), 'first');
  assert.equal(saveGuideMission('sensor', null), false);
  // Node has no localStorage; the default path must be safe too.
  assert.equal(loadGuideMission(), 'first');
});

test('guideStopSensors offers real parts for V5 and IQ', () => {
  const v5 = guideStopSensors('v5');
  const iq = guideStopSensors('iq');
  assert.deepEqual(
    v5.map((sensor) => sensor.partId),
    ['v5-distance', 'v5-optical', 'bumper'],
  );
  assert.deepEqual(
    iq.map((sensor) => sensor.partId),
    ['iq-distance', 'iq-optical', 'iq-bumper'],
  );
  for (const sensor of [...v5, ...iq]) {
    assert.ok(getPart(sensor.partId), `${sensor.partId} must exist in the part library`);
    assert.ok(sensor.label.length > 3);
  }
});

test('guideDistanceSensors offers the Distance Sensor for the robot kit first', () => {
  assert.deepEqual(GUIDE_DISTANCE_SENSOR_IDS, ['v5-distance', 'iq-distance']);
  const v5 = guideDistanceSensors('v5');
  const iq = guideDistanceSensors('iq');
  assert.deepEqual(v5.map((sensor) => sensor.partId), ['v5-distance', 'iq-distance']);
  assert.deepEqual(iq.map((sensor) => sensor.partId), ['iq-distance', 'v5-distance']);
  for (const sensor of [...v5, ...iq]) {
    assert.ok(getPart(sensor.partId), `${sensor.partId} must exist in the part library`);
    assert.ok(sensor.label.length > 3);
  }
});

test('guideFacts counts parts, sensors, and programs', () => {
  const empty = guideFacts(mkRobot('My First Robot', []));
  assert.equal(empty.kit, 'v5');
  assert.equal(empty.platform, 'v5');
  assert.equal(empty.hasBrain, false);
  assert.equal(empty.motors, 0);
  assert.equal(empty.stopSensors, 0);
  assert.equal(empty.programs, 0);

  const robot = sensorStopRobot();
  robot.parts.push(mkPart('bumper', { id: 'bumper' }));
  robot.programs = [
    program('stop', SENSOR_STOP_CODE),
    program('wait', WAIT_SENSOR_CODE),
    program('match', MATCH_CODE),
  ];
  const facts = guideFacts(robot);
  assert.equal(facts.kit, 'v5');
  assert.equal(facts.platform, 'v5');
  assert.equal(facts.hasBrain, true);
  assert.equal(facts.hasV5Brain, true);
  assert.equal(facts.motors, 2);
  assert.equal(facts.v5Motors, 2);
  assert.equal(facts.iqMotors, 0);
  assert.equal(facts.wheels, 2);
  assert.equal(facts.stopSensors, 2);
  assert.equal(facts.sensorPorts, 2, 'Distance Sensor on a port and Bumper Switch on 3-wire port A');
  assert.equal(facts.programs, 3);
  assert.equal(facts.sensorPrograms, 1);
  assert.equal(facts.matchPrograms, 1);
  assert.equal(facts.iqPrograms, 0);

  const noPort = guideFacts(sensorStopRobot({ sensorPort: '' }));
  assert.equal(noPort.stopSensors, 1);
  assert.equal(noPort.sensorPorts, 0, 'a smart-port sensor needs a port number');

  const iq = guideFacts(iqMissionRobot());
  assert.equal(iq.kit, 'iq');
  assert.equal(iq.platform, 'iq');
  assert.equal(iq.hasIqBrain, true);
  assert.equal(iq.iqMotors, 2);
  assert.equal(iq.stopSensors, 1);
  assert.equal(iq.sensorPorts, 1);
});

test('program shape helpers read sensor stops and match programs', () => {
  assert.equal(programHasSensorStop(SENSOR_STOP_CODE), true);
  assert.equal(programHasSensorStop(WAIT_SENSOR_CODE), false, 'a wait until a sensor is not a drive until it');
  assert.equal(programHasSensorStop(AUTO_ONLY_CODE), false);
  assert.equal(programHasSensorStop(SIGNAL_CODE), false);
  assert.equal(programHasSensorStop(''), false);

  assert.equal(programHasMatchShape(MATCH_CODE), true);
  assert.equal(programHasMatchShape(AUTO_ONLY_CODE), false, 'needs a driver-control loop');
  assert.equal(programHasMatchShape(JOYSTICK_ONLY_CODE), false, 'needs an autonomous move');
  assert.equal(programHasMatchShape(SENSOR_STOP_CODE), false);
  assert.equal(programHasMatchShape(''), false);
});

test('program shape helpers tell a Distance Sensor stop from other sensor stops', () => {
  assert.equal(programHasDistanceStop(SENSOR_STOP_CODE), true);
  assert.equal(programHasSensorStop(BUMPER_STOP_CODE), true);
  assert.equal(programHasDistanceStop(BUMPER_STOP_CODE), false, 'a Bumper Switch is not a Distance Sensor');
  assert.equal(programHasDistanceStop(WAIT_SENSOR_CODE), false, 'a wait loop does not drive');
  assert.equal(programHasDistanceStop(AUTO_ONLY_CODE), false);
  assert.equal(programHasDistanceStop(SIGNAL_CODE), false);
  assert.equal(programHasDistanceStop(''), false);
});

test('sensor stop mission checks a sensor, drive base, ports, a sensor program, and a dry run', () => {
  const empty = missionProgress('sensor', mkRobot('My First Robot', []));
  assert.equal(empty.mission, 'sensor');
  assert.equal(empty.total, 5);
  assert.deepEqual(empty.done, [false, false, false, false, false]);
  assert.equal(empty.current, 0);
  assert.equal(empty.allDone, false);

  // No sensor yet, but the drive base is ready.
  const driveOnly = mkRobot('Drive only', [
    mkPart('v5-brain', { id: 'brain' }),
    mkPart('v5-motor', { id: 'left', port: '1', role: 'left' }),
    mkPart('v5-motor', { id: 'right', port: '2', role: 'right' }),
    mkPart('wheel', { id: 'w1' }),
    mkPart('wheel', { id: 'w2' }),
  ]);
  const beforeSensor = missionProgress('sensor', driveOnly);
  assert.deepEqual(beforeSensor.done, [false, true, false, false, false]);
  assert.equal(beforeSensor.current, 0);

  const withSensor = missionProgress('sensor', sensorStopRobot());
  assert.deepEqual(withSensor.done, [true, true, true, false, false]);
  assert.equal(withSensor.completed, 3);
  assert.equal(withSensor.current, 3);
  assert.equal(withSensor.next, 3);

  // A smart-port sensor without a port does not finish the ports step.
  const unplugged = missionProgress('sensor', sensorStopRobot({ sensorPort: '' }));
  assert.equal(unplugged.done[0], true);
  assert.equal(unplugged.done[2], false);
  assert.equal(unplugged.current, 2);

  // Auto drive roles are not enough; the user sets Left and Right.
  const autoRoles = missionProgress('sensor', sensorStopRobot({ roles: false }));
  assert.equal(autoRoles.done[2], false);

  // The V5 Bumper Switch counts as ready on 3-wire port A.
  const bumper = missionProgress('sensor', sensorStopRobot({ sensor: 'bumper', sensorPort: '' }));
  assert.equal(bumper.done[0], true);
  assert.equal(bumper.done[2], true);

  // An IQ robot can run the sensor mission with IQ parts.
  const iqSetup = autoSetupDriveRobot(iqMissionRobot());
  assert.equal(iqSetup.changed, true);
  const iqProgress = missionProgress('sensor', iqSetup.robot);
  assert.deepEqual(iqProgress.done, [true, true, true, false, false]);

  // A saved drive-until-sensor program finishes the code step; a plain program does not.
  const plain = sensorStopRobot();
  plain.programs = [program('plain', SIGNAL_CODE)];
  assert.equal(missionProgress('sensor', plain).done[3], false);

  const coded = sensorStopRobot();
  coded.programs = [program('stop', SENSOR_STOP_CODE)];
  const afterCode = missionProgress('sensor', coded);
  assert.deepEqual(afterCode.done, [true, true, true, true, false]);
  assert.equal(afterCode.current, 4);

  // Only a dry run of the sensor-stop program finishes the last step.
  const finished = missionProgress('sensor', coded, { dryRunDone: true, dryRunProgramId: 'prog-stop' });
  assert.deepEqual(finished.done, [true, true, true, true, true]);
  assert.equal(finished.completed, 5);
  assert.equal(finished.next, null);
  assert.equal(finished.allDone, true);

  const both = sensorStopRobot();
  both.programs = [program('plain', SIGNAL_CODE), program('stop', SENSOR_STOP_CODE)];
  assert.equal(
    missionProgress('sensor', both, { dryRunDone: true, dryRunProgramId: 'prog-plain' }).done[4],
    false,
    'a dry run of an unrelated program does not finish the sensor dry run step',
  );
  assert.equal(
    missionProgress('sensor', both, { dryRunDone: true }).done[4],
    false,
    'a preview with no saved program does not finish the sensor dry run step',
  );
  assert.equal(missionProgress('sensor', both, { dryRunDone: true, dryRunProgramId: 'prog-stop' }).done[4], true);
});

test('IQ robot mission follows IQ parts, IQ ports, IQ programs, and a dry run', () => {
  const v5 = missionProgress('iq', mkRobot('V5 bot', matchRobot().parts));
  assert.equal(v5.mission, 'iq');
  assert.equal(v5.total, 5);
  assert.deepEqual(v5.done, [false, false, false, false, false]);

  // IQ robot with motors but no drive roles yet.
  const base = missionProgress('iq', iqMissionRobot());
  assert.deepEqual(base.done, [true, true, false, false, false]);
  assert.equal(base.current, 2);

  // The guide auto-setup sets IQ motor ports 1 and 2 and explicit Left/Right roles.
  const setup = autoSetupDriveRobot(iqMissionRobot());
  assert.equal(setup.changed, true);
  assert.equal(missionProgress('iq', setup.robot).done[2], true);

  // The auto setup needs two IQ motors; one wheel short keeps step 2 open.
  const oneWheel = iqMissionRobot();
  oneWheel.parts = oneWheel.parts.filter((part) => part.id !== 'wheel-r');
  const oneWheelProgress = missionProgress('iq', oneWheel);
  assert.equal(oneWheelProgress.done[1], false);

  // IQ smart ports only go from 1 to 12.
  const badPorts = missionProgress('iq', iqMissionRobot({ roles: true, leftPort: '13', rightPort: '14' }));
  assert.equal(badPorts.done[1], true);
  assert.equal(badPorts.done[2], false, 'ports above 12 are not IQ smart ports');

  // Saved IQ code, or an AI chat on this robot, finishes the code step.
  const coded = iqMissionRobot({ roles: true });
  coded.programs = [program('v5 code', AUTO_ONLY_CODE, 'v5')];
  assert.equal(missionProgress('iq', coded).done[3], false, 'V5 code does not count as IQ code');

  coded.programs = [program('iq code', AUTO_ONLY_CODE, 'iq')];
  const withIqCode = missionProgress('iq', coded);
  assert.deepEqual(withIqCode.done, [true, true, true, true, false]);

  assert.equal(missionProgress('iq', iqMissionRobot({ roles: true }), { hasChat: true }).done[3], true);

  const finished = missionProgress('iq', coded, { dryRunDone: true });
  assert.equal(finished.allDone, true);
  assert.equal(finished.next, null);
});

test('match mission needs a V5 robot, ports and roles, a match program, and a dry run', () => {
  const empty = missionProgress('match', mkRobot('My First Robot', []));
  assert.equal(empty.mission, 'match');
  assert.equal(empty.total, 4);
  assert.deepEqual(empty.done, [false, false, false, false]);

  // An IQ robot cannot finish the V5 match steps.
  const iq = missionProgress('match', iqMissionRobot({ roles: true }));
  assert.deepEqual(iq.done, [false, false, false, false]);

  // A V5 robot with auto roles only has no explicit drive pair yet.
  const autoOnly = missionProgress('match', matchRobot({ roles: false }));
  assert.equal(autoOnly.done[0], true);
  assert.equal(autoOnly.done[1], false, 'drive roles must be set by the user');

  const ready = missionProgress('match', matchRobot());
  assert.deepEqual(ready.done, [true, true, false, false]);
  assert.equal(ready.current, 2);

  // A plain or autonomous-only program does not count as a match program.
  const plain = matchRobot();
  plain.programs = [program('plain', SIGNAL_CODE), program('auto', AUTO_ONLY_CODE)];
  assert.equal(missionProgress('match', plain).done[2], false);

  const withMatch = matchRobot();
  withMatch.programs = [program('match', MATCH_CODE)];
  const afterCode = missionProgress('match', withMatch);
  assert.deepEqual(afterCode.done, [true, true, true, false]);
  assert.equal(afterCode.current, 3);

  const finished = missionProgress('match', withMatch, { dryRunDone: true });
  assert.deepEqual(finished.done, [true, true, true, true]);
  assert.equal(finished.completed, 4);
  assert.equal(finished.next, null);
  assert.equal(finished.allDone, true);
});

test('first mission progress matches guideProgress and ignores unknown missions', () => {
  const robot = matchRobot();
  robot.programs = [program('plain', SIGNAL_CODE)];
  const base = guideProgress(robot);
  const mission = missionProgress('first', robot);
  assert.equal(mission.mission, 'first');
  assert.deepEqual(mission.done, base.done);
  assert.equal(mission.completed, base.completed);
  assert.equal(mission.total, base.total);
  assert.equal(mission.current, base.current);
  assert.equal(mission.next, base.next);
  assert.equal(mission.allDone, base.allDone);

  const finished = missionProgress('first', robot, { dryRunDone: true });
  assert.equal(finished.allDone, true);
  assert.equal(finished.next, null);

  const fallback = missionProgress('unknown' as MissionId, robot);
  assert.equal(fallback.mission, 'first');
  assert.equal(fallback.total, GUIDE_STEPS.length);
});

test('distance stop mission needs a Distance Sensor, its port, a distance program, and a dry run', () => {
  const empty = missionProgress('distance', mkRobot('My First Robot', []));
  assert.equal(empty.mission, 'distance');
  assert.equal(empty.total, 5);
  assert.deepEqual(empty.done, [false, false, false, false, false]);

  const base = missionProgress('distance', sensorStopRobot());
  assert.deepEqual(base.done, [true, true, true, false, false]);
  assert.equal(base.current, 3);

  // The Distance Sensor needs a real Brain port.
  const unplugged = missionProgress('distance', sensorStopRobot({ sensorPort: '' }));
  assert.equal(unplugged.done[0], true);
  assert.equal(unplugged.done[2], false);

  // A port shared with a drive motor is not ready.
  const shared = missionProgress('distance', sensorStopRobot({ sensorPort: '1' }));
  assert.equal(shared.done[2], false);
  assert.equal(guideFacts(sensorStopRobot({ sensorPort: '1' })).distancePorts, 0);

  // A Bumper Switch can stop a robot, but it does not finish the Distance stop mission.
  const bumperOnly = missionProgress('distance', sensorStopRobot({ sensor: 'bumper', sensorPort: '' }));
  assert.equal(bumperOnly.done[0], false);
  assert.equal(bumperOnly.done[2], false);

  // An IQ robot can do the mission with IQ parts.
  assert.deepEqual(missionProgress('distance', iqMissionRobot({ roles: true })).done, [true, true, true, false, false]);

  // A plain program, a Bumper Switch stop, or a wait loop does not count as a distance stop.
  const plain = sensorStopRobot();
  plain.programs = [
    program('plain', SIGNAL_CODE),
    program('bumper', BUMPER_STOP_CODE),
    program('wait', WAIT_SENSOR_CODE),
  ];
  assert.equal(missionProgress('distance', plain).done[3], false);

  const coded = sensorStopRobot();
  coded.programs = [program('stop', SENSOR_STOP_CODE)];
  const afterCode = missionProgress('distance', coded);
  assert.deepEqual(afterCode.done, [true, true, true, true, false]);
  assert.equal(afterCode.current, 4);

  const finished = missionProgress('distance', coded, { dryRunDone: true, dryRunProgramId: 'prog-stop' });
  assert.deepEqual(finished.done, [true, true, true, true, true]);
  assert.equal(finished.completed, 5);
  assert.equal(finished.next, null);
  assert.equal(finished.allDone, true);

  // A dry run of another program does not finish the distance dry run step.
  const both = sensorStopRobot();
  both.programs = [program('plain', SIGNAL_CODE), program('stop', SENSOR_STOP_CODE)];
  assert.deepEqual(missionProgress('distance', both, { dryRunDone: true, dryRunProgramId: 'prog-plain' }).done, [
    true,
    true,
    true,
    true,
    false,
  ]);
  assert.equal(missionProgress('distance', both, { dryRunDone: true, dryRunProgramId: 'prog-stop' }).allDone, true);

  // The mission also works on an IQ robot with IQ code.
  const iqCoded = iqMissionRobot({ roles: true });
  iqCoded.programs = [program('iq-stop', SENSOR_STOP_CODE, 'iq')];
  assert.equal(missionProgress('distance', iqCoded, { dryRunDone: true, dryRunProgramId: 'prog-iq-stop' }).allDone, true);
});

test('auto setup keeps the Brain port of a sensor that is already on the robot', () => {
  const robot = mkRobot('Sensor first', [
    mkPart('v5-brain', { id: 'brain' }),
    mkPart('v5-distance', { id: 'sensor', port: '1' }),
    mkPart('v5-motor', { id: 'left', port: '2' }),
    mkPart('v5-motor', { id: 'right', port: '3' }),
    mkPart('wheel', { id: 'w1' }),
    mkPart('wheel', { id: 'w2' }),
  ]);
  const setup = autoSetupDriveRobot(robot);
  assert.equal(setup.changed, true);
  const left = setup.robot.parts.find((part) => part.id === 'left');
  const right = setup.robot.parts.find((part) => part.id === 'right');
  const sensor = setup.robot.parts.find((part) => part.id === 'sensor');
  assert.equal(left?.port, '2');
  assert.equal(right?.port, '3');
  assert.equal(left?.role, 'left');
  assert.equal(right?.role, 'right');
  assert.equal(sensor?.port, '1', 'the Distance Sensor keeps Port 1');
  assert.deepEqual(missionProgress('distance', setup.robot).done, [true, true, true, false, false]);
});

test('plan mission needs a drive robot, a saved route, route code, and a dry run', () => {
  const empty = missionProgress('plan', mkRobot('My First Robot', []), {
    plan: { routes: 0, waypoints: 0, hasRoute: false },
  });
  assert.equal(empty.mission, 'plan');
  assert.equal(empty.total, 5);
  assert.deepEqual(empty.done, [false, false, false, false, false]);

  const robot = matchRobot();
  const started = missionProgress('plan', robot, { plan: { routes: 1, waypoints: 1, hasRoute: false } });
  assert.deepEqual(started.done, [true, true, false, false, false]);
  assert.equal(started.current, 2);

  const routeSaved = { routes: 1, waypoints: 2, hasRoute: true };
  const routed = missionProgress('plan', robot, { plan: routeSaved });
  assert.deepEqual(routed.done, [true, true, true, false, false]);
  assert.equal(routed.current, 3);

  // Only a program saved from Path planner finishes the code step.
  const plain = matchRobot();
  plain.programs = [program('plain', AUTO_ONLY_CODE, 'v5')];
  assert.equal(missionProgress('plan', plain, { plan: routeSaved }).done[3], false);

  const withRoute = matchRobot();
  withRoute.programs = [
    { ...program('route', AUTO_ONLY_CODE, 'v5'), request: `${PATH_PROGRAM_REQUEST_PREFIX} (1 waypoint, 0 turns, 30 in).` },
  ];
  assert.equal(guideFacts(withRoute).pathPrograms, 1);
  const afterCode = missionProgress('plan', withRoute, { plan: routeSaved });
  assert.deepEqual(afterCode.done, [true, true, true, true, false]);
  assert.equal(afterCode.current, 4);

  // Only a dry run of the route program, or a route dry run from Path planner, finishes the last step.
  const plainProgram = matchRobot();
  plainProgram.programs = [program('plain', AUTO_ONLY_CODE, 'v5')];
  assert.equal(
    missionProgress('plan', plainProgram, { plan: routeSaved, dryRunDone: true, dryRunProgramId: 'prog-plain' }).done[4],
    false,
  );
  assert.equal(missionProgress('plan', plainProgram, { plan: routeSaved, routeDryRun: true }).done[4], true);

  const noProgramDryRun = missionProgress('plan', withRoute, { plan: routeSaved, dryRunDone: true });
  assert.equal(noProgramDryRun.done[4], false, 'a preview with no saved program does not finish the route dry run step');
  const finished = missionProgress('plan', withRoute, {
    plan: routeSaved,
    dryRunDone: true,
    dryRunProgramId: 'prog-route',
  });
  assert.deepEqual(finished.done, [true, true, true, true, true]);
  assert.equal(finished.completed, 5);
  assert.equal(finished.next, null);
  assert.equal(finished.allDone, true);
  assert.equal(missionProgress('plan', withRoute, { plan: routeSaved, routeDryRun: true }).allDone, true);

  // Route code needs the user to set drive roles.
  const noRoles = missionProgress('plan', matchRobot({ roles: false }), { plan: routeSaved });
  assert.equal(noRoles.done[1], false);
  assert.equal(noRoles.done[2], true);
});

test('guidePlanFacts reads saved routes and field marks from the route book', () => {
  const g = globalThis as unknown as { localStorage?: unknown };
  const prior = g.localStorage;
  g.localStorage = memoryStorage();
  try {
    const robot = matchRobot();
    const fresh = guidePlanFacts(robot);
    assert.equal(fresh.routes, 1, 'a robot with no saved book starts from the default route');
    assert.equal(fresh.waypoints, 1);
    assert.equal(fresh.hasRoute, false);
    assert.equal(missionProgress('plan', robot).done[2], false);

    const plan = defaultPathPlan();
    plan.waypoints.push({ id: 'wp-2', x: 40, y: 40 });
    assert.equal(
      savePathBook(robot.id, { activeId: 'r1', routes: [{ id: 'r1', name: 'Route 1', plan }] }),
      true,
    );
    const routed = guidePlanFacts(robot);
    assert.equal(routed.routes, 1);
    assert.equal(routed.waypoints, 2);
    assert.equal(routed.hasRoute, true);
    // missionProgress reads the saved routes when no plan facts are passed.
    assert.equal(missionProgress('plan', robot).done[2], true);

    // A field mark alone also counts as a route.
    const marked = defaultPathPlan();
    marked.marks.push({ id: 'm1', kind: 'obstacle', x: 50, y: 50, w: 24, h: 24 });
    savePathBook(robot.id, { activeId: 'r1', routes: [{ id: 'r1', name: 'Route 1', plan: marked }] });
    const marks = guidePlanFacts(robot);
    assert.equal(marks.waypoints, 1);
    assert.equal(marks.hasRoute, true);
  } finally {
    if (prior === undefined) delete g.localStorage;
    else g.localStorage = prior;
  }
});

test('fix mission checks a robot, a fixed program, and a dry run', () => {
  const empty = missionProgress('fix', mkRobot('My First Robot', []));
  assert.equal(empty.mission, 'fix');
  assert.equal(empty.total, 4);
  assert.deepEqual(empty.done, [false, false, false, false]);

  const robot = mkRobot('Fix bot', [
    mkPart('v5-brain', { id: 'brain' }),
    mkPart('v5-motor', { id: 'left', port: '1', role: 'left', label: 'Left drive' }),
    mkPart('v5-motor', { id: 'right', port: '2', role: 'right', label: 'Right drive' }),
  ]);
  const ready = missionProgress('fix', robot);
  assert.deepEqual(ready.done, [true, true, false, false]);
  assert.equal(ready.current, 2);

  // Without drive roles the example is not ready, because its ports are not known.
  const noRoles = mkRobot('Fix bot', [
    mkPart('v5-brain', { id: 'brain' }),
    mkPart('v5-motor', { id: 'left', port: '1' }),
    mkPart('v5-motor', { id: 'right', port: '2' }),
  ]);
  assert.equal(missionProgress('fix', noRoles).done[1], false);
  assert.equal(brokenExampleProgram(noRoles), null);

  // The broken example has clear problems that Quick fix repairs completely.
  const example = brokenExampleProgram(robot);
  assert.ok(example);
  assert.ok(example.includes('Gyro(Ports.PORT1)'));
  const before = checkCode(robot, example);
  assert.equal(before.applicable, true);
  assert.ok(before.warnings.length >= 3, 'missing import, missing Brain, and a wrong device class');
  assert.equal(programHasCodeProblems(robot, example), true);
  const fix = localFixCode(robot, example);
  assert.equal(fix.ok, true);
  const fixedCode = fix.ok ? fix.code : '';
  assert.equal(checkCode(robot, fixedCode).applicable, true);
  assert.equal(checkCode(robot, fixedCode).warnings.length, 0);

  // A saved program with a fix record and a clean code check finishes the fix step.
  robot.programs = [{ ...program('example', example), request: GUIDE_EXAMPLE_REQUEST }];
  assert.equal(missionProgress('fix', robot).done[2], false);
  assert.equal(guideFacts(robot).brokenPrograms, 1);
  assert.equal(guideFacts(robot).fixedPrograms, 0);

  const fixedProgram: SavedProgram = {
    ...program('example', fixedCode),
    request: GUIDE_EXAMPLE_REQUEST,
    undoFix: { before: example, fixed: fixedCode },
  };
  const fixed = mkRobot('Fix bot', robot.parts.map((part) => ({ ...part })));
  fixed.programs = [fixedProgram];
  assert.equal(programIsFixed(fixed, fixedProgram), true);
  assert.equal(guideFacts(fixed).fixedPrograms, 1);
  assert.equal(guideFacts(fixed).brokenPrograms, 0);
  const afterFix = missionProgress('fix', fixed);
  assert.deepEqual(afterFix.done, [true, true, true, false]);
  assert.equal(afterFix.current, 3);

  const finished = missionProgress('fix', fixed, { dryRunDone: true, dryRunProgramId: 'prog-example' });
  assert.deepEqual(finished.done, [true, true, true, true]);
  assert.equal(finished.completed, 4);
  assert.equal(finished.next, null);
  assert.equal(finished.allDone, true);

  // A dry run of another program does not finish the fix dry run step.
  const mixed = mkRobot('Fix bot', robot.parts.map((part) => ({ ...part })));
  mixed.programs = [program('plain', SIGNAL_CODE), fixedProgram];
  assert.deepEqual(missionProgress('fix', mixed, { dryRunDone: true, dryRunProgramId: 'prog-plain' }).done, [
    true,
    true,
    true,
    false,
  ]);
  assert.equal(missionProgress('fix', mixed, { dryRunDone: true, dryRunProgramId: 'prog-example' }).allDone, true);

  // A manual fix in this session counts too, even without an undo record, while the program stays clean.
  const manualProgram: SavedProgram = program('manual', fixedCode + '\n# note\n');
  const manualRobot = mkRobot('Fix bot', robot.parts.map((part) => ({ ...part })));
  manualRobot.programs = [manualProgram];
  assert.equal(guideFacts(manualRobot).fixedPrograms, 0, 'without the session fix the manual program is not fixed');
  assert.equal(missionProgress('fix', manualRobot, { fixedProgramId: 'prog-manual' }).done[2], true);
  assert.equal(guideFacts(manualRobot, 'prog-manual').fixedPrograms, 1);
  assert.equal(programIsFixed(manualRobot, manualProgram, 'prog-manual'), true, 'a clean edit keeps the fix');
  assert.equal(
    missionProgress('fix', manualRobot, { fixedProgramId: 'prog-manual', dryRunDone: true, dryRunProgramId: 'prog-manual' }).allDone,
    true,
  );

  // Deleting the fixed program, or breaking it again, removes the fix step.
  const deleted = mkRobot('Fix bot', robot.parts.map((part) => ({ ...part })));
  assert.equal(missionProgress('fix', deleted, { fixedProgramId: 'prog-manual' }).done[2], false);
  const brokenAgain = mkRobot('Fix bot', robot.parts.map((part) => ({ ...part })));
  brokenAgain.programs = [program('manual', example)];
  assert.equal(missionProgress('fix', brokenAgain, { fixedProgramId: 'prog-manual' }).done[2], false);

  // A fix record with problems left over is not a fixed program.
  const halfFixed: SavedProgram = { ...program('half', example), undoFix: { before: 'old', fixed: example } };
  assert.equal(programIsFixed(robot, halfFixed), false);
  // A fix record for different code is stale.
  const stale: SavedProgram = { ...program('stale', fixedCode), undoFix: { before: example, fixed: example } };
  assert.equal(programIsFixed(robot, stale), false);

  // IQ robots can use the same broken example and Quick fix.
  const iq = iqMissionRobot({ roles: true });
  const iqExample = brokenExampleProgram(iq);
  assert.ok(iqExample);
  const iqFix = localFixCode(iq, iqExample);
  assert.equal(iqFix.ok, true);
  assert.equal(iqFix.ok && checkCode(iq, iqFix.code).warnings.length, 0);
});

test('guideDryRunProgram picks the saved program that fits each mission', () => {
  const fixRobot = matchRobot();
  const fixExample = brokenExampleProgram(fixRobot);
  assert.ok(fixExample);
  const fixResult = localFixCode(fixRobot, fixExample);
  assert.ok(fixResult.ok);
  const fixedCode = fixResult.ok ? fixResult.code : '';
  assert.equal(checkCode(fixRobot, fixedCode).warnings.length, 0);

  const plain = program('plain', SIGNAL_CODE);
  const stop = program('sensor', SENSOR_STOP_CODE);
  const route: SavedProgram = {
    ...program('route', AUTO_ONLY_CODE, 'v5'),
    request: `${PATH_PROGRAM_REQUEST_PREFIX} (2 waypoints, 0 turns, 30 in).`,
  };
  const match = program('match', MATCH_CODE);
  const iqCode = program('iq', AUTO_ONLY_CODE, 'iq');
  const fixed: SavedProgram = {
    ...program('fixed', fixedCode),
    undoFix: { before: fixExample, fixed: fixedCode },
  };
  const picker = mkRobot('Picker bot', fixRobot.parts.map((part) => ({ ...part })));
  picker.programs = [plain, stop, route, match, iqCode, fixed];
  assert.equal(guideDryRunProgram(picker, 'fix')?.id, 'prog-fixed');
  assert.equal(guideDryRunProgram(picker, 'distance')?.id, 'prog-sensor');
  assert.equal(guideDryRunProgram(picker, 'sensor')?.id, 'prog-sensor');
  assert.equal(guideDryRunProgram(picker, 'plan')?.id, 'prog-route');
  assert.equal(guideDryRunProgram(picker, 'match')?.id, 'prog-match');
  assert.equal(guideDryRunProgram(picker, 'iq')?.id, 'prog-iq');
  assert.equal(guideDryRunProgram(picker, 'first')?.id, 'prog-plain');

  // A hand-fixed program is picked by its session id even when it is not first in the list.
  const manual = program('manual', fixedCode);
  const manualRobot = mkRobot('Picker bot', fixRobot.parts.map((part) => ({ ...part })));
  manualRobot.programs = [plain, manual];
  assert.equal(guideDryRunProgram(manualRobot, 'fix'), null, 'no undo record and no session fix yet');
  assert.equal(guideDryRunProgram(manualRobot, 'fix', { fixedProgramId: 'prog-manual' })?.id, 'prog-manual');
  assert.equal(guideDryRunProgram(mkRobot('Empty', []), 'fix'), null);
});

test('IQ robots only accept IQ Brain ports for sensors and motors', () => {
  // A V5 Distance Sensor on an IQ Brain: Ports 13 to 21 are not IQ smart ports.
  const iq = iqMissionRobot({ roles: true });
  iq.parts = iq.parts.map((part) => (part.id === 'iqdistance' ? { ...part, partId: 'v5-distance', port: '15' } : part));
  const facts = guideFacts(iq);
  assert.equal(facts.distanceSensors, 1);
  assert.equal(facts.distancePorts, 0, 'Port 15 is not an IQ smart port');
  assert.equal(missionProgress('distance', iq).done[2], false);

  // Port 12 is the last IQ smart port and counts.
  iq.parts = iq.parts.map((part) => (part.id === 'iqdistance' ? { ...part, port: '12' } : part));
  assert.equal(guideFacts(iq).distancePorts, 1);
  assert.equal(missionProgress('distance', iq).done[2], true);

  // V5 motors on an IQ Brain must use Ports 1 to 12 for the drive pair and auto setup.
  const highPorts = mkRobot('IQ brain', [
    mkPart('iq-brain', { id: 'brain' }),
    mkPart('v5-motor', { id: 'm1', port: '20', role: 'left' }),
    mkPart('v5-motor', { id: 'm2', port: '21', role: 'right' }),
    mkPart('wheel', { id: 'w1' }),
    mkPart('wheel', { id: 'w2' }),
  ]);
  assert.equal(missionProgress('fix', highPorts).done[1], false, 'Ports 20 and 21 are not IQ smart ports');
  const setup = autoSetupDriveRobot(highPorts);
  assert.equal(setup.changed, true);
  assert.equal(setup.robot.parts.find((part) => part.id === 'm1')?.port, '1');
  assert.equal(setup.robot.parts.find((part) => part.id === 'm2')?.port, '2');
});
