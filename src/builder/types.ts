import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { ChangeOptions } from '../history';
import type { DriverAction, DriverInput, DriverStop, SimFrame } from '../simulator';
import type { PlacedPart, RobotHardware, Rotation } from '../types';

export type BuilderView = '2d' | '3d';

type DragKind = 'new' | 'move';

export interface DragInfo {
  kind: DragKind;
  partId: string;
  instanceId?: string;
  rotation: Rotation;
  /** Pointer distance from the top-left corner of the part, in pixels. */
  offsetX: number;
  offsetY: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  moved: boolean;
}

export interface Ghost {
  partId: string;
  rotation: Rotation;
  x: number;
  y: number;
  offsetX: number;
  offsetY: number;
  w: number;
  h: number;
}

export interface DryRunBarInfo {
  label: string;
  index: number;
  steps: number;
  playing: boolean;
  atEnd: boolean;
  /** Hardware and preview scale note shown in the bar. */
  note?: string;
  /** Controls for an interactive driver-control loop, when one is on screen. */
  driver?: DryRunDriverInfo | null;
}

/** What the dry-run bar needs to show live driver controls and their state. */
export interface DryRunDriverInfo {
  /** What just happened, for example "Drove forward" or "Bumper Switch pressed — driver loop stopped." */
  status: string;
  ended: boolean;
  hasDrive: boolean;
  mapping: string[];
  actions: DriverAction[];
  stops: DriverStop[];
}

export interface SimMarker {
  x: number;
  y: number;
  heading: number;
  duration: number;
}

/** State and actions for the robot builder. */
export interface BuilderApi {
  selectedId: string | null;
  selectPart: (id: string | null) => void;
  /** Spoken text for the last keyboard action, for a live region. */
  announcement: string;
  gridRef: RefObject<HTMLDivElement | null>;
  view: BuilderView;
  setView: (view: BuilderView) => void;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  ghost: Ghost | null;
  dryRunBar: DryRunBarInfo | null;
  marker: SimMarker | null;
  toggleDryRunPlay: () => void;
  restartDryRun: () => void;
  closeDryRun: () => void;
  /** Move the marker one step during an interactive driver-control dry run. */
  driveMove: (input: DriverInput) => void;
  /** Press one of the code's controller button actions. */
  pressDriverAction: (actionId: string) => void;
  /** Simulate one of the sensor conditions that ends the driver loop. */
  triggerDriverSensor: (stopId: string) => void;
  /** End the driver loop without a sensor. */
  endDriverLoop: () => void;
  startNewDrag: (partId: string, e: ReactPointerEvent<HTMLElement>) => void;
  placeFromLibrary: (partId: string) => void;
  startMoveDrag: (instanceId: string, e: ReactPointerEvent<HTMLElement>) => void;
  movePlaced: (instanceId: string, x: number, y: number) => void;
  updatePlaced: (instanceId: string, patch: Partial<PlacedPart>, opts?: ChangeOptions) => void;
  rotatePlaced: (instanceId: string) => void;
  deletePlaced: (instanceId: string) => void;
  /** Merge a patch into the robot's hardware settings. mergeKey groups fast edits into one Undo step. */
  updateHardware: (patch: Partial<RobotHardware>, mergeKey?: string) => void;
}

/** Builder state and actions plus the dry-run starter used by robot commands. */
export interface UseBuilderResult extends BuilderApi {
  /** Start a dry run with frames from parseProgramPlan and buildTimeline. */
  startDryRun: (frames: SimFrame[], note?: string) => void;
}
