import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { cleanChatMsg, restoreChatCodeBlock, restoreChatFix, setChatCodeFix } from '../src/clipboard.ts';
import type { ChatMsg } from '../src/clipboard.ts';
import { cleanFixUndo, makeFix, restoreProgramsByFix } from '../src/fixUndo.ts';
import { normalizeRobot } from '../src/storage.ts';
import type { AppState } from '../src/storage.ts';
import { useRobotCommands } from '../src/useRobotCommands.ts';
import type { UseBuilderResult } from '../src/builder/types.ts';
import type { AppliedAiFix, Robot, SavedProgram } from '../src/types.ts';
import { mkRobot } from './helpers.ts';

const BEFORE = 'from vex import *\nbrain = Brain()';
const FIXED = 'from vex import *\nbrain = Brain()\nwait(1, SECONDS)';
const FIXED_TWICE = `${FIXED}\nwait(2, SECONDS)`;
const fix: AppliedAiFix = { id: 'fix-1', before: BEFORE, fixed: FIXED };
const fix2: AppliedAiFix = { id: 'fix-2', before: FIXED, fixed: FIXED_TWICE, previous: fix };

const program: SavedProgram = {
  id: 'p1',
  name: 'Fixed program',
  code: FIXED,
  platform: 'v5',
  request: 'test fix',
  createdAt: 1700000000000,
  undoFix: fix,
};

function fixedChat(): ChatMsg {
  return {
    id: 'm1',
    role: 'assistant',
    mode: 'code',
    content: `Here is the program:\n\`\`\`python\n${FIXED}\n\`\`\``,
    ts: 1,
    codeUndo: { '0': fix },
  };
}

test('normalization keeps valid AI fix undo records after reload and drops stale ones', () => {
  assert.deepEqual(cleanFixUndo(fix), fix);
  assert.equal(cleanFixUndo({ before: '', fixed: FIXED }), null);
  assert.equal(cleanFixUndo({ before: FIXED, fixed: FIXED }), null);
  assert.equal(cleanFixUndo('bad'), null);

  const robot = normalizeRobot({
    name: 'Undo Bot',
    parts: [],
    programs: [
      program,
      { ...program, id: 'p2', code: BEFORE },
      { ...program, id: 'p3', undoFix: { before: BEFORE, fixed: BEFORE } },
    ],
  });
  assert.ok(robot);
  assert.deepEqual(robot!.programs[0].undoFix, fix);
  assert.equal('undoFix' in robot!.programs[1], false, 'a stale record is dropped');
  assert.equal('undoFix' in robot!.programs[2], false, 'an invalid record is dropped');

  const msg = cleanChatMsg({ ...fixedChat(), codeUndo: { '0': fix, '1': fix, bad: fix } });
  assert.ok(msg);
  assert.deepEqual(msg!.codeUndo, { '0': fix });

  const stale = cleanChatMsg({ ...fixedChat(), content: `\`\`\`python\n${BEFORE}\n\`\`\`` });
  assert.ok(stale);
  assert.equal('codeUndo' in stale!, false, 'chat undo is dropped when its fixed code does not match');
});

test('normalization keeps a chain of AI fixes and drops a broken link', () => {
  assert.deepEqual(cleanFixUndo(fix2), fix2);
  const broken = cleanFixUndo({ ...fix2, previous: { ...fix, fixed: 'not the before code' } });
  assert.ok(broken);
  assert.equal(broken!.fixed, FIXED_TWICE);
  assert.equal('previous' in broken!, false, 'a previous fix that does not match the before code is dropped');

  const robot = normalizeRobot({
    name: 'Chain Bot',
    parts: [],
    programs: [{ ...program, code: FIXED_TWICE, undoFix: fix2 }],
  });
  assert.ok(robot);
  assert.deepEqual(robot!.programs[0].undoFix, fix2);

  const msg = cleanChatMsg({
    ...fixedChat(),
    content: `\`\`\`python\n${FIXED_TWICE}\n\`\`\``,
    codeUndo: { '0': fix2 },
  });
  assert.ok(msg);
  assert.deepEqual(msg!.codeUndo, { '0': fix2 });
});

test('deep undo chains keep the original code reachable', () => {
  let code = BEFORE;
  let chain: AppliedAiFix | undefined;
  for (let i = 1; i <= 31; i += 1) {
    const fixed = `${BEFORE}\n# fix ${i}`;
    chain = makeFix(code, fixed, chain, `deep-${i}`);
    code = fixed;
  }
  assert.ok(chain);
  const cleaned = cleanFixUndo(JSON.parse(JSON.stringify(chain)));
  assert.ok(cleaned);

  let steps = 0;
  let oldest: AppliedAiFix | undefined = cleaned;
  while (oldest) {
    steps += 1;
    oldest = oldest.previous;
  }
  assert.equal(steps, 31);
  assert.equal(cleaned.fixed, `${BEFORE}\n# fix 31`);

  let saved: SavedProgram = { ...program, code: cleaned.fixed, undoFix: cleaned };
  for (let step = 31; step >= 1; step -= 1) {
    saved = restoreProgramsByFix([saved], saved.undoFix!)[0];
    assert.equal(saved.code, step === 1 ? BEFORE : `${BEFORE}\n# fix ${step - 1}`);
  }
  assert.equal('undoFix' in saved, false);
});

