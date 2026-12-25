import type { MotorCartridge, Platform, RobotHardware } from './types';

/** Limits for the numeric hardware settings. Values outside these limits are clamped. */
export const HARDWARE_LIMITS = {
  wheelSize: { min: 50, max: 1000 },
  gearRatio: { min: 0.1, max: 10 },
  trackWidth: { min: 40, max: 1000 },
} as const;

export interface CartridgeInfo {
  label: string;
  short: string;
  /** VEXcode V5 GearSetting constant. */
  gearSetting: string;
  /** Rough free speed in rpm, used for dry-run timing. */
  rpm: number;
}

export const MOTOR_CARTRIDGES: Record<MotorCartridge, CartridgeInfo> = {
  green: { label: 'Green 18:1 (200 rpm)', short: '18:1 green', gearSetting: 'RATIO_18_1', rpm: 200 },
  blue: { label: 'Blue 6:1 (600 rpm)', short: '6:1 blue', gearSetting: 'RATIO_6_1', rpm: 600 },
  red: { label: 'Red 36:1 (100 rpm)', short: '36:1 red', gearSetting: 'RATIO_36_1', rpm: 100 },
};

export const CARTRIDGE_OPTIONS: MotorCartridge[] = ['green', 'blue', 'red'];

/** Ordered reversed-motor settings, shared by labels and the settings panel. */
export const REVERSE_ROLES: {
  key: 'reverseLeft' | 'reverseRight' | 'reverseArm' | 'reverseIntake';
  label: string;
  short: string;
}[] = [
  { key: 'reverseLeft', label: 'Left drive', short: 'left' },
  { key: 'reverseRight', label: 'Right drive', short: 'right' },
  { key: 'reverseArm', label: 'Arm', short: 'arm' },
  { key: 'reverseIntake', label: 'Intake', short: 'intake' },
];

