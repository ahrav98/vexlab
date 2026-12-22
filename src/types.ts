export type Category = 'motor' | 'sensor' | 'control' | 'power' | 'motion' | 'structure';

export type Rotation = 0 | 90 | 180 | 270;

export interface Part {
  id: string;
  name: string;
  short: string;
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
}

export interface Robot {
  id: string;
  name: string;
  parts: PlacedPart[];
  createdAt: number;
  updatedAt: number;
}
