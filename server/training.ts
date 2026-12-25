/**
 * Verified training examples for VEX Coach and Code Mode.
 *
 * The trainer (server/trainer.ts, `npm run train:vex`) saves examples here only after they pass
 * the robot and code checkers. When a user asks VEX Coach or Code Mode a question, one matching
 * verified example is added to the system prompt as a style and API reference.
 */

import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Platform } from '../src/types.ts';

export type TrainingMode = 'vex' | 'code';

export interface TrainingExample {
  id: string;
  mode: TrainingMode;
  platform: Platform;
  templateId: string;
  request: string;
  /** Verified VEXcode Python program for Code Mode examples. */
  code?: string;
  /** Verified answer text for VEX Coach examples. */
  reply?: string;
  tags: string[];
  provider?: string;
  model?: string;
  verifiedAt: number;
}

export interface TrainingFile {
  version: 1;
  updatedAt: string;
  examples: TrainingExample[];
}

export interface TrainingQuery {
  mode: TrainingMode;
  platform: Platform;
  request: string;
}

const DEFAULT_TRAINING_FILE = fileURLToPath(new URL('./vex-training.json', import.meta.url));
const MAX_EXAMPLES = 120;
const MAX_REQUEST = 400;
const MAX_CODE = 6000;
const MAX_REPLY = 4000;
const MAX_TAGS = 12;

/** Path of the training data file. VEXLAB_TRAINING_FILE can point at a different file. */
export function trainingFile(): string {
  const override = process.env.VEXLAB_TRAINING_FILE;
  return override && override.trim() ? override.trim() : DEFAULT_TRAINING_FILE;
}

function fullText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
}

function cleanText(value: unknown, max: number): string {
  return fullText(value).slice(0, max);
}

function cleanTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const tags: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const tag = item.trim().toLowerCase().slice(0, 24);
    if (tag && !tags.includes(tag)) tags.push(tag);
    if (tags.length >= MAX_TAGS) break;
  }
  return tags;
}

/**
 * Clean training data read from disk or written by the trainer. Bad examples are dropped.
 * Accepts either the full { version, examples } file or a bare example list.
 */
export function parseTrainingExamples(raw: unknown): TrainingExample[] {
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { examples?: unknown }).examples)
      ? (raw as { examples: unknown[] }).examples
      : [];
  const examples: TrainingExample[] = [];
  const ids = new Set<string>();
  for (const item of list) {
    if (examples.length >= MAX_EXAMPLES) break;
    if (!item || typeof item !== 'object') continue;
    const value = item as Record<string, unknown>;
    const id = cleanText(value.id, 80).toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{0,79}$/.test(id) || ids.has(id)) continue;
    const mode = value.mode === 'vex' || value.mode === 'code' ? value.mode : null;
    const platform = value.platform === 'v5' || value.platform === 'iq' ? value.platform : null;
    if (!mode || !platform) continue;
    const request = cleanText(value.request, MAX_REQUEST);
    if (!request) continue;
    const example: TrainingExample = {
      id,
      mode,
      platform,
      templateId: cleanText(value.templateId, 60),
      request,
      tags: cleanTags(value.tags),
      verifiedAt:
        typeof value.verifiedAt === 'number' && Number.isFinite(value.verifiedAt) && value.verifiedAt > 0
          ? value.verifiedAt
          : 0,
    };
    if (mode === 'code') {
      // Do not cut a program short: an oversized program is dropped instead of clipped.
      const code = fullText(value.code);
      if (!code || code.length > MAX_CODE) continue;
      example.code = code;
    } else {
      // Do not cut an answer short, because that can break a code block in the middle.
      const reply = fullText(value.reply);
      if (!reply || reply.length > MAX_REPLY) continue;
      example.reply = reply;
    }
    const provider = cleanText(value.provider, 60);
    const model = cleanText(value.model, 100);
    if (provider) example.provider = provider;
    if (model) example.model = model;
    ids.add(id);
    examples.push(example);
  }
  return examples;
}

let cache: { file: string; mtimeMs: number; size: number; examples: TrainingExample[] } | null = null;

/** Read and clean the training examples. A missing or broken file gives an empty list. */
export function loadTrainingExamples(file = trainingFile()): TrainingExample[] {
  try {
    const info = statSync(file);
    if (cache && cache.file === file && cache.mtimeMs === info.mtimeMs && cache.size === info.size) {
      return cache.examples;
    }
    const examples = parseTrainingExamples(JSON.parse(readFileSync(file, 'utf8')));
    cache = { file, mtimeMs: info.mtimeMs, size: info.size, examples };
    return examples;
  } catch {
    return [];
  }
}

const STOP_WORDS = new Set([
  'the', 'and', 'then', 'with', 'for', 'this', 'that', 'robot', 'please', 'after', 'before', 'into', 'from',
  'your', 'have', 'does', 'what', 'which', 'when', 'where', 'will', 'should', 'could', 'would', 'about', 'make',
  'need', 'want', 'use', 'using', 'can', 'how', 'why', 'are', 'was', 'were', 'not', 'but', 'you', 'its', 'our',
  'out', 'all', 'any', 'more', 'most', 'some', 'than',
]);

/** Words worth matching between a request and a training example. */
function keywords(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) || [];
  return [...new Set(words.filter((word) => word.length >= 3 && !STOP_WORDS.has(word)))];
}

/**
 * Pick the verified example that best fits the request. Only examples for the same mode and
 * platform are used. A request with no shared words gets no example.
 */
export function selectTrainingExample(examples: TrainingExample[], query: TrainingQuery): TrainingExample | null {
  const tokens = keywords(query.request);
  if (tokens.length === 0) return null;
  let best: TrainingExample | null = null;
  let bestScore = 0;
  for (const example of examples) {
    if (example.mode !== query.mode || example.platform !== query.platform) continue;
    const tagText = example.tags.join(' ').toLowerCase();
    const requestText = example.request.toLowerCase();
    let score = 0;
    for (const token of tokens) {
      if (example.tags.includes(token)) score += 3;
      else if (tagText.includes(token)) score += 2;
      if (requestText.includes(token)) score += 1;
    }
    if (score <= 0) continue;
    if (score > bestScore || (score === bestScore && best && example.verifiedAt > best.verifiedAt)) {
      best = example;
      bestScore = score;
    }
  }
  return best;
}

/** One verified example formatted for the system prompt, or an empty string when none fits. */
export function trainingBlock(examples: TrainingExample[], query: TrainingQuery): string {
  const example = selectTrainingExample(examples, query);
  if (!example) return '';
  const note =
    'Verified training example. It can come from a different robot: the ports, part names, and numbers in it belong to that example, not your robot. Use it only for style and correct API use. Follow the ROBOT section above for the real parts, ports, roles, and platform.';
  if (example.mode === 'code' && example.code) {
    return `\n\nVERIFIED CODE EXAMPLE (${example.platform.toUpperCase()})\n${note}\nRequest: ${example.request}\nReply:\n\`\`\`python\n${example.code}\n\`\`\``;
  }
  if (example.mode === 'vex' && example.reply) {
    return `\n\nVERIFIED VEX COACH EXAMPLE (${example.platform.toUpperCase()})\n${note}\nQuestion: ${example.request}\nAnswer:\n${example.reply}`;
  }
  return '';
}

/** Load the data file and pick the best example for this request. */
export function trainingBlockFor(query: TrainingQuery, file = trainingFile()): string {
  return trainingBlock(loadTrainingExamples(file), query);
}
