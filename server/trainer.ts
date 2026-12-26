/**
 * VEX Trainer agent.
 *
 * Runs VEX Coach and Code Mode against real robot templates, checks each reply with the same
 * robot and code checkers the app uses, asks the fixer to repair code once when needed, and
 * saves only verified examples. The chat server loads those examples as style references.
 *
 * Run it with: npm run train:vex
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { extractCodeBlock, handleChat, handleFix } from './ai.ts';
import type { AiEnv } from './providers.ts';
import { parseTrainingExamples, trainingFile } from './training.ts';
import type { TrainingExample, TrainingFile } from './training.ts';
import { checkCode } from '../src/codeCheck.ts';
import type { CodeCheckResult, CodeWarning } from '../src/codeCheck.ts';
import { robotContext, robotPlatform } from '../src/codegen.ts';
import { splitCodeBlocks } from '../src/clipboard.ts';
import { buildRobotFromTemplate, getTemplate } from '../src/templates.ts';
import type { Robot, Platform } from '../src/types.ts';

export interface TrainingCase {
  id: string;
  mode: 'vex' | 'code';
  platform: Platform;
  templateId: string;
  request: string;
  tags: string[];
  /** Ask Code Mode for a V5 match program (autonomous + driver_control). */
  match?: boolean;
  /** Code Mode: each inner list is alternatives; the code must include at least one from every list. */
  requiredCode?: string[][];
  /** VEX Coach: each inner list is alternatives; the reply must include at least one from every list. */
  requiredText?: string[][];
  /** VEX Coach: phrases that must not appear, for example a wrong cable type (case-insensitive). */
  forbiddenText?: string[];
}