/** Defaults match the values the app used before hardware settings existed. */
export function defaultHardware(platform: Platform): RobotHardware {
  if (platform === 'iq') {
    return {
      wheelSize: 200,
      gearRatio: 1,
      cartridge: 'green',
      trackWidth: 173,
      reverseLeft: false,
      reverseRight: true,
      reverseArm: false,
      reverseIntake: false,
    };
  }
  return {
    wheelSize: 319.19,
    gearRatio: 1,
    cartridge: 'green',
    trackWidth: 295,
    reverseLeft: false,
    reverseRight: true,
    reverseArm: false,
    reverseIntake: false,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function readNumber(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

function clampTo(n: number, limit: { min: number; max: number }): number {
  return round2(Math.max(limit.min, Math.min(limit.max, n)));
}

/** Check untrusted hardware data (old browser data, backup, or share link). Missing fields stay unset. */
export function cleanHardware(value: unknown): Partial<RobotHardware> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const r = value as Record<string, unknown>;
  const out: Partial<RobotHardware> = {};
  const wheel = readNumber(r.wheelSize);
  if (wheel !== null) out.wheelSize = clampTo(wheel, HARDWARE_LIMITS.wheelSize);
  const gear = readNumber(r.gearRatio);
  if (gear !== null) out.gearRatio = clampTo(gear, HARDWARE_LIMITS.gearRatio);
  const track = readNumber(r.trackWidth);
  if (track !== null) out.trackWidth = clampTo(track, HARDWARE_LIMITS.trackWidth);
  if (r.cartridge === 'green' || r.cartridge === 'blue' || r.cartridge === 'red') out.cartridge = r.cartridge;
  if (typeof r.reverseLeft === 'boolean') out.reverseLeft = r.reverseLeft;
  if (typeof r.reverseRight === 'boolean') out.reverseRight = r.reverseRight;
  if (typeof r.reverseArm === 'boolean') out.reverseArm = r.reverseArm;
  if (typeof r.reverseIntake === 'boolean') out.reverseIntake = r.reverseIntake;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Full hardware settings for a robot. Missing fields use the safe platform defaults. */
export function resolveHardware(value: unknown, platform: Platform): RobotHardware {
  const base = defaultHardware(platform);
  const clean = cleanHardware(value);
  return clean ? { ...base, ...clean } : base;
}

/**
 * Keep only fields that differ from the platform defaults. Untouched settings then follow a
 * later platform change, and the result is undefined when every field is at its default.
 */
export function compactHardware(value: unknown, platform: Platform): Partial<RobotHardware> | undefined {
  const resolved = resolveHardware(value, platform);
  const defaults = defaultHardware(platform);
  const out: Partial<RobotHardware> = {};
  if (resolved.wheelSize !== defaults.wheelSize) out.wheelSize = resolved.wheelSize;
  if (resolved.gearRatio !== defaults.gearRatio) out.gearRatio = resolved.gearRatio;
  if (resolved.cartridge !== defaults.cartridge) out.cartridge = resolved.cartridge;
  if (resolved.trackWidth !== defaults.trackWidth) out.trackWidth = resolved.trackWidth;
  if (resolved.reverseLeft !== defaults.reverseLeft) out.reverseLeft = resolved.reverseLeft;
  if (resolved.reverseRight !== defaults.reverseRight) out.reverseRight = resolved.reverseRight;
  if (resolved.reverseArm !== defaults.reverseArm) out.reverseArm = resolved.reverseArm;
  if (resolved.reverseIntake !== defaults.reverseIntake) out.reverseIntake = resolved.reverseIntake;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Number as VEXcode Python source: 319.19, 295, 1, 1.5. */
export function formatHardwareNumber(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const r = round2(n);
  return Number.isInteger(r) ? String(r) : r.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

/** Full role labels for the motors that are set to reversed. */
export function reversedRoles(hw: RobotHardware): string[] {
  return REVERSE_ROLES.filter((r) => hw[r.key]).map((r) => r.label.toLowerCase());
}

export function reversedLabel(hw: RobotHardware): string {
  const roles = reversedRoles(hw);
  return roles.length > 0 ? roles.join(', ') : 'none';
}

/** Short reversed labels for the dry-run bar. */
export function reversedShort(hw: RobotHardware): string {
  const roles = REVERSE_ROLES.filter((r) => hw[r.key]).map((r) => r.short);
  return roles.length > 0 ? roles.join('+') : 'none';
}

/** Second Motor(...) argument: GearSetting on V5, fixed 1.0 on IQ. */
export function motorGearArg(hw: RobotHardware, platform: Platform): string {
  return platform === 'v5' ? `GearSetting.${MOTOR_CARTRIDGES[hw.cartridge].gearSetting}` : '1.0';
}

/** DriveTrain/SmartDrive geometry arguments after the motors (and gyro): wheel, track, wheel base, MM, gear ratio. */
export function driveGeometryArgs(hw: RobotHardware, platform: Platform): string {
  return `${formatHardwareNumber(hw.wheelSize)}, ${formatHardwareNumber(hw.trackWidth)}, ${
    platform === 'v5' ? 40 : 76
  }, MM, ${formatHardwareNumber(hw.gearRatio)}`;
}

/** Trailing comment for a reversed motor declaration, or an empty string. */
export function reversedComment(role: string | undefined, reversed: boolean): string {
  if (!reversed || !role) return '';
  return role === 'left' || role === 'right' ? `  # ${role} side is reversed` : `  # ${role} motor is reversed`;
}

/** Plain-text hardware line for AI prompts and the context panel. */
export function hardwareSummary(hw: RobotHardware, platform: Platform): string {
  const cartridge =
    platform === 'v5' ? `${MOTOR_CARTRIDGES[hw.cartridge].short} motor cartridge` : 'IQ Smart Motor gear setting';
  return `wheel size ${formatHardwareNumber(hw.wheelSize)} mm around, track width ${formatHardwareNumber(
    hw.trackWidth,
  )} mm, gear ratio ${formatHardwareNumber(hw.gearRatio)}, ${cartridge}, reversed motors: ${reversedLabel(hw)}.`;
}

/** Compact hardware line for the dry-run bar. */
export function hardwareNote(hw: RobotHardware, platform: Platform): string {
  const cartridge = platform === 'v5' ? MOTOR_CARTRIDGES[hw.cartridge].short : 'IQ motor';
  return `wheel ${formatHardwareNumber(hw.wheelSize)} mm · track ${formatHardwareNumber(
    hw.trackWidth,
  )} mm · gear ${formatHardwareNumber(hw.gearRatio)} · ${cartridge} · reversed ${reversedShort(hw)}`;
}

/**
 * Rough timing scales for the dry run, relative to the platform defaults.
 * The defaults give 1 for every scale, so old robots animate at the same speed as before.
 * drive and turn use wheel size, gear ratio, track width, and the V5 cartridge.
 * motor (arm/intake) uses only the V5 cartridge speed; IQ motors ignore it.
 */
export function dryRunScales(
  hw: RobotHardware,
  platform: Platform,
): { drive: number; turn: number; motor: number } {
  const base = defaultHardware(platform);
  const baseRpm = MOTOR_CARTRIDGES[base.cartridge].rpm;
  const rpm = platform === 'v5' ? MOTOR_CARTRIDGES[hw.cartridge].rpm : baseRpm;
  const speed = (hw.wheelSize / base.wheelSize) * (rpm / baseRpm) / Math.max(HARDWARE_LIMITS.gearRatio.min, hw.gearRatio);
  const clampScale = (n: number) => Math.max(0.2, Math.min(5, n));
  const drive = clampScale(1 / speed);
  const turn = clampScale((hw.trackWidth / base.trackWidth) / speed);
  const motor = clampScale(baseRpm / rpm);
  return { drive, turn, motor };
}

/** Scale a base step time and keep it inside the dry-run limits. */
export function scaleDuration(base: number, scale: number): number {
  return Math.round(Math.max(250, Math.min(3000, base * scale)));
}

export interface DrivePreview {
  /** Wheel speed at the motor free speed, in turns per minute. */
  wheelRpm: number;
  /** Wheel edge speed at free speed, in millimeters per second. */
  wheelSpeedMmPerSec: number;
  /** Estimated top speed in meters per second. */
  topSpeedMs: number;
  /** Estimated top speed in miles per hour. */
  topSpeedMph: number;
  /** In-place turn rate in degrees per second. */
  spinDegPerSec: number;
  /** Seconds for one full turn in place. */
  fullTurnSec: number;
  /** Plain warnings for settings that look far from normal. */
  warnings: string[];
}

/**
 * Estimate drive speed and turn rate from the hardware settings.
 * Numbers use the motor free speed at full throttle with no load, so a real robot is slower.
 * IQ Smart Motors ignore the V5 cartridge setting, the same way the dry run ignores it.
 */
export function drivePreview(value: unknown, platform: Platform): DrivePreview {
  const hw = resolveHardware(value, platform);
  const motorRpm = platform === 'v5' ? MOTOR_CARTRIDGES[hw.cartridge].rpm : MOTOR_CARTRIDGES.green.rpm;
  const wheelRpm = motorRpm / hw.gearRatio;
  const wheelSpeed = (wheelRpm * hw.wheelSize) / 60;
  const topSpeedMs = wheelSpeed / 1000;
  const topSpeedMph = topSpeedMs * 2.2369362920544;
  // In an in-place turn the wheels move at equal and opposite speeds, so the turn rate is 2v / track.
  const spinDegPerSec = (((2 * wheelSpeed) / hw.trackWidth) * 180) / Math.PI;
  const fullTurnSec = spinDegPerSec > 0 ? 360 / spinDegPerSec : 0;

  const warnings: string[] = [];
  if (hw.gearRatio > 5) {
    warnings.push(`Gear ratio ${formatHardwareNumber(hw.gearRatio)} is very high. The wheels will turn slowly. Check the number.`);
  } else if (hw.gearRatio < 0.25) {
    warnings.push(`Gear ratio ${formatHardwareNumber(hw.gearRatio)} is very low. The wheels will turn very fast. Check the number.`);
  }
  if (hw.wheelSize < 80 || hw.wheelSize > 500) {
    warnings.push(`Wheel size ${formatHardwareNumber(hw.wheelSize)} mm is far from normal VEX wheels. Check the measurement.`);
  }
  if (hw.trackWidth < 100 || hw.trackWidth > 600) {
    warnings.push(`Track width ${formatHardwareNumber(hw.trackWidth)} mm is far from normal robot sizes. Check the measurement.`);
  }
  if (topSpeedMs > 6) {
    warnings.push(`Top speed ${formatHardwareNumber(topSpeedMs)} m/s is very high. Check the gear ratio and wheel size.`);
  }
  if (spinDegPerSec > 1500) {
    warnings.push(`Turn rate ${formatHardwareNumber(spinDegPerSec)}°/s is very high. Check the track width and gear ratio.`);
  }

  return {
    wheelRpm: round2(wheelRpm),
    wheelSpeedMmPerSec: round2(wheelSpeed),
    topSpeedMs: round2(topSpeedMs),
    topSpeedMph: round2(topSpeedMph),
    spinDegPerSec: round2(spinDegPerSec),
    fullTurnSec: round2(fullTurnSec),
    warnings,
  };
}

export interface HardwareOptions {
  hardware?: Partial<RobotHardware>;
  platform?: Platform;
}