test('undo does not change unrelated copies with the same code', () => {
  const unrelatedProgram: SavedProgram = { ...program, id: 'p9' };
  delete unrelatedProgram.undoFix;
  assert.equal(restoreProgramsByFix([unrelatedProgram], fix)[0], unrelatedProgram);

  const unrelatedChat: ChatMsg = {
    id: 'm9',
    role: 'assistant',
    mode: 'code',
    content: `\`\`\`python\n${FIXED}\n\`\`\``,
    ts: 1,
  };
  const chats = { r1: [unrelatedChat] };
  assert.equal(restoreChatFix(chats, 'r1', fix), chats);
  assert.equal(restoreChatCodeBlock(unrelatedChat, 0, fix), unrelatedChat);
});

test('undo steps back through several AI fixes to the original code', () => {
  const originalChat: ChatMsg = {
    id: 'm1',
    role: 'assistant',
    mode: 'code',
    content: `\`\`\`python\n${BEFORE}\n\`\`\``,
    ts: 1,
  };
  const firstChat = setChatCodeFix(originalChat, 0, FIXED, fix);
  const secondChat = setChatCodeFix(firstChat, 0, FIXED_TWICE, fix2);
  assert.deepEqual(secondChat.codeUndo, { '0': fix2 });

  const stepOne = restoreChatCodeBlock(secondChat, 0, fix2);
  assert.equal(stepOne.content, firstChat.content);
  assert.deepEqual(stepOne.codeUndo, { '0': fix });
  const stepTwo = restoreChatCodeBlock(stepOne, 0, fix);
  assert.equal(stepTwo.content, originalChat.content);
  assert.equal('codeUndo' in stepTwo, false);

  const p2: SavedProgram = { ...program, code: FIXED_TWICE, undoFix: fix2 };
  const pMiddle = restoreProgramsByFix([p2], fix2);
  assert.equal(pMiddle[0].code, FIXED);
  assert.deepEqual(pMiddle[0].undoFix, fix);
  const pStart = restoreProgramsByFix(pMiddle, fix);
  assert.equal(pStart[0].code, BEFORE);
  assert.equal('undoFix' in pStart[0], false);
});

test('chat fix helpers update one code block and the program sync leaves other copies alone', () => {
  const msg: ChatMsg = {
    id: 'm1',
    role: 'assistant',
    mode: 'code',
    content: `Before\n\`\`\`python\n${BEFORE}\n\`\`\`\nAfter\n\`\`\`python\nprint(1)\n\`\`\``,
    ts: 1,
  };
  const fixed = setChatCodeFix(msg, 0, FIXED, fix);
  assert.match(fixed.content, /wait\(1, SECONDS\)/);
  assert.match(fixed.content, /print\(1\)/);
  assert.deepEqual(fixed.codeUndo, { '0': fix });

  const restored = restoreChatCodeBlock(fixed, 0, fix);
  assert.equal(restored.content, msg.content);
  assert.equal('codeUndo' in restored, false);
  assert.equal(restoreChatCodeBlock(fixed, 0, { before: 'other', fixed: FIXED }), fixed);

  const chats = { [program.id]: [fixed] };
  const restoredChats = restoreChatFix(chats, program.id, fix);
  assert.equal(restoredChats[program.id][0].content, msg.content);
  assert.equal('codeUndo' in restoredChats[program.id][0], false);
  assert.equal(restoreChatFix(chats, 'other-robot', fix), chats);

  const other: SavedProgram = { ...program, id: 'p2', undoFix: { before: 'other', fixed: FIXED } };
  const programs = restoreProgramsByFix([program, other], fix);
  assert.equal(programs[0].code, BEFORE);
  assert.equal('undoFix' in programs[0], false);
  assert.equal(programs[1], other);
  assert.equal(restoreProgramsByFix([other], fix)[0], other);
});

