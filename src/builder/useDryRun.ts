import { useEffect, useState } from 'react';
import type { SimFrame } from '../simulator';
import type { DryRunBarInfo, SimMarker } from './types';

interface DryRunState {
  frames: SimFrame[];
  index: number;
  playing: boolean;
  note?: string;
}

/** Owns the dry-run playback state and timer. */
export function useDryRun() {
  const [dryRun, setDryRun] = useState<DryRunState | null>(null);

  useEffect(() => {
    if (!dryRun || !dryRun.playing) return;
    const frame = dryRun.frames[dryRun.index];
    if (!frame) return;
    if (dryRun.index >= dryRun.frames.length - 1) {
      setDryRun((d) => (d ? { ...d, playing: false } : d));
      return;
    }
    const id = window.setTimeout(() => {
      setDryRun((d) => {
        if (!d || !d.playing) return d;
        const next = Math.min(d.index + 1, d.frames.length - 1);
        return { ...d, index: next, playing: next < d.frames.length - 1 };
      });
    }, frame.duration);
    return () => window.clearTimeout(id);
  }, [dryRun]);

  function start(frames: SimFrame[], note?: string) {
    setDryRun({ frames, index: 0, playing: true, ...(note ? { note } : {}) });
  }

  function close() {
    setDryRun(null);
  }

  function togglePlay() {
    setDryRun((d) => (d ? { ...d, playing: !d.playing } : d));
  }

  function restart() {
    setDryRun((d) => (d ? { ...d, index: 0, playing: true } : d));
  }

  const simFrame = dryRun ? dryRun.frames[dryRun.index] : null;
  const bar: DryRunBarInfo | null =
    dryRun && simFrame
      ? {
          label: simFrame.label,
          index: dryRun.index,
          steps: dryRun.frames.length - 1,
          playing: dryRun.playing,
          atEnd: dryRun.index >= dryRun.frames.length - 1,
          ...(dryRun.note ? { note: dryRun.note } : {}),
        }
      : null;
  const marker: SimMarker | null =
    dryRun && simFrame
      ? {
          x: simFrame.x,
          y: simFrame.y,
          heading: simFrame.heading,
          duration: dryRun.index === 0 ? 0 : simFrame.duration,
        }
      : null;

  return { start, close, togglePlay, restart, bar, marker };
}
