import { PROGRAM_MAX_CHARS } from './programEdit';
import type { Platform } from './types';
import {
  BLOCKS_PROJECT_MESSAGE,
  CPP_PROJECT_MESSAGE,
  PROGRAM_FILE_EXTENSIONS,
  isVexcodeBlocksExtension,
  isVexcodeCppExtension,
  isVexcodePythonExtension,
  looksLikeVexcodeProject,
  parseVexcodeProject,
  programFileExtension,
} from './vexcodeProject';

/**
 * Helpers for pasting or loading VEXcode Python in the Programs view.
 * Files can be plain .py or .txt code, or a VEXcode Python project file
 * (.v5python / .iqpython), which holds the code inside one JSON object.
 * The helpers do no UI work, so they are easy to test.
 */

/** Largest program file the import panel reads, in bytes. Fits 30,000 characters even with JSON escapes. */
export const PROGRAM_FILE_MAX_BYTES = 200_000;
/** Longest saved program name, in characters. Keep in sync with ProgramsView. */
export const PROGRAM_NAME_MAX = 60;
/** Name used when the name box is empty and the file name gives nothing. */
export const DEFAULT_IMPORT_NAME = 'Imported program';

const PROGRAM_FILE_EXT_RE = new RegExp(`\\.(${PROGRAM_FILE_EXTENSIONS.join('|')})$`, 'i');

/** A program name that is safe to save: one line, no control characters, 60 characters at most. */
export function cleanImportedName(value: string, fallback = DEFAULT_IMPORT_NAME): string {
  const clean = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PROGRAM_NAME_MAX)
    .trim();
  return clean || fallback;
}

/** Program name from a file name: "my_robot.py" or "My Auto.v5python" gives "my robot" / "My Auto". */
export function programNameFromFile(fileName: string): string {
  const base = String(fileName ?? '').split(/[\\/]/).pop() ?? '';
  const stem = base
    .replace(PROGRAM_FILE_EXT_RE, '')
    .replace(/_+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleanImportedName(stem, DEFAULT_IMPORT_NAME);
}

/** A program name that is not used yet: keep the name, or add " (2)", " (3)", and so on. */
export function uniqueProgramName(name: string, existing: Iterable<string>): string {
  const base = cleanImportedName(name);
  const used = new Set(Array.from(existing, (item) => String(item ?? '').trim().toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; n < 10000; n += 1) {
    const suffix = ` (${n})`;
    const candidate = `${base.slice(0, PROGRAM_NAME_MAX - suffix.length).trimEnd()}${suffix}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return base;
}

/**
 * Clean code from a paste or a file: drop a byte order mark, use Unix line breaks,
 * and remove blank lines at the start and the end. Code lines and their indentation stay as they are.
 */
export function cleanImportedCode(text: string): string {
  return String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/^(?:[ \t]*\n)+/, '')
    .replace(/\s+$/, '');
}

/** Why imported code cannot be saved, or null when it can. */
export function importedCodeProblem(code: string): string | null {
  if (typeof code !== 'string' || !code.trim()) return 'Paste or load some code first.';
  if (code.length > PROGRAM_MAX_CHARS) return 'That program is too long. Keep it under 30,000 characters.';
  return null;
}

/** Short text for the live code check of an import draft. */
export function describeImportCheck(
  check: { applicable: boolean; warnings: unknown[] } | null,
  code: string,
): string {
  if (!code.trim()) return 'Paste code or load a .py or VEXcode file to check it against this robot.';
  const problem = importedCodeProblem(code);
  if (problem) return problem;
  if (!check || !check.applicable) {
    return 'Code check: add VEXcode Python (from vex import *) to check ports and devices.';
  }
  const count = check.warnings.length;
  if (count === 0) return 'Code check: no problems found.';
  return `Code check: ${count} ${count === 1 ? 'problem' : 'problems'} in this code. You can still save it.`;
}

/** The part of a File object the import panel needs. */
export interface ProgramFileLike {
  name: string;
  size: number;
  text(): Promise<string>;
}

export interface ReadProgramOptions {
  /** Robot platform. A VEXcode project for the other platform is refused with a clear message. */
  platform?: Platform;
}

export type ProgramFileResult =
  | { ok: true; name: string; code: string; projectPlatform?: Platform }
  | { ok: false; error: string };

/** Read one program file for the import panel. Never throws. */
export async function readProgramFile(file: ProgramFileLike, options: ReadProgramOptions = {}): Promise<ProgramFileResult> {
  if (!file) return { ok: false, error: 'Choose a .py file or VEXcode project to load.' };
  if (typeof file.size === 'number' && file.size > PROGRAM_FILE_MAX_BYTES) {
    return {
      ok: false,
      error: `That file is too large. Use a file under ${PROGRAM_FILE_MAX_BYTES / 1000} KB.`,
    };
  }
  let text = '';
  try {
    text = await file.text();
  } catch {
    return { ok: false, error: 'The app could not read that file.' };
  }
  const ext = programFileExtension(file.name);
  if (isVexcodeBlocksExtension(ext)) return { ok: false, error: BLOCKS_PROJECT_MESSAGE };
  if (isVexcodeCppExtension(ext)) return { ok: false, error: CPP_PROJECT_MESSAGE };
  if (isVexcodePythonExtension(ext) || looksLikeVexcodeProject(text)) {
    const parsed = parseVexcodeProject(text, ext);
    if (!parsed.ok) return parsed;
    const code = cleanImportedCode(parsed.code);
    if (!code) return { ok: false, error: 'That VEXcode project has no code in it.' };
    if (options.platform && parsed.platform && parsed.platform !== options.platform) {
      const name = parsed.platform === 'v5' ? 'VEXcode V5' : 'VEXcode IQ';
      const robot = parsed.platform === 'v5' ? 'V5' : 'IQ';
      const article = parsed.platform === 'v5' ? 'a' : 'an';
      return {
        ok: false,
        error: `That is a ${name} project. Use ${article} ${robot} robot, or open the file in VEXcode.`,
      };
    }
    return {
      ok: true,
      name: programNameFromFile(file.name),
      code,
      ...(parsed.platform ? { projectPlatform: parsed.platform } : {}),
    };
  }
  const code = cleanImportedCode(text);
  if (!code) return { ok: false, error: 'That file has no code in it.' };
  return { ok: true, name: programNameFromFile(file.name), code };
}
