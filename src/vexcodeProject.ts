import { safeFilename } from './backup';
import type { Platform } from './types';

/**
 * Ready VEXcode text project files.
 *
 * VEXcode V5 opens .v5python files and VEXcode IQ (2nd gen) opens .iqpython files.
 * Real VEXcode files are one line of JSON with the Python code in textContent.
 * The fields below match files saved by VEXcode V5 4.64.0 and VEXcode IQ 4.68.1.
 * The Python code creates the devices, so robotConfig stays empty.
 */

export const VEXCODE_FILE_FORMAT = '2.0.0';
/** Project file extension for each platform, without the dot. */
export const VEXCODE_EXTENSIONS: Record<Platform, string> = { v5: 'v5python', iq: 'iqpython' };
/** VEXcode app name for each platform. */
export const VEXCODE_APP_NAMES: Record<Platform, string> = { v5: 'VEXcode V5', iq: 'VEXcode IQ' };

export interface VexcodeProjectData {
  mode: 'Text';
  hardwareTarget: 'brain';
  textContent: string;
  textLanguage: 'python';
  robotConfig: Record<string, unknown>[];
  slot: number;
  platform: 'V5' | 'IQ';
  sdkVersion: string;
  appVersion: string;
  fileFormat: string;
  targetBrainGen: 'First' | 'Second';
  v5Sounds?: { name: string; url: string }[];
  v5SoundsEnabled: boolean;
  aiVisionSettings?: {
    colors: unknown[];
    codes: unknown[];
    tags: boolean;
    AIObjects: boolean;
    AIObjectModel: unknown[];
    aiModelDropDownValue: unknown;
  };
}

const PLATFORM_FIELDS: Record<
  Platform,
  Pick<VexcodeProjectData, 'platform' | 'sdkVersion' | 'appVersion' | 'targetBrainGen'>
> = {
  v5: { platform: 'V5', sdkVersion: '20240802.15.00.00', appVersion: '4.64.0', targetBrainGen: 'First' },
  iq: { platform: 'IQ', sdkVersion: '20230818.11.00.00', appVersion: '4.68.1', targetBrainGen: 'Second' },
};

/** File name for a VEXcode project: "My Auto" on V5 gives "My-Auto.v5python". */
export function vexcodeProjectFilename(name: string, platform: Platform): string {
  return `${safeFilename(name, 'vex-program')}.${VEXCODE_EXTENSIONS[platform]}`;
}

/** Text of a VEXcode project file that opens in VEXcode V5 or VEXcode IQ. */
export function buildVexcodeProject(code: string, platform: Platform): string {
  const fields = PLATFORM_FIELDS[platform];
  const data: VexcodeProjectData = {
    mode: 'Text',
    hardwareTarget: 'brain',
    textContent: String(code ?? '').replace(/\r\n?/g, '\n'),
    textLanguage: 'python',
    robotConfig: [],
    slot: 0,
    platform: fields.platform,
    sdkVersion: fields.sdkVersion,
    appVersion: fields.appVersion,
    fileFormat: VEXCODE_FILE_FORMAT,
    targetBrainGen: fields.targetBrainGen,
    ...(platform === 'v5'
      ? {
          v5Sounds: [],
          v5SoundsEnabled: false,
          aiVisionSettings: {
            colors: [],
            codes: [],
            tags: true,
            AIObjects: true,
            AIObjectModel: [],
            aiModelDropDownValue: null,
          },
        }
      : { v5SoundsEnabled: false }),
  };
  return JSON.stringify(data);
}

/** VEXcode project file types that hold Python code. */
const VEXCODE_PYTHON_EXTENSIONS = ['v5python', 'iqpython'] as const;
/** VEXcode project file types that hold blocks or C++, not Python. */
const VEXCODE_BLOCKS_EXTENSIONS = ['v5blocks', 'iqblocks'] as const;
const VEXCODE_CPP_EXTENSIONS = ['v5cpp', 'iqcpp', 'expcpp', 'v5code'] as const;

