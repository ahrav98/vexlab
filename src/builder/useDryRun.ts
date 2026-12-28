import { useEffect, useState } from 'react';
import { applyDriverMove } from '../simulator';
import type { DriverInput, SimFrame } from '../simulator';
import type { DryRunBarInfo, DryRunDriverInfo, SimMarker } from './types';

interface DriverRunState {
  x: number;
  y: number;
  heading: number;
  status: string;
  ended: boolean;
}

interface DryRunState {
  frames: SimFrame[];
  index: number;
  playing: boolean;
  note?: string;
  /** Live position and message for an interactive driver-control loop. */
  driver?: DriverRunState;
}

const DRIVER_READY = 'Use the arrows or buttons to drive. Sensor buttons end the loop.';
const DRIVER_ENDED = 'Driver loop ended. Dry run complete.';

function isDriverFrame(frame: SimFrame | undefined): frame is SimFrame & { driver: NonNullable<SimFrame['driver']> } {
  return Boolean(frame?.driver?.interactive);
}

function initialDriver(frame: SimFrame & { driver: NonNullable<SimFrame['driver']> }): DriverRunState {
  return { x: frame.x, y: frame.y, heading: frame.heading, status: DRIVER_READY, ended: false };
}

/** Start the driver loop with the given message, or move on to the next frame when one is left. */
function finishDriver(d: DryRunState, status: string): DryRunState {
  if (!d.driver) return d;
  const done: DryRunState = {
    ...d,
    playing: false,
    driver: { ...d.driver, status, ended: true },
  };
  if (d.index < d.frames.length - 1) {
    return { ...done, index: d.index + 1, playing: true, driver: undefined };
  }
  return done;
}

/** Owns the dry-run playback state and timer, including interactive driver-control loops. */
export function useDryRun() {
  const [dryRun, setDryRun] = useState<DryRunState | null>(null);

  // Pause when playback lands on an interactive driver loop, and keep its live position.
  useEffect(() => {
    if (!dryRun) return;
    const frame = dryRun.frames[dryRun.index];
    if (isDriverFrame(frame) && !dryRun.driver) {
      setDryRun((d) => {
        if (!d || d.index !== dryRun.index || d.driver) return d;
        const target = d.frames[d.index];
        if (!isDriverFrame(target)) return d;
        return { ...d, playing: false, driver: initialDriver(target) };
      });
    }
  }, [dryRun]);

  useEffect(() => {
    if (!dryRun || !dryRun.playing) return;
    const frame = dryRun.frames[dryRun.index];
    if (!frame) return;
    // An interactive driver loop waits for the student's controls, not the timer.
    if (isDriverFrame(frame)) return;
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
    setDryRun((d) => {
      if (!d || d.driver) return d;
      return { ...d, playing: !d.playing };
    });
  }

  function restart() {
    setDryRun((d) => (d ? { frames: d.frames, index: 0, playing: true, ...(d.note ? { note: d.note } : {}) } : d));
  }

  function driveMove(input: DriverInput) {
    setDryRun((d) => {
      if (!d || !d.driver || d.driver.ended) return d;
      const moved = applyDriverMove({ x: d.driver.x, y: d.driver.y, heading: d.driver.heading }, input);
      return {
        ...d,
        driver: { ...d.driver, x: moved.position.x, y: moved.position.y, heading: moved.position.heading, status: moved.label },
      };
    });
  }

  function pressDriverAction(actionId: string) {
    setDryRun((d) => {
      if (!d || !d.driver || d.driver.ended) return d;
      const frame = d.frames[d.index];
      const action = frame?.driver?.actions.find((item) => item.id === actionId);
      if (!action) return d;
      return {
        ...d,
        driver: { ...d.driver, status: `${action.label}: ${action.motor} spins ${action.direction}.` },
      };
    });
  }

  function triggerDriverSensor(stopId: string) {
    setDryRun((d) => {
      if (!d || !d.driver || d.driver.ended) return d;
      const frame = d.frames[d.index];
      const stop = frame?.driver?.stops.find((item) => item.id === stopId);
      if (!stop) return d;
      return finishDriver(d, `${stop.label} — driver loop stopped.`);
    });
  }

  function endDriverLoop() {
    setDryRun((d) => {
      if (!d || !d.driver || d.driver.ended) return d;
      return finishDriver(d, DRIVER_ENDED);
    });
  }

  const simFrame = dryRun ? dryRun.frames[dryRun.index] : null;
  const driver: DriverRunState | null = dryRun?.driver ?? null;
  const driverInfo: DryRunDriverInfo | null =
    driver && simFrame?.driver
      ? {
          status: driver.status,
          ended: driver.ended,
          hasDrive: simFrame.driver.hasDrive,
          mapping: simFrame.driver.mapping,
          actions: simFrame.driver.actions,
          stops: simFrame.driver.stops,
        }
      : null;
  const lastFrame = dryRun ? dryRun.index >= dryRun.frames.length - 1 : false;
  const bar: DryRunBarInfo | null =
    dryRun && simFrame
      ? {
          label: simFrame.label,
          index: dryRun.index,
          steps: dryRun.frames.length - 1,
          playing: dryRun.playing,
          atEnd: driver ? driver.ended : lastFrame,
          ...(dryRun.note ? { note: dryRun.note } : {}),
          ...(driverInfo ? { driver: driverInfo } : {}),
        }
      : null;
  const marker: SimMarker | null =
    dryRun && simFrame
      ? {
          x: driver ? driver.x : simFrame.x,
          y: driver ? driver.y : simFrame.y,
          heading: driver ? driver.heading : simFrame.heading,
          duration: dryRun.index === 0 ? 0 : driver ? 220 : simFrame.duration,
        }
      : null;

  return {
    start,
    close,
    togglePlay,
    restart,
    driveMove,
    pressDriverAction,
    triggerDriverSensor,
    endDriverLoop,
    bar,
    marker,
  };
}