/** Generic cases built from the app's own robot templates. No user robots or private data. */
export const TRAINING_CASES: TrainingCase[] = [
  {
    id: 'code-v5-drive',
    mode: 'code',
    platform: 'v5',
    templateId: 'v5-drive',
    request: 'Drive forward 2 tiles, then turn right 90 degrees and stop.',
    tags: ['drive', 'forward', 'tiles', 'turn', 'right', 'stop', 'gyro'],
    requiredCode: [['drive_for'], ['turn_for']],
  },
  {
    id: 'code-v5-match',
    mode: 'code',
    platform: 'v5',
    templateId: 'v5-drive',
    request: 'Write a V5 match program that drives forward 1 tile, then turns left 90 degrees in autonomous.',
    tags: ['match', 'competition', 'autonomous', 'driver', 'drive', 'turn', 'gyro'],
    match: true,
    requiredCode: [['drive_for'], ['turn_for'], ['Competition'], ['autonomous'], ['driver_control']],
  },
  {
    id: 'code-v5-arm-intake',
    mode: 'code',
    platform: 'v5',
    templateId: 'v5-arm',
    request: 'Raise the arm 90 degrees, spin the intake to collect, then stop the intake.',
    tags: ['arm', 'lift', 'intake', 'collect', 'spin', 'stop'],
    requiredCode: [['spin_for'], ['stop('], ['intake', 'roller'], ['arm', 'lift']],
  },
  {
    id: 'code-v5-bumper',
    mode: 'code',
    platform: 'v5',
    templateId: 'v5-sensors',
    request: 'Drive forward until the Bumper Switch is pressed, then stop.',
    tags: ['bumper', 'sensor', 'until', 'press', 'drive', 'stop'],
    requiredCode: [['bumper.pressing()'], ['while'], ['drive(', 'spin(', 'spin_for(', 'drive_for(']],
  },
  {
    id: 'code-v5-distance',
    mode: 'code',
    platform: 'v5',
    templateId: 'v5-arm',
    request: 'Drive forward until an object is closer than 200 mm, then stop.',
    tags: ['distance', 'sensor', 'until', 'object', 'drive', 'stop'],
    requiredCode: [['object_distance'], ['while'], ['drive(', 'spin(', 'spin_for(', 'drive_for('], ['200']],
  },
  {
    id: 'code-iq-drive',
    mode: 'code',
    platform: 'iq',
    templateId: 'iq-arm',
    request: 'Drive forward 300 mm, then turn right 90 degrees.',
    tags: ['drive', 'forward', 'turn', 'right', 'iq', 'gyro'],
    requiredCode: [['drive_for'], ['turn_for'], ['300']],
  },
  {
    id: 'code-iq-arm',
    mode: 'code',
    platform: 'iq',
    templateId: 'iq-arm',
    request: 'Raise the arm half a turn, then lower it half a turn.',
    tags: ['arm', 'lift', 'raise', 'lower', 'motor', 'iq'],
    requiredCode: [['spin_for'], ['FORWARD'], ['REVERSE']],
  },
  {
    id: 'code-iq-distance',
    mode: 'code',
    platform: 'iq',
    templateId: 'iq-arm',
    request: 'Drive forward until an object is closer than 100 mm, then stop.',
    tags: ['distance', 'sensor', 'until', 'object', 'drive', 'stop', 'iq'],
    requiredCode: [['object_distance'], ['while'], ['drive(', 'spin(', 'spin_for(', 'drive_for('], ['100']],
  },
  {
    id: 'code-iq-bumper',
    mode: 'code',
    platform: 'iq',
    templateId: 'iq-sensors',
    request: 'Drive forward until the IQ Bumper Switch is pressed, then stop.',
    tags: ['bumper', 'sensor', 'until', 'press', 'drive', 'stop', 'iq'],
    requiredCode: [['bumper.pressing()'], ['while'], ['drive(', 'spin(', 'spin_for(', 'drive_for(']],
  },
  {
    id: 'vex-v5-gearing',
    mode: 'vex',
    platform: 'v5',
    templateId: 'v5-drive',
    request: 'Which motor gear cartridge should I use for a fast V5 drive, and how do I set it in code?',
    tags: ['gear', 'cartridge', 'motor', 'speed', 'drive', 'fast'],
    requiredText: [['blue'], ['green'], ['6:1', 'ratio_6_1', '600'], ['18:1', 'ratio_18_1', '200']],
  },
  {
    id: 'vex-v5-bumper-wiring',
    mode: 'vex',
    platform: 'v5',
    templateId: 'v5-sensors',
    request: 'Which port does the Bumper Switch plug into on this robot, and how do I read it in code?',
    tags: ['bumper', 'wire', 'port', 'sensor', 'code'],
    requiredText: [
      ['3-wire', '3 wire', 'three-wire', 'three wire', 'three_wire_port'],
      ['port a', 'three_wire_port.a'],
      ['pressing'],
    ],
    forbiddenText: ['2-wire', '2 wire', 'two-wire', 'two wire'],
  },
  {
    id: 'vex-v5-intake-direction',
    mode: 'vex',
    platform: 'v5',
    templateId: 'v5-arm',
    request: 'My intake motor spins the wrong way when it collects. How do I fix it?',
    tags: ['intake', 'motor', 'reverse', 'direction', 'spin', 'collect'],
    requiredText: [['reverse'], ['true'], ['spin', 'motor']],
  },
  {
    id: 'vex-v5-wall-sensor',
    mode: 'vex',
    platform: 'v5',
    templateId: 'v5-sensors',
    request: 'Which sensor should I use to stop when my robot gets close to a wall?',
    tags: ['distance', 'sensor', 'wall', 'stop', 'object'],
    requiredText: [['distance'], ['stop'], ['object_distance']],
  },
  {
    id: 'vex-iq-match',
    mode: 'vex',
    platform: 'iq',
    templateId: 'iq-arm',
    request: 'Can I use the V5 Competition template with autonomous and driver_control on my IQ robot?',
    tags: ['competition', 'match', 'iq', 'autonomous', 'driver'],
    requiredText: [['competition'], ['iq'], ['no,', 'cannot', "can't", 'does not', "doesn't", 'not supported']],
  },
  {
    id: 'vex-iq-distance-stop',
    mode: 'vex',
    platform: 'iq',
    templateId: 'iq-sensors',
    request: 'Which IQ sensor should I use to stop when my robot gets close to a wall, and what code reads it?',
    tags: ['distance', 'sensor', 'wall', 'stop', 'object', 'iq'],
    requiredText: [['distance'], ['stop'], ['object_distance', 'is_object_detected']],
  },
  {
    id: 'vex-iq-controller',
    mode: 'vex',
    platform: 'iq',
    templateId: 'iq-arm',
    request: 'How do I read the left stick of a VEX IQ (2nd gen) Controller in VEXcode Python?',
    tags: ['controller', 'joystick', 'stick', 'axis', 'iq', 'driver'],
    requiredText: [['axisa'], ['position']],
  },
];

