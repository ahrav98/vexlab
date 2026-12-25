/**
 * Train the VEX Coach and Code Mode AIs with verified examples.
 * Run with: npm run train:vex -- [--only=code|vex] [--ids=a,b] [--limit=N] [--out=FILE] [--dry-run]
 * API keys come from .env.local or project secrets. No keys are printed or saved.
 */

import { resolve } from 'node:path';
import { readAiEnv } from '../server/providers.ts';
import { trainingFile } from '../server/training.ts';
import { TRAINING_CASES, runTrainer } from '../server/trainer.ts';
import type { TrainingCase } from '../server/trainer.ts';

function usage(): string {
  return `VEX Trainer - train VEX Coach and Code Mode with checked examples

Usage:
  npm run train:vex -- [options]

Options:
  --only=code|vex   Train only one AI mode
  --ids=a,b,c       Train only these case ids
  --limit=N         Train the first N selected cases
  --out=FILE        Write training data to FILE (default: server/vex-training.json)
  --dry-run         Run and check answers, but do not write the training file
  --help, -h        Show this help

Case ids:
  ${TRAINING_CASES.map((c) => `${c.id} (${c.mode}, ${c.platform})`).join('\n  ')}

The trainer calls the configured AI providers, checks each answer with the VEX Lab robot and
code checkers, asks the code fixer to repair code once when needed, and saves only verified
examples. Failed cases do not erase older verified examples.
`;
}

function fail(message: string): never {
  console.error(message);
  console.error('Run "npm run train:vex -- --help" for options.');
  process.exit(1);
}

const args = process.argv.slice(2);
let only: 'code' | 'vex' | null = null;
let ids: string[] | null = null;
let limit: number | null = null;
let outArg: string | null = null;
let dryRun = false;

for (const arg of args) {
  if (arg === '--help' || arg === '-h') {
    console.log(usage());
    process.exit(0);
  }
  if (arg === '--dry-run') {
    dryRun = true;
    continue;
  }
  if (arg.startsWith('--only=')) {
    const value = arg.slice('--only='.length).trim();
    if (value !== 'code' && value !== 'vex') fail(`Unknown mode: ${value}. Use --only=code or --only=vex.`);
    only = value;
    continue;
  }
  if (arg.startsWith('--ids=')) {
    const list = arg
      .slice('--ids='.length)
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    if (list.length === 0) fail('--ids needs at least one case id.');
    ids = list;
    continue;
  }
  if (arg.startsWith('--limit=')) {
    const value = Number(arg.slice('--limit='.length));
    if (!Number.isInteger(value) || value < 1) fail('--limit must be a whole number of 1 or more.');
    limit = value;
    continue;
  }
  if (arg.startsWith('--out=')) {
    const value = arg.slice('--out='.length).trim();
    if (!value) fail('--out needs a file path.');
    outArg = value;
    continue;
  }
  fail(`Unknown option: ${arg}`);
}

let cases: TrainingCase[] = [...TRAINING_CASES];
if (only) cases = cases.filter((item) => item.mode === only);
if (ids) {
  const known = new Set(TRAINING_CASES.map((item) => item.id));
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length > 0) fail(`Unknown case id: ${unknown.join(', ')}.`);
  cases = cases.filter((item) => ids.includes(item.id));
}
if (limit !== null) cases = cases.slice(0, limit);
if (cases.length === 0) fail('No training cases match those options.');

const env = readAiEnv(process.env);
if (!env.gemini && !env.groq && !env.openrouter) {
  fail(
    'No AI key found. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY to .env.local or project secrets.',
  );
}

const outFile = outArg ? resolve(process.cwd(), outArg) : trainingFile();
console.log(`VEX Trainer: ${cases.length} case(s) -> ${outFile}`);
console.log('');

let report;
try {
  report = await runTrainer(env, {
    outFile,
    cases,
    dryRun,
    onEvent: (event) => {
      if (event.type === 'start') {
        process.stdout.write(`[${event.index + 1}/${event.total}] ${event.caseId} ... `);
      } else if (event.outcome) {
        const outcome = event.outcome;
        if (outcome.ok) {
          console.log(`ok${outcome.repaired ? ' (repaired)' : ''}${outcome.provider ? ` [${outcome.provider}]` : ''}`);
        } else {
          console.log(`FAILED: ${outcome.error || 'unknown error'}${outcome.keptExisting ? ' (kept older example)' : ''}`);
        }
      }
    },
  });
} catch (error) {
  console.error(`The trainer stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

console.log('');
console.log(`Trained: ${report.trained}, failed: ${report.failed}, repaired: ${report.repaired}`);
if (dryRun) {
  console.log(`Dry run: ${report.saved} verified example(s) would be saved. No file was written.`);
} else {
  console.log(`Examples saved: ${report.saved}`);
  if (report.trained > 0) console.log(`Training data: ${report.outFile}`);
}
// Automation can rely on this: every selected case must pass.
process.exitCode = report.trained > 0 && report.failed === 0 ? 0 : 1;
