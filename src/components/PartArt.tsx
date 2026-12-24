import type { Rotation } from '../types';
import { getPart } from '../parts';
import { ART } from './partArt/palette';
import { PART_ART } from './partArt/allArt';
import { PART_PHOTOS } from './partArt/photos';
import { artFrame, CELL_UNITS } from './partArt/frame';

interface Props {
  partId: string;
  /** Turn the drawing with the part on the grid. */
  rotation?: Rotation;
  className?: string;
}

/**
 * A picture of a real VEX part. It uses the part's product photo, turned to
 * match the part on the grid. If a photo file is missing, it falls back to an
 * inline SVG drawing. It fills its box and keeps the part's shape, so it can
 * sit in a small chip or a full grid cell.
 * The picture is decorative: the part name is always shown or read next to it.
 */
export function PartArt({ partId, rotation = 0, className }: Props) {
  const part = getPart(partId);
  if (!part) return null;

  const frame = artFrame(part.w, part.h, rotation);
  const w = part.w * CELL_UNITS;
  const h = part.h * CELL_UNITS;
  const photo = PART_PHOTOS[partId];
  const classes = className ? `part-art ${className}` : 'part-art';

  if (photo) {
    return (
      <svg
        className={classes}
        viewBox={frame.viewBox}
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
        focusable="false"
      >
        <g transform={frame.transform || undefined}>
          <image href={photo} x="0" y="0" width={w} height={h} preserveAspectRatio="xMidYMid meet" />
        </g>
      </svg>
    );
  }

  const pad = Math.min(w, h) * 0.14;
  const fallback =
    `<rect x="${pad}" y="${pad}" width="${w - pad * 2}" height="${h - pad * 2}" rx="${pad}" ` +
    `fill="${ART.caseMid}" stroke="${ART.metal}" stroke-width="2"/>` +
    `<circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) * 0.16}" fill="${ART.steel}"/>`;
  const art = PART_ART[partId] ?? fallback;
  const inner = frame.transform ? `<g transform="${frame.transform}">${art}</g>` : art;

  return (
    <svg
      className={classes}
      viewBox={frame.viewBox}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: inner }}
    />
  );
}
