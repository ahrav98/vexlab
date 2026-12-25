import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GUIDE_STEPS,
  GUIDE_STORAGE_KEY,
  autoSetupDriveRobot,
  dismissGuide,
  guideKit,
  guideProgress,
  isGuideDismissed,
  resetGuide,
  shouldAutoOpenGuide,
} from '../src/guide.ts';
import type { GuideStorage } from '../src/guide.ts';
import type { Robot, SavedProgram } from '../src/types.ts';
import { iqRobot, mkPart, mkRobot, v5Drive } from './helpers.ts';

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

function robotWithDrive(ports = true, roles = false): Robot {
  const left = mkPart('v5-motor', { id: 'left', port: ports ? '1' : '', role: roles ? 'left' : undefined, label: 'Left drive' });
  const right = mkPart('v5-motor', { id: 'right', port: ports ? '2' : '', role: roles ? 'right' : undefined, label: 'Right drive' });
  return mkRobot('Guide bot', [
    mkPart('v5-brain', { id: 'brain' }),
    left,
    right,
    mkPart('wheel', { id: 'wheel-l', x: 1, y: 4 }),
    mkPart('wheel', { id: 'wheel-r', x: 7, y: 4 }),
  ]);
}

function sampleProgram(): SavedProgram {
  return {
    id: 'prog-1',
    name: 'Program 1',
    code: 'from vex import *\n',
    platform: 'v5',
    request: 'drive',
    createdAt: 1700000000000,
  };
}

test('GUIDE_STEPS covers the five first-robot mission steps in order', () => {
  assert.deepEqual(
    GUIDE_STEPS.map((step) => step.id),
    ['brain', 'drive', 'ports', 'code', 'dryrun'],
  );
  for (const step of GUIDE_STEPS) {
    assert.ok(step.title.length > 3);
    assert.ok(step.summary.length > 10);
  }
});

test('an empty robot has all guide steps open and starts at step 0', () => {
  const progress = guideProgress(mkRobot('My First Robot', []));
  assert.deepEqual(progress.done, [false, false, false, false, false]);
  assert.equal(progress.completed, 0);
  assert.equal(progress.total, 5);
  assert.equal(progress.current, 0);
  assert.equal(progress.next, 0);
  assert.equal(progress.allDone, false);
});

test('guide progress marks the brain and drive base steps as parts are added', () => {
  const brainOnly = mkRobot('Brain only', [mkPart('v5-brain', { id: 'brain' })]);
  const afterBrain = guideProgress(brainOnly);
  assert.deepEqual(afterBrain.done, [true, false, false, false, false]);
  assert.equal(afterBrain.current, 1);

  const twoMotorsNoWheels = mkRobot('Motors only', [
    mkPart('v5-brain', { id: 'brain' }),
    mkPart('v5-motor', { id: 'm1', port: '1' }),
    mkPart('v5-motor', { id: 'm2', port: '2' }),
  ]);
  assert.equal(guideProgress(twoMotorsNoWheels).done[1], false);

  const wheelsOnly = mkRobot('Wheels only', [
    mkPart('v5-brain', { id: 'brain' }),
    mkPart('v5-motor', { id: 'm1' }),
    mkPart('v5-motor', { id: 'm2' }),
    mkPart('wheel', { id: 'w1' }),
    mkPart('omni-wheel', { id: 'w2' }),
  ]);
  const driveDone = guideProgress(wheelsOnly);
  assert.equal(driveDone.done[1], true);
  assert.equal(driveDone.done[2], false, 'ports and roles are not done yet');
  assert.equal(driveDone.current, 2);
});

test('step 3 needs two valid Brain ports and both left and right drive roles', () => {
  const noPorts = guideProgress(robotWithDrive(false, false));
  assert.equal(noPorts.done[2], false);

  const autoRoles = guideProgress(robotWithDrive(true, false));
  assert.equal(autoRoles.done[2], false, 'step 3 waits for the user to set drive roles');
  assert.equal(autoRoles.current, 2);

  const explicitRoles = guideProgress(robotWithDrive(true, true));
  assert.equal(explicitRoles.done[2], true);

  // The guide button sets explicit roles and ports, which finishes the step.
  const setup = autoSetupDriveRobot(robotWithDrive(true, false));
  assert.equal(setup.changed, true);
  assert.equal(guideProgress(setup.robot).done[2], true);

  const duplicateLeft = mkRobot('Two left motors', [
    mkPart('v5-brain', { id: 'brain' }),
    mkPart('v5-motor', { id: 'm1', port: '1', role: 'left' }),
    mkPart('v5-motor', { id: 'm2', port: '2', role: 'left' }),
    mkPart('wheel', { id: 'w1' }),
    mkPart('wheel', { id: 'w2' }),
  ]);
  assert.equal(guideProgress(duplicateLeft).done[2], false, 'a robot needs a right drive motor too');

  const duplicatePorts = mkRobot('Same port', [
    mkPart('v5-brain', { id: 'brain' }),
    mkPart('v5-motor', { id: 'm1', port: '1', role: 'left' }),
    mkPart('v5-motor', { id: 'm2', port: '1', role: 'right' }),
    mkPart('wheel', { id: 'w1' }),
    mkPart('wheel', { id: 'w2' }),
  ]);
  assert.equal(guideProgress(duplicatePorts).done[2], false, 'each motor needs a valid Brain port');
});