/** File extensions the Programs import panel can read, in picker order. */
export const PROGRAM_FILE_EXTENSIONS = [
  'py',
  'txt',
  ...VEXCODE_PYTHON_EXTENSIONS,
  ...VEXCODE_BLOCKS_EXTENSIONS,
  ...VEXCODE_CPP_EXTENSIONS,
] as const;

/** Value for the file picker's accept attribute in the Programs import panel. */
export const PROGRAM_FILE_ACCEPT = [
  ...PROGRAM_FILE_EXTENSIONS.map((ext) => `.${ext}`),
  'text/x-python',
  'text/plain',
  'application/json',
].join(',');

export const BLOCKS_PROJECT_MESSAGE =
  'That is a VEXcode Blocks project. In VEXcode, open the Code Viewer and select "Convert to Text Project", then load the new .v5python or .iqpython file.';
export const CPP_PROJECT_MESSAGE = 'VEX Lab programs use VEXcode Python. Open that C++ project in VEXcode, or paste Python code instead.';
const READ_PROJECT_MESSAGE = 'That VEXcode project file could not be read. Save it again from VEXcode, or load the .py file instead.';
const NOT_PROJECT_MESSAGE =
  'That file is not a VEXcode Python text project. Save it as a .v5python or .iqpython project in VEXcode, or load the .py code file.';

/** Lowercase file extension without the dot, or an empty string when there is none. */
export function programFileExtension(fileName: string): string {
  const base = String(fileName ?? '').split(/[\\/]/).pop() ?? '';
  const match = base.toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : '';
}

export function isVexcodePythonExtension(ext: string): boolean {
  return (VEXCODE_PYTHON_EXTENSIONS as readonly string[]).includes(ext);
}

export function isVexcodeBlocksExtension(ext: string): boolean {
  return (VEXCODE_BLOCKS_EXTENSIONS as readonly string[]).includes(ext);
}

export function isVexcodeCppExtension(ext: string): boolean {
  return (VEXCODE_CPP_EXTENSIONS as readonly string[]).includes(ext);
}

/** True when text looks like the JSON object inside a VEXcode project file. */
export function looksLikeVexcodeProject(text: string): boolean {
  const start = String(text ?? '')
    .replace(/^\uFEFF/, '')
    .trimStart();
  return start.startsWith('{') && /"(?:textContent|cpp|blocks)"\s*:/.test(start);
}

export type ParsedVexcodeProject =
  | { ok: true; code: string; platform?: Platform }
  | { ok: false; error: string };

/** Read the Python code from a VEXcode project file. Other project fields are ignored. */
export function parseVexcodeProject(text: string, ext = ''): ParsedVexcodeProject {
  let data: unknown;
  try {
    data = JSON.parse(String(text ?? '').replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, error: READ_PROJECT_MESSAGE };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: READ_PROJECT_MESSAGE };
  }
  const project = data as Record<string, unknown>;
  if (project.mode === 'Blocks' || 'cpp' in project || typeof project.blocks === 'string') {
    return { ok: false, error: BLOCKS_PROJECT_MESSAGE };
  }
  if (project.textLanguage === 'cpp') return { ok: false, error: CPP_PROJECT_MESSAGE };
  if (project.mode !== 'Text' || typeof project.textContent !== 'string') {
    return { ok: false, error: NOT_PROJECT_MESSAGE };
  }
  if (project.textLanguage !== undefined && project.textLanguage !== 'python') {
    return { ok: false, error: NOT_PROJECT_MESSAGE };
  }
  let platform: Platform | undefined;
  if (project.platform === 'V5') platform = 'v5';
  else if (project.platform === 'IQ') platform = 'iq';
  else if (ext === 'v5python') platform = 'v5';
  else if (ext === 'iqpython') platform = 'iq';
  return platform ? { ok: true, code: project.textContent, platform } : { ok: true, code: project.textContent };
}