const MAX_COACH_WORDS = 240;

export interface TrainerOutcome {
  id: string;
  mode: 'vex' | 'code';
  platform: Platform;
  ok: boolean;
  repaired?: boolean;
  attempts?: number;
  /** True when training failed but the older verified example for this case was kept. */
  keptExisting?: boolean;
  provider?: string;
  model?: string;
  error?: string;
}

export interface TrainerEvent {
  type: 'start' | 'done';
  index: number;
  total: number;
  caseId: string;
  outcome?: TrainerOutcome;
}

export interface TrainerOptions {
  outFile?: string;
  cases?: TrainingCase[];
  now?: () => number;
  dryRun?: boolean;
  onEvent?: (event: TrainerEvent) => void;
}

export interface TrainerReport {
  total: number;
  trained: number;
  failed: number;
  repaired: number;
  saved: number;
  outFile: string;
  outcomes: TrainerOutcome[];
}

interface CaseResult {
  outcome: TrainerOutcome;
  example?: TrainingExample;
}

function isCleanCode(result: CodeCheckResult): boolean {
  return result.applicable && result.warnings.length === 0;
}

function warningSummary(result: CodeCheckResult): string {
  if (!result.applicable) return 'The code checker did not apply to this reply.';
  const list = result.warnings.slice(0, 3).map((w) => `line ${w.line} (${w.level}): ${w.message}`);
  const extra = result.warnings.length > 3 ? `; and ${result.warnings.length - 3} more` : '';
  return list.join('; ') + extra;
}

function trimWarnings(warnings: CodeWarning[]): { line: number; level: string; message: string }[] {
  return warnings.map((w) => ({ line: w.line, level: w.level, message: w.message }));
}

/** Error text from an AI handler result that may or may not have an error field. */
function failureText(result: unknown, fallback: string): string {
  if (result && typeof result === 'object' && typeof (result as { error?: unknown }).error === 'string') {
    const text = (result as { error: string }).error;
    return text || fallback;
  }
  return fallback;
}

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** First required group with no matching alternative in the text, or null when all groups match. */
function missingGroups(text: string, groups?: string[][]): string | null {
  if (!groups || groups.length === 0) return null;
  const lower = text.toLowerCase();
  for (const group of groups) {
    if (!group.some((option) => lower.includes(option.toLowerCase()))) return group[0];
  }
  return null;
}

/** Missing Code Mode requirement for a case, or null when the code includes every requested action. */
export function missingCodeRequirement(code: string, item: Pick<TrainingCase, 'requiredCode'>): string | null {
  return missingGroups(code, item.requiredCode);
}

/** Why a VEX Coach reply is not safe to use as a training example, or null when it is good. */
export function coachReplyProblem(
  robot: Robot,
  reply: string,
  item: Pick<TrainingCase, 'requiredText' | 'forbiddenText'> = {},
): string | null {
  if (!reply) return 'VEX Coach returned an empty answer.';
  const parts = splitCodeBlocks(reply);
  const prose = parts
    .filter((part) => part.type === 'text')
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join(' ')
    .trim();
  const proseWords = countWords(prose);
  if (proseWords > MAX_COACH_WORDS) return `VEX Coach answer is too long (${proseWords} words; limit ${MAX_COACH_WORDS}).`;
  const missing = missingGroups(reply, item.requiredText);
  if (missing) return `VEX Coach answer is missing a required fact (${missing}).`;
  const lower = reply.toLowerCase();
  for (const phrase of item.forbiddenText ?? []) {
    if (phrase && lower.includes(phrase.toLowerCase())) return `VEX Coach answer contains a wrong fact (${phrase}).`;
  }
  for (const part of parts) {
    if (part.type !== 'code') continue;
    const checked = checkCode(robot, part.code);
    // A fenced block that the VEX code checker recognizes must be a complete, clean program.
    if (checked.applicable && !isCleanCode(checked)) return `Code block failed the checker: ${warningSummary(checked)}`;
  }
  return null;
}

