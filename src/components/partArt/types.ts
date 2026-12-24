/**
 * Inner SVG shapes for one part. Draw in a viewBox with 32 units per grid
 * cell: a 1x1 part uses 32x32, a 2x2 part uses 64x64, a 4x3 part uses 128x96,
 * and an 8x1 beam uses 256x32. Do not include an outer <svg> element.
 */
export type PartArtMap = Record<string, string>;
