export type Category = 'motor' | 'sensor' | 'control' | 'controller' | 'power' | 'motion' | 'structure';

export type Rotation = 0 | 90 | 180 | 270;

export type Platform = 'v5' | 'iq';

export type MotorCartridge = 'green' | 'blue' | 'red';

/** V5 Brain 3-wire port letter, from A to H. */
export type ThreeWirePort = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h';

/** Per-robot drive hardware settings. A missing field uses the platform default. */
export interface RobotHardware {
  /** Driven wheel circumference in millimeters (distance one wheel turn rolls). */
  wheelSize: number;
  /** External drivetrain gear ratio: motor turns for one wheel turn. 1 = direct drive. */
  gearRatio: number;
  /** V5 Smart Motor cartridge. IQ motors use their own gear setting. */
  cartridge: MotorCartridge;
  /** Distance between the centers of the left and right wheels, in millimeters. */
  trackWidth: number;
  /** Set the reversed flag in the Motor(...) line for this motor role. */
  reverseLeft: boolean;
  reverseRight: boolean;
  reverseArm: boolean;
  reverseIntake: boolean;
}

export type AppView = 'builder' | 'plan' | 'photo' | 'design' | 'ai' | 'programs' | 'robots';

/** The job of a motor on the robot. An empty role means auto (port order). */
export type MotorRole = 'left' | 'right' | 'arm' | 'intake' | 'unused';

export interface Part {
  id: string;
  name: string;
  category: Category;
  /** Width in grid cells when the part is not rotated. */
  w: number;
  /** Height in grid cells when the part is not rotated. */
  h: number;
  /** True if the part plugs into a brain port. */
  port: boolean;
  kit: string;
  note: string;
}

export interface PlacedPart {
  id: string;
  partId: string;
  x: number;
  y: number;
  rotation: Rotation;
  label: string;
  /** Port number as text, or empty when not connected. */
  port: string;
  /** Motor role. Missing means auto (first motors by port become left, right, arm, intake). */
  role?: MotorRole;
  /** V5 3-wire port for the Bumper Switch and other 3-wire sensors. Missing means port A. */
  threeWirePort?: ThreeWirePort;
}

/** Code before and after an AI code fix, kept so the fix can be undone later. */
export interface AppliedAiFix {
  /** ID shared by copies of the same fix, when known. */
  id?: string;
  before: string;
  fixed: string;
  /** Earlier fix that led to `before`, when Undo AI fix can step back again. */
  previous?: AppliedAiFix;
}

/** A generated VEXcode Python program saved with a robot. */
export interface SavedProgram {
  id: string;
  name: string;
  code: string;
  platform: Platform;
  /** The request or note that made this program. Empty for hand-saved code. */
  request: string;
  createdAt: number;
  /** Record of the last AI fix on this code, when the fix can still be undone. */
  undoFix?: AppliedAiFix;
}

export interface Robot {
  id: string;
  name: string;
  parts: PlacedPart[];
  /** Hardware settings. Missing fields use the platform defaults (safe for old robots). */
  hardware?: Partial<RobotHardware>;
  /** True when parts were placed in approximate positions from a photo scan. */
  layoutApproximate?: boolean;
  createdAt: number;
  updatedAt: number;
  programs: SavedProgram[];
}

/** Mutable ref to the open robot, kept in sync by useRobotEditor. */
export type RobotRef = { current: Robot };