function templateRobot(templateId: string): Robot | null {
  const template = getTemplate(templateId);
  return template ? buildRobotFromTemplate(template, template.name) : null;
}

async function trainCodeCase(
  env: AiEnv,
  item: TrainingCase,
  robot: Robot,
  robotText: string,
  now: () => number,
): Promise<CaseResult> {
  const fail = (error: string, attempts: number): CaseResult => ({
    outcome: { id: item.id, mode: item.mode, platform: item.platform, ok: false, attempts, error },
  });
  let lastProblem = 'Code Mode did not return a valid program.';
  let attempts = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    attempts += 1;
    const chat = await handleChat(env, {
      mode: 'code',
      messages: [{ role: 'user', content: item.request }],
      robotText,
      ...(item.match ? { match: true } : {}),
    });
    if (!chat.ok) return fail(failureText(chat, 'The AI request failed.'), attempts);
    let code = extractCodeBlock(chat.reply || '');
    if (!code) {
      lastProblem = 'The reply had no complete Python code block.';
      continue;
    }
    const checked = checkCode(robot, code);
    let repaired = false;
    let provider = chat.provider || '';
    let model = chat.model || '';
    if (!isCleanCode(checked)) {
      if (checked.applicable && checked.warnings.length > 0) {
        const fix = await handleFix(env, { code, robotText, warnings: trimWarnings(checked.warnings) });
        if (!fix.ok || !fix.fixed) {
          lastProblem = failureText(fix, 'The code fix failed.');
          continue;
        }
        const fixedCheck = checkCode(robot, fix.fixed);
        if (!isCleanCode(fixedCheck)) {
          lastProblem = `Code still fails after fix: ${warningSummary(fixedCheck)}`;
          continue;
        }
        code = fix.fixed;
        repaired = true;
        provider = `${chat.provider || 'ai'} + ${fix.provider || 'fix'}`;
        model = `${chat.model || ''} -> ${fix.model || ''}`;
      } else {
        lastProblem = warningSummary(checked);
        continue;
      }
    }
    const missing = missingCodeRequirement(code, item);
    if (missing) {
      lastProblem = `Code does not include the requested action (missing: ${missing}).`;
      continue;
    }
    return {
      outcome: {
        id: item.id,
        mode: item.mode,
        platform: item.platform,
        ok: true,
        repaired,
        attempts,
        provider,
        model,
      },
      example: {
        id: item.id,
        mode: 'code',
        platform: robotPlatform(robot),
        templateId: item.templateId,
        request: item.request,
        code,
        tags: [...item.tags],
        verifiedAt: now(),
        provider,
        model,
      },
    };
  }
  return fail(lastProblem, attempts);
}

async function trainVexCase(
  env: AiEnv,
  item: TrainingCase,
  robot: Robot,
  robotText: string,
  now: () => number,
): Promise<CaseResult> {
  const fail = (error: string, attempts: number): CaseResult => ({
    outcome: { id: item.id, mode: item.mode, platform: item.platform, ok: false, attempts, error },
  });
  let lastProblem = 'VEX Coach did not return a valid answer.';
  let attempts = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    attempts += 1;
    const chat = await handleChat(env, {
      mode: 'vex',
      messages: [{ role: 'user', content: item.request }],
      robotText,
    });
    if (!chat.ok) return fail(failureText(chat, 'The AI request failed.'), attempts);
    const reply = String(chat.reply || '').trim();
    const problem = coachReplyProblem(robot, reply, item);
    if (problem) {
      lastProblem = problem;
      continue;
    }
    return {
      outcome: {
        id: item.id,
        mode: item.mode,
        platform: item.platform,
        ok: true,
        attempts,
        provider: chat.provider || '',
        model: chat.model || '',
      },
      example: {
        id: item.id,
        mode: 'vex',
        platform: robotPlatform(robot),
        templateId: item.templateId,
        request: item.request,
        reply,
        tags: [...item.tags],
        verifiedAt: now(),
        provider: chat.provider || '',
        model: chat.model || '',
      },
    };
  }
  return fail(lastProblem, attempts);
}