test('AI fix undo stays saved in Programs and AI chat when undone from either view', () => {
  let robot: Robot = mkRobot('Undo Bot', [], [{ ...program, code: BEFORE, undoFix: undefined }]);
  delete robot.programs[0].undoFix;
  let state: AppState = { robots: [robot], currentId: robot.id };
  let chats: Record<string, ChatMsg[]> = { [robot.id]: [fixedChat()] };
  const robotRef = { current: robot };
  const toasts: string[] = [];
  const setState: Dispatch<SetStateAction<AppState>> = (action) => {
    state = typeof action === 'function' ? (action as (prev: AppState) => AppState)(state) : action;
  };
  const setChats: Dispatch<SetStateAction<Record<string, ChatMsg[]>>> = (action) => {
    chats =
      typeof action === 'function'
        ? (action as (prev: Record<string, ChatMsg[]>) => Record<string, ChatMsg[]>)(chats)
        : action;
  };
  const changeCurrent = (fn: (r: Robot) => Robot) => {
    const next = fn(robotRef.current);
    robotRef.current = next;
    state = { ...state, robots: state.robots.map((r) => (r.id === next.id ? next : r)) };
  };

  let rendered: ReturnType<typeof useRobotCommands> | undefined;
  function Harness() {
    rendered = useRobotCommands({
      state,
      setState,
      robotRef,
      changeCurrent,
      forgetHistory: () => {},
      builder: { selectPart: () => {}, closeDryRun: () => {}, setView: () => {} } as unknown as UseBuilderResult,
      setView: () => {},
      shareUrl: null,
      setShareUrl: () => {},
      chats,
      setChats,
      showToast: (text) => toasts.push(text),
    });
    return null;
  }

  renderToStaticMarkup(createElement(Harness));
  const commands = rendered;
  assert.ok(commands);

  // Apply a fix in Programs, then undo it: code is restored in the program and chat.
  commands.applyProgramFix('p1', FIXED, fix);
  assert.equal(robotRef.current.programs[0].code, FIXED);
  assert.deepEqual(robotRef.current.programs[0].undoFix, fix);
  commands.undoProgramFix('p1', fix);
  assert.equal(robotRef.current.programs[0].code, BEFORE);
  assert.equal('undoFix' in robotRef.current.programs[0], false);
  assert.match(chats[robot.id][0].content, /brain = Brain\(\)$/m);
  assert.ok(!chats[robot.id][0].content.includes('wait(1, SECONDS)'));
  assert.equal('codeUndo' in chats[robot.id][0], false);

  // Save fixed chat code to Programs: the undo record comes with the program.
  robot = mkRobot('Save Bot', [], []);
  robotRef.current = robot;
  state = { robots: [robot], currentId: robot.id };
  chats = {};
  const saved = commands.saveProgram(FIXED, 'fix it', fix);
  assert.equal(saved, robotRef.current.programs[0].id, 'saveProgram returns the new program id');
  assert.equal(robotRef.current.programs[0].code, FIXED);
  assert.deepEqual(robotRef.current.programs[0].undoFix, fix);

  // Undo from AI chat: the matching saved program also restores.
  chats = { [robot.id]: [fixedChat()] };
  commands.undoChatFix('m1', 0, fix);
  assert.equal(chats[robot.id][0].content, `Here is the program:\n\`\`\`python\n${BEFORE}\n\`\`\``);
  assert.equal('codeUndo' in chats[robot.id][0], false);
  assert.equal(robotRef.current.programs[0].code, BEFORE);
  assert.equal('undoFix' in robotRef.current.programs[0], false);

  // Two fixes in a row: each undo step keeps both places in sync.
  robot = mkRobot('Steps Bot', [], [{ ...program, code: FIXED_TWICE, undoFix: fix2 }]);
  robotRef.current = robot;
  state = { robots: [robot], currentId: robot.id };
  const originalChat: ChatMsg = {
    id: 'm1',
    role: 'assistant',
    mode: 'code',
    content: `\`\`\`python\n${BEFORE}\n\`\`\``,
    ts: 1,
  };
  const chatAfterTwo = setChatCodeFix(setChatCodeFix(originalChat, 0, FIXED, fix), 0, FIXED_TWICE, fix2);
  chats = { [robot.id]: [chatAfterTwo] };

  commands.undoChatFix('m1', 0, fix2);
  assert.equal(chats[robot.id][0].content, `\`\`\`python\n${FIXED}\n\`\`\``);
  assert.deepEqual(chats[robot.id][0].codeUndo, { '0': fix });
  assert.equal(robotRef.current.programs[0].code, FIXED);
  assert.deepEqual(robotRef.current.programs[0].undoFix, fix);

  commands.undoProgramFix('p1', fix);
  assert.equal(robotRef.current.programs[0].code, BEFORE);
  assert.equal('undoFix' in robotRef.current.programs[0], false);
  assert.equal(chats[robot.id][0].content, originalChat.content);
  assert.equal('codeUndo' in chats[robot.id][0], false);

  robot = mkRobot('Chain Save', [], []);
  robotRef.current = robot;
  state = { robots: [robot], currentId: robot.id };
  const chainSaved = commands.saveProgram(FIXED_TWICE, 'two fixes', fix2);
  assert.equal(chainSaved, robotRef.current.programs[0].id);
  assert.deepEqual(robotRef.current.programs[0].undoFix, fix2);
});

test('a chat undo still restores a saved program after a second fix was undone', () => {
  const secondFixed = `${FIXED}\nwait(2, SECONDS)`;
  const secondFix: AppliedAiFix = { id: 'fix-2', before: FIXED, fixed: secondFixed, previous: fix };
  const afterSecondFix: SavedProgram = { ...program, code: secondFixed, undoFix: secondFix };

  const afterProgramUndo = restoreProgramsByFix([afterSecondFix], secondFix);
  assert.equal(afterProgramUndo[0].code, FIXED);
  assert.deepEqual(afterProgramUndo[0].undoFix, fix);

  const afterChatUndo = restoreProgramsByFix(afterProgramUndo, fix);
  assert.equal(afterChatUndo[0].code, BEFORE);
  assert.equal('undoFix' in afterChatUndo[0], false);
});
