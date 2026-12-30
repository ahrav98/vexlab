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
