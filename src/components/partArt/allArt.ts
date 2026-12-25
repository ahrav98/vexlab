import { CONTROL_ART } from './controlArt';
import { SENSOR_V5_ART } from './sensorV5Art';
import { SENSOR_IQ_ART } from './sensorIqArt';
import { MOTION_ART } from './motionArt';
import { STRUCTURE_ART } from './structureArt';
import { EXTRA_ART } from './extraArt';

/** Every part drawing, keyed by part id. Each value is inner SVG markup. */
export const PART_ART: Record<string, string> = {
  ...CONTROL_ART,
  ...SENSOR_V5_ART,
  ...SENSOR_IQ_ART,
  ...MOTION_ART,
  ...STRUCTURE_ART,
  ...EXTRA_ART,
};