async function trainCase(env: AiEnv, item: TrainingCase, now: () => number): Promise<CaseResult> {
  const robot = templateRobot(item.templateId);
  if (!robot) {
    return {
      outcome: {
        id: item.id,
        mode: item.mode,
        platform: item.platform,
        ok: false,
        error: `Unknown robot template: ${item.templateId}`,
      },
    };
  }
  const actual = robotPlatform(robot);
  if (actual !== item.platform) {
    return {
      outcome: {
        id: item.id,
        mode: item.mode,
        platform: item.platform,
        ok: false,
        error: `Template ${item.templateId} is ${actual}, not ${item.platform}.`,
      },
    };
  }
  const robotText = robotContext(robot);
  return item.mode === 'code'
    ? trainCodeCase(env, item, robot, robotText, now)
    : trainVexCase(env, item, robot, robotText, now);
}

function readExistingExamples(outFile: string): TrainingExample[] {
  try {
    if (!existsSync(outFile)) return [];
    return parseTrainingExamples(JSON.parse(readFileSync(outFile, 'utf8')));
  } catch {
    return [];
  }
}

function writeTrainingFile(outFile: string, examples: TrainingExample[], now: () => number): void {
  mkdirSync(dirname(outFile), { recursive: true });
  const data: TrainingFile = { version: 1, updatedAt: new Date(now()).toISOString(), examples };
  const temp = `${outFile}.tmp-${process.pid}`;
  writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  renameSync(temp, outFile);
}

/**
 * Train the selected cases and save verified examples. Failed cases keep their older verified
 * example (when one exists) and are reported. Provider calls are sequential to respect free limits.
 */
export async function runTrainer(env: AiEnv, options: TrainerOptions = {}): Promise<TrainerReport> {
  const outFile = options.outFile ?? trainingFile();
  const cases = options.cases ?? TRAINING_CASES;
  const now = options.now ?? (() => Date.now());
  const existing = readExistingExamples(outFile);
  const byId = new Map(existing.map((example) => [example.id, example]));
  const hadExisting = new Set(byId.keys());
  const outcomes: TrainerOutcome[] = [];
  let trained = 0;
  let failed = 0;
  let repaired = 0;

  for (let index = 0; index < cases.length; index += 1) {
    const item = cases[index];
    options.onEvent?.({ type: 'start', index, total: cases.length, caseId: item.id });
    let result: CaseResult;
    try {
      result = await trainCase(env, item, now);
    } catch (e) {
      result = {
        outcome: {
          id: item.id,
          mode: item.mode,
          platform: item.platform,
          ok: false,
          error: e instanceof Error ? e.message : String(e),
        },
      };
    }
    const outcome = result.outcome;
    if (outcome.ok && result.example) {
      byId.set(outcome.id, result.example);
      trained += 1;
      if (outcome.repaired) repaired += 1;
    } else {
      failed += 1;
      if (hadExisting.has(outcome.id)) outcome.keptExisting = true;
    }
    outcomes.push(outcome);
    options.onEvent?.({ type: 'done', index, total: cases.length, caseId: item.id, outcome });
  }

  const finalExamples = [...byId.values()];
  const write = !options.dryRun && trained > 0;
  if (write) writeTrainingFile(outFile, finalExamples, now);
  // A dry run reports the number of examples that would be saved when at least one case passed.
  const wroteOrWouldWrite = write || (options.dryRun && trained > 0);

  return {
    total: cases.length,
    trained,
    failed,
    repaired,
    saved: wroteOrWouldWrite ? finalExamples.length : existing.length,
    outFile,
    outcomes,
  };
}