test('guide progress accepts saved programs, chat, and a dry run for the last steps', () => {
  const withProgram = mkRobot('Code bot', robotWithDrive(true, true).parts, [sampleProgram()]);
  const coded = guideProgress(withProgram);
  assert.deepEqual(coded.done, [true, true, true, true, false]);
  assert.equal(coded.current, 4);
  assert.equal(coded.allDone, false);

  const withChat = guideProgress(robotWithDrive(true, true), { hasChat: true });
  assert.equal(withChat.done[3], true);
  assert.equal(withChat.done[4], false);

  const finished = guideProgress(withProgram, { dryRunDone: true });
  assert.deepEqual(finished.done, [true, true, true, true, true]);
  assert.equal(finished.completed, 5);
  assert.equal(finished.current, 5);
  assert.equal(finished.next, null);
  assert.equal(finished.allDone, true);
});

test('guide progress ignores unknown parts and counts all wheel types', () => {
  const bot = mkRobot('Weird bot', [
    mkPart('unknown-part', { id: 'ghost' }),
    mkPart('v5-brain', { id: 'brain' }),
    mkPart('iq-motor', { id: 'm1', port: '1', role: 'left' }),
    mkPart('iq-motor', { id: 'm2', port: '2', role: 'right' }),
    mkPart('mecanum-wheel', { id: 'w1' }),
    mkPart('omni-wheel', { id: 'w2' }),
  ]);
  const progress = guideProgress(bot);
  assert.equal(progress.done[0], true);
  assert.equal(progress.done[1], true);
  assert.equal(progress.done[2], true);
});

test('guideKit defaults to V5 and follows an IQ Brain or IQ-only parts', () => {
  assert.equal(guideKit(mkRobot('Empty', [])), 'v5');
  assert.equal(guideKit(v5Drive()), 'v5');
  assert.equal(guideKit(iqRobot(true)), 'iq');
  const mixedWithIqBrain = mkRobot('Mixed', [mkPart('v5-motor', { id: 'm' }), mkPart('iq-brain', { id: 'b' })]);
  assert.equal(guideKit(mixedWithIqBrain), 'iq');
  const iqOnlyParts = mkRobot('IQ parts', [mkPart('iq-gyro', { id: 'g' })]);
  assert.equal(guideKit(iqOnlyParts), 'iq');
});

test('guide dismissal helpers save, read, reset, and never throw on blocked storage', () => {
  const storage = memoryStorage();
  assert.equal(isGuideDismissed(storage), false);
  assert.equal(dismissGuide(storage), true);
  assert.equal(storage.dump()[GUIDE_STORAGE_KEY], '1');
  assert.equal(isGuideDismissed(storage), true);
  assert.equal(resetGuide(storage), true);
  assert.equal(isGuideDismissed(storage), false);
  assert.equal(storage.dump()[GUIDE_STORAGE_KEY], undefined);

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
  assert.equal(isGuideDismissed(blocked), false);
  assert.equal(dismissGuide(blocked), false);
  assert.equal(resetGuide(blocked), false);

  assert.equal(isGuideDismissed(null), false);
  assert.equal(dismissGuide(null), false);
  assert.equal(resetGuide(null), false);
  // Node has no localStorage; the default path must be safe too.
  assert.equal(isGuideDismissed(), false);
});

test('shouldAutoOpenGuide is true only for an unused starter robot that is not dismissed', () => {
  const starter = { robots: [mkRobot('My First Robot', [])] };
  const storage = memoryStorage();
  assert.equal(shouldAutoOpenGuide(starter, storage), true);

  assert.equal(dismissGuide(storage), true);
  assert.equal(shouldAutoOpenGuide(starter, storage), false);
  assert.equal(resetGuide(storage), true);
  assert.equal(shouldAutoOpenGuide(starter, storage), true);

  assert.equal(shouldAutoOpenGuide({ robots: [mkRobot('My Robot', [])] }, storage), false);
  assert.equal(
    shouldAutoOpenGuide({ robots: [mkRobot('My First Robot', [mkPart('v5-brain', { id: 'b' })])] }, storage),
    false,
  );
  assert.equal(
    shouldAutoOpenGuide({ robots: [mkRobot('My First Robot', [], [sampleProgram()])] }, storage),
    false,
  );
  assert.equal(
    shouldAutoOpenGuide({ robots: [mkRobot('My First Robot', []), mkRobot('My First Robot 2', [])] }, storage),
    false,
  );
  assert.equal(
    shouldAutoOpenGuide({ robots: [{ ...mkRobot('My First Robot', []), hardware: { cartridge: 'blue' } }] }, storage),
    false,
  );
});
